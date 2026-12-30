import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../index.js'

const NOW = Date.now()

function event(type, data, seq) {
  return { type, data, seq, time: NOW - 1000 + seq }
}

function usageEvent(turn, step, usage, seq) {
  return event('assistant/message', { turn, step, usage, stream: [] }, seq)
}

function session(id, { createdAt = NOW - 60000, cwd = 'C:\\work\\demo', live = false, delegated = 0, events = [], failure } = {}) {
  return {
    record: {
      header: { id, createdAt, cwd, delegationDepth: delegated, isSeeded: false, parentSession: undefined },
      live,
      persisted: true,
    },
    events,
    failure,
  }
}

function fixture(t, options = {}) {
  let handler
  let routeDisposer
  const calls = { list: 0, read: 0 }
  const sessions = options.sessions ?? []
  const admission = options.admission ?? { peer: {} }
  const services = {
    sessionQuery: {
      async listSessions() {
        calls.list += 1
        if (options.listError) throw options.listError
        return sessions.map((entry) => entry.record)
      },
      async readSession(id) {
        calls.read += 1
        const entry = sessions.find((candidate) => candidate.record.header.id === id)
        if (entry === undefined) throw Object.assign(new Error('missing'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
        if (entry.failure !== undefined) throw Object.assign(new Error('unreadable'), { code: entry.failure })
        return { session: entry.record.header, inheritedEventCount: 0, events: entry.events }
      },
    },
    ...options.services,
  }
  const host = {
    sessionQuery: services.sessionQuery,
    connection: { admit: () => admission },
    webServer: {
      register(route) {
        handler = route.handler
        routeDisposer = () => {
          handler = undefined
        }
        return routeDisposer
      },
    },
    effect: (setup) => setup(),
    get: (name) => services[name],
  }
  apply({
    inject(names, mount) {
      assert.deepEqual(names, ['sessionQuery', 'webServer', 'connection'])
      mount(host)
    },
  }, options.config ?? {})

  async function read({ method = 'GET', url = '/stats', remoteAddress = '127.0.0.1' } = {}) {
    let status
    let body
    await handler(
      { method, url, headers: { host: 'localhost' }, socket: { remoteAddress } },
      { writeHead(value) { status = value }, end(text) { body = text === undefined ? undefined : JSON.parse(text) } },
    )
    return { status, body }
  }

  return { read, calls, dispose: () => routeDisposer?.() }
}

test('loopback, session admission, and method are enforced before any read', async (t) => {
  const admission = { peer: {} }
  const api = fixture(t, {
    admission,
    sessions: [session('s1', { events: [usageEvent(1, 1, { inputTokens: 10, outputTokens: 2 }, 1)] })],
  })
  assert.equal((await api.read()).status, 200)
  assert.equal(api.calls.list, 1)
  for (const status of [401, 403]) {
    admission.rejection = status
    assert.equal((await api.read()).status, status)
  }
  delete admission.rejection
  assert.equal((await api.read({ remoteAddress: '192.0.2.1' })).status, 403)
  assert.equal((await api.read({ method: 'POST' })).status, 405)
  assert.equal(api.calls.list, 1)
})

test('aggregates every session, skips empty ones from rows, and reports failures', async (t) => {
  const api = fixture(t, {
    sessions: [
      session('big', {
        cwd: 'C:\\work\\alpha',
        events: [
          event('session/title', { title: 'Alpha 会话' }, 1),
          event('request/context', { provider: 'opencode-go', model: 'deepseek-v4.1-flash' }, 2),
          usageEvent(1, 1, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900 }, 3),
          usageEvent(1, 2, { inputTokens: 50, outputTokens: 10 }, 4),
        ],
      }),
      session('small', {
        cwd: 'D:\\work\\beta',
        delegated: 2,
        events: [
          event('user/message', { content: [{ type: 'text', text: '统计一下 token' }] }, 1),
          event('request/context', { provider: 'openai', model: 'gpt-6' }, 2),
          usageEvent(1, 1, { inputTokens: 5, outputTokens: 1, cacheWriteTokens: 7 }, 3),
        ],
      }),
      session('empty', { events: [event('session/title', { title: '空' }, 1)] }),
      { ...session('broken'), failure: 'SESSION_QUERY_CORRUPT_SESSION' },
    ],
  })

  const { status, body } = await api.read()
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.deepEqual(body.totals, {
    uncachedInputTokens: 155,
    outputTokens: 31,
    cacheReadTokens: 900,
    cacheWriteTokens: 7,
    totalTokens: 1093,
  })
  assert.equal(body.sessionCount, 4)
  assert.equal(body.sessionsWithUsage, 2)
  assert.equal(body.emptySessionCount, 1)
  assert.equal(body.failedSessionCount, 1)
  assert.deepEqual(body.failures, [{ id: 'broken', code: 'SESSION_QUERY_CORRUPT_SESSION' }])
  assert.equal(body.cacheHitRatio, 900 / (155 + 900 + 7))

  assert.deepEqual(body.sessions.map((row) => [row.id, row.usage.totalTokens]), [['big', 1080], ['small', 13]])
  assert.equal(body.sessions[0].title, 'Alpha 会话')
  assert.equal(body.sessions[0].workspace, 'alpha')
  assert.equal(body.sessions[1].title, '统计一下 token')
  assert.equal(body.sessions[1].delegated, true)

  assert.equal(body.days.length, 14)
  assert.equal(body.days[body.days.length - 1].totalTokens, 1093)
  assert.deepEqual(body.models.map((row) => [row.key, row.usage.totalTokens, row.sessions]), [
    ['opencode-go/deepseek-v4.1-flash', 1080, 1],
    ['openai/gpt-6', 13, 1],
  ])
})

test('successful snapshots are cached; fresh=1 and TTL expiry force a rescan', async (t) => {
  const sessions = [session('s1', { events: [usageEvent(1, 1, { inputTokens: 1, outputTokens: 1 }, 1)] })]
  const api = fixture(t, { sessions, config: { cacheTtlMs: 60000 } })
  assert.equal((await api.read()).body.cached, false)
  assert.equal((await api.read()).body.cached, true)
  assert.equal(api.calls.list, 1)
  assert.equal((await api.read({ url: '/stats?fresh=1' })).body.cached, false)
  assert.equal(api.calls.list, 2)

  const expiring = fixture(t, { sessions, config: { cacheTtlMs: 0 } })
  await expiring.read()
  await new Promise((resolve) => setTimeout(resolve, 2))
  await expiring.read()
  assert.equal(expiring.calls.list, 2)
})

test('a failed rescan serves the stale snapshot with a warning', async (t) => {
  const options = {
    sessions: [session('s1', { events: [usageEvent(1, 1, { inputTokens: 3, outputTokens: 1 }, 1)] })],
  }
  const api = fixture(t, options)
  const first = await api.read()
  assert.equal(first.body.totals.totalTokens, 4)

  options.listError = Object.assign(new Error('boom'), { code: 'SESSION_QUERY_PERSISTENCE_FAILED' })
  const stale = await api.read({ url: '/stats?fresh=1' })
  assert.equal(stale.status, 200)
  assert.equal(stale.body.stale, true)
  assert.equal(stale.body.cached, true)
  assert.equal(stale.body.warning, 'SESSION_QUERY_PERSISTENCE_FAILED')
  assert.equal(stale.body.totals.totalTokens, 4)
})

test('row limit and day window are configurable without changing totals', async (t) => {
  const sessions = Array.from({ length: 5 }, (_, index) =>
    session('s' + index, { events: [usageEvent(1, 1, { inputTokens: 10 * (index + 1), outputTokens: 1 }, 1)] }))
  const api = fixture(t, { sessions, config: { maxSessions: 2, windowDays: 7 } })
  const { body } = await api.read()
  assert.equal(body.sessions.length, 2)
  assert.equal(body.hiddenSessionCount, 3)
  assert.equal(body.windowDays, 7)
  assert.equal(body.days.length, 7)
  assert.equal(body.totals.uncachedInputTokens, 150)
})

test('an unreadable corpus returns a fixed internal error without leaking diagnostics', async (t) => {
  const api = fixture(t, { listError: Object.assign(new Error('private-diagnostic'), { code: 'EACCES' }) })
  const { status, body } = await api.read()
  assert.equal(status, 500)
  assert.equal(body.error, 'INTERNAL')
  assert.doesNotMatch(JSON.stringify(body), /private-diagnostic/)
})

test('the route is registered as an effect and disposed with the plugin', async () => {
  let registered = 0
  let disposed = 0
  const ctx = {
    inject(names, mount) {
      assert.deepEqual(names, ['sessionQuery', 'webServer', 'connection'])
      mount({
        connection: { admit: () => ({ peer: {} }) },
        webServer: {
          register(route) {
            assert.equal(route.kind, 'exact')
            assert.equal(route.path, '/plugins/dsh-token-stats/stats')
            registered += 1
            return () => {
              disposed += 1
            }
          },
        },
        effect: (setup) => setup(),
        get: () => ({
          listSessions: async () => [],
          readSession: async () => ({ events: [] }),
        }),
      })
    },
  }
  const effect = apply(ctx, {})
  assert.equal(registered, 1)
  assert.equal(disposed, 0)
  assert.equal(typeof effect, 'undefined')
})

test('an empty profile still answers with a zeroed, renderable snapshot', async (t) => {
  const api = fixture(t, { sessions: [] })
  const { status, body } = await api.read()
  assert.equal(status, 200)
  assert.equal(body.totals.totalTokens, 0)
  assert.equal(body.cacheHitRatio, null)
  assert.deepEqual(body.sessions, [])
  assert.deepEqual(body.models, [])
  assert.equal(body.days.length, 14)
  assert.ok(body.days.every((day) => day.totalTokens === 0))
})
