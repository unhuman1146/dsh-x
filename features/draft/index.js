/**
 * Next-instruction suggester — Host half.
 *
 * After each completed turn it reads the session transcript, asks the configured
 * model (by default the current conversation's route) for the next instruction,
 * and keeps the answer in memory per session. A loopback route serves the
 * suggestion, the plugin's settings, and a small model probe to the browser
 * half, which paints it inside the composer and accepts it with Tab.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { buildPrompt, extractTranscript, lastRouteOf, parseSuggestion } from './transcript.js'

const ROUTE = '/plugins/dsh-draft-suggest'
const SETTINGS_FILE = 'settings.json'
const SESSION_LIMIT = 80

/** System instruction shared by real generations and the model probe. */
const SYSTEM_PROMPT = [
  'You predict the next instruction a user will type into an AI coding-assistant chat.',
  'Read the recent conversation and infer the concrete next task the user is most likely to ask for.',
  'Rules:',
  '- Output exactly one short imperative instruction, in the language the user writes in.',
  '- Make it concrete and immediately actionable for this project; never describe the assistant, the model, or yourself.',
  '- Plain text only: no quotes, no markdown, no numbering, no explanation, no markdown fences.',
  '- At most 60 CJK characters or 18 words.',
  '- If no sensible next step is visible, output nothing at all.',
].join('\n')

/** Editable defaults; the settings file overrides them. */
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  provider: '',
  model: '',
  maxInputChars: 6000,
  maxTokens: 512,
  timeoutMs: 20000,
})

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

function isLoopback(req) {
  const address = req.socket?.remoteAddress
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return false
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '')
}

function clipInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

/** Validate untrusted settings into the stored shape. */
export function sanitizeSettings(input, base = DEFAULT_SETTINGS) {
  const candidate = input !== null && typeof input === 'object' ? input : {}
  const provider = typeof candidate.provider === 'string' ? candidate.provider.trim() : base.provider
  const model = typeof candidate.model === 'string' ? candidate.model.trim() : base.model
  return {
    enabled: typeof candidate.enabled === 'boolean' ? candidate.enabled : base.enabled,
    provider: provider.slice(0, 120),
    model: model.slice(0, 160),
    maxInputChars: clipInt(candidate.maxInputChars, base.maxInputChars, 500, 20000),
    maxTokens: clipInt(candidate.maxTokens, base.maxTokens, 16, 2048),
    timeoutMs: clipInt(candidate.timeoutMs, base.timeoutMs, 1000, 120000),
  }
}

/** Absolute path of this plugin's own settings file. */
export function settingsPath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'dsh-draft-suggest', SETTINGS_FILE)
}

async function loadSettingsFile() {
  try {
    const text = await readFile(settingsPath(), 'utf8')
    return sanitizeSettings(JSON.parse(text))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

async function saveSettingsFile(settings) {
  const file = settingsPath()
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = file + '.tmp-' + randomUUID()
  await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n', 'utf8')
  await rename(temporary, file)
}

/** Read a small JSON request body; oversized or malformed bodies are `undefined`. */
function readJsonBody(req, limit = 16384) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        finish(undefined)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        finish(text.trim() === '' ? {} : JSON.parse(text))
      } catch {
        finish(undefined)
      }
    })
    req.on('error', () => finish(undefined))
  })
}

/** Stable failure code for one auxiliary model call. */
function failureCode(error) {
  if (typeof error?.code === 'string' && error.code !== '') return error.code
  if (typeof error?.failure?.code === 'string') return error.failure.code
  return 'SUGGEST_FAILED'
}

/** Find the last completed turn only if it is still the current, locally owned turn. */
function latestCompletion(events, inheritedCount = 0) {
  for (let i = events.length - 1; i >= inheritedCount; i--) {
    const event = events[i]
    if (event.type === 'turn/end') return event.data?.reason?.kind === 'completed' ? event : undefined
    if (event.type === 'turn/start' || (event.type === 'user/message' && event.data?.source?.kind === 'user')) break
  }
}

/** Pick a supported low reasoning effort for this short auxiliary completion. */
async function quickReasoning(llm, options, signal) {
  try {
    const info = await llm.resolveModelInfo?.(options.provider, options.model, signal)
    const efforts = info?.reasoning?.efforts
    return ['off', 'minimal', 'low'].find(level => efforts?.some(item => item.id === level))
  } catch {
    signal.throwIfAborted()
  }
}

