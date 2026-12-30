import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'

const T0 = Date.UTC(2026, 10, 23, 2, 0, 0)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function userMessage(text) {
  return {
    type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
    seq: 1,
    time: T0,
  }
}

function assistantMessage(text) {
  return {
    type: 'assistant/message',
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
    seq: 2,
    time: T0,
  }
}

function turnEnd(turn = 1, kind = 'completed') {
  return { type: 'turn/end', data: { turn, reason: { kind } }, seq: 3, time: T0 }
}

function jsonStream(reply, code) {
  return async function* stream() {
    yield { type: 'text-delta', text: reply }
    yield { type: 'finish', reason: code === undefined ? { kind: 'stop' } : { kind: 'error', failure: { code, message: 'provider said no' } } }
  }
}

async function tempHome(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsh-draft-suggest-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = directory
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(directory, { recursive: true, force: true })
  })
  return directory
}

function fixture(overrides = {}) {
  const listeners = []
  const calls = { stream: [], reads: 0 }
  let handler
  const sessionEvents = overrides.sessionEvents ?? [userMessage('做个插件'), assistantMessage('已经做好了')]
  const admission = overrides.admission ?? { peer: {} }
  const llm = {
    resolveModelInfo: overrides.resolveModelInfo,
    listProviders: () => overrides.providers ?? [{ id: 'test-provider' }],
    listModels: async () => overrides.models ?? [{ id: 'hy4-flash-free' }],
    stream: (options) => {
      calls.stream.push(options)
      const factory = overrides.stream ?? (() => jsonStream(overrides.reply ?? '把测试补上', overrides.fail)())
      return factory(options)
    },
  }
  const child = {
    llm,
    get(name) {
      if(name==='agentDefaultModel') return {currentSelection:()=>overrides.providers?.length===0 ? undefined : {provider:'test-provider',model:'hy4-flash-free'}}
      if (name === 'sessions') return { get: () => overrides.live?.() }
      if (name === 'sessionQuery') return { async readSession() {
        calls.reads++
        return overrides.readSession ? overrides.readSession() : { session: session.header, events: sessionEvents }
      } }
    },
    webServer: {
      register(route) {
        handler = route.handler
        return () => {
          handler = undefined
        }
      },
    },
    connection: { admit: () => admission },
    effect: (setup) => setup(),
  }
  const ctx = {
    inject(names, callback) {
      assert.deepEqual(names, ['llm', 'webServer', 'connection'])
      callback(child)
    },
    on(name, listener) {
      listeners.push([name, listener])
      return () => {}
    },
    effect: (setup) => setup(),
  }
  apply(ctx)

  const session = {
    id: overrides.sessionId ?? 'session-1',
    header: { cwd: 'C:\\work', delegationDepth: overrides.delegationDepth ?? 0 },
    snapshotEvents: () => sessionEvents,
  }

  function emit(event) {
    for (const [, listener] of listeners) listener(session, event)
  }

  function request({ method = 'GET', url = '/suggestion?session=session-1', body, remoteAddress = '127.0.0.1' } = {}) {
    const fullUrl = url.startsWith('/plugins/') ? url : '/plugins/dsh-draft-suggest' + url
    return new Promise((resolve, reject) => {
      let status
      const req = {
        method,
        url: fullUrl,
        headers: { host: 'localhost' },
        socket: { remoteAddress },
        on(event, listener) {
          if (event === 'data' && body !== undefined) listener(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
          else if (event === 'end') queueMicrotask(listener)
          return req
        },
        destroy() {},
      }
      const res = {
        writeHead(value) {
          status = value
        },
        end(text) {
          resolve({ status, body: text === undefined ? undefined : JSON.parse(text) })
        },
      }
      handler(req, res).catch(reject)
    })
  }

  return { emit, request, calls, session }
}

test('live suggestions and model probes both carry a routable session ID', async t => {
  await tempHome(t)
  const api = fixture()
  const probe = await api.request({ method: 'POST', url: '/probe' })
  assert.equal(probe.body.ok, true)
  assert.ok(api.calls.stream[0].sessionId)
  api.emit(turnEnd(1))
  await sleep(450)
  assert.equal(api.calls.stream[1].sessionId, api.session.id)
  assert.notEqual(api.calls.stream[0].sessionId, api.session.id)
})

test('readiness follows the live session on a cold install and preserves an explicitly pinned account',async t=>{
  await tempHome(t)
  const api=fixture({live:()=>({requestHeader:()=>({config:{provider:'session-account',model:'current'}})}),models:[{id:'current'}]})
  let state=(await api.request({url:'/readiness?session=check'})).body
  assert.deepEqual(state.route,{provider:'session-account',model:'current'})
  assert.equal(state.mode,'session')
  assert.equal(api.calls.stream.length,0)
  await api.request({method:'POST',url:'/settings',body:{provider:'opencode-go',model:'deepseek-v4.1-flash'}})
  state=(await api.request({url:'/readiness?session=check'})).body
  assert.deepEqual(state.route,{provider:'opencode-go',model:'deepseek-v4.1-flash'})
  assert.equal(state.mode,'fixed');assert.equal(state.listed,false)
  assert.equal(api.calls.stream.length,0)
})

test('a late cancelled suggestion cannot overwrite the following turn', async t => {
  await tempHome(t)
  let release, started
  const firstStarted = new Promise(resolve => { started = resolve })
  const stalled = new Promise(resolve => { release = resolve })
  let call = 0
  const api = fixture({ stream: async function* () {
    if (++call === 1) { started(); await stalled }
    yield { type: 'text-delta', text: '继续测试' }
  } })
  api.emit(turnEnd(1))
  await firstStarted
  api.emit(turnEnd(2))
  await sleep(420)
  release()
  await sleep(20)
  assert.equal((await api.request()).body.turn, 2)
})

test('fresh installs follow the session model without assuming a provider subscription', async (t) => {
  const home = await tempHome(t)
  const api = fixture()
  const { status, body } = await api.request({ url: '/settings' })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.settings.model, '')
  assert.equal(body.settings.provider, '')
  assert.equal(body.settings.enabled, true)
  assert.equal(body.file, path.join(home, 'dsh-draft-suggest', 'settings.json'))
})

