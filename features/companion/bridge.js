import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { LOGIN_ORIGIN, officialOrigin, inboundText } from './ilink.js'
import { chunks, editPreferences, getAgent, nextReply } from './session.js'
import { clearTransport } from './store.js'
import { scheduleCommand } from './schedule.js'
import { phoneQuestion, phoneAnswer } from './questions.js'

const HELP = '发消息即可继续这段 DSH 对话。\n/目标 加上要持续推进的事\n/状态、/暂停、/继续\n/提醒 每天 09:00 汇总待办、/提醒列表、/取消提醒 编号\n/记住 一条偏好、/记忆、/忘记 编号\n需要操作许可时，按消息中的一次性编号确认。'
const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const wait = (ms, signal) => delay(ms, undefined, {signal})
const expired = new Set(['expired','verify_code_blocked','binded_redirect'])

function command(text) {
  const found = /^\/(帮助|状态|目标|暂停|继续|记忆|记住|忘记|同意|拒绝|回答|提醒列表|取消提醒|提醒|电脑|停止电脑|help|goal|status)(?:\s+([\s\S]*))?$/iu.exec(text)
  return found && {name:({help:'帮助',status:'状态',goal:'目标'})[found[1].toLowerCase()] ?? found[1], arg:(found[2] ?? '').trim()}
}

export class Companion {
  constructor(ctx, store, api, work, computer) {
    this.ctx = ctx
    this.store = store
    this.api = api
    this.statusNotes=new Map()
    this.unsubscribe=work?.subscribe((id,lane,step)=>this.workChanged(id,lane,step))
    this.computer = computer ?? {state:()=>({available:false,phase:'off'}),stop(){},statusText:()=>'该实例没有连接电脑。'}
    this.decisions = new Map()
    this.questions = new Map()
    this.health = 'idle'
    this.login = null
    this.worker = null
    this.flushing = null
    this.closed = false
  }

  publicState() {
    const s = this.store.value
    const flow = this.login
    return {sessionId:s.sessionId, name:s.name, preferences:s.preferences, linked:!!s.account, contacted:!!s.context,
      goals:!!this.ctx.get('goals'), scheduledTasks:!!this.ctx.get('schedule'), computer:this.computer.state(),
      health:this.health, login:flow ? {stage:flow.stage, image:['waiting','scanned','pin'].includes(flow.stage) ? flow.image : undefined} : null}
  }

  async select(id, name) {
    const agent = await getAgent(this.ctx.sessionController, id)
    await this.store.change(s => {
      if (s.sessionId === id) return
      if (s.account || this.login || s.qq || s.onebot || s.frontend) throw new Error('请先在 Dog 断开已连接的渠道，再更换助理会话。')
      clearTransport(s)
        delete s.dogAdmin
      s.sessionId = id
      s.name = (name || agent.session.header.title || '个人助理').slice(0,120)
      s.preferences = []
    })
    if(this.computer.grant && this.computer.grant.sessionId!==id) this.computer.stop()
  }

  async startLogin(makeImage) {
    if (this.closed || !this.store.value.sessionId) throw new Error('请先选择助理对话。')
    if (this.store.value.account) throw new Error('微信已经绑定。')
    this.stopLogin()
    const flow = {abort:new AbortController(),stage:'loading',image:null,pin:'',origin:LOGIN_ORIGIN,sessionId:this.store.value.sessionId}
    this.login = flow
    try {
      const reply = await this.api.newCode(flow.abort.signal)
      if (!reply.qrcode || !reply.qrcode_img_content) throw new Error('微信暂未提供二维码，请重试。')
      const image = await makeImage(reply.qrcode_img_content)
      if (this.login !== flow) return
      Object.assign(flow, {qr:reply.qrcode,image,stage:'waiting'})
      void this.pollLogin(flow).catch(() => { if (this.login === flow) flow.stage = 'error' })
    } catch (err) {
      if (this.login === flow) flow.stage = 'error'
      throw err
    }
  }

  stopLogin() { this.login?.abort.abort(); this.login = null }

