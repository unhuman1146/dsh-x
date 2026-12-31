export function createWork(require) {
  const {createElement:h,useState,useEffect,useRef}=require('react')
  const base='/plugins/dsh-x/work/'
  const css=[
    '.dsh-work{box-sizing:border-box;width:calc(100% - 2 * var(--dsh-composer-side-clearance,16px));max-width:var(--dsh-composer-card-max-width,720px);margin-inline:auto;font:inherit;font-size:13px;line-height:1.5;color:inherit;min-width:0}',
    '.dsh-work .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '.dsh-work .meter{display:flex;align-items:center;gap:7px;min-height:26px;overflow-wrap:anywhere}',
    '.dsh-work .meter::before{content:"";width:7px;height:7px;flex:none;border-radius:50%;background:#397d81}',
    '.dsh-work .meter[data-phase="approval"]::before,.dsh-work .meter[data-phase="error"]::before{background:#b36a28}',
    '.dsh-work .persistent{display:flex;align-items:center;gap:7px;font-size:12px;margin:3px 0;min-width:0}',
    '.dsh-work .persistent b{font-weight:550;color:var(--dsw-alias-brand-primary,#4d6bfe);white-space:nowrap}',
    '.dsh-work .persistent span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
    '.dsh-work .persistent button{font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l1,#8885);background:transparent;cursor:pointer;padding:2px 8px;border-radius:9px;white-space:nowrap}',
    '.dsh-work small{opacity:.76}',
    '.dsh-work .problem{color:var(--dsw-text-danger,#af582b);margin:4px 0 0}',
    '[data-variant="think"]:not([data-expanded])[data-preview] [class$="_summaryText"]{display:none!important}',
    '[data-variant="think"]:not([data-expanded])[data-preview] [class$="_summary"]::after{content:"本步处理完毕";font-style:normal}',
    '[data-variant="think"][data-state="running"]:not([data-expanded])[data-preview] [class$="_summary"]::after{content:"正在处理，工作进度见输入框上方"}',
  ].join('\n')
  const terminal=p=>['done','error','stopped'].includes(p?.phase)
  async function endpoint(path,id,options={}){
    const res=await fetch(base+path+(id?'?session='+encodeURIComponent(id):''),{cache:'no-store',credentials:'same-origin',...options,
      headers:{'x-dsh-x-work':'1',...options.headers}})
    if(!res.ok){const data=await res.json().catch(()=>({}));throw new Error(data.error||'DSH 暂时没有响应，请重试。')}
    return res
  }
  function Status({step,now}){
    if(!step)return null
    const elapsed=Math.max(0,Math.floor((now-(step.startedAt??step.started??now))/1000))
    const age=elapsed>=5&&!terminal(step)?(elapsed<60?elapsed+' 秒':Math.floor(elapsed/60)+' 分 '+elapsed%60+' 秒'):''
    return h('div',{className:'meter','data-phase':step.phase},
      h('span',{role:'status','aria-live':'polite'},step.text),age?h('small',{'aria-live':'off'},'已用 '+age):null)
  }
  function Dock({sessionId,useSession}){
    const running=!!useSession?.(s=>s.running),queued=!!useSession?.(s=>s.pendingSubmissions?.length)
    const [state,setState]=useState(null),[error,setError]=useState(''),[now,setNow]=useState(Date.now)
    const since=useRef(Date.now()),refreshNow=useRef(null),action=useRef(false)
    const [problem,setProblem]=useState('')
    useEffect(()=>{
      if(!sessionId)return
      const ctl=new AbortController()
      let timer,version=0
      async function refresh(){
        const request=++version
        clearTimeout(timer)
        try{
          const payload=await (await endpoint('status',sessionId,{signal:ctl.signal})).json()
          if(!ctl.signal.aborted&&version===request){setState(payload);setError('')}
        }catch{if(!ctl.signal.aborted&&version===request&&running)setError('暂时连不上进度服务，正在重连。')}
        if(!ctl.signal.aborted&&version===request)timer=setTimeout(refresh,running?1050:4000)
      }
      refreshNow.current=refresh
      const onMode=e=>{if(e.detail===sessionId)void refresh()}
      window.addEventListener('dshx-mode',onMode)
      void refresh()
      return()=>{window.removeEventListener('dshx-mode',onMode);refreshNow.current=null;clearTimeout(timer);ctl.abort()}
    },[sessionId,running])
    useEffect(()=>{
      if(!running)return
      since.current=Date.now();setNow(Date.now())
      const tick=setInterval(()=>setNow(Date.now()),1000)
      return()=>clearInterval(tick)
    },[running])
    if(!sessionId)return null
    const mode=state?.persistent,resting=mode?.phase==='resting'
    async function control(command){
      if(action.current)return
      action.current=true
      setProblem('')
      try{
        const reply=await fetch('/plugins/dsh-x/persistent/action',{method:'POST',credentials:'same-origin',
          headers:{'x-dsh-x-persistent':'1','content-type':'application/json'},
          body:JSON.stringify({sessionId,action:command}),signal:AbortSignal.timeout(10000)})
        const payload=await reply.json()
        if(!reply.ok||!payload.ok)throw new Error(payload.error||'操作失败')
        window.dispatchEvent(new CustomEvent('dshx-mode',{detail:sessionId}))
      }catch(err){setProblem(err.message||'操作失败');void refreshNow.current?.()}
      finally{action.current=false}
    }
    const p=state?.progress
    const live=running?(p&&!terminal(p)?p:{phase:'working',text:'DSH 正在处理这轮任务',startedAt:since.current}):
      p&&!terminal(p)?p:p&&Date.now()-p.updatedAt<120000?p:null
    const recent=resting?null:queued&&!running?{phase:'queued',text:'指令已进入队列，等待开始'}:live
    if(!recent&&!error&&!mode)return null
    return h('section',{className:'dsh-work','aria-label':'工作进度'},
      mode?h('div',{className:'persistent'},
        h('b',null,resting?(mode.resultReady?'∞ 已交付 · 休息中':'∞ 休息中'):'∞ 持续模式'),
        mode.status?h('span',{title:mode.status},mode.status):null,
        resting?h('button',{type:'button',onClick:()=>control('wake')},'唤醒'):null,
        h('button',{type:'button',onClick:()=>control('stop'),title:'退出持续模式，正在执行的操作由 DSH 停止按钮中断'},'关闭')):null,
      problem&&mode?h('p',{role:'alert',className:'problem'},problem):null,
      recent?h('div',{className:'row'},h(Status,{step:recent,now})):null,
      error?h('p',{className:'problem',role:'alert'},error):null)
  }
  return {apply(ctx){
    ctx.effect(()=>{
      if(typeof document==='undefined')return ()=>{}
      const style=document.createElement('style');style.textContent=css;document.head.appendChild(style)
      return()=>style.remove()
    },'dsh-x: Chinese work progress')
    ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register({name:'conversation.input.dock',id:'dsh-x-work',order:6},props=>h(Dock,{...props,key:props.sessionId})))
  }}
}