test('a completed turn produces a ghost suggestion from the default model', async (t) => {
  await tempHome(t)
  const api = fixture()
  api.emit(turnEnd(1))
  await sleep(500)
  const { body } = await api.request()
  assert.equal(body.status, 'ready')
  assert.equal(body.text, '把测试补上')
  assert.equal(api.calls.stream.length, 1)
  const options = api.calls.stream[0]
  assert.equal(options.provider, 'test-provider')
  assert.equal(options.model, 'hy4-flash-free')
  assert.equal(options.maxTokens, 512)
  assert.match(options.system, /next instruction/)
  assert.match(options.messages[0].content[0].text, /User: 做个插件/)
  assert.match(options.messages[0].content[0].text, /Assistant: 已经做好了/)
})

test('a new user message clears the pending suggestion', async (t) => {
  await tempHome(t)
  const api = fixture()
  api.emit(turnEnd(1))
  await sleep(500)
  assert.equal((await api.request()).body.status, 'ready')
  api.emit(userMessage('再看一下'))
  assert.equal((await api.request()).body.status, 'idle')
})

test('aborted and subagent turns never call the model', async (t) => {
  await tempHome(t)
  const aborted = fixture()
  aborted.emit(turnEnd(1, 'aborted'))
  await sleep(450)
  assert.equal(aborted.calls.stream.length, 0)
  assert.equal((await aborted.request()).body.status, 'idle')

  const subagent = fixture({ delegationDepth: 2 })
  subagent.emit(turnEnd(1))
  await sleep(450)
  assert.equal(subagent.calls.stream.length, 0)
  assert.equal((await subagent.request()).body.status, 'idle')
})

test('a provider failure surfaces as an error status with its code', async (t) => {
  await tempHome(t)
  const api = fixture({ fail: 'AUTH' })
  api.emit(turnEnd(1))
  await sleep(500)
  const { body } = await api.request()
  assert.equal(body.status, 'error')
  assert.equal(body.code, 'AUTH')
})

