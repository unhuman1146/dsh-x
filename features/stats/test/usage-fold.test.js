import assert from 'node:assert/strict'
import test from 'node:test'
import { BUCKET_KEYS, bucketsOf, emptyBuckets, foldSessionUsage, totalOf } from '../usage-fold.js'

const T0 = Date.UTC(2026, 10, 21, 3, 0, 0)

function event(type, data, { seq = 0, time = T0 } = {}) {
  return { type, data, seq, time }
}

function message(turn, step, usage, options = {}) {
  return event('assistant/message', { turn, step, message: {}, usage, stream: [] }, options)
}

function streamUsage(turn, step, usage, options = {}) {
  return event('assistant/attempt', {
    turn,
    step,
    stream: [
      { type: 'chunk', chunk: { type: 'text-delta', text: 'hi' } },
      { type: 'chunk', chunk: { type: 'usage', usage } },
    ],
  }, options)
}

const usage = (inputTokens, outputTokens, extra = {}) => ({ inputTokens, outputTokens, ...extra })

test('empty and non-array logs fold to zero', () => {
  for (const value of [undefined, null, {}, []]) {
    const folded = foldSessionUsage(value)
    assert.equal(folded.usage.totalTokens, 0)
    assert.deepEqual(folded.days, [])
    assert.deepEqual(folded.models, [])
    assert.equal(folded.samples, 0)
  }
})

test('provider usage splits into disjoint buckets and sums into totalTokens', () => {
  const folded = foldSessionUsage([
    message(1, 1, usage(100, 20, { cacheReadTokens: 900, cacheWriteTokens: 40 })),
    message(1, 2, usage(50, 10)),
  ])
  assert.deepEqual(
    { ...folded.usage },
    {
      uncachedInputTokens: 150,
      outputTokens: 30,
      cacheReadTokens: 900,
      cacheWriteTokens: 40,
      totalTokens: 1120,
    },
  )
  assert.equal(folded.samples, 2)
})

test('a repeat settlement for one turn/step replaces the previous sample', () => {
  const folded = foldSessionUsage([
    streamUsage(1, 1, usage(10, 5)),
    message(1, 1, usage(100, 50, { cacheReadTokens: 500 })),
  ])
  assert.deepEqual(
    { ...folded.usage },
    { uncachedInputTokens: 100, outputTokens: 50, cacheReadTokens: 500, cacheWriteTokens: 0, totalTokens: 650 },
  )
})

test('llm/retry-started closes the replacement slot so the retried attempt is billed twice', () => {
  const folded = foldSessionUsage([
    event('request/context', { provider: 'p', model: 'm' }),
    message(2, 3, usage(10, 2)),
    event('llm/retry-started', { turn: 2, step: 3 }),
    message(2, 3, usage(100, 20)),
  ])
  assert.equal(folded.usage.uncachedInputTokens, 110)
  assert.equal(folded.usage.outputTokens, 22)
  assert.equal(folded.samples, 2)
})

test('retry-started for another step keeps the current replacement slot', () => {
  const folded = foldSessionUsage([
    message(2, 3, usage(10, 2)),
    event('llm/retry-started', { turn: 2, step: 4 }),
    message(2, 3, usage(100, 20)),
  ])
  assert.equal(folded.usage.uncachedInputTokens, 100)
  assert.equal(folded.usage.outputTokens, 20)
})

test('data.usage wins over a stream usage chunk', () => {
  const folded = foldSessionUsage([
    event('assistant/message', {
      turn: 1,
      step: 1,
      usage: usage(7, 3),
      stream: [{ type: 'chunk', chunk: { type: 'usage', usage: usage(700, 300) } }],
    }),
  ])
  assert.equal(folded.usage.uncachedInputTokens, 7)
  assert.equal(folded.usage.outputTokens, 3)
})

test('malformed usage reports are ignored instead of poisoning totals', () => {
  const folded = foldSessionUsage([
    message(1, 1, usage(10, 2)),
    message(1, 2, { inputTokens: 'many', outputTokens: 2 }),
    message(1, 3, { outputTokens: 2 }),
    message(1, 4, null),
    event('assistant/message', { turn: 1, step: 5, usage: { inputTokens: 5, outputTokens: 1 }, stream: null }),
  ])
  assert.equal(folded.usage.uncachedInputTokens, 15)
  assert.equal(folded.usage.outputTokens, 3)
  assert.equal(folded.samples, 2)
})

test('days bucket replaced samples inside their own day and ignore zero rows', () => {
  const dayOne = T0
  const dayTwo = T0 + 86400000
  const folded = foldSessionUsage([
    message(1, 1, usage(100, 10), { time: dayOne }),
    message(1, 1, usage(30, 3), { time: dayOne }),
    message(2, 1, usage(7, 1), { time: dayTwo }),
  ])
  assert.deepEqual(folded.days.map((row) => [row.date, row.usage.totalTokens]).sort(), [
    ['2026-11-21', 33],
    ['2026-11-22', 8],
  ])
  for (const row of folded.days) assert.equal(row.usage.totalTokens, totalOf(row.usage))
})

test('models follow the request route and merge per provider/model', () => {
  const folded = foldSessionUsage([
    event('request/context', { provider: 'opencode-go', model: 'deepseek-v4.1-flash' }),
    message(1, 1, usage(10, 1)),
    message(1, 2, usage(20, 2)),
    event('request/header', { header: { config: { provider: 'openai', model: 'gpt-6' } } }),
    message(2, 1, usage(100, 10)),
    streamUsage(2, 2, usage(200, 20)),
  ])
  assert.deepEqual(folded.models.map((row) => [row.key, row.usage.totalTokens]), [
    ['openai/gpt-6', 330],
    ['opencode-go/deepseek-v4.1-flash', 33],
  ])
})

test('title, prompt fallback, and last activity come from the log', () => {
  const folded = foldSessionUsage([
    event('session/title', { title: '  Token 统计  ' }),
    event('user/message', { content: 'help me please' }, { time: T0 + 5 }),
    message(1, 1, usage(1, 1), { time: T0 + 10 }),
  ])
  assert.equal(folded.title, 'Token 统计')
  assert.equal(folded.prompt, 'help me please')
  assert.equal(folded.lastActivityAt, T0 + 10)

  const untitled = foldSessionUsage([
    event('user/message', { content: [{ type: 'text', text: '第一部分' }, { type: 'text', text: '第二部分' }] }),
  ])
  assert.equal(untitled.title, undefined)
  assert.equal(untitled.prompt, '第一部分 第二部分')
})

test('unknown events and surface-only fields do not change totals', () => {
  const folded = foldSessionUsage([
    event('request/header', { header: { config: { provider: 'p', model: 'm' } } }),
    event('step/start', { turn: 1, step: 1 }),
    event('tool/call', { callId: 'x' }),
    event('tool/result', { callId: 'x', result: {} }),
    message(1, 1, usage(4, 2)),
    event('step/end', { turn: 1, step: 1 }),
  ])
  assert.equal(folded.usage.totalTokens, 6)
  assert.deepEqual([...BUCKET_KEYS].sort(), ['cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'uncachedInputTokens'])
  assert.deepEqual(emptyBuckets(), { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
  assert.equal(bucketsOf({ inputTokens: 1, outputTokens: 1, cacheReadTokens: undefined })?.cacheReadTokens, 0)
})
