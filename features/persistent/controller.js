import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const ROUTE = '/plugins/dsh-x/persistent'
const noticeKind = 'dsh-x-persistent'
const concise = (value, max = 180) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : ''
const human = message => ['user', 'retry'].includes(message?.source?.kind)
const queued = agent => !!(agent.inbox?.nextTurn?.length || agent.inbox?.nextStep?.length)

const instructions = [
  '【DSH·X 持续模式】直接在本轮完成用户请求。不要创建或管理独立目标，不设默认截止时间。',
  '简单问题直接回答。多阶段工作先用 persistent_update 记录简短的公开进展和下一步，然后实际调用工具完成、检查、修正。阶段性说明不是最终答复。不要为了保持运行反复调用状态工具。',
  '用户中途提问时先简答，再回到尚未完成的工作。新要求修正当前任务，明确的停止或改向优先。始终遵守用户授权、工具审批和范围，不得擅自扩大工作。',
  '收尾前检查还有哪些能实质改善交付的步骤。完成后在 persistent_update 中标记 complete，再给出有证据的答复。无法前进时说明具体障碍并标记 blocked。不要虚构结果、空转或自行增加监控任务。',
  '确需等待外部变化或用户决定时，用简短可见文字交代当前成果、待检查事项或问题，然后单独调用 persistent_rest。优先使用文件或用户消息唤醒，外部服务才按合理间隔复查。仅在用户要求继续跟踪时可以交付后留守，先给出可用成果并设置 result_ready。条件满足就结束等待。',
].join('\n')

// A mode is attached only to the live agent. It never owns or restarts a DSH goal.
function currentHumanTurn(session) {
  let seen = false
  for (let i = session.seq - 1; i >= 0; i--) {
    const event = session.eventAt(i)
    if (event?.type === 'turn/end') break
    if (event?.type === 'turn/start') return seen ? event.data.turn : null
    if (event?.type === 'user/message' && human(event.data)) seen = true
  }
  return null
}