test('an unknown model without a session route reports NO_ROUTE', async (t) => {
  await tempHome(t)
  const api = fixture({ providers: [], sessionEvents: [userMessage('做个插件')] })
  api.emit(turnEnd(1))
  await sleep(500)
  const { body } = await api.request()
  assert.equal(body.status, 'error')
  assert.equal(body.code, 'NO_ROUTE')
})

test('settings persist to disk and take effect for the next turn', async (t) => {
  const home = await tempHome(t)
  const api = fixture()
  const saved = await api.request({
    method: 'POST',
    url: '/settings',
    body: { model: 'my-model', provider: 'my-provider', enabled: true },
  })
  assert.equal(saved.body.ok, true)
  assert.equal(saved.body.settings.model, 'my-model')
  const stored = JSON.parse(await readFile(path.join(home, 'dsh-draft-suggest', 'settings.json'), 'utf8'))
  assert.equal(stored.model, 'my-model')
  assert.equal(stored.provider, 'my-provider')

  api.emit(turnEnd(1))
  await sleep(500)
  assert.equal(api.calls.stream[0].provider, 'my-provider')
  assert.equal(api.calls.stream[0].model, 'my-model')
})

test('disabled settings stop generation and report the disabled state', async (t) => {
  await tempHome(t)
  const api = fixture()
  await api.request({ method: 'POST', url: '/settings', body: { enabled: false } })
  api.emit(turnEnd(1))
  await sleep(450)
  assert.equal(api.calls.stream.length, 0)
  assert.equal((await api.request()).body.status, 'disabled')
})

test('the probe exercises the configured model', async (t) => {
  await tempHome(t)
  const api = fixture({ reply: '把 README 补上' })
  const { body } = await api.request({ method: 'POST', url: '/probe', body: {} })
  assert.equal(body.ok, true)
  assert.equal(body.text, '把 README 补上')
  assert.equal(body.route.model, 'hy4-flash-free')
})

test('dismiss clears the ready suggestion', async (t) => {
  await tempHome(t)
  const api = fixture()
  api.emit(turnEnd(1))
  await sleep(500)
  assert.equal((await api.request()).body.status, 'ready')
  const dismissed = await api.request({ method: 'POST', url: '/dismiss?session=session-1' })
  assert.equal(dismissed.body.ok, true)
  assert.equal((await api.request()).body.status, 'idle')
})

test('loopback admission, unknown paths, and wrong methods are refused', async (t) => {
  await tempHome(t)
  const admission = { peer: {} }
  const api = fixture({ admission })
  assert.equal((await api.request({ remoteAddress: '192.0.2.1' })).status, 403)
  admission.rejection = 401
  assert.equal((await api.request()).status, 401)
  delete admission.rejection
  assert.equal((await api.request({ url: '/nope' })).status, 404)
  assert.equal((await api.request({ method: 'PUT', url: '/suggestion?session=session-1' })).status, 404)
  assert.equal((await api.request({ url: '/suggestion' })).status, 400)
})

test('malformed settings bodies are refused without writing', async (t) => {
  const home = await tempHome(t)
  const api = fixture()
  const { status } = await api.request({ method: 'POST', url: '/settings', body: '{"model":' })
  assert.equal(status, 400)
  await readFile(path.join(home, 'dsh-draft-suggest', 'settings.json')).then(
    () => assert.fail('settings file should not exist yet'),
    () => {},
  )
})

test('opening a completed session after restart recovers one suggestion across polls and clients', async t => {
  await tempHome(t)
  const api = fixture({ sessionEvents: [userMessage('做个插件'), assistantMessage('做好了'), turnEnd(4)] })
  assert.equal((await api.request()).body.status, 'idle')
  const poll = () => api.request({ method: 'POST' })
  await Promise.all([poll(), poll(), poll()])
  await sleep(450)
  assert.equal((await poll()).body.turn, 4)
  assert.equal((await poll()).body.status, 'ready')
  await api.request({ method: 'POST', url: '/dismiss?session=session-1&turn=4' })
  assert.equal((await poll()).body.status, 'idle')
  api.emit(turnEnd(4))
  await sleep(400)
  assert.equal(api.calls.reads, 1)
  assert.equal(api.calls.stream.length, 1)
})