  async pollLogin(flow) {
    const {signal} = flow.abort
    const deadline = Date.now()+8*60000
    while (!signal.aborted && Date.now()<deadline) {
      if (flow.stage === 'pin' && !flow.pin) { await wait(350,signal); continue }
      const pin = flow.pin
      flow.pin = ''
      let data
      try { data = await this.api.codeStatus(flow.origin,flow.qr,pin,signal) }
      catch { await wait(2000,signal); continue }
      if (this.login !== flow || signal.aborted) return
      const status = String(data.status || 'wait')
      if (status === 'confirmed') {
        if (!data.bot_token || !data.ilink_user_id || !data.ilink_bot_id) throw new Error('微信未返回本人绑定信息')
        const account = {token:data.bot_token, owner:data.ilink_user_id, bot:data.ilink_bot_id,
          base:officialOrigin(data.baseurl || LOGIN_ORIGIN), epoch:randomUUID()}
        await this.store.change(s => {
          if (this.login !== flow || s.sessionId !== flow.sessionId || s.account) throw new Error('绑定状态已变化')
          clearTransport(s); s.account = account
        })
        if (this.login === flow) { this.stopLogin(); this.start() }
        return
      }
      if (expired.has(status)) { flow.stage = 'expired'; flow.image = null; return }
      if (status === 'scaned_but_redirect' && data.redirect_host) flow.origin = officialOrigin('https://' + data.redirect_host)
      flow.stage = status.includes('need_verifycode') ? 'pin' : status === 'scaned' ? 'scanned' : 'waiting'
      await wait(550,signal)
    }
    if (this.login === flow) { flow.stage = 'expired'; flow.image = null }
  }

  setPin(pin) {
    if (this.login?.stage !== 'pin' || !/^\d{4,8}$/.test(pin)) throw new Error('请填写手机上显示的数字验证码。')
    this.login.pin = pin
  }

  async disconnect() {
    this.computer.stop()
    this.stopLogin()
    this.stopWorker()
    await this.store.change(clearTransport)
    this.health = 'idle'
  }

  stopWorker() {
    for(const note of this.statusNotes.values())clearTimeout(note.timer)
    this.statusNotes.clear()
    this.worker?.abort()
    this.worker = null
    this.flushing = null
    for (const row of this.decisions.values()) row.finish('unavailable')
    this.decisions.clear()
    for (const row of this.questions.values()) row.abort()
    this.questions.clear()
  }
  close() { this.closed = true; this.unsubscribe?.();this.computer.stop(); this.stopLogin(); this.stopWorker() }

  start() {
    const account = this.store.value.account
    if (this.closed || !account || this.worker) return
    const worker = new AbortController()
    this.worker = worker
    this.health = 'connecting'
    void this.poll(account,worker.signal).catch(() => {})
    void this.flush()
  }

  async edit(epoch, fn) {
    await this.store.change(s => { if (s.account?.epoch === epoch) fn(s) })
  }

  workChanged(session,lane,step){
    const s=this.store.value,worker=this.worker
    if(!worker||this.closed||s.sessionId!==session||!s.context||!s.account||!['session','phone:'+s.account.epoch].includes(lane))return
    const old=this.statusNotes.get(lane),turn=step.turn??step.id
    if(['done','error','stopped'].includes(step.phase)){
      clearTimeout(old?.timer);this.statusNotes.delete(lane)
      if(lane!=='session')void this.flush()
      return
    }
    if(old?.turn!==turn)clearTimeout(old?.timer)
    const note=old?.turn===turn?old:{turn,count:0,last:'',timer:null}
    note.text=step.text
    this.statusNotes.set(lane,note)
    if(note.timer||note.count>=3||note.last===note.text)return
    const send=async()=>{
      note.timer=null
      if(this.worker!==worker||worker.signal.aborted||this.statusNotes.get(lane)!==note||this.store.value.account?.epoch!==s.account.epoch||note.last===note.text)return
      note.last=note.text;note.count++
      try{await this.api.send(s.account,s.account.owner,this.store.value.context,'工作进度：'+note.last,hash(s.account.epoch,lane,turn,'progress',note.count),worker.signal)}catch{}
    }
    note.timer=setTimeout(()=>void send(),note.count?20000:8000);note.timer.unref?.()
  }

  async poll(account, signal) {
    let retry = 1000
    let attached
    while (!signal.aborted && this.store.value.account?.epoch === account.epoch) {
      try {
        // Resolve the native writer before polling so another host that cannot
        // own this session cannot consume its WeChat updates.
        attached ??= await getAgent(this.ctx.sessionController,this.store.value.sessionId)
        const data = await this.api.updates(account,this.store.value.cursor,signal)
        signal.throwIfAborted()
        for (const row of data.msgs ?? []) {
          const item = inboundText(row,account)
          if (item) await this.accept(account,item,signal)
        }
        if (typeof data.get_updates_buf === 'string' && data.get_updates_buf !== this.store.value.cursor) {
          await this.edit(account.epoch,s => {s.cursor = data.get_updates_buf})
        }
        if (this.health !== 'delivery-delayed') this.health = 'online'
        retry = 1000
        void this.flush()
        await wait(350,signal)
      } catch (err) {
        if (signal.aborted) return
        this.health = err.code === -14 ? 'login-expired' : 'reconnecting'
        await wait(retry,signal)
        retry = Math.min(retry*2,30000)
      }
    }
  }

