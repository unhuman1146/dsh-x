export function createPersistent(require) {
  const React=require('react')
  const {createElement:h,useState,useEffect,useRef}=React
  const base='/plugins/dsh-x/persistent'
  const PANE_KEY='dshx-reasoning-slider'
  // Only condense a recognized DSH model/effort pair. Keep both native rows in
  // the tree so DSH still owns model selection, navigation and focus restoration.
  const useLayout=React.useLayoutEffect||useEffect
  let portal
  try{portal=require('react-dom').createPortal}catch{}

  // DSH 0.2 has a single model slot with no menu extension points. Reuse its
  // own button and directory, only inside the same composer's right-hand row.
  function LegacyModelMenu({marker,nativeMenu,models,sessionId,...props}){
    const [trigger,setTrigger]=useState(null)
    const popup=useRef(null),bypass=useRef(false)
    useLayout(()=>{
      const row=marker.current?.closest('[class$="_standardControls"]')
      if(!portal||!row||!sessionId||nativeMenu.current)return
      function activate(event){
        const button=event.target?.closest?.('button[aria-haspopup="menu"]')
        if(!button||button.disabled||event.defaultPrevented||bypass.current||nativeMenu.current||
          !button.querySelector('[class$="_triggerLabel"]')||!row.contains(button))return
        if(button===trigger){
          event.preventDefault();event.stopPropagation();setTrigger(null);return
        }
        if(button.getAttribute('aria-expanded')==='true'||event.shiftKey)return
        let directory
        try{directory=models.directoryFor(sessionId)}catch{return}
        if(!directory?.store?.getSnapshot()?.current||typeof directory.select!=='function')return
        event.preventDefault();event.stopPropagation()
        setTrigger(button)
        directory.load?.()?.catch(()=>{})
      }
      row.addEventListener('click',activate,true)
      return()=>row.removeEventListener('click',activate,true)
    },[sessionId,trigger,models,marker,nativeMenu])
    function dismiss(){
      setTrigger(null)
      trigger?.focus({preventScroll:true})
    }
    useLayout(()=>{
      if(!trigger)return
      const el=popup.current,doc=trigger.ownerDocument
      const place=()=>{
        const box=trigger.getBoundingClientRect()
        if(!trigger.isConnected||trigger.disabled||!box.width){setTrigger(null);return}
        el.style.left=Math.max(12,Math.min(box.right-el.offsetWidth,window.innerWidth-el.offsetWidth-12))+'px'
        el.style.top=Math.max(12,Math.min(box.top-8-el.offsetHeight,window.innerHeight-el.offsetHeight-12))+'px'
      }
      const outside=e=>{
        if(!trigger.contains(e.target)&&!el.contains(e.target))setTrigger(null)
      }
      const resize=new ResizeObserver(place)
      resize.observe(trigger);resize.observe(el)
      const lock=new MutationObserver(place)
      lock.observe(trigger,{attributes:true,attributeFilter:['disabled']})
      trigger.setAttribute('aria-expanded','true')
      place()
      el.focus({preventScroll:true})
      doc.addEventListener('pointerdown',outside,true)
      doc.addEventListener('focusin',outside,true)
      window.addEventListener('resize',place)
      window.addEventListener('scroll',place,true)
      return()=>{
        resize.disconnect();lock.disconnect()
        trigger.setAttribute('aria-expanded','false')
        doc.removeEventListener('pointerdown',outside,true)
        doc.removeEventListener('focusin',outside,true)
        window.removeEventListener('resize',place)
        window.removeEventListener('scroll',place,true)
      }
    },[trigger])
    if(!trigger)return null
    const openNative=()=>{
      dismiss()
      bypass.current=true
      try{trigger.click()}finally{bypass.current=false}
    }
    return portal(h('div',{ref:popup,className:'dx-legacy-menu',role:'dialog',tabIndex:-1,'aria-label':'模型与推理等级',
      onKeyDown:e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();e.preventDefault();dismiss()}}},
      h(ReasoningPane,{...props,models,sessionId,legacy:true,openModel:openNative,dismiss})),trigger.ownerDocument.body)
  }
  function ModelMenuBridge({openPane,openers,paneTitle,models,tm,...props}){
    const markerRef=useRef(null)
    const [fallback,setFallback]=useState(false)
    const [modelRow,setModelRow]=useState(null)
    useLayout(()=>{
      const menu=markerRef.current?.closest?.('[data-model-menu]')
      if(!menu||typeof openPane!=='function')return
      const label=b=>(b?.firstElementChild?.textContent||b?.textContent||'').trim()
      // MenuSurface renders a translucent backdrop before its children.
      // Match the two native actions by content, never by child position.
      const rows=Array.from(menu.querySelectorAll('button[role="menuitem"]:not([data-model-menu-pane])'))
        .filter(b=>!markerRef.current.contains(b)&&b.closest('[data-model-menu]')===menu)
      const model=rows.find(b=>b.querySelector('[data-model-id]'))||
        rows.find(b=>label(b)===tm('menu.model',undefined,'模型'))
      const effort=rows.find(b=>b!==model&&label(b)===paneTitle)
      const inline=props.sessionId&&model&&window.CSS?.supports?.('selector(:has(*))')
      setModelRow(inline?model:null)
      if(inline){
        setFallback(false)
        const replaced=[model,effort].filter(Boolean)
        for(const button of replaced)button.setAttribute('data-dshx-native-row','')
        return()=>{for(const button of replaced)button.removeAttribute('data-dshx-native-row')}
      }
      const hasEffort=Array.from(menu.querySelectorAll('button')).some(b=>
        !b.hasAttribute('data-model-menu-pane')&&label(b)===paneTitle)
      setFallback(!hasEffort)
      openers.set(menu,openPane)
      return()=>{if(openers.get(menu)===openPane)openers.delete(menu)}
    },[openPane,openers,paneTitle,props.sessionId,tm])
    return h('span',{ref:markerRef,'data-dshx-model-bridge':'','data-dshx-inline':modelRow?'':undefined,
      'aria-hidden':fallback||modelRow?undefined:true,style:{display:fallback||modelRow?'contents':'none'}},
      modelRow?h(ReasoningPane,{...props,key:props.sessionId,models,tm,openModel:()=>modelRow.click()}):
      fallback?h('button',{type:'button',role:'menuitem','data-model-menu-pane':PANE_KEY,
        style:{display:'flex',alignItems:'center',width:'100%',border:0,background:'transparent',color:'inherit',padding:'8px 10px',font:'inherit',cursor:'pointer'},
        onClick:()=>openPane({key:PANE_KEY,title:'持续模式'})},'∞　持续模式'):null)
  }

  const icon=(d,size=14,solid=false)=>h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:solid?'currentColor':'none',
    stroke:'currentColor',strokeWidth:solid?1.9:1.8,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d}))
  // Keep each particle's phase across host polling and slider re-renders.
  const seed=(i,n)=>Math.abs(Math.sin((i+1)*n)*10000)%1
  const stars=Array.from({length:34},(_,i)=>{
    const size=1+seed(i,2)*1.9
    const phase=(i*.618033989)%1,period=5.8+seed(i,5)*3.8
    const path='ellipse('+(36+seed(i,17)*12)+'% '+(15+seed(i,11)*25)+'% at 50% 50%)'
    return h('i',{key:i,style:{width:size,height:size,offsetPath:path,offsetDistance:phase*100+'%',
      animationDelay:-phase*period+'s',animationDuration:period+'s'}})
  })
  // A 96px repeating strip gives the same pixel speed at every fill width.
  const dust=Array.from({length:11},(_,i)=>{
    const size=1.1+seed(i,7)*1.1
    return h('i',{key:i,style:{width:size,height:size,left:i*96/11,top:2+seed(i,3)*17,
      opacity:.42+seed(i,13)*.47}})
  })
  function trail(level){
    return h('span',{className:'dx-trail'},
      h('span',{className:'dx-dust'},dust),
      Array.from({length:level},(_,i)=>h('i',{key:i,className:'dx-beacon',style:{
        left:(i+.5)/level*100+'%',top:9+seed(i,2)*5,
        '--radius':(2.6+seed(i,9)*2.5)+'px',
        animationDelay:-(i+.3)*1.39+'s',animationDuration:1.7+seed(i,5)*1.3+'s'}})))
  }

  // Ramp existing timelines in place so a second click can reverse an
  // unfinished acceleration without jumping to a different particle phase.
  function runParticles(node,ultra,speed){
    let frame,entrance=[]
    function stop(){
      cancelAnimationFrame(frame)
      for(const a of entrance)if(a.playState==='paused')a.play()
      entrance=[]
    }
    const sync=()=>{
      stop()
      const ramps=[]
      for(const a of node.getAnimations({subtree:true})){
        if(a.transitionProperty&&a.effect.target.classList.contains('dx-trail')){
          a.pause()
          entrance.push(a)
          continue
        }
        if(a.animationName==='dx-orbit'){
          a.updatePlaybackRate(speed?2:1)
          continue
        }
        const stream=a.animationName==='dx-stream'
        if(!stream&&a.animationName!=='dx-float')continue
        // The strip moves 96px in 1.2s. Ultra starts at half speed and
        // the bolt doubles both the strip and the brighter orbiting dots.
        const target=ultra?(stream?0.5:1)*(speed?2:1):1
        const from=a.currentTime===0?target*.22:a.playbackRate
        if(from!==target)ramps.push({a,from,target})
      }
      if(!ramps.length&&!entrance.length)return
      let last=performance.now(),elapsed=0
      function ramp(now){
        // A slow first paint must not skip the entire reveal.
        const dt=Math.min(40,Math.max(0,now-last))
        last=now
        elapsed+=dt
        entrance=entrance.filter(a=>{
          a.currentTime+=dt
          if(a.currentTime<a.effect.getTiming().duration)return true
          a.finish()
          return false
        })
        const t=Math.min(1,elapsed/380)
        const ease=t*t*(3-2*t)
        for(const {a,from,target} of ramps)a.playbackRate=from+(target-from)*ease
        if(t<1||entrance.length)frame=requestAnimationFrame(ramp)
      }
      ramp(last)
    }
    const query=window.matchMedia('(prefers-reduced-motion: reduce)')
    sync()
    query.addEventListener('change',sync)
    return()=>{stop();query.removeEventListener('change',sync)}
  }

  const boltState=new Map()
  const edgeListeners=new Set()
  function subscribeBolt(listener){
    edgeListeners.add(listener)
    return()=>edgeListeners.delete(listener)
  }
  function remember(key,value){
    boltState.delete(key)
    if(value!==undefined)boltState.set(key,value)
    if(boltState.size>100)boltState.delete(boltState.keys().next().value)
    for(const update of edgeListeners)update()
  }
  // Keep the effect on this composer while the model menu is closed. Read
  // the same directory as the lightning button when the active model changes.
  function RgbEdge({models,sessionId,...props}){
    const ref=useRef(null)
    useLayout(()=>{
      const card=ref.current?.closest('[data-composer-card]')
      const session=sessionId||card?.getAttribute('data-composer-session')
      if(!card||!session)return
      let store
      try{store=models.directoryFor(session)?.store}catch{return}
      if(!store)return
      const update=()=>{
        const snap=store.getSnapshot()
        const current=snap?.current
        const key=JSON.stringify([session,current?.provider,current?.model])
        const model=snap?.groups?.find(g=>g.id===current?.provider)?.models?.find(m=>m.id===current?.model)
        card.toggleAttribute('data-dx-rgb',!!model&&boltState.get(key)==='rgb'&&!modelEfforts(model,current.provider).fast)
      }
      const unsubscribe=store.subscribe(update)
      edgeListeners.add(update)
      update()
      return()=>{edgeListeners.delete(update);unsubscribe?.();card.removeAttribute('data-dx-rgb')}
    },[models,sessionId])
    return h(React.Fragment,null,h('span',{ref,hidden:true,'aria-hidden':true}),
      h(LegacyModelMenu,{...props,marker:ref,models,sessionId,key:sessionId}))
  }
  const edgeCss=`
    @property --dx-edge-angle{syntax:"<angle>";inherits:false;initial-value:0deg}
    @keyframes dx-edge-sweep{to{--dx-edge-angle:360deg}}
    [data-composer-card][data-dx-rgb]::before{
      content:"";position:absolute;inset:-1px;border-radius:inherit;padding:2px;box-sizing:border-box;
      pointer-events:none;z-index:2;
      background:conic-gradient(from var(--dx-edge-angle,0deg),#ff3573,#ffaf1d,#42d671,#09cbd5,#1889ff,#9046ff,#ff3573);
      mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude;
      animation:dx-edge-sweep 3.6s linear infinite}
    @media(prefers-reduced-motion:reduce){[data-composer-card][data-dx-rgb]::before{animation:none}}
    @media(forced-colors:active){[data-composer-card][data-dx-rgb]::before{display:none}}
  `
  function FastBolt({identity,fast,active,change,disabled,lockedBoost,mode}){
    const [message,setMessage]=useState('')
    const [writing,setWriting]=useState(false)
    const id='dshx-rgb-'+React.useId().replace(/[^\w-]/g,'')
    useEffect(()=>{
      if(!message)return
      const timeout=setTimeout(()=>setMessage(''),2600)
      return()=>clearTimeout(timeout)
    },[message])
    useEffect(()=>{setMessage('')},[mode])
    async function click(){
      if(writing)return
      setMessage('')
      if(lockedBoost){
        lockedBoost(!active)
        if(!active)setMessage(mode+'粒子已加速至 2×')
        return
      }
      if(!fast){
        remember(identity,active?undefined:'rgb')
        if(!active)setMessage('有RGB，速度立增30%！（迫真）')
        return
      }
      if(disabled)return
      setWriting(true)
      try{
        if(!await change())setMessage('快速模式未能切换')
        else if(!active)setMessage('这个真有快速模式，给你加速了')
      }finally{setWriting(false)}
    }
    const title=lockedBoost?mode+'粒子加速 · 仅视觉效果':fast?(active?'关闭快速模式':'开启快速模式'):'RGB 闪电 · 仅视觉效果'
    const paint=active?'url(#'+id+')':'currentColor'
    return h('span',{className:'dx-bolt-box'},
      h('button',{type:'button',className:'dx-bolt','aria-pressed':!!active,'aria-label':title,title,
        'aria-disabled':writing||!!fast&&!lockedBoost&&disabled||undefined,onClick:click},
        h('svg',{width:16,height:16,viewBox:'0 0 24 24','aria-hidden':true},
          h('defs',null,h('linearGradient',{id,x1:'0%',y1:'0%',x2:'88%',y2:'92%'},
            ['#ff2975','#ffb900','#1ed287','#167dff','#b32bff'].map((color,i)=>h('stop',{key:i,offset:i/4,stopColor:color})))),
          h('path',{d:'M14 2 3.9 14h7.3L10 22l10.1-12h-7.3Z',stroke:paint,fill:active?paint:'none',strokeWidth:2,strokeLinejoin:'round'}))),
      message?h('span',{className:'dx-bolt-note',role:'status'},message):null)
  }

  function modelEfforts(model,provider){
    const r=model?.reasoning
    const options=Array.isArray(r?.efforts)?r.efforts:[]
    const fast=options.find(e=>/^(?:fast|fast[-_ ]mode)$/i.test(e.id)||/^(?:快速模式|Fast Mode)$/i.test(e.name||''))
    const levels=options.filter(e=>e!==fast&&!(e.id==='off'&&e.id!==r.defaultEffort&&['deepseek-account','deepseek-official'].includes(provider)))
    const ranks=['off','minimal','low','medium','high','xhigh','max']
    const highest=levels.every(e=>ranks.includes(e.id))?
      levels.reduce((a,b)=>!a||ranks.indexOf(b.id)>ranks.indexOf(a.id)?b:a,null):levels.at(-1)
    return {fast,highest,levels}
  }

  function ModelList({snap,select,locked,openNative,close}){
    const [query,setQuery]=useState('')
    const [plans,setPlans]=useState(false)
    const [groupId,setGroupId]=useState(snap?.current?.provider)
    const root=useRef(null)
    const groups=(snap?.groups||[]).filter(g=>g.models?.length)
    const group=groups.find(g=>g.id===groupId)||groups.find(g=>g.id===snap.current?.provider)||groups[0]
    const multiple=groups.length>1
    const key=query.trim().toLowerCase()
    const choices=(plans?groups:group?.models||[]).filter(row=>[row.name,row.id].join(' ').toLowerCase().includes(key))
    const selected=row=>plans?row.id===group?.id:group.id===snap.current?.provider&&row.id===snap.current?.model
    function back(){
      if(plans){setPlans(false);setQuery('')}
      else close()
    }
    function pick(row){
      if(locked)return
      if(plans){setGroupId(row.id);setPlans(false);setQuery('');return}
      select(group.id,row,selected(row))
    }
    useLayout(()=>{
      const node=root.current
      if(!node)return
      const target=node.querySelector('[aria-checked=true]')
      const list=node.querySelector('.dx-options')
      list.scrollTop=0
      target?.scrollIntoView({block:'nearest'})
      // Focus a non-editing control on touch devices to avoid opening the keyboard.
      const control=window.matchMedia('(pointer:coarse)').matches?target||node.querySelector('button'):node.querySelector('input')
      control?.focus({preventScroll:true})
    },[plans,group?.id])
    function keyboard(e){
      if(e.key==='Escape'){
        e.preventDefault();e.stopPropagation()
        if(query)setQuery('')
        else back()
        return
      }
      if(e.key==='Enter'&&e.target.tagName==='INPUT'&&key&&choices.length){
        e.preventDefault();e.stopPropagation();pick(choices[0]);return
      }
      if(!['ArrowDown','ArrowUp'].includes(e.key))return
      e.stopPropagation();e.preventDefault()
      const nodes=Array.from(e.currentTarget.querySelectorAll('button[role=menuitemradio]:enabled'))
      const index=nodes.indexOf(e.target)
      const next=index===-1?(e.key==='ArrowUp'?nodes.length-1:0):(index+(e.key==='ArrowDown'?1:-1)+nodes.length)%nodes.length
      nodes[next]?.focus()
    }
    const caption=plans?'选择套餐':'选择模型'
    const collection=multiple?(group?.name||group?.id):'默认'
    const summary=h('span',null,h('span',null,collection),h('small',null,multiple?'套餐集（模型集）':'推荐模型集'))
    return h('div',{className:'dx-picker',onKeyDown:keyboard,ref:root},
      h('div',{className:'dx-picker-top'},
        h('input',{type:'search',value:query,placeholder:caption,'aria-label':caption,
          onChange:e=>setQuery(e.target.value)}),
        h('button',{type:'button',className:'dx-back',onClick:back,title:plans?'返回模型列表':'返回推理强度',
          'aria-label':plans?'返回模型列表':'返回推理强度'},icon('m15 5-7 7 7 7',13))),
      h('div',{className:'dx-options',role:'menu','aria-label':caption},
        !plans&&group&&!key?(multiple?h('button',{type:'button',className:'dx-collection',onClick:()=>setPlans(true),
          title:'选择套餐',disabled:locked},summary,icon('m8 5 7 7-7 7',13)):h('div',{className:'dx-collection'},summary)):null,
        choices.map(row=>h('button',{type:'button',role:'menuitemradio',key:(plans?'plan:':'model:')+row.id,
          className:'dx-choice',title:row.id,'aria-checked':selected(row),disabled:locked,onClick:()=>pick(row)},
          h('span',null,row.name||row.id),selected(row)?icon('m4 13 5 5L20 5',14):null)),
        !choices.length?h('div',{className:'dx-note'},plans?'没有匹配的套餐':'没有匹配的模型'):null,
        openNative&&(!groups.length||snap.failures?.length||snap.error)?h('button',{type:'button',onClick:openNative},'打开 DSH 模型列表'):null))
  }


  function SliderHeader({bolt,ultra,expanded,label,fixed,modelName,openModel,restore,warning,disabled,defaultName}){
    const title=fixed?'持续模式 · 已固定推理等级 '+label:label
    const modelProps=openModel?{type:'button','aria-expanded':!!expanded,onClick:openModel,
      'aria-label':title+' · 选择模型 · '+modelName}:{}
    return h('div',{className:'dx-header'},
      h('div',{className:'dx-head'},
        bolt,
        h(openModel?'button':'span',{className:'dx-model',title:title+' · '+modelName,...modelProps},
          h('strong',null,fixed?'Persistent':label),
          h('span',{className:'dx-sub'},h('span',{className:'dx-name'},modelName),
            openModel?icon('m8 5 7 7-7 7',11):null)),
        h('button',{type:'button',className:'dx-reset',disabled:disabled||fixed||!restore,
          'aria-label':'恢复默认推理等级',title:fixed?'持续模式已固定推理等级':'恢复默认推理等级 · '+defaultName,
          onClick:restore},icon('M3.5 4.5v5h5 M3.8 9a9 9 0 1 1-.4 5.2'))),
      (ultra&&!fixed)||warning?h('div',{className:'dx-warning',role:'status'},
        fixed?'持续模式可能消耗更多额度':'使用额度消耗更快'):null)
  }


  // The native range owns focus, keyboard steps and accessibility. Pointer movement
  // changes only the visual track until release, so a drag sends one selection.
  function EffortSlider({choices,index,busy,title,select,fixed,speed,modelName,openModel,defaultIndex,warning,toggle,bolt,expanded,inline}){
    const rail=useRef(null),gesture=useRef(null),keyStep=useRef(null),sky=useRef(null)
    const [preview,setPreview]=useState(null)
    const [hover,setHover]=useState(null)
    const [saving,setSaving]=useState(false)
    const sending=useRef(false)
    const last=choices.length-1
    const shown=Math.min(last,preview??index)
    const disabled=fixed||busy||saving
    const ultra=!!choices[shown]?.ultra
    const motion=fixed?'orbit':ultra?'ultra':speed?'speed':undefined
    useLayout(()=>{
      const node=fixed?sky.current:rail.current
      if(motion&&!expanded&&node?.getAnimations)return runParticles(node,ultra,speed)
    },[motion,ultra,speed,expanded])
    function point(e){
      if(disabled||e.pointerType==='touch'||gesture.current||last<1)return
      const box=rail.current.getBoundingClientRect()
      if(!box.width)return
      const gap=box.width/last
      const tick=Math.max(0,Math.min(last,Math.round((e.clientX-box.left)/gap)))
      const distance=Math.hypot(e.clientX-box.left-gap*tick,e.clientY-box.top-box.height/2)
      setHover(distance<=(tick===shown?14:Math.min(9,gap/2))?tick:null)
    }
    function reset(){
      const g=gesture.current
      gesture.current=null
      if(g?.frame)cancelAnimationFrame(g.frame)
      if(g?.input.hasPointerCapture(g.id))g.input.releasePointerCapture(g.id)
      rail.current?.removeAttribute('data-moving')
      rail.current?.style.removeProperty('--follow')
      keyStep.current=null
    }
    useEffect(()=>()=>reset(),[])
    useEffect(()=>{if((busy||fixed)&&!sending.current){reset();setPreview(null)}},[busy,fixed])
    async function commit(i){
      reset()
      if(fixed||busy||sending.current||i===index||!choices[i]){setPreview(null);return}
      sending.current=true
      setSaving(true);setPreview(i)
      try{await select(choices[i])}
      finally{sending.current=false;setPreview(null);setSaving(false)}
    }
    function move(e){
      const g=gesture.current
      if(!g||g.id!==e.pointerId)return
      g.pos=Math.max(0,Math.min(1,(e.clientX-g.left)/g.width))
      if(!g.frame)g.frame=requestAnimationFrame(()=>{
        g.frame=0
        if(gesture.current!==g||!rail.current)return
        rail.current.style.setProperty('--follow',g.pos*100+'%')
        const next=Math.round(g.pos*last)
        if(g.tick!==next){g.tick=next;setPreview(next)}
      })
    }
    function down(e){
      if(disabled||gesture.current||e.button!==0||e.isPrimary===false)return
      e.preventDefault()
      setHover(null)
      const input=e.currentTarget
      input.focus({preventScroll:true})
      const {left,width}=rail.current.getBoundingClientRect()
      if(!width)return
      input.setPointerCapture(e.pointerId)
      gesture.current={id:e.pointerId,input,left,width,tick:shown}
      rail.current.setAttribute('data-moving','')
      move(e)
    }
    function up(e){
      if(gesture.current?.id!==e.pointerId)return
      move(e)
      void commit(Math.round(gesture.current.pos*last))
    }
    function cancel(e){
      if(!gesture.current||e?.pointerId!=null&&gesture.current.id!==e.pointerId)return
      reset();setPreview(null)
    }
    const keys=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown']
    function keyDown(e){
      if(e.key==='Escape'&&(gesture.current||keyStep.current!=null)){
        e.stopPropagation();reset();setPreview(null);return
      }
      if(!keys.includes(e.key))return
      e.currentTarget.closest('.dx-pane')?.setAttribute('data-keys','')
      e.stopPropagation()
      if(disabled||gesture.current){e.preventDefault();return}
      keyStep.current=shown
    }
    function keyEnd(){
      if(keyStep.current!=null)void commit(keyStep.current)
    }
    const label=choices[shown]?.label||title
    const restore=defaultIndex<0?null:()=>{
      if(disabled)return
      rail.current?.previousElementSibling?.focus({preventScroll:true})
      void commit(defaultIndex)
    }
    return h('div',{className:'dx-effort','data-disabled':disabled||undefined,'data-motion':motion},
      h(SliderHeader,{bolt,expanded,ultra,label,fixed,modelName,openModel,restore,warning,disabled,defaultName:choices[defaultIndex]?.label||'默认'}),
      h('div',{className:'dx-effort-row'},
        last>0?h('div',{className:'dx-hit',onPointerMove:point,onPointerLeave:()=>setHover(null)},
          h('input',{type:'range',min:0,max:last,step:1,value:shown,autoFocus:!fixed&&!inline,disabled:fixed,
            title:choices[hover]?.ultra?'Ultra · 最高档 + 团队协作':choices[hover]?.label,
            'aria-label':title,'aria-valuetext':label,'aria-disabled':disabled||undefined,
            onPointerDown:down,onPointerMove:move,onPointerUp:up,onPointerCancel:cancel,onLostPointerCapture:cancel,
            onKeyDown:keyDown,onKeyUp:e=>{if(keys.includes(e.key))keyEnd()},
            onBlur:()=>{cancel();keyEnd()},
            onChange:e=>{
              if(disabled||gesture.current)return
              const i=Number(e.target.value)
              if(keyStep.current==null)void commit(i)
              else{keyStep.current=i;setPreview(i)}
            }}),
          h('div',{className:'dx-rail',ref:rail,style:{'--snap':shown/last*100+'%','--step':100/last+'%'},'aria-hidden':true},
            h('div',{className:'dx-fill'},fixed?null:trail(shown+1)),
            choices.map((c,i)=>h('i',{key:i,className:'dx-tick',title:c.label,'data-ultra':c.ultra||undefined,
              'data-hot':!disabled&&hover===i&&i!==shown||undefined,'data-filled':i<=shown||undefined,style:{left:i/last*100+'%'}})),
            h('b',{className:'dx-thumb','data-hot':!disabled&&hover===shown||undefined}))
        ):h('div',{className:'dx-unavailable'},'当前模型没有可调节的推理等级。'),
        h('div',{className:'dx-sky',ref:sky,'aria-hidden':true},fixed?stars:null),
        toggle)
    )
  }


  const styles=`
  .dx-legacy-menu{position:fixed;z-index:1000;width:min(256px,100vw - 24px);max-height:calc(100dvh - 24px);
    background:var(--dx-solid,var(--dsw-alias-bg-layer-2,Canvas));border-radius:16px;outline:none;
    box-shadow:0 0 0 1px #8080802e,0 9px 21px #0000001a,0 2px 6px #00000008;overflow:auto}
  [data-model-menu]:has([data-dshx-inline]){width:min(256px,100vw - 24px);padding:0;border-radius:16px;box-sizing:border-box;box-shadow:0 0 0 1px #8080802e,0 9px 21px #0000001a,0 2px 6px #00000008}
  [data-model-menu]:has([data-dshx-inline]) button[data-dshx-native-row]:not(:focus){display:none}
  [data-dshx-inline] .dx-pane{order:-1}
  [data-model-menu]:has([data-dshx-inline])>button[data-model-menu-pane]{margin:0 6px 5px;width:auto;align-self:stretch}
  .dx-pane{--dx-blue:#0069ca;--dx-violet:#592f9c;--dx-muted:var(--dsw-alias-label-secondary,#696969);--dx-ink:var(--dsw-alias-label-primary,#222);--dx-track:color-mix(in srgb,var(--dx-ink) 11%,transparent);--dx-ease:cubic-bezier(.2,.8,.2,1);--dx-knob:0 1px 3px #0002,0 0 0 1px #00000012;color:var(--dx-ink);padding:9px 12px 10px;min-width:0;width:100%;font-size:12px;font-weight:400;line-height:1.4;user-select:none}
  .dx-pane,.dx-pane *{box-sizing:border-box}
  .dx-pane button{appearance:none;cursor:pointer;background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;border-radius:8px;transition:color .14s,background .14s}
  .dx-pane button:hover:enabled{background:var(--dx-track)}
  .dx-pane button:disabled,.dx-pane button[aria-disabled=true]{cursor:default}
  .dx-pane svg{flex-shrink:0;display:block}
  .dx-pane[data-keys] button:focus-visible,.dx-pane[data-keys] .dx-hit input:focus-visible+.dx-rail .dx-thumb{outline:2px solid var(--dx-blue);outline-offset:2px}
  .dx-pane .dx-head{display:grid;grid-template-columns:24px minmax(0,1fr) 24px;align-items:start;text-align:center;gap:4px}
  .dx-pane .dx-head strong,.dx-pane .dx-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dx-pane .dx-head strong{font-size:14px;line-height:20px;font-weight:500;color:var(--dx-blue);transition:color .18s}
  .dx-pane[data-on] .dx-head strong{color:var(--dx-violet);font-weight:600}
  .dx-pane .dx-bolt,.dx-pane .dx-reset{display:grid;place-items:center;width:28px;height:28px;margin-top:-2px;border-radius:50%;color:var(--dx-muted)}
  .dx-pane .dx-bolt{margin-left:-3px}
  .dx-pane .dx-reset{margin-left:-1px;opacity:.78}
  .dx-pane .dx-reset:hover:enabled{color:var(--dx-ink);opacity:1}
  .dx-pane .dx-reset svg{transition:transform .24s var(--dx-ease)}
  .dx-pane .dx-reset:active:enabled svg{transform:rotate(-65deg)}
  .dx-pane .dx-sub,.dx-pane .dx-model{display:flex;align-items:center;justify-content:center;gap:1px}
  .dx-pane .dx-sub{font-size:12px;line-height:18px;color:var(--dx-muted);max-width:100%;transition:opacity .16s}
  .dx-pane .dx-model{justify-self:center;flex-direction:column;padding:1px 6px;max-width:100%;min-width:0;border-radius:7px}
  .dx-pane .dx-model:hover:enabled{background:color-mix(in srgb,var(--dx-ink) 6.5%,transparent)}
  .dx-pane .dx-model svg{opacity:.8}
  .dx-pane .dx-warning{margin-top:3px;font-size:11.5px;line-height:16px;text-align:center;color:var(--dx-muted);animation:dx-appear .2s ease-out}
  .dx-pane .dx-effort-row{direction:ltr;display:flex;align-items:center;position:relative;gap:9px;margin-top:8px;min-height:29px}
  .dx-pane .dx-hit,.dx-pane .dx-unavailable{flex:1;position:relative;display:grid;align-items:center;min-width:0;height:29px;transition:opacity .16s}
  .dx-pane .dx-unavailable{font-size:11px;color:var(--dx-muted)}
  .dx-pane .dx-hit input[type=range]{appearance:none;opacity:0;cursor:grab;position:absolute;inset:0;z-index:2;width:100%;height:100%;margin:0;touch-action:none}
  .dx-pane .dx-hit input[type=range]:active{cursor:grabbing}
  .dx-pane .dx-effort[data-disabled] input{cursor:default}
  .dx-pane .dx-rail{--x:var(--follow,var(--snap));position:relative;margin-inline:13px;height:24px;pointer-events:none}
  /* Leave a sliver for level one's light without moving any other stop.
     Keep its center inside the first tick's original hit area. */
  .dx-pane [data-motion=speed] .dx-rail{--x:max(min(22px,var(--step) * .4),var(--follow,var(--snap)))}
  .dx-pane .dx-rail::before,.dx-pane .dx-fill,.dx-pane .dx-thumb,.dx-pane .dx-tick{position:absolute;display:block;border-radius:99px}
  .dx-pane .dx-rail::before{content:"";inset:0 -13px;background:var(--dx-track);box-shadow:inset 0 0 0 .6px #80808033}
  .dx-pane .dx-fill{height:100%;left:-13px;width:calc(var(--x) + 13px);border-radius:12px 0 0 12px;background:#0788ff;transition:width .19s var(--dx-ease)}
  .dx-pane .dx-tick{top:50%;transform:translate(-50%,-50%);width:4px;height:4px;background:color-mix(in srgb,var(--dx-ink) 25%,transparent);transition:transform .14s var(--dx-ease),opacity .12s}
  .dx-pane .dx-tick[data-filled]{background:#ffffff57}
  .dx-pane [data-motion] .dx-tick[data-filled]:not([data-hot]){opacity:0;transition:opacity .26s ease-in,transform .14s var(--dx-ease)}
  .dx-pane .dx-tick[data-hot]{transform:translate(-50%,-50%) scale(2)}
  .dx-pane .dx-tick[data-hot][data-filled]{background:#ffffffc4}
  /* Reveal from the thumb toward the left with a soft edge. Keep the
     particles moving through fade-out, then stop their timelines. */
  .dx-pane .dx-trail{position:absolute;inset:0 13px 0 0;overflow:hidden;border-radius:12px 0 0 12px;
    display:none;opacity:0;mask:linear-gradient(90deg,transparent 37%,#000 63%) 0% 50% / 270% 100% no-repeat;
    transition:opacity .26s ease-out,mask-position 0s .26s,display .26s allow-discrete}
  .dx-pane [data-motion] .dx-trail{display:block;opacity:1;mask-position:100% 50%;
    transition:opacity .38s ease-out,mask-position .56s cubic-bezier(.35,.05,.18,1)}
  @starting-style{.dx-pane [data-motion] .dx-trail{opacity:0;mask-position:0% 50%}}
  .dx-pane .dx-trail i{display:block;position:absolute;border-radius:50%;background:#fff}
  .dx-pane .dx-dust{position:absolute;inset:0;mask-image:linear-gradient(90deg,transparent,#000 9px,#000 calc(100% - 9px),transparent)}
  .dx-pane .dx-dust i{box-shadow:96px 0 #fff,192px 0 #fff,288px 0 #fff;animation:dx-stream 1.2s linear infinite}
  .dx-pane .dx-beacon{width:2.8px;height:2.8px;margin:-1.4px;box-shadow:0 0 3px #fff6;animation:dx-float linear infinite}
  @keyframes dx-stream{to{transform:translateX(-96px)}}
  @keyframes dx-float{from{transform:rotate(0turn) translateX(var(--radius))}to{transform:rotate(1turn) translateX(var(--radius))}}
  .dx-pane .dx-thumb{left:var(--x);top:50%;width:27px;height:27px;transform:translate(-50%,-50%);border:1px solid #0000000e;background:#fff;transition:left .19s var(--dx-ease),transform .14s,box-shadow .14s;box-shadow:var(--dx-knob)}
  .dx-pane .dx-thumb[data-hot]{transform:translate(-50%,-50%) scale(1.07);box-shadow:0 2px 5px #0003,0 0 0 1px #00000017}
  .dx-pane .dx-rail[data-moving] .dx-thumb{transform:translate(-50%,-50%) scale(1.07);transition-property:transform,box-shadow}
  .dx-pane .dx-rail[data-moving] .dx-fill{transition:none}
  .dx-pane .dx-sky{position:absolute;inset:50% 14px auto 0;height:24px;transform:translateY(-50%) scaleX(.86);transform-origin:right center;pointer-events:none;overflow:hidden;opacity:0;border-radius:12px 0 0 12px;background:radial-gradient(ellipse 42% 160% at 51% 50%,#9163bfaa,transparent),linear-gradient(105deg,#3c216e,#4b2c7b 46%,#301353 91%);transition:opacity .16s,transform .24s var(--dx-ease)}
  .dx-pane .dx-sky i{position:absolute;left:0;top:0;display:block;border-radius:50%;background:#fff;opacity:.62;offset-rotate:0deg;animation:dx-orbit 7s linear infinite}
  .dx-pane[data-on] .dx-sky{opacity:1;transform:translateY(-50%)}
  .dx-pane[data-on] .dx-hit,.dx-pane[data-on] .dx-unavailable{opacity:0;pointer-events:none}
  .dx-pane .dx-infinity{border-radius:50%;width:28px;height:28px;z-index:2;position:relative;display:grid;flex:none;place-items:center;color:var(--dx-muted);background:transparent;border:1px solid #8884;transition:transform .16s,color .16s,background .16s,box-shadow .16s}
  .dx-pane .dx-infinity:hover:enabled{transform:scale(1.055);background:color-mix(in srgb,var(--dx-ink) 15%,transparent)}
  .dx-pane .dx-infinity:active:enabled{transform:scale(.93)}
  .dx-pane .dx-infinity[aria-checked=true],.dx-pane .dx-infinity[aria-checked=true]:hover:enabled{color:#562e9d;background:white;border-color:#5b388528;box-shadow:var(--dx-knob)}
  .dx-pane .dx-infinity[aria-checked=true]::after{content:"";position:absolute;inset:-1px;border-radius:50%;pointer-events:none;animation:dx-pulse .42s ease-out}
  .dx-pane .dx-infinity::before{content:attr(data-hint);font-size:11px;white-space:nowrap;position:absolute;bottom:calc(100% + 5px);right:-5px;background:#252526;color:white;padding:4px 8px;border-radius:7px;pointer-events:none;opacity:0;transition:opacity .1s}
  @media(hover:hover){.dx-pane .dx-infinity:hover::before{opacity:1;transition-delay:.55s}}
  .dx-pane .dx-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .dx-pane .dx-note{color:var(--dx-muted);font-size:11.5px;margin-top:8px;line-height:1.6;max-height:7em;overflow:auto;overflow-wrap:anywhere}
  .dx-pane .dx-wake{color:var(--dx-blue);padding:2px 7px;margin-left:5px;background:var(--dx-track)}
  .dx-pane [role=alert]{color:var(--dsw-alias-state-error-primary,#c34b46);font-size:11px;overflow-wrap:anywhere;margin-top:5px}
  @keyframes dx-appear{from{opacity:0;transform:translateY(3px)}}
  @keyframes dx-pulse{from{box-shadow:0 0 0 1px #9862df85}to{box-shadow:0 0 0 6px #9862df00}}
  .dx-head{position:relative}
  .dx-pane .dx-bolt[aria-pressed=true] svg{filter:drop-shadow(0 0 3px #4b6df755);animation:dx-rgb 2.9s linear infinite}
  .dx-pane .dx-bolt-note{position:absolute;inset:22px 18px auto;line-height:18px;font-size:11.5px;white-space:nowrap;pointer-events:none;animation:dx-appear .24s var(--dx-ease)}
  .dx-pane .dx-head:has(.dx-bolt-note) .dx-sub{opacity:0;transition:none}
  @keyframes dx-rgb{to{filter:drop-shadow(0 0 3px #4b6df755) hue-rotate(360deg)}}
  @keyframes dx-orbit{0%{offset-distance:0%;opacity:.45}50%{opacity:.94}100%{offset-distance:100%;opacity:.45}}
  .dx-pane [data-motion=ultra] .dx-head strong{color:light-dark(#8645e8,#c7a1ff);font-weight:600}
  .dx-pane [data-motion=ultra] .dx-fill{background:linear-gradient(102deg,#224ce8,#625cff 32%,#a47bff 62%,#7738ff)}
  .dx-pane[data-open] .dx-model svg{transform:rotate(90deg)}
  .dx-pane[data-open]{padding:4px;display:flex;flex-direction:column}
  .dx-pane[data-open] .dx-effort,.dx-pane[data-open]>.dx-note{display:none}
  .dx-pane .dx-picker{min-width:0;display:flex;flex-direction:column;min-height:0;text-align:left}
  .dx-picker-top{display:flex;min-height:26px;align-items:center;gap:4px;padding:0 3px 0 8px}
  .dx-picker .dx-picker-top input{border:0;outline:0;padding:0;height:25px;min-width:0;flex:1;background:transparent;color:var(--dx-ink);font:inherit;line-height:20px}
  .dx-picker-top input::placeholder{color:var(--dx-muted);opacity:.8}
  .dx-picker .dx-back{height:22px;width:22px;display:grid;place-items:center;color:var(--dx-muted)}
  .dx-options{max-height:min(286px,100dvh - 150px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dx-ink) 29%,transparent) transparent}
  .dx-options button,.dx-options .dx-collection{font-size:12.5px;display:flex;align-items:center;justify-content:space-between;border-radius:12px;gap:8px;width:100%;padding:5px 9px;text-align:left;min-height:29px;line-height:18px}
  .dx-options button span,.dx-options .dx-collection span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;min-width:0}
  .dx-options .dx-collection small{display:block;color:var(--dx-muted);font-size:11.5px;line-height:16px;opacity:.85}
  .dx-options .dx-choice:focus-visible{background:var(--dx-track);outline-offset:-2px}
  .dx-pane .dx-options button:hover:enabled{background:color-mix(in srgb,var(--dx-ink) 6%,transparent)}
  .dx-options .dx-note{padding:0 8px 8px}
  .dx-question{border-top:1px solid var(--dx-track);padding-top:7px;margin-top:8px;min-width:0}


  .dx-question{line-height:1.65;font-size:11.5px}
  .dx-question div{display:flex;justify-content:flex-end;gap:6px;margin-top:4px}
  .dx-question button{color:var(--dx-blue);padding:3px 7px}
  [data-model-menu]:has(.dx-pane[data-team]) button[data-model-menu-pane="agent-team"]{display:none}
  .dx-pane[data-open],.dx-pane:has(.dx-question){overflow:auto;max-height:min(352px,100dvh - 100px)}


  @supports(color:light-dark(black,white)){.dx-pane{--dx-blue:light-dark(#0069ca,#76baff);--dx-violet:light-dark(#592f9c,#c9a6ff)}}
  [data-theme=dark] .dx-pane{--dx-blue:#76baff;--dx-violet:#c9a6ff}
  @media(prefers-reduced-motion:reduce){.dx-pane *,.dx-pane *::before,.dx-pane *::after{transition:none!important;animation:none!important}}
  @media(forced-colors:active){.dx-pane .dx-thumb,.dx-pane .dx-rail::before,.dx-pane .dx-sky{border:1px solid ButtonText}.dx-pane .dx-tick,.dx-pane .dx-fill{forced-color-adjust:none;background:Highlight}.dx-pane .dx-thumb{background:Canvas}}


  `


  function usePersistent(sessionId){
    const [data,setData]=useState(null)
    const [error,setError]=useState('')
    const [pending,setPending]=useState(false)
    const api=useRef(null)
    useEffect(()=>{
      if(!sessionId)return
      let disposed=false,timer,current,writing=false,delay=2000
      function schedule(){
        clearTimeout(timer)
        if(!disposed&&!document.hidden)timer=setTimeout(()=>request(),delay)
      }
      async function request(action){
        if(disposed||writing)return
        clearTimeout(timer)
        current?.abort()
        const ctl=current=new AbortController()
        const timeout=setTimeout(()=>ctl.abort(),10000)
        writing=!!action
        if(action){setPending(true);setError('')}
        try{
          const path=action?'/action':'/status?session='+encodeURIComponent(sessionId)
          const res=await fetch(base+path,{
            method:action?'POST':'GET',cache:'no-store',credentials:'same-origin',
            headers:{'x-dsh-x-persistent':'1',...(action?{'content-type':'application/json'}:{})},
            body:action?JSON.stringify({sessionId,action}):undefined,signal:ctl.signal,
          })
          const result=await res.json().catch(()=>null)
          if(!res.ok||!result?.ok)throw new Error(result?.error||'操作未完成，请重试')
          if(disposed||current!==ctl)return
          setData(result)
          if(action){
            setError('')
            window.dispatchEvent(new CustomEvent('dshx-mode',{detail:sessionId}))
          }
          else setError(previous=>previous==='操作超时，正在核对状态'?'':previous)
          delay=result.state?.enabled?1800:5000
          return result
        }catch(err){
          if(disposed||current!==ctl)return
          if(action)setError(ctl.signal.aborted?'操作超时，正在核对状态':String(err.message||err))
          else setData(prev=>({...prev,offline:true}))
          delay=action?300:Math.min(15000,Math.max(2000,delay*1.5))
        }finally{
          clearTimeout(timeout)
          if(!disposed&&current===ctl){writing=false;current=null;setPending(false);schedule()}
        }
      }
      function visible(){
        clearTimeout(timer)
        if(!document.hidden&&!writing)void request()
      }
      const modeChanged=e=>{if(e.detail===sessionId&&!writing)void request()}
      window.addEventListener('dshx-mode',modeChanged)
      api.current=request
      document.addEventListener('visibilitychange',visible)
      void request()
      return()=>{
        disposed=true;api.current=null;clearTimeout(timer);current?.abort()
        document.removeEventListener('visibilitychange',visible)
        window.removeEventListener('dshx-mode',modeChanged)
      }
    },[sessionId])
    return {data,error,pending,run:action=>api.current?.(action)}
  }

  function InfinityButton({on,disabled,phase,run}){
    return h('button',{type:'button',role:'switch','aria-checked':on,'aria-label':'持续模式',
      className:'dx-infinity','data-phase':phase,'data-hint':on?'关闭持续模式':'持续模式','aria-disabled':disabled||undefined,
      onClick:e=>{
        if(disabled)return
        e.currentTarget?.focus({preventScroll:true})
        run(on?'stop':'enable')
      }},
      h('svg',{width:17,height:17,viewBox:'0 0 24 24',fill:'none','aria-hidden':true},
        h('path',{d:'M12 12C10 9.1 8.4 7.5 6.5 7.5a4.5 4.5 0 0 0 0 9c4.3 0 6.7-9 11-9a4.5 4.5 0 0 1 0 9c-1.9 0-3.5-1.6-5.5-4.5Z',stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',strokeLinejoin:'round'})))
  }

  function ReasoningPane({locked=false,sessionId,models,tm,openModel,dismiss,teams,useProjection,useSession,legacy=false,reportFailure=()=>{}}){
    const {data,error,pending:changing,run}=usePersistent(sessionId)
    const [directory]=useState(()=>{try{return models.directoryFor(sessionId)}catch{return null}})
    const [snap,setSnap]=useState(()=>directory?.store.getSnapshot())
    useEffect(()=>{
      if(!directory)return
      const refresh=()=>setSnap(directory.store.getSnapshot())
      const unsubscribe=directory.store.subscribe(refresh)
      refresh()
      return unsubscribe
    },[directory])
    const current=snap?.current
    const group=snap?.groups?.find(g=>g.id===current?.provider)
    const model=group?.models.find(m=>m.id===current?.model)
    const reasoning=model?.reasoning
    const {fast,highest,levels}=modelEfforts(model,current?.provider)
    const [picker,setPicker]=useState(false)
    const [writing,setWriting]=useState(false)
    const [confirm,setConfirm]=useState(null)
    const [issue,setIssue]=useState('')
    const projection=useProjection?.('agentTeam')
    const team=legacy?data?.legacyTeam:projection
    const lastUsed=useProjection?.('modelSelection')?.lastUsed
    const child=useSession?.(s=>!!s.subagent)||false
    const teamAvailable=!!(sessionId&&team&&!child&&(legacy?!data.offline:teams?.current))
    const ultra=teamAvailable&&team.enabled===true
    const identity=JSON.stringify([sessionId,current?.provider,current?.model])
    const boltSetting=React.useSyncExternalStore(subscribeBolt,()=>boltState.get(identity))
    const choices=[]
    if(reasoning?.defaultEffort===undefined)choices.push({effort:undefined,label:tm('effort.providerDefault',undefined,'Default')})
    for(const e of levels)choices.push({effort:e.id,label:e.name||e.id})
    const effective=current?.reasoningEffort??reasoning?.defaultEffort
    const fastOn=!!fast&&effective===fast.id
    let index=choices.findIndex(c=>c.effort===effective)
    if(index<0&&fastOn){
      index=choices.findIndex(c=>c.effort===boltSetting?.previous)
      if(index<0)index=0
    }else if(index<0){
      choices.push({effort:effective,label:String(effective??'默认')})
      index=choices.length-1
    }
    const pending=snap?.pending
    if(pending&&pending.provider===current?.provider&&pending.model===current?.model){
      const next=choices.findIndex(c=>c.effort===(pending.reasoningEffort??reasoning?.defaultEffort))
      if(next>=0)index=next
    }
    const allowUltra=teamAvailable&&!!model&&choices.length>0
    if(allowUltra){
      choices.push({effort:highest?.id,label:'Ultra',ultra:true})
      if(ultra)index=choices.length-1
    }
    function failure(err){
      const message=err?.code==='session/writer-held'?tm('error.sessionInUse',undefined,'会话正被其他 DSH 实例使用。'):
        String(err?.message||err?.code||'选择失败')
      setIssue(message);reportFailure(message)
      return false
    }
    async function save(provider,id,effort){
      const result=await directory.select({provider,model:id,...(effort===undefined?{}:{reasoningEffort:effort})})
      if(!result?.ok)throw result?.error||new Error('无法确认模型设置。')
    }
    async function teamSelect(enabled){
      if(legacy){
        const reply=await run(enabled?'ultra-on':'ultra-off')
        if(reply?.legacyTeam?.enabled!==enabled)throw new Error('无法确认当前会话的 Ultra 设置。')
        return
      }
      const reply=await teams.current.setEnabled(sessionId,enabled)
      if(!reply?.ok)throw reply?.error||new Error('无法确认团队协作设置。')
    }
    async function select(choice,confirmed=false){
      if(writing||locked||pending||changing||!current)return false
      if(ultra&&!choice.ultra&&!confirmed&&lastUsed){
        setConfirm(choice)
        return false
      }
      setIssue('');setWriting(true);setConfirm(null)
      const changed=effective!==(choice.effort??reasoning?.defaultEffort)
      try{
        if(changed)await save(current.provider,current.model,choice.effort)
        if(!!choice.ultra!==ultra){
          try{await teamSelect(!!choice.ultra)}
          catch(err){
            // If the switch fails, only undo an effort this action still owns.
            const latest=directory.store.getSnapshot().current
            if(changed&&latest?.provider===current.provider&&latest?.model===current.model&&
               (latest.reasoningEffort??reasoning?.defaultEffort)===(choice.effort??reasoning?.defaultEffort)){
              try{await save(current.provider,current.model,current.reasoningEffort)}
              catch{return failure(new Error('团队切换失败，原推理档位未能恢复，请检查当前设置。'))}
            }
            throw err
          }
          // Ultra selects the highest tier. Carry the lit bolt over as a
          // visual boost only after the team switch succeeds.
          if(choice.ultra&&fastOn)remember(identity,{previous:boltSetting?.previous,boost:true})
        }
        return true
      }catch(err){return failure(err)}
      finally{setWriting(false)}
    }
    async function flipFast(){
      const remembered=boltState.get(identity)?.previous
      const previous=levels.some(e=>e.id===remembered)?remembered:reasoning?.defaultEffort===fast.id?levels[0]?.id:reasoning?.defaultEffort
      const target=fastOn?previous:fast.id
      if(!await select({effort:target}))return false
      const actual=directory.store.getSnapshot().current
      if(actual?.provider!==current.provider||actual?.model!==current.model||
         (actual.reasoningEffort??reasoning?.defaultEffort)!==target)return false
      remember(identity,fastOn?undefined:{previous:effective})
      return true
    }
    function foldPicker(){
      pane.current?.querySelector('.dx-model')?.focus({preventScroll:true})
      setPicker(false)
    }
    async function chooseModel(provider,next,chosen){
      if(chosen){foldPicker();return}
      if(writing||locked||pending||changing)return
      setWriting(true);setIssue('');setConfirm(null)
      pane.current?.querySelector('.dx-model')?.focus({preventScroll:true})
      try{
        await save(provider,next.id,ultra?modelEfforts(next,provider).highest?.id:undefined)
        setPicker(false)
      }catch(err){failure(err)}
      finally{setWriting(false)}
    }


    const pane=useRef(null)
    const wasPicker=useRef(false),wasConfirming=useRef(false)
    useLayout(()=>{
      if(wasPicker.current&&!picker)pane.current?.querySelector('.dx-model')?.focus({preventScroll:true})
      if(legacy&&wasConfirming.current&&!confirm){
        pane.current?.querySelector('input[type="range"]:enabled')?.focus({preventScroll:true})
      }
      wasPicker.current=picker
      wasConfirming.current=!!confirm
    },[picker,confirm,legacy])
    const [warning,setWarning]=useState(false)
    const on=!!data?.state?.enabled
    const phase=data?.state?.phase||'off'
    const ready=!!data?.ok&&!data?.offline
    const blocked=!ready||(!on&&(locked||!!pending))
    const disabled=writing||changing||blocked
    const stateLabel={idle:'已开启',working:'进行中',resting:data?.state?.resultReady?'已交付 · 休息中':'休息中',complete:'已完成',blocked:'受阻',off:'已关闭'}[phase]
    const title=tm('menu.effort',undefined,'推理等级')
    const modelName=model?.name||current?.model||tm('menu.model',undefined,'模型')
    const adjustable=choices.length>1&&(reasoning||allowUltra)
    const defaultIndex=choices.findIndex(c=>c.effort===reasoning?.defaultEffort)
    const notice=!sessionId?'请先打开会话':data?.offline?'状态暂不可用，正在重连':
      ['resting','complete','blocked'].includes(phase)?data?.state?.status||stateLabel:''
    // A native DSH menu treats Tab on a switch as activation. Keep keyboard
    // navigation local while focus moves between the controls in this pane.
    function navigate(e){
      const el=e.currentTarget
      el.setAttribute('data-keys','')
      if(e.key==='Escape'&&(picker||confirm)){
        e.preventDefault();e.stopPropagation()
        if(confirm)setConfirm(null)
        if(picker)foldPicker()
        return
      }
      if(e.key!=='Tab')return
      const nodes=[...el.querySelectorAll('input:not([disabled]),button:not([disabled]):not([tabindex="-1"])')]
      if(openModel){
        const others=el.closest('[data-model-menu]')?.querySelectorAll('button[data-model-menu-pane]:enabled')||[]
        nodes.push(...Array.from(others).filter(node=>node.getClientRects().length))
      }
      const visible=nodes.filter(n=>n.getClientRects().length)
      const i=visible.indexOf(e.target)
      const next=visible[i+(e.shiftKey?-1:1)]
      if(i<0)return
      e.stopPropagation()
      if(next||dismiss){
        e.preventDefault()
        if(next)next.focus()
        else dismiss()
      }
    }
    useEffect(()=>{
      if(!warning)return
      const timer=setTimeout(()=>setWarning(false),1900)
      return()=>clearTimeout(timer)
    },[warning])
    // Focus after the initial status read so reopening an active session does
    // not focus and immediately disable the range (which closes a DSH menu).
    const focused=useRef(false)
    useLayout(()=>{
      // On Escape, DSH initially restores focus to its model row. Transfer
      // focus before hiding that row, or the menu closes on a null blur.
      const el=pane.current,menu=el?.closest('[data-model-menu]')
      if(openModel&&menu?.contains(document.activeElement)&&document.activeElement?.hasAttribute('data-dshx-native-row'))
        el.querySelector('.dx-model')?.focus({preventScroll:true})
    },[openModel])
    useLayout(()=>{
      if(!on)setWarning(false)
      if(!openModel||!data||focused.current)return
      focused.current=true
      const el=pane.current
      if(!el||el.closest('[data-model-menu]')?.contains(document.activeElement))return
      const target=el.querySelector('input:enabled')||el.querySelector('.dx-infinity')
      target?.focus({preventScroll:true})
    },[openModel,data,on])
    async function action(name){
      if(disabled)return
      if(name==='wake')pane.current?.querySelector('.dx-infinity')?.focus({preventScroll:true})
      const result=await run(name)
      if(name==='enable'&&result?.state?.enabled)setWarning(true)
    }
    // In either locked mode the bolt must not replace the actual reasoning tier.
    const mode=on?'持续模式':ultra?'Ultra':null
    useEffect(()=>{
      if(ready&&!mode&&boltSetting?.boost!=null)remember(identity,{previous:boltSetting.previous})
    },[ready,mode,identity,boltSetting])
    const boost=mode&&fast?value=>remember(identity,{previous:boltSetting?.previous,boost:value}):null
    const speed=fast?(boost?boltSetting?.boost??fastOn:fastOn):boltSetting==='rgb'
    const bolt=h(FastBolt,{key:identity,identity,fast,active:speed,change:flipFast,mode,lockedBoost:boost,disabled})
    const toggle=h(InfinityButton,{on,disabled,phase,run:action})
    return h('div',{className:'dx-pane',ref:pane,'data-on':on||undefined,'data-open':picker||undefined,'data-ultra':ultra||undefined,'data-team':allowUltra||undefined,onKeyDown:navigate,
      onPointerDownCapture:e=>e.currentTarget.removeAttribute('data-keys')},
      h('style',null,styles),
      h(EffortSlider,{
        key:identity,
        choices:adjustable?choices:[],index,title,modelName,openModel:snap?.groups?.length?()=>{setConfirm(null);setPicker(p=>!p)}:openModel,defaultIndex:adjustable?defaultIndex:-1,
        bolt,speed,expanded:picker,inline:!!openModel,fixed:on,busy:writing||!!confirm||changing||locked||!!pending||snap?.status==='selecting'||!!sessionId&&!data,select,warning:warning&&on,toggle,
      }),
      picker?h(ModelList,{snap,select:chooseModel,locked:locked||!!pending||writing||changing,openNative:openModel,close:foldPicker}):null,
      confirm?h('div',{className:'dx-question'},legacy?'退出 Ultra 将停止优先分工，已派出的团队任务会继续执行。':'退出 Ultra 会关闭当前会话的团队协作，可能影响进行中的任务和缓存复用。',
        h('div',null,h('button',{type:'button',onClick:()=>setConfirm(null)},'取消'),
        h('button',{type:'button',onClick:()=>void select(confirm,true)},'退出 Ultra'))):null,
      issue?h('div',{role:'alert'},issue):null,
      h('span',{className:'dx-status',role:'status'},changing?'正在更新…':ready?stateLabel:'正在读取状态'),
      notice?h('div',{className:'dx-note'},notice,
        phase==='resting'?h('button',{type:'button',className:'dx-wake',disabled,onClick:()=>action('wake')},'唤醒'):null):null,
      error?h('div',{role:'alert'},error):null)
  }


  return {apply(ctx){
    ctx.inject(['modelDirectories','slots','locale'],scope=>{
      const models=scope.modelDirectories
      const teams={current:null}
      const nativeMenu={current:false}
      scope.inject?.(['remote','remote:agentTeams'],api=>{
        const service=api.remote.agentTeams
        teams.current=service
        api.effect(()=>()=>{if(teams.current===service)teams.current=null},'dsh-x: Team mode')
      })
      const bound=scope.locale.bind('model')
      const tm=(key,params,fallback)=>{
        try{
          const value=bound(key,params)
          if(typeof value==='string'&&value!==key)return value
        }catch{}
        return fallback??key
      }
      const menuOpeners=new Map()
      const paneTitle=tm('menu.effort',undefined,'推理等级')
      scope.effect(()=>{
        if(typeof window==='undefined')return undefined
        function onClick(event){
          const target=event.target
          if(!target||typeof target.closest!=='function')return
          const button=target.closest('button')
          const menu=button?.closest('[data-model-menu]')||null
          if(!menu)return
          const openMenu=menuOpeners.get(menu)
          if(!openMenu)return
          if(button.hasAttribute('data-model-menu-pane'))return
          if((button.firstElementChild?.textContent||button.textContent||'').trim()!==paneTitle)return
          event.preventDefault()
          event.stopPropagation()
          event.stopImmediatePropagation?.()
          openMenu({key:PANE_KEY,title:paneTitle})
        }
        window.addEventListener('click',onClick,true)
        return()=>window.removeEventListener('click',onClick,true)
      },'dsh-x: persistent reasoning row bridge')
      scope.effect(()=>{
        if(typeof document==='undefined')return
        const style=document.createElement('style')
        style.textContent=edgeCss
        document.head.appendChild(style)
        return()=>style.remove()
      },'dsh-x: RGB composer border')
      scope.slots.inject('conversation.input.right',()=>scope.slots.register({
        name:'conversation.input.right',id:'dshx-rgb-edge',order:999,
      },props=>h(RgbEdge,{...props,models,nativeMenu,tm,teams})))
      scope.slots.inject('conversation.input.model.options',()=>{
        const remove=scope.slots.register({
          name:'conversation.input.model.options',id:'dshx-reasoning-bridge',order:10,
        },props=>h(ModelMenuBridge,{...props,openers:menuOpeners,paneTitle,models,tm,teams}))
        nativeMenu.current=true
        return()=>{nativeMenu.current=false;remove?.()}
      })
      scope.slots.inject('conversation.input.model.pane',()=>scope.slots.register({
        name:'conversation.input.model.pane',key:PANE_KEY,
      },props=>h(ReasoningPane,{...props,key:props.sessionId,models,tm,teams})))
    })
  }}
}