test('an open turn, interrupted turn, or a fork with only inherited events is not recovered', async t => {
  await tempHome(t)
  for (const [tail, inherited] of [
    [[turnEnd(2, 'error')], 0], [[{ type: 'turn/start' }], 0], [[userMessage('等等')], 0], [[], 3],
  ]) {
    const events = [userMessage('做插件'), assistantMessage('做好了'), turnEnd(1), ...tail]
    const api = fixture({ readSession: () => ({ session: {}, events, inheritedEventCount: inherited }) })
    assert.equal((await api.request({ method: 'POST' })).body.status, 'idle')
    assert.equal(api.calls.stream.length, 0)
  }
})

test('a new user message during a cold read cannot resurrect the previous completed turn', async t => {
  await tempHome(t)
  let finish, begun
  const started = new Promise(resolve => { begun = resolve })
  const api = fixture({ readSession: () => { begun(); return new Promise(resolve => { finish = resolve }) } })
  const checking = api.request({ method: 'POST' })
  await started
  api.emit(userMessage('继续'))
  finish({ session: {}, events: [userMessage('做插件'), assistantMessage('做好了'), turnEnd(1)] })
  assert.equal((await checking).body.status, 'idle')
  assert.equal(api.calls.stream.length, 0)
})

test('the active session can catch up a missed turn and old dismissals cannot discard its result', async t => {
  await tempHome(t)
  const events = [userMessage('改一下'), assistantMessage('完成'), turnEnd(1)]
  const live = { id: 'session-1', header: {}, get seq() { return events.length }, snapshotEvents: () => events }
  const api = fixture({ live: () => live })
  const poll = () => api.request({ method: 'POST' })
  await poll()
  await sleep(420)
  events.push(userMessage('再改一下'), assistantMessage('完成了'), turnEnd(2))
  assert.equal((await poll()).body.status, 'pending')
  await api.request({ method: 'POST', url: '/dismiss?session=session-1&turn=1' })
  await sleep(420)
  assert.equal((await poll()).body.turn, 2)
  assert.equal(api.calls.reads, 0)
  assert.equal(api.calls.stream.length, 2)
})

test('token exhaustion and a deliberate empty answer are visible and only explicit retry calls the model again', async t => {
  await tempHome(t)
  let attempt = 0
  const api = fixture({
    sessionEvents: [userMessage('修复问题'), assistantMessage('已修复'), turnEnd(3)],
    resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'high' }, { id: 'low' }] } }),
    stream: async function* () {
      attempt++
      if (attempt === 3) yield { type: 'text-delta', text: '跑一次回归测试' }
      yield { type: 'finish', reason: { kind: attempt === 1 ? 'max-tokens' : 'stop' } }
    },
  })
  api.emit(turnEnd(3))
  await sleep(420)
  const poll = () => api.request({ method: 'POST' })
  const retry = () => api.request({ method: 'POST', url: '/suggestion?session=session-1&retry=3' })
  assert.equal((await poll()).body.code, 'TOKEN_LIMIT')
  assert.equal(api.calls.stream[0].reasoningEffort, 'low')
  await Promise.all([retry(), retry()])
  await sleep(420)
  assert.equal((await poll()).body.status, 'empty')
  assert.equal((await poll()).body.turn, 3)
  assert.equal(attempt, 2)
  await retry()
  await sleep(420)
  assert.equal((await poll()).body.status, 'ready')
  assert.equal(attempt, 3)
})

test('a deadline becomes a retryable timeout even when the adapter stays blocked on abort', async t => {
  await tempHome(t)
  let release
  const gate = new Promise(resolve => { release = resolve })
  const api = fixture({ stream: async function* () { await gate; yield { type: 'text-delta', text: '迟到' } } })
  await api.request({ method: 'POST', url: '/settings', body: { timeoutMs: 1000 } })
  api.emit(turnEnd(6))
  await sleep(1450)
  const { body } = await api.request()
  release()
  assert.equal(body.code, 'TIMEOUT')
  assert.equal(body.turn, 6)
})