  async accept(account, item, signal) {
    const {epoch} = account
    const s = this.store.value
    if (s.account?.epoch !== epoch || s.seen.includes(item.id)) return
    const cmd = command(item.text)
    if(cmd?.name==='停止电脑') this.computer.stop()
    const agent = await getAgent(this.ctx.sessionController,s.sessionId)
    signal.throwIfAborted()
    if (s.context !== item.context) await this.edit(epoch,state => {
      if (!state.context) state.nextSeq = agent.session.seq
      state.context = item.context
    })
    if (cmd && cmd.name!=='停止电脑' && this.store.value.replies.length>=64) {
      await this.flush()
      if (this.store.value.replies.length>=64) throw new Error('微信回执等待投递。')
    }
    const msgId = hash(epoch,item.id)
    let response = ''
    if (!item.text) response = '当前可接收文字或微信已经转成文字的语音，暂不支持文件。'
    else if (!cmd) {
      const requestId=item.mixed?'dog:wx:mixed_'+msgId:msgId
      await this.ctx.sessionController.prompt({sessionId:s.sessionId, requestId, mode:'queue',
        content:[{type:'text',text:item.text}], clientTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone},signal)
    } else if (['记忆','记住','忘记'].includes(cmd.name)) {
      // Apply the edit and mark this message acknowledged in one durable change below.
    } else if (cmd.name === '帮助') response = HELP+(this.computer.state().available?'\n/电脑 查看整机操作状态，/停止电脑 随时撤销。':'')
    else if (cmd.name === '停止电脑') response = '已停止电脑操作。'
    else if (cmd.name === '电脑') response=this.computer.statusText()
    else if (cmd.name === '同意' || cmd.name === '拒绝') {
      const ask = this.decisions.get(cmd.arg.toLowerCase())
      if (ask?.epoch === epoch && ask.finish(cmd.name === '同意' ? 'allowed-once' : 'rejected')) response = '已处理这一次请求。'
      else response = '该编号已失效，请查看最新审批。'
    } else if (cmd.name === '回答') {
      const match=/^([a-f0-9]{8})\s+([\s\S]+)$/i.exec(cmd.arg)
      const ask=match && this.questions.get(match[1].toLowerCase())
      response=ask?.epoch===epoch ? ask.answer(match[2]) : '这道题已关闭，请查看最新问题。'
    } else if (['提醒','提醒列表','取消提醒'].includes(cmd.name)) {
      if (s.inFlight === msgId) response = '上次任务操作在宿主退出前已开始。请用 /提醒列表 核对。'
      else {
        await this.edit(epoch,state => {state.inFlight = msgId})
        signal.throwIfAborted()
        response = await scheduleCommand(this.ctx.get('schedule'),s.sessionId,cmd.name,cmd.arg,signal)
      }
    } else {
      const line = cmd.name === '目标' ? '/goal'+(cmd.arg?' '+cmd.arg:'') :
        cmd.name === '暂停' ? '/goal pause' : cmd.name === '继续' ? '/goal resume' : '/goal'
      if (!this.ctx.get('commands')?.find(agent,'goal')) response = '当前 DSH 会话未启用长期目标。'
      else if (s.inFlight === msgId) response = '上次操作在宿主退出前已开始。用 /状态 核对结果，再决定是否重试。'
      else {
        await this.edit(epoch,state => {state.inFlight = msgId})
        signal.throwIfAborted()
        const run = await this.ctx.get('commands').execute(agent,line,[],signal)
        response = run?.result?.text || 'DSH 已处理目标命令。'
      }
    }
    signal.throwIfAborted()
    await this.edit(epoch,state => {
      if (state.seen.includes(item.id)) return
      if (cmd && ['记忆','记住','忘记'].includes(cmd.name)) response = editPreferences(state.preferences,cmd.name,cmd.arg)
      if (response && cmd?.name==='停止电脑') {
        if(!state.replies.some(row=>row.computerStopped)) state.replies.push({id:msgId,text:response,computerStopped:true})
      } else if (response) state.replies.push({id:msgId,text:response})
      state.seen = [...state.seen.slice(-255),item.id]
      state.inFlight = null
    })
    void this.flush()
  }

  flush() {
    const worker = this.worker
    if (!worker || !this.store.value.context || this.closed) return Promise.resolve()
    if (this.flushing) { this.flushAgain = true; return this.flushing }
    this.flushing = (async () => {
      do {
        this.flushAgain = false
        await this.deliver(worker.signal)
      } while (this.flushAgain && this.worker === worker)
    })().catch(() => {
      if (this.worker === worker) this.health = 'delivery-delayed'
    }).finally(() => {
      if (this.worker !== worker) return
      this.flushing = null
    })
    return this.flushing
  }

