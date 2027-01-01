import { PersistentController, ROUTE } from './controller.js'

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

function admitted(host, req, peer) {
  const headers = req.headers
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
    || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(headers.host ?? '')
    || headers['x-dsh-x-persistent'] !== '1'
    || headers['sec-fetch-site'] === 'cross-site') return false
  if (headers.origin && new URL(headers.origin).host !== headers.host) return false
  if (peer) return true
  try { return !('rejection' in host.connection.admit(req)) } catch { return false }
}

async function readJson(req) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new Error('请求格式无效。')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 4096) throw new Error('请求过长。')
    chunks.push(chunk)
  }
  let data
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new Error('请求格式无效。') }
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('请求格式无效。')
  return data
}

const TEXT_OUTPUT = {
  schema: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: false,
  },
  render: (_args, value) => [{ type: 'text', text: value.text }],
}

function registerTools(controller, agent, disposers) {
  const tools = agent.ctx.get('tools')
  if (!tools) throw new Error('当前会话无法注册持续模式工具。')
  function register(name, description, properties, required, run) {
    disposers.push(tools.register({
      name, description, timeoutMs: 15000,
      parameters: { type: 'object', properties, required, additionalProperties: false },
      output: TEXT_OUTPUT,
      async execute(args, exec) {
        if (exec?.agent !== agent || !controller.modeFor(agent)) throw new Error('持续模式未开启。')
        exec.signal?.throwIfAborted()
        return { text: run(args, exec) }
      },
    }))
  }
  register('persistent_update', '报告本轮的公开进展和下一步，完成或确实受阻时收尾。只写可核对的结果，不记录内部推理。', {
    phase: { type: 'string', enum: ['working', 'complete', 'blocked'] },
    summary: { type: 'string', description: '已完成的动作、验证结果或阻塞原因。' },
    next: { type: 'string', description: 'working 时必填，下一项具体操作。' },
  }, ['phase', 'summary'], args => controller.update(agent, args))
  register('persistent_rest', '仅在需要等待时单独调用。先告知用户进展和等待事项。本轮会停在此处，不需要轮询。', {
    reason: { type: 'string', description: '等待什么，收到信号后检查什么。' },
    wake_on: { type: 'string', enum: ['user', 'file', 'timer'], description: '用户消息、工作区路径变化、外部状态复查。' },
    path: { type: 'string', description: 'file 时指定工作区内相对路径。' },
    after_seconds: { type: 'integer', minimum: 15, maximum: 86400, description: '仅用于 timer 复查间隔。' },
    result_ready: { type: 'boolean', description: '仅在已经交付并应用户要求继续监测时设为 true。' },
  }, ['reason', 'wake_on'], (args, exec) => controller.rest(agent, args, exec))
}

// 0.2 installs Team tools on the lead unconditionally. The preference is
// scoped to that live agent, never to an id that may be reused after unload.
export function createLegacyTeams() {
  const active = new WeakSet()
  function available(agent) {
    try {
      const header = agent?.session?.header
      if (!header || header.delegationDepth > 0 || header.origin === 'subagent') return false
      const teams = agent.ctx.get('agentTeams')
      return !!(teams && typeof teams.isEnabled !== 'function' &&
        teams.tryMembership?.(agent)?.role === 'lead' &&
        agent.ctx.get('tools')?.get?.('spawn_teammate', agent))
    } catch { return false }
  }
  return {
    status(agent) { return available(agent) ? { enabled: active.has(agent) } : undefined },
    set(agent, enabled) {
      if (!available(agent)) throw new Error('当前主会话没有可用的旧版团队工具。')
      if (enabled) active.add(agent)
      else active.delete(agent)
    },
    clear(agent) { active.delete(agent) },
  }
}

export function apply(ctx, legacyTeams = createLegacyTeams()) {
  let active
  ctx.inject(['agents', 'sessionController', 'systemPrompt', 'tools', 'commands', 'webServer', 'connection'], host => {
    const controller = new PersistentController(host, (agent, disposers) => registerTools(controller, agent, disposers))
    active = controller
    host.effect(() => () => {
      if (active === controller) active = undefined
      controller.close()
    }, 'dsh-x: persistent lifecycle')
    const listen = (name, fn) => host.effect(() => host.on(name, fn, { global: true }), 'dsh-x: ' + name)
    listen('agent/inbox/claimed', event => controller.claimed(event))
    listen('agent/inbox/inserted', event => controller.inserted(event))
    listen('agent/turn-stopping', event => controller.stopping(event))
    listen('session/event', (session, event) => controller.event(session, event))
    listen('agent/disposed', ({ agent }) => {
      legacyTeams.clear(agent)
      if (controller.modeFor(agent)) controller.stop(agent.session.id)
    })

    host.systemPrompt.section({
      name: 'dsh-x:persistent-mode', order: 506,
      text: ({ agent }) => controller.guidance(agent),
    })
    host.commands.register({
      name: 'persistent', definitionId: 'dsh-x/persistent-mode',
      description: '切换持续模式，在同一轮中推进工作、接收反馈和等待外部变化',
      input: { hint: '[任务内容 | on | off | status | wake | help]' },
      handler: async ({ agent, rawInput, signal }) => {
        try { return { kind: 'success', text: await controller.command(agent, rawInput, signal) } }
        catch (error) { return { kind: 'error', text: String(error?.message || error || '持续模式操作失败。') } }
      },
    })


    function status(id) {
      return { ok: true, ...controller.status(id), legacyTeam: legacyTeams.status(host.agents.get(id)) }
    }
    async function handler(req, res, peer) {
      try {
        if (!admitted(host, req, peer)) return sendJson(res, 403, { ok: false, error: '请在本机 DSH 界面使用持续模式。' })
        const url = new URL(req.url, 'http://localhost')
        const route = url.pathname.slice(ROUTE.length)
        if (route === '/status' && req.method === 'GET') {
          const sessionId = url.searchParams.get('session') || ''
          if (!sessionId) return sendJson(res, 400, { ok: false, error: '缺少会话编号。' })
          return sendJson(res, 200, status(sessionId))
        }
        if (route === '/action' && req.method === 'POST') {
          const data = await readJson(req)
          const sessionId = typeof data.sessionId === 'string' ? data.sessionId : ''
          if (!sessionId) throw new Error('缺少会话编号。')
          if (data.action === 'enable') {
            if ('durationMs' in data) throw new Error('持续模式已更新，请重新加载窗口。')
            const agent = host.agents.get(sessionId) || (await host.sessionController.resolveAgent(sessionId))?.agent
            controller.enable(agent)
          } else if (data.action === 'ultra-on' || data.action === 'ultra-off') {
            legacyTeams.set(host.agents.get(sessionId), data.action === 'ultra-on')
          } else if (data.action === 'stop') controller.stop(sessionId)
          else if (data.action === 'wake') controller.wake(sessionId)
          else throw new Error('未知操作。')
          return sendJson(res, 200, status(sessionId))
        }
        return sendJson(res, 404, { ok: false, error: '没有这个操作。' })
      } catch (error) {
        return sendJson(res, 400, { ok: false, error: String(error?.message || error || '操作未完成，请重试。').slice(0, 300) })
      }
    }

    host.effect(() => host.webServer.register({ kind: 'prefix', path: ROUTE, handler }), 'dsh-x: persistent status and controls')
  })
  const state=id => active?.status(id).state ?? null
  state.wake=id=>{
    if(!active)throw new Error('持续模式尚未就绪。')
    active.wake(id)
  }
  return state
}
