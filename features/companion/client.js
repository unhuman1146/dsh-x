export function createCompanion(require) {
  const React = require('react')
  const {createElement:h,useEffect,useState,useRef} = React
  const ns = 'dshPersonalAssistant'
  const zh = {
    title:'个人助理 · 微信', summary:'用 Dog 连接微信、QQ 和自写前端', create:'新建助理会话',dog:'打开 Dog 助手',
    choose:'也可以在已有对话输入 /dot bind。', open:'打开助理对话', connect:'用微信扫码连接',
    cancel:'取消扫码', disconnect:'解除微信绑定', confirm:'确认解除', keep:'保留连接', refresh:'重新获取二维码',
    waiting:'请用自己的手机微信扫一扫。', scanned:'已扫码，请在手机上确认。', pin:'输入手机上显示的验证码',
    verify:'提交验证码', expired:'这张二维码已失效。', error:'微信暂时无法连接。', loading:'正在连接微信…',
    first:'已绑定，请在微信的机器人对话中发第一条消息。', online:'微信已连接',
    reconnecting:'正在重连微信', delayed:'待发回复已保留，正在重试', auth:'微信授权已过期，请重新绑定。',
    linked:'已绑定微信', initial:'先为助理选择一段对话。', readError:'无法读取助理状态。', retry:'重试',
    caption:'DSH 运行期间，微信可接收这段对话的回复和操作审批。', qrAlt:'使用微信扫一扫连接本机 DSH',
    goalHint:'在微信发 /目标 加上任务，可让助理持续推进。',scheduleHint:'定时任务示例：/提醒 每天 09:00 汇总待办',noSchedule:'当前宿主未启用计划任务。',
    pcTitle:'电脑操作',pcStart:'开启整机操作',pcStop:'停止电脑操作',pcCancel:'取消开启',
    pcOff:'开启后，助理可以跨应用查看窗口。点击、输入和截图会单独向你确认。',
    pcPending:'请在 Windows 控制面板点「允许整机操作」。',pcActive:'整机操作已开启。也可以在微信发 /停止电脑。',
  }
  const en = {
    title:'Personal assistant · WeChat', summary:'Connect WeChat, QQ and your own frontend to Dog', create:'Create assistant conversation',dog:'Open Dog',
    choose:'You can also enter /dot bind in an existing conversation.',open:'Open conversation',connect:'Connect with WeChat',
    cancel:'Cancel pairing',disconnect:'Disconnect WeChat',confirm:'Confirm disconnect',keep:'Keep connection',refresh:'Get a new QR code',
    waiting:'Scan with your own WeChat app.',scanned:'Scanned. Confirm on your phone.',pin:'Verification code shown on your phone',
    verify:'Submit code',expired:'This QR code has expired.',error:'Could not connect to WeChat.',loading:'Connecting to WeChat…',
    first:'Paired. Send the first message in the WeChat bot conversation.',online:'Connected to WeChat',
    reconnecting:'Reconnecting to WeChat',delayed:'Replies are queued for delivery',auth:'WeChat authorization expired. Pair again.',
    linked:'Paired with WeChat',initial:'Choose a conversation for your assistant.',readError:'Unable to read assistant status.',retry:'Retry',
    caption:'While DSH is running, this conversation can send replies and approval requests to WeChat.',qrAlt:'Scan in WeChat to connect to DSH',
    goalHint:'Send /goal followed by a task to keep working on it.',scheduleHint:'Daily task example: /提醒 每天 09:00 Summarize my tasks',noSchedule:'Scheduled tasks are disabled on this host.',
    pcTitle:'Computer control',pcStart:'Enable desktop control',pcStop:'Stop desktop control',pcCancel:'Cancel request',
    pcOff:'Share windows across applications. Clicks, text input and screenshots require your confirmation.',
    pcPending:'Confirm access in the Windows control panel.',pcActive:'Desktop control is active. You can also send /停止电脑 in WeChat.',
  }
  async function request(endpoint,body,signal) {
    const res=await fetch('/plugins/dsh-x/companion/'+endpoint,{method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',signal,
      headers:{'x-dsh-x-companion':'1',...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})
    const result=await res.json()
    if (!res.ok) throw new Error(result.error || ('HTTP '+res.status))
    return result
  }
  function Card({view,t,open,dog}) {
    const [state,setState]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
    const [pin,setPin]=useState(''),[confirm,setConfirm]=useState(false),[retry,setRetry]=useState(0)
    const generation=useRef(0)
    const summary=view==='summary'
    useEffect(()=>{
      if (summary) return
      const controller=new AbortController()
      let handle
      async function update(){
        const before=generation.current
        try { const data=await request('status',null,controller.signal); if(!controller.signal.aborted && before===generation.current) setState(data) }
        catch { if(!controller.signal.aborted && before===generation.current) setError(t('readError')) }
        if(!controller.signal.aborted) handle=setTimeout(update,1800)
      }
      void update()
      return ()=>{controller.abort();clearTimeout(handle)}
    },[summary,retry,t])
    async function act(name,body={}){
      if (busy) return
      setBusy(true);setError('');generation.current++
      try {
        const data=await request(name,body)
        generation.current++;setState(data);setPin('');setConfirm(false)
        if(name==='open' && data.sessionId && open) open(data.sessionId)
      }
      catch(e){setError(e.message)}
      finally{setBusy(false)}
    }
    if(summary) return h('span',null,t('summary'))
    const button=(label,click,disabled=false)=>h('button',{type:'button',disabled:disabled||busy,onClick:click,style:{
      padding:'6px 12px',border:'1px solid var(--border, #8886)',color:'inherit',background:'transparent',
      borderRadius:6,font:'inherit',cursor:disabled||busy?'default':'pointer',minHeight:32}},t(label))
    const note=(text)=>h('div',{role:'status','aria-live':'polite'},text)
    const row=(...items)=>h('div',{style:{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}},...items)
    if(!state) return h('div',null,note(error || t('loading')),error&&button('retry',()=>{setError('');setRetry(n=>n+1)}))
    const stage=state.login?.stage
    const key=state.linked?(state.health==='login-expired'?'auth':state.health==='reconnecting'?'reconnecting':
      state.health==='delivery-delayed'?'delayed':state.contacted?'online':'first'):stage || (state.sessionId?'caption':'initial')
    return h('div',{style:{display:'grid',justifyItems:'start',gap:10,lineHeight:1.5}},
      dog&&button('dog',dog),note(t(key)),error&&h('div',{role:'alert'},error),
      !state.sessionId&&h('span',null,t('choose')),
      state.sessionId&&!stage&&state.goals&&h('span',null,t('goalHint')),
      state.sessionId&&!stage&&h('span',null,t(state.scheduledTasks?'scheduleHint':'noSchedule')),
      state.login?.image&&h('img',{src:state.login.image,width:210,height:210,alt:t('qrAlt'),style:{maxWidth:'100%',height:'auto'}}),
      stage==='pin'&&row(h('input',{value:pin,onChange:e=>setPin(e.target.value),inputMode:'numeric',autoComplete:'off',maxLength:8,
        'aria-label':t('pin'),placeholder:t('pin')}),button('verify',()=>act('pin',{pin}),!/^\d{4,8}$/.test(pin))),
      row(!state.sessionId&&button('create',()=>act('create')),
        state.sessionId&&open&&button('open',()=>act('open')),
        state.sessionId&&!state.linked&&(!stage||stage==='expired'||stage==='error')&&button(stage?'refresh':'connect',()=>act('connect')),
        stage&&button('cancel',()=>act('cancel')),
        state.linked&&!confirm&&button('disconnect',()=>setConfirm(true)),
        state.linked&&confirm&&button('confirm',()=>act('disconnect')),state.linked&&confirm&&button('keep',()=>setConfirm(false))),
      state.sessionId&&state.computer?.available&&h('section',{'aria-label':t('pcTitle'),style:{borderTop:'1px solid var(--border, #8886)',marginTop:6,paddingTop:12,display:'grid',gap:8,justifyItems:'start',width:'100%'}},
        h('strong',null,t('pcTitle')),
        note(state.computer.notice || t(state.computer.phase==='active'?'pcActive':state.computer.phase==='pending'?'pcPending':'pcOff')),
        state.computer.phase==='off'?button('pcStart',()=>act('computer/start')):
          button(state.computer.phase==='pending'?'pcCancel':'pcStop',()=>act('computer/stop'))))
  }
  return {apply(ctx){
    ctx.effect(()=>ctx.locale.register(ns,{zh,en}),'personal assistant copy')
    const t=ctx.locale.bind(ns)
    ctx.slots.inject('plugins.item',()=>ctx.slots.register({name:'plugins.item',id:'dsh-x-personal-assistant',order:78,label:()=>t('title'),locale:ns,
      inject:()=>({t,dog:()=>ctx.get('layout')?.selectPanel('dshx-dog'),open:ctx.get('uiWorkspace') ? id=>ctx.get('uiWorkspace').openSession(id) : undefined})}, Card))
  }}
}
