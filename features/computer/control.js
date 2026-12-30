import { randomBytes } from 'node:crypto'
import { getAgent } from '../companion/session.js'
import { WindowsDesktop } from './windows.js'

const APPS = Object.freeze({notepad:'记事本',calculator:'计算器',explorer:'文件资源管理器',edge:'Microsoft Edge',word:'Word',excel:'Excel',powerpoint:'PowerPoint',paint:'画图'})
const KEYS = ['Enter','Tab','Escape','Up','Down','Left','Right','PageUp','PageDown','Ctrl+F','Ctrl+S']
const ACTIONS = ['windows','inspect','open_app','activate','click','set_text','key','scroll','screenshot','point']
const label = (s, max=100) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,max)
const id = prefix => prefix + randomBytes(6).toString('hex')
const desc = (description, extra={}) => ({type:'string',description,...extra})
const imageFields = {attachmentId:{type:'string'},mediaType:{type:'string'},bytes:{type:'integer'},width:{type:'integer'},height:{type:'integer'}}

function definition(controller) {
  return {
    name:'desktop_control',
    description:'Operate the user’s Windows desktop across applications. Start with windows. Inspect a window for control IDs, text and actions. Select click/set_text/key/scroll by control ID. Open or activate apps. In a vision model, screenshot then point using pixel coordinates from that image. Observe the result before reporting success. The user confirms each operation that changes the desktop.',
    parameters:{type:'object',required:['action'],additionalProperties:false,properties:{
      action:desc('Desktop operation',{enum:ACTIONS}),window:desc('Window ID returned by windows'),
      control:desc('Control ID from the latest inspect of this window'),text:desc('Literal text to fill in, up to 400 characters'),
      direction:desc('Scroll direction',{enum:['up','down']}),app:desc('Application to open',{enum:Object.keys(APPS)}),key:desc('Single navigation or editing key in the chosen control',{enum:KEYS}),
      offset:{type:'integer',description:'Next offset supplied by inspect for another page of controls'},
      frame:desc('Frame ID from a screenshot'),x:{type:'integer',description:'Horizontal pixel in that image'},
      y:{type:'integer',description:'Vertical pixel in that image'},
    }},
    output:{schema:{type:'object',required:['text'],additionalProperties:false,properties:{
      text:{type:'string'},image:{type:'object',properties:imageFields,required:Object.keys(imageFields),additionalProperties:false},
    }},render:(_args,out)=>out.image ? [{type:'text',text:out.text},{type:'image',attachment:out.image}] : [{type:'text',text:out.text}]},
    timeoutMs:630000,
    execute:(args,exec)=>controller.execute(args,exec),
  }
}

export class ComputerControl {
  constructor(host,store,native=new WindowsDesktop()) {
    this.host=host
    this.store=store
    this.native=native
    this.grant=null
    this.notice=''
  }

  state() {
    return {available:!!(this.native.available && this.host.get('tools') && this.host.get('approval')),
      phase:this.grant?.phase ?? 'off',notice:this.notice}
  }

  statusText() {
    const pc=this.state()
    if(!pc.available) return '当前 DSH 宿主不支持电脑操作。'
    if(pc.phase==='pending') return '等待本机控制面板确认。'
    if(pc.phase==='active') return '整机操作已开启。直接交代任务即可，可以从控制面板或微信停止。'
    return '电脑操作已关闭。请在本机「插件 → 个人助理 · 微信」开启。'
  }