  async deliver(signal) {
    const {account,sessionId} = this.store.value
    if (!account) return
    const agent = await getAgent(this.ctx.sessionController, sessionId)
    while (!signal.aborted && this.store.value.account?.epoch === account.epoch) {
      const s = this.store.value
      const note = s.replies[0]
      if (note) {
        const parts = chunks(note.text)
        const part = note.part ?? 0
        await this.api.send(account,account.owner,s.context,parts[part],hash(note.id,part),signal)
        await this.edit(account.epoch,state => {
          if (state.replies[0]?.id !== note.id) return
          if (part+1 < parts.length) state.replies[0].part = part+1
          else state.replies.shift()
        })
        continue
      }
      const row = nextReply(agent.session,s.nextSeq)
      if (!row) break
      const parts = chunks(row.text)
      if (s.part < parts.length) await this.api.send(account,account.owner,s.context,parts[s.part],hash(account.epoch,sessionId,row.end,s.part),signal)
      await this.edit(account.epoch,state => {
        if (state.nextSeq !== s.nextSeq || state.part !== s.part) return
        if (state.part+1 < parts.length) state.part++
        else {state.nextSeq=row.end; state.part=0}
      })
    }
    if (!signal.aborted) this.health = 'online'
  }

  async approval(req, next) {
    const s = this.store.value
    if (!s.account || !s.context || !this.worker || req.agent?.session?.id !== s.sessionId) return next()
    const code = randomBytes(4).toString('hex')
    let resolvePhone
    const phone = new Promise(resolve => {resolvePhone=resolve})
    const finish = outcome => {
      if (!this.decisions.delete(code)) return false
      resolvePhone(outcome)
      return true
    }
    this.decisions.set(code, {epoch:s.account.epoch,finish})
    const text = 'DSH 请求一次操作许可：'+String(req.toolName).slice(0,100)+'\n'+String(req.reason || '').slice(0,800)+
      '\n/同意 '+code+' 或 /拒绝 '+code
    const timeout = setTimeout(()=>finish('unavailable'), 10*60000)
    timeout.unref?.()
    const abort = () => finish('cancelled')
    req.signal?.addEventListener('abort',abort,{once:true})
    if (req.signal?.aborted) abort()
    void this.api.send(s.account,s.account.owner,s.context,text,hash(s.account.epoch,code),this.worker.signal).catch(()=>finish('unavailable'))
    try {
      const desktop = Promise.resolve().then(next)
      const first = await Promise.race([phone,desktop])
      // An unavailable answerer cannot overrule an explicit decision on the other surface.
      if (first !== 'unavailable') return first
      return this.decisions.has(code) ? await phone : await desktop
    } finally {
      finish('unavailable')
      clearTimeout(timeout)
      req.signal?.removeEventListener('abort',abort)
    }
  }

  async ask(req, next) {
    const s=this.store.value
    if (!s.account || !s.context || !this.worker || req.agent?.session?.id!==s.sessionId) return next()
    const rows=phoneQuestion(req.questions)
    const signal=this.worker.signal
    const key=randomBytes(4).toString('hex')
    const send=(text,i)=>this.api.send(s.account,s.account.owner,this.store.value.context,text,hash(s.account.epoch,key,i),signal)
    if (!rows) {
      void send('个人助理有一项需要查看完整内容的决定，请打开 DSH 的这段对话处理。',0).catch(()=>{})
      return next()
    }
    const answers=[]
    let done,fail
    const phone=new Promise((resolve,reject)=>{done=resolve;fail=reject})
    let currentCode=key
    const askOne=i=>send(rows[i]+'\n\n回复 /回答 '+currentCode+' 加选项编号或文字。多选用逗号分隔。',i)
    const abort=()=>fail(new Error('手机问答已关闭。'))
    const pending={epoch:s.account.epoch,abort,answer:raw=>{
      if(this.questions.get(currentCode)?.epoch!==s.account.epoch || answers.length>=rows.length) return '这道题已关闭。'
      const answer=phoneAnswer(req.questions[answers.length],raw)
      if(!answer) return '请按选项编号或文字重新回答。'
      answers.push(answer)
      this.questions.delete(currentCode)
      if(answers.length===rows.length) {done({answers});return '已提交回答。'}
      currentCode=randomBytes(4).toString('hex')
      this.questions.set(currentCode,pending)
      void askOne(answers.length).catch(abort)
      return '已记录，下一题会接着发来。'
    }}
    this.questions.set(currentCode,pending)
    const timeout=setTimeout(abort,10*60000)
    timeout.unref?.()
    req.signal?.addEventListener('abort',abort,{once:true})
    if(req.signal?.aborted) abort()
    else void askOne(0).catch(abort)
    try { return await Promise.any([phone,Promise.resolve().then(next)]) }
    catch(e){throw e.errors?.at(-1) ?? e}
    finally {this.questions.delete(currentCode);clearTimeout(timeout);req.signal?.removeEventListener('abort',abort)}
  }
}
