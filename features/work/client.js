export function createWork(require) {
  const {createElement:h,useState,useEffect,useRef}=require('react')
  const base='/plugins/dsh-x/work/'
  const css=`
.dsh-work{box-sizing:border-box;width:calc(100% - 2 * var(--dsh-composer-side-clearance,16px));max-width:var(--dsh-composer-card-max-width,720px);margin:0 auto 7px;font:inherit;font-size:13px;line-height:1.5;color:inherit;min-width:0;text-align:center}
.dsh-work .meter,.dsh-work .dx-run{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:30px;max-width:100%;overflow-wrap:anywhere}
.dsh-work .meter::before{content:"";width:6px;height:6px;flex:none;border-radius:50%;background:#397d81}
.dsh-work .meter[data-phase=approval]::before,.dsh-work .meter[data-phase=error]::before{background:#b36a28}
.dsh-work small{color:color-mix(in srgb,currentColor 68%,transparent);font:inherit;font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-work button{font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 10%,transparent);border-radius:100px;cursor:pointer;padding:4px 11px;transition:background .15s,border-color .15s}
.dsh-work button:hover{background:color-mix(in srgb,currentColor 5%,transparent);border-color:color-mix(in srgb,currentColor 17%,transparent)}
.dsh-work button:active{background:color-mix(in srgb,currentColor 9%,transparent)}
.dsh-work .dx-run{padding:5px 12px;min-height:33px;background:var(--dsw-alias-bg-layer-1,Canvas)}
.dsh-work .dx-loop{width:17px;height:16px;flex:none;color:light-dark(#6234aa,#bc9aff)}
.dsh-work .dx-loop path+path{stroke-dasharray:44 56}
.dsh-work .dx-running .dx-loop path+path{animation:dx-loop-trace 1.85s linear infinite}
@keyframes dx-loop-trace{to{stroke-dashoffset:-100}}
.dsh-work .dx-detail{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px 10px;margin-top:5px;font-size:12px}
.dsh-work .dx-detail span{min-width:0;overflow-wrap:anywhere}
.dsh-work .problem{color:var(--dsw-text-danger,#af582b);margin:4px 0 0}
[data-chat-flow-kind] button[data-turn-process],[data-step-process] button[data-process-activity],[data-chat-flow-kind] [data-variant=think] [data-disclosure-row]{color:color-mix(in srgb,var(--dsw-alias-label-primary,CanvasText) 56%,var(--dsw-alias-bg-base,Canvas));font-size:var(--dsh-content-font-size,14px)}
[data-chat-flow-kind] button[data-turn-process]{width:fit-content;max-width:100%;height:auto;min-height:28px;gap:6px;padding:0;border:0;background:none;font-variant-numeric:tabular-nums}
button[data-turn-process] [class$="_durationNumber"]{font-family:inherit}
button[data-turn-process] svg[class$="_chevron"]{margin:0;transform:rotate(-90deg);transition:transform .16s ease-out}
button[data-turn-process][aria-expanded=true] svg[class$="_chevron"]{transform:none}
[data-step-process] button[data-process-activity]{gap:7px;min-height:26px;max-width:100%;padding:0;line-height:1.6}
[data-step-process] button[data-process-activity][aria-expanded=true]{padding-bottom:5px}
[data-step-process] button[data-process-activity] [data-step-process-icon]{opacity:1}
[data-step-process] button[data-process-activity] [data-step-process-chevron]{display:none}
[data-step-process] button[data-process-activity]::after,[data-chat-flow-kind] [data-variant=think] [data-disclosure-row][aria-expanded]::after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 1.25px 1.25px 0;transform:rotate(-45deg);flex:none;margin-inline:0 4px;transition:transform .16s ease-out}
[data-step-process] button[data-process-activity][aria-expanded=true]::after,[data-chat-flow-kind] [data-variant=think] [data-disclosure-row][aria-expanded=true]::after{transform:translateY(-2px) rotate(45deg)}
[data-step-process] [data-step-process-body]:not([hidden]){box-sizing:border-box;margin-inline-start:8px;border-inline-start:1px solid color-mix(in srgb,currentColor 11%,transparent);padding-inline-start:15px;--dsh-chat-flow-gap:9px}
[data-step-process-body] [data-chat-flow-kind=tool-call] [data-disclosure-row]:not(:hover){color:color-mix(in srgb,var(--dsw-alias-label-primary,CanvasText) 57%,var(--dsw-alias-bg-base,Canvas))}
[data-chat-flow-kind] [data-variant=think] [data-disclosure-row]{gap:7px;width:fit-content;max-width:100%;box-sizing:border-box}
[data-chat-flow-kind] [data-variant=think] [data-disclosure-row] [class$="_leading"],[data-chat-flow-kind] [data-variant=think] [class$="_separator"],[data-chat-flow-kind] [data-variant=think] [class$="_summary"]{display:none}
[data-chat-flow-kind] [data-variant=think] [class$="_title"]{font-size:var(--dsh-content-font-size,14px);font-weight:400}
/* Let the thinking header scroll with its body. Only the outermost process draws a guide. */
[data-chat-flow-kind] [data-variant=think][data-expanded] [data-open]>[data-disclosure-row]{position:relative;top:auto;z-index:auto;background:transparent}
[data-chat-flow-kind] [data-variant=think] [class$="_thinkBody"]{margin:6px 0 5px;padding:0}
[data-chat-flow-kind]:not([data-step-process-body] *) [data-variant=think] [class$="_thinkBody"]{margin-inline-start:8px;padding-inline-start:15px;border-inline-start:1px solid color-mix(in srgb,currentColor 12%,transparent)}
button[data-turn-process][data-dx-caption]>[class$="_label"],button[data-process-activity][data-dx-caption]:not(:has(>[data-shimmer]))>span:not(:first-child){display:none}
button[data-turn-process][data-dx-caption]::before,button[data-process-activity][data-dx-caption]:not(:has(>[data-shimmer]))::before{content:attr(data-dx-caption);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
button[data-process-activity][data-dx-caption]:not(:has(>[data-shimmer]))>span:first-child{order:-1}
[data-chat-flow-kind] button[data-turn-process]:enabled:hover,[data-step-process] button[data-process-activity]:hover,[data-chat-flow-kind] [data-variant=think] [data-disclosure-row]:hover{color:var(--dsw-alias-label-primary,CanvasText)}
:is(.dsh-work button,button[data-turn-process],button[data-process-activity],[data-variant=think] [data-disclosure-row]):focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#7855ca);outline-offset:-2px;border-radius:5px}
[data-variant=think] [data-disclosure-row][data-dx-caption]:not(:has(>[data-shimmer]))>span{display:none}
[data-variant=think] [data-disclosure-row][data-dx-caption]:not(:has(>[data-shimmer]))::before{content:attr(data-dx-caption)}
[data-chat-flow-kind] [data-variant=think][data-state=running] [data-disclosure-row][aria-expanded=false]:not(:hover,:focus-visible)::after{opacity:0}
[data-step-process] button[data-process-activity=thinking]:has([data-shimmer]) [data-step-process-icon]{opacity:0}
[data-step-process] button[data-process-activity=thinking]:has([data-shimmer])>span:first-child{display:none}
[data-step-process] button[data-process-activity=thinking][aria-expanded=false]:has([data-shimmer]):not(:hover,:focus-visible)::after{opacity:0}
/* DSH TextShimmer paints a second, inert copy of the same label. Keep both
   copies in the native grid so their glyphs, clipping and timing stay aligned. */
[data-variant=think] [data-disclosure-row][data-dx-caption="正在思考"]>[data-shimmer] [class$="_title"]::before{content:"正在"}
button[data-process-activity][data-dx-caption="正在思考"]>[data-shimmer] [class$="_label"]{font-size:0}
button[data-process-activity][data-dx-caption="正在思考"]>[data-shimmer] [class$="_label"]::after{content:"正在思考";font-size:var(--dsh-content-font-size,14px)}
[data-chat-flow] [data-chat-group-part=response][data-chat-flow-kind=assistant-step]{--dsh-chat-flow-gap:14px}
[data-chat-flow] [data-step-process] button[data-process-activity][aria-expanded=false]:not(:hover,:focus-visible)::after{opacity:0}
[data-chat-flow] [data-step-process] button[data-process-activity]::after{transition:opacity .12s,transform .16s}
[data-chat-flow] [data-step-process] button[data-process-activity]>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-step-process-content] [data-chat-flow-kind=tool-call] [data-disclosure-row]{min-width:0}
[data-step-process-content] [data-chat-flow-kind=tool-call] [data-disclosure-row]>[data-shimmer]{max-width:100%;min-width:0}
[data-step-process][data-group-expanded-mode]:not(:has([data-tool=ask_user_question]))>div[hidden]:has(>button[data-process-activity]){display:block!important}
[data-step-process][data-group-expanded-mode]:not(:has([data-tool=ask_user_question])):has(>div>button[data-process-activity][aria-expanded=false])>[data-step-process-body]{display:none}
[data-chat-flow] [data-dx-folded]{display:none!important}
[data-chat-flow] [data-dx-summary]{cursor:pointer;display:inline-flex;align-items:center;gap:8px;font:inherit;font-size:var(--dsh-content-font-size,14px);line-height:1.6;color:var(--dsw-alias-label-tertiary,GrayText);background:none;border:0;padding:0;min-height:28px}
[data-chat-flow] [data-dx-summary]:hover{color:var(--dsw-alias-label-primary,CanvasText)}
[data-chat-flow] [data-dx-summary]::after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 1.25px 1.25px 0;transform:rotate(-45deg)}
[data-chat-flow] [data-dx-summary][aria-expanded=true]::after{transform:translateY(-2px) rotate(45deg)}
[data-chat-flow] button[data-turn-process]:has(+[data-dx-summary]){display:none}
@media(prefers-reduced-motion:reduce){[data-chat-flow] [data-step-process] button[data-process-activity]::after{transition:none}}
@media(prefers-reduced-motion:reduce){.dsh-work .dx-running .dx-loop path+path{animation:none}.dsh-work button,button[data-turn-process] svg[class$="_chevron"],[data-step-process] button[data-process-activity]::after,[data-chat-flow-kind] [data-variant=think] [data-disclosure-row][aria-expanded]::after{transition:none}}
`
  // DSH owns the virtualized rows, disclosure state and keyboard navigation.
  // Only summarize known Chinese headers. Never read tool arguments or output.
  function caption(el){
    let label=''
    if(el.hasAttribute('data-turn-process')){
      const text=el.querySelector('[class$="_label"]')?.textContent||''
      const duration=/^(?:已完成，)?用时\s*(?:(\d+)\s*小时\s*)?(?:(\d+)\s*分钟?\s*)?(\d+)\s*秒$/.exec(text)
      if(duration)label='用时 '+[duration[1]&&duration[1]+'小时',duration[2]&&duration[2]+'分钟',duration[3]+'秒'].filter(Boolean).join(' ')
    }else if(el.hasAttribute('data-process-activity')){
      const title=el.querySelector('[class$="_label"]')?.textContent
      if(title==='正在分析请求')label='正在思考'
      if(title==='已完成分析')label='已思考'
      if(title==='执行了命令'){
        const rows=el.closest('[data-step-process]')?.querySelectorAll('[data-chat-flow-kind="tool-call"]')||[]
        const commands=Array.from(rows).filter(r=>r.querySelector('[data-variant="bash"],[data-tool="bash"],[data-tool="shell"],[data-tool="exec_command"]')).length
        label=commands>1?'已运行 '+commands+' 条命令':'已运行命令'
      }
    }else if(el.querySelector('[class$="_title"]')?.textContent==='思考'){
      label=el.closest('[data-variant="think"]')?.dataset.state==='running'?'正在思考':'已思考'
    }
    if(label)el.dataset.dxCaption=label
    else el.removeAttribute('data-dx-caption')
  }
  const response='[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]'
  // DSH's turn disclosure also hides *earlier* response slots. These slots
  // contain only reply blocks. Reasoning lives in a separate sibling group.
  function keepResponse(row){
    if(row.hasAttribute('data-turn-process-hidden')){
      if(row.getAttribute('hidden')==='until-found'){
        row.dataset.dxResponse=''
        row.removeAttribute('hidden')
      }
    }else row.removeAttribute('data-dx-response')
  }
  // With interleaved input or the detailed transcript policy DSH can
  // disable the outer toggle. Supply one only for completed, timed turns.
  function syncSummary(header){
    const seat=header.closest('[data-chat-flow-kind="turn-process"]')
    const column=seat?.parentElement
    if(!column?.matches('[data-chat-flow]'))return
    const turn=seat.dataset.chatTurn
    if(!turn||turn!==header.dataset.turnProcess||!/^\d+$/.test(turn))return
    const selector=':scope > [data-step-process][data-chat-turn="'+turn+'"]'
    const groups=()=>Array.from(column.querySelectorAll(selector))
    let control=header.nextElementSibling
    if(!control?.hasAttribute('data-dx-summary'))control=null
    if(!header.disabled||!header.querySelector('[class$="_durationNumber"]')||!column.querySelector(selector)){
      if(control){
        control.remove()
        for(const group of groups())group.removeAttribute('data-dx-folded')
      }
      return
    }
    if(!control){
      control=document.createElement('button')
      control.type='button'
      control.dataset.dxSummary=turn
      control.setAttribute('aria-expanded','false')
      control.addEventListener('click',()=>{
        control.setAttribute('aria-expanded',String(control.getAttribute('aria-expanded')!=='true'))
        syncSummary(header)
      })
      header.after(control)
    }
    const text=header.dataset.dxCaption||header.textContent
    if(control.textContent!==text)control.textContent=text
    const collapsed=control.getAttribute('aria-expanded')==='false'
    control.title=collapsed?'展开本轮思考和工具调用':'收起全部过程，保留所有回复'
    for(const group of groups())group.toggleAttribute('data-dx-folded',collapsed)
  }
  function decorateChat(){
    if(typeof MutationObserver==='undefined'||!document.body)return ()=>{}
    const selector='button[data-turn-process],button[data-process-activity],[data-chat-flow-kind] [data-variant="think"] [data-disclosure-row][role="button"]'
    function refresh(el){
      if(el.matches(response))keepResponse(el)
      el.querySelectorAll(response).forEach(keepResponse)
      const update=header=>{
        caption(header)
        if(header.hasAttribute('data-turn-process'))syncSummary(header)
      }
      if(el.matches(selector))update(el)
      el.querySelectorAll(selector).forEach(update)
    }
    refresh(document.body)
    const observer=new MutationObserver(records=>{
      const dirty=new Set()
      for(const r of records){
        const el=r.target.nodeType===1?r.target:r.target.parentElement
        if(!el)continue
        if(r.attributeName==='hidden'||r.attributeName==='data-turn-process-hidden'||r.attributeName==='data-chat-group-part'){
          if(el.matches(response))keepResponse(el)
          continue
        }
        if(r.type==='childList'&&el.matches('[data-chat-flow]:not([data-step-process-content])')){
          const turns=new Set()
          for(const node of [...r.addedNodes,...r.removedNodes]){
            if(node.nodeType===1&&node.hasAttribute('data-step-process'))turns.add(node.dataset.chatTurn)
          }
          for(const turn of turns)if(/^\d+$/.test(turn)){
            const button=el.querySelector('button[data-turn-process="'+turn+'"]:disabled')
            if(button)dirty.add(button)
          }
        }
        const header=el.closest(selector)
        if(header)dirty.add(header)
        if(r.type==='attributes'&&el.matches('[data-tool],[data-variant=bash]')){
          const group=el.closest('[data-step-process]')?.querySelector('button[data-process-activity]')
          if(group)dirty.add(group)
        }
        if(r.type==='attributes'&&el.matches('[data-variant="think"]'))dirty.add(el)
        for(const n of r.addedNodes)if(n.nodeType===1)dirty.add(n)
        if(r.type==='childList'&&el.matches('[data-step-process-content]')){
          const button=el.closest('[data-step-process]')?.querySelector('button[data-process-activity]')
          if(button)dirty.add(button)
        }
      }
      for(const el of dirty)if(el.isConnected)refresh(el)
    })
    observer.observe(document.body,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['data-state','data-process-activity','data-tool','hidden','disabled','data-turn-process-hidden','data-chat-group-part']})
    return ()=>{
      observer.disconnect()
      document.body.querySelectorAll('[data-dx-response]').forEach(row=>{
        if(row.hasAttribute('data-turn-process-hidden'))row.setAttribute('hidden','until-found')
        row.removeAttribute('data-dx-response')
      })
      document.body.querySelectorAll('[data-dx-summary]').forEach(el=>el.remove())
      document.body.querySelectorAll('[data-dx-folded]').forEach(el=>el.removeAttribute('data-dx-folded'))
      document.querySelectorAll('[data-dx-caption]').forEach(el=>el.removeAttribute('data-dx-caption'))
    }
  }
  function duration(seconds){
    const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60
    return [h&&h+'小时',(h||m)&&m+'分钟',seconds%60+'秒'].filter(Boolean).join(' ')
  }
  function Loop(){
    const d='M12 12C9.5 8.8 8.2 7.5 6 7.5a4.5 4.5 0 0 0 0 9c4.6 0 7.4-9 12-9a4.5 4.5 0 0 1 0 9c-2.2 0-3.5-1.3-6-4.5Z'
    return h('svg',{className:'dx-loop',viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.95,strokeLinecap:'round','aria-hidden':true},
      h('path',{d,opacity:.46}),h('path',{d,pathLength:100}))
  }
  function Pulse({mode,step,now,control}){
    const [open,toggle]=useState(false),trigger=useRef(null)
    const resting=mode.phase==='resting'
    const active=step&&!terminal(step)&&step.phase!=='queued'&&!resting
    const attention=['approval','question','retry','error','stopped','queued'].includes(step?.phase)
    const label=resting?(mode.resultReady?'已交付 · 休息中':'休息中'):attention?step.text:active?'处理中':'持续模式'
    const age=active&&Number.isFinite(step.startedAt)?duration(Math.max(0,Math.floor((now-step.startedAt)/1000))):''
    return h('div',{className:'persistent',onKeyDown:e=>{
      if(open&&e.key==='Escape'){e.stopPropagation();toggle(false);trigger.current?.focus()}
    }},
      h('button',{type:'button',ref:trigger,className:'dx-run'+(active&&!attention?' dx-running':''),'aria-expanded':open,
        title:'持续模式 · '+(step?.text||mode.status||'查看详情'),onClick:e=>{e.currentTarget.focus({preventScroll:true});toggle(v=>!v)}},
        h(Loop),h('span',{role:'status','aria-live':'polite'},label),age&&h('small',{'aria-live':'off'},age)),
      (open||resting)&&h('div',{className:'dx-detail'},
        open&&active&&!attention&&h('span',null,step.text),
        mode.status&&h('span',null,mode.status),
        resting&&h('button',{type:'button',onClick:()=>control('wake')},'唤醒'),
        h('button',{type:'button',onClick:()=>control('stop'),title:'退出持续模式，正在执行的操作由 DSH 停止按钮中断'},'关闭持续模式')))
  }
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
    const age=elapsed>=5&&!terminal(step)?duration(elapsed):''
    return h('div',{className:'meter','data-phase':step.phase},
      h('span',{role:'status','aria-live':'polite'},step.text),age?h('small',{'aria-live':'off'},'已用 '+age):null)
  }
  function Dock({sessionId,useSession}){
    const running=!!useSession?.(s=>s.running),queued=!!useSession?.(s=>s.pendingSubmissions?.length)
    const [state,setState]=useState(null),[error,setError]=useState(''),[now,setNow]=useState(Date.now)
    const since=useRef(Date.now()),refreshNow=useRef(null),action=useRef(false)
    const [problem,setProblem]=useState('')
    const timing=running||!!(state?.progress&&!terminal(state.progress)&&state.persistent?.phase!=='resting')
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
      if(!timing)return
      if(running)since.current=Date.now()
      setNow(Date.now())
      const tick=setInterval(()=>setNow(Date.now()),1000)
      return()=>clearInterval(tick)
    },[running,timing])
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
      mode?h(Pulse,{mode,step:recent,now,control}):null,
      problem&&mode?h('p',{role:'alert',className:'problem'},problem):null,
      recent&&!mode?h('div',{className:'row'},h(Status,{step:recent,now})):null,
      error?h('p',{className:'problem',role:'alert'},error):null)
  }
  return {apply(ctx){
    ctx.effect(()=>{
      if(typeof document==='undefined')return ()=>{}
      const style=document.createElement('style');style.textContent=css;document.head.appendChild(style)
      const cleanup=decorateChat()
      return()=>{cleanup();style.remove()}
    },'dsh-x: Chinese work progress')
    ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register({name:'conversation.input.dock',id:'dsh-x-work',order:6},props=>h(Dock,{...props,key:props.sessionId})))
  }}
}