  async begin() {
    if(this.grant) return
    if(!this.state().available) throw new Error('电脑操作需要 Windows 桌面和 DSH 审批服务。')
    const sessionId=this.store.value.sessionId
    if(!sessionId) throw new Error('请先选择个人助理会话。')
    const grant={sessionId,phase:'pending',abort:new AbortController(),windows:new Map(),controls:new Map(),frames:new Map()}
    this.grant=grant
    this.notice=''
    try {
      const agent=await getAgent(this.host.sessionController,sessionId)
      this.check(grant)
      grant.agent=agent
      grant.disposeListener=agent.ctx.effect?.(()=>()=>{if(this.grant===grant) this.stop('助理会话已关闭。')},'dsh-x: revoke desktop grant when its agent closes')
      grant.panel=this.native.panel({
        allow:()=>{
          if(this.grant!==grant || grant.phase!=='pending') return
          try {
            this.check(grant)
            grant.unregister=agent.ctx.get('tools').register(definition(this))
            grant.phase='active'
          } catch { this.stop('个人助理的电脑工具未能加载。') }
        },
        close:(failed)=>{if(this.grant===grant) this.stop(failed?'本机控制面板已退出。':'')},
      })
    } catch(error) { if(this.grant===grant) this.stop(); throw error }
  }

  stop(notice='') {
    const grant=this.grant
    this.grant=null
    this.notice=notice
    if(!grant) return
    grant.abort.abort()
    try { grant.unregister?.() } finally {
      try { grant.disposeListener?.() } finally { grant.panel?.close() }
    }
  }

  check(grant) {
    if(!grant || this.grant!==grant || grant.abort.signal.aborted || this.store.value.sessionId!==grant.sessionId)
      throw new Error('电脑操作已停止。请在本机 DSH 重新开启。')
  }

  async execute(args,exec) {
    const g=this.grant
    this.check(g)
    if(g.phase!=='active' || !exec.agent || exec.agent!==g.agent || exec.agent.session.id!==g.sessionId)
      throw new Error('这段对话没有电脑操作权限。')
    if(!args || !ACTIONS.includes(args.action)) throw new Error('未知电脑操作。')
    if(g.busy) throw new Error('上一项电脑操作仍在进行。请逐项执行。')
    const signal=exec.signal ? AbortSignal.any([g.abort.signal,exec.signal]) : g.abort.signal
    signal.throwIfAborted()
    g.busy=true
    try {
      const result=await this.dispatch(g,args,exec,signal)
      this.check(g)
      signal.throwIfAborted()
      return result
    } finally {g.busy=false}
  }

  async confirm(g,exec,signal,reason) {
    const approval=this.host.get('approval')
    const decision=await approval?.request({agent:exec.agent,callId:exec.callId,toolName:'desktop_control',reason,signal})
    this.check(g)
    signal.throwIfAborted()
    if(decision!=='allowed-once') throw new Error('本次操作未获确认。')
  }

