import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPrompt,
  extractTranscript,
  lastRouteOf,
  parseSuggestion,
  textOfContent,
} from '../transcript.js'

const T0 = Date.UTC(2026, 10, 23, 2, 0, 0)

function event(type, data, seq = 0) {
  return { type, data, seq, time: T0 + seq }
}

function user(text, source = 'user') {
  return event('user/message', { source: { kind: source }, content: [{ type: 'text', text }] })
}

function assistant(text) {
  return event('assistant/message', {
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  })
}

test('message content reads strings and text parts only', () => {
  assert.equal(textOfContent('  hello  '), 'hello')
  assert.equal(textOfContent([{ type: 'text', text: 'a' }, { type: 'image', url: 'x' }, { type: 'text', text: 'b' }]), 'a\nb')
  assert.equal(textOfContent([{ type: 'image' }]), '')
  assert.equal(textOfContent(undefined), '')
  assert.equal(textOfContent(42), '')
})

test('transcript keeps real user messages and assistant replies, in order', () => {
  const messages = extractTranscript([
    event('session/title', { title: 'x' }),
    user('做个插件'),
    event('user/message', { source: { kind: 'agent' }, content: [{ type: 'text', text: '内部注入' }] }),
    assistant('已经做好了'),
    user('再改一下'),
    event('tool/result', { callId: 'c' }),
    assistant('改好了'),
  ])
  assert.deepEqual(messages.map((message) => [message.role, message.text]), [
    ['user', '做个插件'],
    ['assistant', '已经做好了'],
    ['user', '再改一下'],
    ['assistant', '改好了'],
  ])
})

test('transcript keeps the tail under the character budget', () => {
  const events = []
  for (let index = 0; index < 20; index += 1) events.push(user('u' + index + '-'.repeat(50)))
  const messages = extractTranscript(events, 200)
  assert.ok(messages.length > 0)
  assert.equal(messages.at(-1).text, 'u19' + '-'.repeat(50))
  const total = messages.reduce((sum, message) => sum + message.text.length, 0)
  assert.ok(total < 200 + 60, 'the kept tail stays near the budget, got ' + total)
})

test('assistant messages without text contribute nothing', () => {
  const messages = extractTranscript([
    user('问题'),
    event('assistant/message', { message: { role: 'assistant', content: [{ type: 'tool-call' }] } }),
  ])
  assert.deepEqual(messages.map((message) => message.role), ['user'])
})

test('lastRouteOf reads the newest request header config', () => {
  assert.equal(lastRouteOf([]), undefined)
  assert.deepEqual(lastRouteOf([
    event('request/header', { header: { config: { provider: 'a', model: 'm1' } } }),
    event('request/header', { header: { config: { provider: 'b', model: 'm2' } } }),
  ]), { provider: 'b', model: 'm2' })
  assert.equal(lastRouteOf([event('request/header', { header: null })]), undefined)
})

test('buildPrompt frames roles and the working directory', () => {
  const prompt = buildPrompt({
    messages: [{ role: 'user', text: '你好' }, { role: 'assistant', text: '在' }],
    cwd: 'C:\\work\\demo',
  })
  assert.match(prompt, /User: 你好/)
  assert.match(prompt, /Assistant: 在/)
  assert.match(prompt, /Working directory: C:\\work\\demo/)
  assert.match(prompt, /Predict the user's next instruction\.$/)
})

test('parseSuggestion unwraps one clean line and drops unusable output', () => {
  assert.equal(parseSuggestion('把 README 的安装步骤补上'), '把 README 的安装步骤补上')
  assert.equal(parseSuggestion('\n- “把测试补上”\n第二行'), '把测试补上')
  assert.equal(parseSuggestion('`跑一遍 node --test`'), '跑一遍 node --test')
  assert.equal(parseSuggestion('1. 修复失败的单测'), '修复失败的单测')
  assert.equal(parseSuggestion('   '), '')
  assert.equal(parseSuggestion('无'), '')
  assert.equal(parseSuggestion('None.'), '')
  assert.equal(parseSuggestion('***'), '')
  assert.equal(parseSuggestion(null), '')
})

test('parseSuggestion clamps very long output', () => {
  const text = parseSuggestion('把'.repeat(400))
  assert.equal(text.length, 161)
  assert.ok(text.endsWith('…'))
})