function inside(root, candidate) {
  const rel = path.relative(root, candidate)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

// Watch the parent of a file so a not-yet-created file and atomic replacements work too.
function watchTarget(agent, name, changed, failed) {
  const cwd = agent.session.header?.cwd
  if (!cwd || !name || path.isAbsolute(name) || name.includes('\0')) throw new Error('请提供工作区内的相对路径。')
  const root = fs.realpathSync(cwd)
  const file = path.resolve(root, name)
  if (!inside(root, file)) throw new Error('只能监视当前工作区内的路径。')
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  const directory = stat?.isDirectory()
  const parent = fs.realpathSync(directory ? file : path.dirname(file))
  if (!inside(root, parent) || (stat && !inside(root, fs.realpathSync(file)))) throw new Error('监视路径指向工作区外。')
  const watcher = fs.watch(parent, { persistent: false, recursive: !!directory }, (_, filename) => {
    if (directory || !filename || String(filename) === path.basename(file)) changed()
  })
  watcher.on('error', failed)
  return () => watcher.close()
}

function notice(text) {
  // Same shape as the host's identified context notices, never a user submission.
  return Object.freeze({
    id: randomUUID(), role: 'user',
    source: Object.freeze({ kind: noticeKind, form: 'notice', summary: '持续模式 · ' + text }),
    content: Object.freeze([Object.freeze({ type: 'text', text: '【持续模式事件】' + text })]),
  })
}

function clearTask(mode) {
  mode.wait?.release('cancel')
  mode.wait = null
  mode.turn = null
  mode.status = ''
  mode.history = []
  mode.ready = false
  mode.stage = 'idle'
  mode.checkpoint = false
  mode.canRecheck = true
}

export class PersistentController {
  constructor(host, register = () => []) {
    this.host = host
    this.register = register
    this.modes = new Map()
    this.closed = false
  }

  modeFor(agent) {
    const m = this.modes.get(agent?.session?.id)
    return m?.agent === agent ? m : undefined
  }

  enable(agent) {
    if (this.closed) throw new Error('持续模式已卸载。')
    const id = agent?.session?.id
    if (!id || this.host.agents.get(id) !== agent || agent.session.header?.delegationDepth > 0)
      throw new Error('请先打开主会话。')
    if (this.modeFor(agent)) return
    if (typeof agent.inject !== 'function' || !agent.inbox) throw new Error('当前 DSH 不支持同轮接续。')
    this.stop(id)
    const mode = { agent, disposers: [] }
    clearTask(mode)
    const turn = agent.status === 'running' ? currentHumanTurn(agent.session) : null
    if (turn != null) { mode.turn = turn; mode.stage = 'working' }
    this.modes.set(id, mode)
    try { this.register(agent, mode.disposers) }
    catch (error) { this.stop(id); throw error }
  }

  stop(id) {
    const mode = this.modes.get(id)
    if (!mode) return
    this.modes.delete(id)
    clearTask(mode)
    for (const dispose of mode.disposers.reverse()) {
      try { dispose() } catch (e) { this.host.logger?.warn?.(String(e)) }
    }
  }

  close() {
    this.closed = true
    for (const id of this.modes.keys()) this.stop(id)
  }

  status(id) {
    const m = this.modes.get(id)
    if (!m) return { state: null }
    return { state: {
      enabled: true, phase: m.wait ? 'resting' : m.stage,
      status: m.status, history: [...m.history], resultReady: m.ready,
      waitingFor: m.wait?.kind ?? null,
    } }
  }

  guidance(agent) {
    return this.modeFor(agent)?.turn != null ? instructions : ''
  }

  // Claims precede tool capture and prompt assembly, even on the first step.
  claimed({ agent, message, turn }) {
    const m = this.modeFor(agent)
    if (!m) return
    if (m.wait && m.turn === turn) {
      m.wait.release('input')
      m.wait = null
      m.stage = 'working'
      m.status = ''
    }
    if (!human(message)) return
    if (m.turn !== turn) clearTask(m)
    m.turn = turn
    m.stage = 'working'
    m.canRecheck = true
    if (!m.checkpoint) m.status = ''
  }

  inserted({ agent }) {
    // A steer belongs to this step. A queued submission belongs to the next turn.
    // Release the wait and let DSH consume either exactly once in its original lane.
    this.modeFor(agent)?.wait?.release('input')
  }

  event(session, event) {
    const m = this.modes.get(session?.id)
    if (!m || m.agent.session !== session || m.turn == null) return
    if (event.type === 'tool/call') {
      const name = event.data?.name ?? event.data?.toolName
      if (name && !name.startsWith('persistent_')) m.canRecheck = true
    }
    if (event.type !== 'turn/end' || event.data.turn !== m.turn) return
    const reason = event.data.reason?.kind
    if (reason !== 'completed') { this.stop(session.id); return }
    // Keep the user's mode selection, never queue work after a terminal event.
    clearTask(m)
  }

  running(agent) {
    const m = this.modeFor(agent)
    if (!m || m.turn == null || this.closed) throw new Error('当前轮次未开启持续模式。')
    if (m.wait) throw new Error('已在等待，请勿重复操作。')
    return m
  }

  update(agent, args) {
    const m = this.running(agent)
    const phase = args.phase
    const summary = concise(args.summary)
    if (!['working', 'complete', 'blocked'].includes(phase) || !summary) throw new Error('请给出有效阶段与简要进展。')
    const next = concise(args.next)
    if (phase === 'working' && !next) throw new Error('推进中请给出明确的下一步。')
    if (m.history.at(-1) !== summary) m.history = [...m.history.slice(-4), summary]
    m.stage = phase
    m.status = phase === 'working' ? next : summary
    m.checkpoint = phase === 'working'
    return phase === 'working' ? '进展已记录。请直接执行下一步。' : '已记录，请向用户报告结果或阻塞原因。'
  }

  rest(agent, args, exec) {
    const m = this.running(agent)
    const reason = concise(args.reason)
    if (!reason || !['user', 'timer', 'file'].includes(args.wake_on)) throw new Error('请说明等待事项和唤醒条件。')
    if (!exec?.concludeTurn || exec.parent) throw new Error('请在主会话单独调用等待工具。')
    if (exec.signal?.aborted || queued(agent)) return '已有新输入，请先处理，无需等待。'
    const wait = { kind: args.wake_on }
    let resolve, cleanup, released = false
    wait.pending = new Promise(done => { resolve = done })
    wait.release = cause => {
      if (released) return
      released = true
      try { cleanup?.() } finally { resolve(cause) }
    }
    if (wait.kind === 'timer') {
      const seconds = args.after_seconds
      if (!Number.isSafeInteger(seconds) || seconds < 15 || seconds > 86400)
        throw new Error('定时复查间隔需为 15 至 86400 秒的整数。')
      const handle = setTimeout(() => wait.release('timer'), seconds * 1000)
      handle.unref?.()
      cleanup = () => clearTimeout(handle)
    } else if (wait.kind === 'file') {
      cleanup = watchTarget(agent, args.path, () => wait.release('file'), () => wait.release('watch-error'))
    }
    try { exec.concludeTurn() } catch (e) { wait.release('cancel'); throw e }
    m.wait = wait
    m.status = reason
    m.stage = 'working'
    m.checkpoint = false
    m.ready ||= args.result_ready === true
    return '等待已登记，由宿主在本轮接收新输入或唤醒信号。'
  }

  wake(id) {
    const wait = this.modes.get(id)?.wait
    if (!wait) throw new Error('当前没有正在等待的任务。')
    wait.release('manual')
  }

  async stopping({ agent, turn, signal }) {
    const m = this.modeFor(agent)
    if (!m || m.turn !== turn || this.closed || signal.aborted) return
    const wait = m.wait
    let text
    if (wait) {
      // Keep only this turn open. No sleeping tool, polling model, or follow-up prompt.
      const abort = () => wait.release('cancel')
      signal.addEventListener('abort', abort, { once: true })
      if (queued(agent)) wait.release('input')
      let cause
      try { cause = await wait.pending }
      finally { signal.removeEventListener('abort', abort) }
      if (m.wait !== wait || this.modeFor(agent) !== m || m.turn !== turn) return
      m.wait = null
      m.status = ''
      if (cause === 'cancel' || cause === 'input') return
      text = {
        file: '监视的工作区路径发生变化，请检查实际结果。',
        timer: '已到复查时机，请核对外部状态。',
        manual: '用户点击了唤醒，请复查当前进展。',
        'watch-error': '文件监视中断，请报告问题或选择其他可用方式。',
      }[cause]
    } else if (m.checkpoint && m.canRecheck && m.stage === 'working') {
      // Consume an explicit unfinished checkpoint once. No repeated nudges on plain text.
      m.checkpoint = false
      m.canRecheck = false
      text = '上一步标记的工作仍未收尾。核对已完成的操作，若仍可推进则执行下一步，已完成或受阻请如实交代。'
    }
    if (!text || signal.aborted || queued(agent) || this.host.agents.get(agent.session.id) !== agent) return
    agent.inject(notice(text))
  }

  async command(agent, rawInput, signal) {
    const id = agent.session.id
    const text = String(rawInput ?? '').trim()
    const mode = this.modeFor(agent)
    if (/^(?:help|帮助|\?)$/i.test(text))
      return '/persistent 切换持续模式，后接任务可直接开始。status 查看状态，wake 唤醒，off 关闭。'
    if (/^(?:status|状态)$/i.test(text)) {
      if (!mode) return '持续模式已关闭。'
      return '∞ 持续模式 · ' + (mode.wait ? '休息中' : mode.turn == null ? '已开启' : '进行中') + (mode.status ? ' · ' + mode.status : '')
    }
    if (/^(?:wake|唤醒)$/i.test(text)) { this.wake(id); return '正在唤醒。' }
    if (/^(?:stop|off|关闭|停止)$/i.test(text) || (!text && mode)) {
      this.stop(id)
      return '持续模式已关闭。要中断正在执行的操作，请使用 DSH 的停止按钮。'
    }
    if (/^(?:pause|resume|extend|暂停|恢复|加时)(?:\s|$)/i.test(text) || /^\d+(?:\.\d+)?(?:h|m|s|小时|分钟|秒)(?:\s|$)/i.test(text))
      throw new Error('持续模式无需设置时长。请直接输入 /persistent 任务内容。')
    signal?.throwIfAborted()
    this.enable(agent)
    if (!text || /^(?:on|开启)$/i.test(text)) return '∞ 持续模式已开启，直接发送任务即可。'
    try {
      await this.host.sessionController.prompt({
        sessionId: id, requestId: randomUUID(), mode: agent.status === 'running' ? 'steer' : 'queue',
        content: [{ type: 'text', text }],
      }, signal || new AbortController().signal)
    } catch (error) { if (!mode && this.modeFor(agent)?.turn == null) this.stop(id); throw error }
    return '∞ 已提交到当前会话。'
  }
}