/** Read visible assistant text only; a truncated stream cannot supply a complete instruction. */
async function streamText(llm, options, signal) {
  const effort = await quickReasoning(llm, options, signal)
  signal.throwIfAborted()
  let text = ''
  let finish
  for await (const chunk of llm.stream({ ...options, ...(effort ? { reasoningEffort: effort } : {}), signal })) {
    signal.throwIfAborted()
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
    else if (chunk?.type === 'finish') finish = chunk.reason
  }
  signal.throwIfAborted()
  const kind = finish?.kind
  if (kind === 'max-tokens') throw Object.assign(new Error('模型用完了建议的输出额度。'), { code: 'TOKEN_LIMIT' })
  if (kind === 'error' || kind === 'aborted') {
    const failure = finish?.failure
    const error = new Error(failure?.message ?? 'model request failed')
    error.code = failure?.code ?? 'MODEL_FAILED'
    throw error
  }
  if (kind === 'tool-calls') throw Object.assign(new Error('model requested a tool'), { code: 'TOOL_CALLS' })
  return text
}

/**
 * Mount the suggester: event-driven generation plus the loopback route.
 * @param ctx - plugin context.
 */
export function apply(ctx) {
  /** session id -> { status, text?, turn?, at?, code?, message?, controller?, timer? } */
  const sessions = new Map()
  let settings = { ...DEFAULT_SETTINGS }
  let llm
  let host
  let ready = false

  const settingsReady = loadSettingsFile().then((value) => {
    settings = value
    ready = true
  })

  function setSession(id, value) {
    sessions.delete(id)
    if (value !== undefined) sessions.set(id, value)
    while (sessions.size > SESSION_LIMIT) abortSession(sessions.keys().next().value, true)
  }

  function abortSession(id, clearEntry) {
    const entry = sessions.get(id)
    if (entry?.timer !== undefined) clearTimeout(entry.timer)
    if (entry?.controller !== undefined) entry.controller.abort()
    if (clearEntry) sessions.delete(id)
  }

  /** Resolve `{ provider, model }` from settings, the catalog, then the session route. */
  async function resolveRoute(session) {
    const model = settings.model
    if(!model) {
      const eligible=r=>r?.provider&&r?.model&&(!settings.provider||settings.provider===r.provider)
      const header=session?.requestHeader?.()?.config
      const route=eligible(header)?header:[lastRouteOf(session?.snapshotEvents?.() ?? []),host?.get?.('agentDefaultModel')?.currentSelection?.()].find(eligible)
      if(route) return {provider:route.provider,model:route.model}
      throw Object.assign(new Error('请在 DSH 选择已连接账户的模型，或在下一步建议设置中选定线路。'),{code:'NO_ROUTE'})
    }
    if (settings.provider !== '') return { provider: settings.provider, model }
    for (const provider of llm.listProviders()) {
      const id = provider?.id
      if (typeof id !== 'string') continue
      try {
        const models = await llm.listModels(id)
        if (models.some((entry) => entry.id === model)) return { provider: id, model }
      } catch {
        /* a catalog that cannot answer is not a routing failure */
      }
    }
    const logged = lastRouteOf(session?.snapshotEvents?.() ?? [])
    if (logged?.model === model) return logged
    const error = new Error(`当前 DSH 服务商目录里找不到模型 "${model}"，请在「下一步建议」中选择对应的提供方和模型。`)
    error.code = 'NO_ROUTE'
    throw error
  }

  async function generate(session, turn, controller) {
    const id = session.id
    const publish = (value) => {
      const entry = sessions.get(id)
      if (entry?.controller === controller) setSession(id, { ...value, turn, seenSeq: entry.seenSeq, at: Date.now() })
    }
    const abortTimer = setTimeout(() => {
      publish({ status: 'error', code: 'TIMEOUT', message: '建议生成超时。' })
      controller.abort()
    }, settings.timeoutMs)
    try {
      await settingsReady
      if (!settings.enabled) {
        publish({ status: 'idle' })
        return
      }
      const events = session.snapshotEvents()
      const messages = extractTranscript(events, settings.maxInputChars)
      if (messages.length === 0) {
        publish({ status: 'empty' })
        return
      }
      const route = await resolveRoute(session)
      controller.signal.throwIfAborted()
      const text = await streamText(llm, {
        sessionId: id,
        purpose: 'draft-suggest',
        provider: route.provider,
        model: route.model,
        system: SYSTEM_PROMPT,
        messages: [{
          id: randomUUID(),
          source: { kind: 'dsh-x-draft-suggest' },
          role: 'user',
          content: [{ type: 'text', text: buildPrompt({ messages, cwd: session.header?.cwd }) }],
        }],
        maxTokens: settings.maxTokens,
      }, controller.signal)
      const suggestion = parseSuggestion(text)
      publish(suggestion === ''
        ? { status: 'empty' }
        : { status: 'ready', text: suggestion, route })
    } catch (error) {
      if (controller.signal.aborted) return
      const code = failureCode(error)
      console.warn('[draft-suggest] generation failed: ' + code)
      publish({ status: 'error', code, message: String(error?.message ?? error).slice(0, 240) })
    } finally {
      clearTimeout(abortTimer)
    }
  }

  function clearCurrent(id, seenSeq, turn) {
    abortSession(id, false)
    setSession(id, { status: 'idle', seenSeq, turn })
  }

  function schedule(session, event, retry = false) {
    if (!session || typeof session.id !== 'string') return
    if (ready && !settings.enabled) return
    if ((session.header?.delegationDepth ?? 0) > 0) return
    const turn = event.data?.turn
    if (event.data?.reason?.kind !== 'completed') return clearCurrent(session.id, session.seq, turn)
    const current = sessions.get(session.id)
    if (!retry && current && turn !== undefined && current.turn === turn) {
      current.seenSeq = session.seq
      return
    }
    abortSession(session.id, false)
    const controller = new AbortController()
    const entry = { status: 'pending', turn, seenSeq: session.seq, controller, timer: undefined }
    setSession(session.id, entry)
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      if (sessions.get(session.id) !== entry) return
      void generate(session, turn, controller)
    }, 350)
  }

  // A visible composer can recover a missed live event or a turn completed before this host started.
  // A live session's seq is cheap to read. Persisted logs are read only on a cache miss or explicit retry.
  async function ensureSuggestion(host, id, retryTurn) {
    const previous = sessions.get(id)
    if (previous?.status === 'checking') return
    const retry = ['error', 'empty'].includes(previous?.status) && retryTurn === String(previous.turn ?? 'lookup')
    const live = host.get?.('sessions')?.get(id)
    if (previous && !retry && (!live || previous.seenSeq === live.seq)) return

    function reconcile(session) {
      const end = (session.header?.delegationDepth ?? 0) === 0
        && latestCompletion(session.snapshotEvents(), session.inheritedEventCount)
      if (!end) return clearCurrent(id, session.seq)
      schedule(session, end, retry && previous?.turn === end.data.turn)
    }
    if (live) return reconcile(live)
    const query = host.get?.('sessionQuery')
    if (!query) return
    const checking = { status: 'checking' }
    setSession(id, checking)
    try {
      const { session, events, inheritedEventCount } = await query.readSession(id)
      if (sessions.get(id) !== checking) return
      reconcile({ id, header: session, seq: events.length, inheritedEventCount, snapshotEvents: () => events })
    } catch (error) {
      if (sessions.get(id) !== checking) return
      if (error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') return clearCurrent(id)
      setSession(id, { status: 'error', code: 'SESSION_READ_FAILED' })
    }
  }

  ctx.inject(['llm', 'webServer', 'connection'], (child) => {
    host = child
    llm = child.llm
    const handler = async (req, res, peer) => {
      try {
        if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
        // DSH 0.3 admits registered routes itself and passes the Peer. Only
        // older hosts need the connection check inside the handler.
        if (!peer) {
          let admission
          try { admission = child.connection.admit(req) } catch { admission = { rejection: 401 } }
          if ('rejection' in admission) {
            const status = admission.rejection === 401 ? 401 : 403
            return sendJson(res, status, { ok: false, error: status === 401 ? 'unauthorized' : 'forbidden' })
          }
        }
        const url = new URL(req.url, 'http://127.0.0.1')
        const sessionId = url.searchParams.get('session') ?? ''
        const endpoint = url.pathname.slice(ROUTE.length)

        if (endpoint === '/readiness' && req.method === 'GET') {
          await settingsReady
          const session=sessionId && child.get?.('sessions')?.get(sessionId)
          try {
            const route=await resolveRoute(session || undefined)
            let listed=null
            try {listed=(await llm.listModels(route.provider)).some(item=>item.id===route.model)}catch{}
            return sendJson(res,200,{enabled:settings.enabled,route,listed,mode:settings.model?'fixed':'session'})
          } catch { return sendJson(res,200,{enabled:settings.enabled,route:null,mode:settings.model?'fixed':'session'}) }
        }

        if (endpoint === '/suggestion' && (req.method === 'GET' || req.method === 'POST')) {
          await settingsReady
          if (sessionId === '') return sendJson(res, 400, { ok: false, error: 'session-required' })
          if (!settings.enabled) return sendJson(res, 200, { status: 'disabled' })
          if (req.method === 'POST') await ensureSuggestion(child, sessionId, url.searchParams.get('retry'))
          const entry = sessions.get(sessionId)
          if (entry === undefined) return sendJson(res, 200, { status: 'idle' })
          if (entry.status === 'ready') {
            return sendJson(res, 200, {
              status: 'ready', text: entry.text, turn: entry.turn, at: entry.at, route: entry.route,
            })
          }
          if (entry.status === 'error') {
            return sendJson(res, 200, { status: 'error', code: entry.code, message: entry.message, turn: entry.turn })
          }
          return sendJson(res, 200, { status: entry.status === 'checking' ? 'pending' : entry.status, turn: entry.turn })
        }

        if (endpoint === '/dismiss' && req.method === 'POST') {
          if (sessionId === '') return sendJson(res, 400, { ok: false, error: 'session-required' })
          const entry = sessions.get(sessionId)
          const turn = url.searchParams.get('turn')
          if (turn === null || (entry && String(entry.turn) === turn)) clearCurrent(sessionId, entry?.seenSeq, entry?.turn)
          return sendJson(res, 200, { ok: true })
        }

        if (endpoint === '/settings' && req.method === 'GET') {
          await settingsReady
          return sendJson(res, 200, { ok: true, settings, file: settingsPath(), defaults: DEFAULT_SETTINGS })
        }

        if (endpoint === '/settings' && req.method === 'POST') {
          const body = await readJsonBody(req)
          if (body === undefined) return sendJson(res, 400, { ok: false, error: 'bad-body' })
          await settingsReady
          const next = sanitizeSettings(body, settings)
          try {
            await saveSettingsFile(next)
          } catch (error) {
            return sendJson(res, 500, {
              ok: false, error: 'SAVE_FAILED',
              message: String(error?.message ?? error).slice(0, 200),
            })
          }
          if (JSON.stringify(next) !== JSON.stringify(settings)) {
            for (const id of sessions.keys()) abortSession(id, true)
            settings = next
          }
          return sendJson(res, 200, { ok: true, settings, file: settingsPath() })
        }

        if (endpoint === '/probe' && req.method === 'POST') {
          await settingsReady
          const started = Date.now()
          const signal = AbortSignal.timeout(settings.timeoutMs)
          try {
            const route = await resolveRoute(sessionId ? child.get?.('sessions')?.get(sessionId) : undefined)
            const text = await streamText(llm, {
              sessionId: randomUUID(),
              purpose: 'draft-suggest-probe',
              provider: route.provider,
              model: route.model,
              system: SYSTEM_PROMPT,
              messages: [{
                id: randomUUID(),
                source: { kind: 'dsh-x-draft-suggest' },
                role: 'user',
                content: [{
                  type: 'text',
                  text: "Recent conversation:\n\nUser: 插件做好了，顺手把 README 补上\n\nAssistant: README 的安装与口径说明已经补好。\n\nPredict the user's next instruction.",
                }],
              }],
              maxTokens: settings.maxTokens,
            }, signal)
            return sendJson(res, 200, {
              ok: true, route, tookMs: Date.now() - started, text: parseSuggestion(text),
            })
          } catch (error) {
            return sendJson(res, 200, {
              ok: false, code: signal.aborted ? 'TIMEOUT' : failureCode(error),
              message: String(error?.message ?? error).slice(0, 300), tookMs: Date.now() - started,
            })
          }
        }

        return sendJson(res, 404, { ok: false, error: 'not-found' })
      } catch {
        return sendJson(res, 500, { ok: false, error: 'INTERNAL' })
      }
    }

    child.effect(
      () => child.webServer.register({ kind: 'prefix', path: ROUTE, handler }),
      'dsh-draft-suggest: route',
    )
  })

  ctx.effect(
    () => ctx.on('session/event', (session, event) => {
      if (llm === undefined) return
      if (event?.type === 'turn/start' || (event?.type === 'user/message' && event.data?.source?.kind === 'user'))
        return clearCurrent(session.id, session.seq)
      if (event?.type === 'turn/end') schedule(session, event)
    }),
    'dsh-draft-suggest: turn listener',
  )

  ctx.effect(() => () => {
    for (const entry of sessions.values()) {
      if (entry?.timer !== undefined) clearTimeout(entry.timer)
      if (entry?.controller !== undefined) entry.controller.abort()
    }
    sessions.clear()
  }, 'dsh-draft-suggest: dispose')
}