  async dispatch(g,a,exec,signal) {
    const op=a.action
    if(op==='windows') {
      const data=await this.native.run({op},signal)
      g.windows.clear();g.controls.clear();g.frames.clear()
      const rows=data.windows.map(w=>{
        const ref=id('w');g.windows.set(ref,w)
        return ref+'  '+label(w.app)+'  '+label(w.title)
      })
      return {text:rows.join('\n') || '当前没有可访问的应用窗口。可用 open_app 打开应用。'}
    }
    if(op==='open_app') {
      if(!Object.hasOwn(APPS,a.app)) throw new Error('请选择支持启动的应用。')
      await this.confirm(g,exec,signal,'打开应用 '+APPS[a.app])
      await this.native.run({op,app:a.app},signal)
      return {text:'已请求打开 '+APPS[a.app]+'。用 windows 查看新窗口。'}
    }
    const w=g.windows.get(a.window)
    if(!w) throw new Error('窗口编号已失效。请重新调用 windows。')
    const name=label(w.app)+'「'+label(w.title)+'」'
    if(op==='inspect') {
      const offset=a.offset ?? 0
      if(!Number.isInteger(offset) || offset<0 || offset>1200) throw new Error('窗口分页位置无效。')
      const {items,more,next}=await this.native.run({op,window:w,offset},signal)
      const refs=new Map()
      g.controls.set(a.window,refs)
      const rows=items.map(item=>{
        const ref=id('c')
        refs.set(ref,item)
        return [ref,label(item.type),label(item.name),'['+item.actions.join(',')+']',label(item.value,190)].filter(Boolean).join(' ')
      })
      return {text:[name,...rows,more?'下一页 offset='+next:''].filter(Boolean).join('\n')}
    }
    if(op==='screenshot') return this.capture(g,w,a.window,name,exec,signal)
    let request={op,window:w}, reason
    if(op==='activate') reason='切换到 '+name
    else if(op==='point') {
      const f=g.frames.get(a.window)
      if(!f || f.id!==a.frame || Date.now()-f.time>300000 || !Number.isInteger(a.x) || !Number.isInteger(a.y) ||
          a.x<0 || a.y<0 || a.x>=f.width || a.y>=f.height) throw new Error('请用本窗口最近一张截图的编号和像素坐标。')
      request={...request,geometry:f.geometry,width:f.width,height:f.height,x:a.x,y:a.y}
      const target=await this.native.run({...request,op:'point_target'},signal)
      request.target=target
      reason='在 '+name+' 点击 '+label(target.name)+' '+label(target.type)+'，截图位置 ('+a.x+', '+a.y+')'
    } else {
      const c=g.controls.get(a.window)?.get(a.control)
      if(!c || !c.actions.includes(op)) throw new Error('控件已变化或不支持此操作。请重新 inspect。')
      request.control={rid:c.rid,type:c.type,auto:c.auto,name:c.name}
      const target=name+' 中的 '+label(c.name || c.type)
      if(op==='set_text') {
        if(typeof a.text!=='string'||a.text.length>400||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(a.text)) throw new Error('请提供最多 400 字的普通文本。')
        request.text=a.text;request.expected=c.value
        reason='填写 '+target+'，内容为 '+JSON.stringify(a.text).replace(/[\u202a-\u202e\u2066-\u2069]/g,'�')
      } else if(op==='key') {
        if(!KEYS.includes(a.key)) throw new Error('请选择支持的快捷键。')
        request.key=a.key;request.expected=c.value
        reason='在 '+target+' 按 '+a.key+(c.value?'，当前内容 '+label(c.value,150):'')
      } else if(op==='click') reason='点击 '+target
      else {
        if(!['up','down'].includes(a.direction)) throw new Error('请选择滚动方向。')
        request.direction=a.direction
        reason=(a.direction==='up'?'向上':'向下')+'滚动 '+target
      }
    }
    await this.confirm(g,exec,signal,reason)
    g.controls.delete(a.window);g.frames.delete(a.window)
    await this.native.run(request,signal)
    return {text:'已执行。用 inspect 或 screenshot 检查 '+name+' 的结果。'}
  }

  async capture(g,w,window,name,exec,signal) {
    const route=exec.agent.session.requestHeader?.()?.config
    const provider=route?.provider ?? exec.agent.options?.provider
    const model=route?.model ?? exec.agent.options?.model
    const llm=this.host.get('llm'),attachments=this.host.get('attachments')
    const info=provider && model && llm ? await llm.resolveModelInfo(provider,model,signal) : null
    if(!info?.inputModalities?.includes('image') || !attachments?.imageLimits?.mediaTypes?.includes('image/jpeg'))
      throw new Error('当前模型或宿主未启用图片输入。请用 inspect 读取窗口文字和控件。')
    await this.confirm(g,exec,signal,'截取 '+name+' 的窗口画面，保存到本次 DSH 会话并交给当前模型。')
    const shot=await this.native.run({op:'screenshot',window:w},signal)
    this.check(g);signal.throwIfAborted()
    const ref=await attachments.saveImage({data:Buffer.from(shot.jpeg,'base64'),mediaType:'image/jpeg',name:'window.jpg'})
    const frame={id:id('f'),time:Date.now(),geometry:shot.geometry,width:ref.width,height:ref.height}
    g.frames.set(window,frame)
    return {text:name+'，截图 '+frame.id+'，'+ref.width+' × '+ref.height+'。',image:Object.fromEntries(Object.keys(imageFields).map(k=>[k,ref[k]]))}
  }
}
