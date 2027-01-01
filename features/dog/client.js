export function createDog(require,createVoice,createArt,createPanels,css,standalone){
  const React=require('react')
  const {createElement:h,useEffect,useLayoutEffect,useRef,useState}=React
  const art=createArt(h),{Dog,icon}=art,Panel=createPanels(React,art)
  const panel='dshx-dog',base='/plugins/dsh-x/companion/'
  const stopped=new Set(['done','error','stopped'])
  const empty={sessionId:'',nickname:'Dog',avatar:'honey',preferences:[],frontend:{},qq:{},onebot:{}}
  const callText={starting:'准备通话…',ready:'我在听',listening:'正在听你说',recognizing:'正在转写',thinking:'正在处理',speaking:'正在回答',muted:'麦克风已静音'}
  const tip=standalone?'请重新打开 Dog 独立连接。':'请重新启动 DSH Desktop，加载新版 Dog 服务。'
  async function request(route,body={},signal,recognizer){
    const stream=route.endsWith('/stream')
    const headers={'x-dsh-x-companion':'1','content-type':recognizer?'audio/wav':'application/json'}
    if(standalone)headers.authorization='Bearer '+standalone
    if(recognizer)headers['x-dog-recognizer']=recognizer
    const timeout=AbortSignal.timeout(route==='deploy/install'?930000:68000)
    const life=stream?signal:signal?AbortSignal.any([signal,timeout]):timeout
    const res=await fetch(base+route,{method:'POST',headers,cache:'no-store',credentials:'same-origin',signal:life,
      body:recognizer?body:JSON.stringify(body)})
    if(res.ok&&stream)return res
    if(res.ok&&route==='voice/speak')return res.arrayBuffer()
    let result
    try{result=await res.json()}catch{throw new Error(tip)}
    if(!res.ok)throw new Error(res.status===404||result.error==='未知操作。'?tip:result.error||'Dog 服务没有响应。')
    return result
  }
  async function streamEvents(route,sessionId,signal,receive){
    const res=await request(route+'/stream',{sessionId},signal)
    const reader=res.body.getReader(),decoder=new TextDecoder()
    let buffer=''
    try{
      while(!signal.aborted){
        const {done,value}=await reader.read()
        if(done)break
        buffer+=decoder.decode(value,{stream:true})
        let n
        while((n=buffer.indexOf('\n'))>=0){
          const line=buffer.slice(0,n)
          buffer=buffer.slice(n+1)
          if(line&&!signal.aborted)receive(JSON.parse(line))
        }
      }
    }finally{await reader.cancel().catch(()=>{})}
  }

  function Reply({text}){
    const parts=text.split(/\x60\x60\x60/)
    return parts.map((part,i)=>i%2?h('pre',{key:i},part.replace(/^[\w#+.-]*\n/,'')):
      part?h('p',{key:i},part.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/g).map((s,index)=>
        s.startsWith('**')&&s.endsWith('**')?h('strong',{key:index},s.slice(2,-2)):
        s[0]==='\x60'&&s.length>1&&s.endsWith('\x60')?h('code',{key:index},s.slice(1,-1)):s)):null)
  }
  function Message({item,avatar}){
    const [copied,setCopy]=useState(false)
    const user=item.role==='user'
    return h('div',{className:'dog-message '+item.role},
      !user&&h(Dog,{size:29,avatar}),h('div',null,user?h('p',null,item.text):h(Reply,{text:item.text}),
        user&&item.source&&item.source!=='Dog'&&h('small',null,item.source),
        !user&&h('div',{className:'dog-copy'},h('button',{type:'button',title:'复制回复','aria-label':'复制回复',onClick:async()=>{
          try{await navigator.clipboard.writeText(item.text);setCopy(true)}catch{setCopy('fail')}
        }},icon(copied===true?'check':'copy',15),copied==='fail'?'请选中文字复制':null))))
  }
  const Bubble=React.memo(Message)
  function Screen({ctx,remote,switchTo,drafts}){
    const root=useRef(),scroll=useRef(),input=useRef(),follow=useRef(true),level=useRef(),ime=useRef(false)
    const lifecycle=useRef(null),recent=useRef({}),busyRef=useRef(false),sendLock=useRef(false),revision=useRef(0)
    const instance=remote?'cloud':'dog'
    const [state,setState]=useState(empty),[cloud,setCloud]=useState({phase:'off'}),[deployBusy,markDeploy]=useState(false)
    const [loaded,setLoaded]=useState(false),[loadError,setLoadError]=useState(''),[retry,reload]=useState(0)
    const [messages,setMessages]=useState([]),[progress,setProgress]=useState(null),[live,setLive]=useState(''),[before,setBefore]=useState(null)
    const [view,setView]=useState(''),[busy,markBusy]=useState(false),[alert,warn]=useState(''),[compact,setCompact]=useState(false)
    const [memoryRevision,refreshMemory]=useState(0)
    const [attention,notifyTask]=useState(false)
    const [sendBusy,sending]=useState(false),[pending,setPending]=useState([]),[draft,setDraft]=useState(drafts.current[instance]||'')
    const [selecting,setSelecting]=useState(false),[pinned,pin]=useState(true),[online,setOnline]=useState(false)
    const [call,setCall]=useState({status:'off'}),voice=useRef(null)
    const [stopping,setStopping]=useState(false),[paging,setPaging]=useState(false)
    const sessionId=state.sessionId,active=progress&&!stopped.has(progress.phase)
    const calling=call.status!=='off',blank=!messages.length&&!live&&!pending.length&&!active
    recent.current={sessionId,progress,send,stop}
    if(!voice.current)voice.current=createVoice({request,onChange:setCall,onError:warn,
      onText:text=>recent.current.send(text,true),onInterrupt:()=>{void recent.current.stop()},
      onLevel:n=>level.current?.style.setProperty('--level',String(n))})
    function go(name){if(name==='admin')notifyTask(false);setView(name);warn('')}
    function close(){setView('');warn('')}
    function change(value){drafts.current[instance]=value;setDraft(value)}
    function openSession(target){
      void task(async()=>{
        const data=typeof target==='string'?{sessionId:target}:await request('open')
        const workspace=ctx.get('uiWorkspace')
        if(!workspace?.openSession)throw new Error('请在左侧工作区打开助理会话。')
        ctx.get('layout')?.selectPanel(null)
        await workspace.openSession(data.sessionId)
      })
    }
    useEffect(()=>{
      const c=lifecycle.current=new AbortController()
      const measure=()=>setCompact(root.current?.getBoundingClientRect().width<865)
      const ro=new ResizeObserver(measure)
      ro.observe(root.current);measure()
      return ()=>{c.abort();ro.disconnect();voice.current?.stop()}
    },[])
    function update(data){
      const {token,...info}=data
      revision.current++
      setLoaded(true);setLoadError('');setState(info)
      recent.current.sessionId=info.sessionId
    }
    useEffect(()=>{
      const c=new AbortController()
      let timer
      async function get(){
        const rev=revision.current
        try{
          const data=await request(instance+'/status',{},c.signal)
          if(!c.signal.aborted&&rev===revision.current)update(data)
        }catch(e){
          if(!c.signal.aborted&&rev===revision.current)setLoadError(e.message||'无法读取 Dog 状态。')
        }
        if(!c.signal.aborted){
          const delay=view==='wechat'||view==='qq'||view==='onebot'?1800:view==='channels'?4800:remote?60000:15000
          timer=setTimeout(get,delay)
        }
      }
      void get()
      return ()=>{c.abort();clearTimeout(timer)}
    },[instance,retry,view])
    useEffect(()=>{
      if(view!=='deploy'&&!remote)return
      const c=new AbortController()
      request('deploy/status',{},c.signal).then(data=>{if(!c.signal.aborted)setCloud(data)}).catch(()=>{})
      return ()=>c.abort()
    },[view,remote,deployBusy])
    useEffect(()=>{
      const controller=new AbortController(),signal=controller.signal
      let retryTimer
      setMessages([]);setLive('');setBefore(null);setOnline(false);setProgress(null)
      if(!sessionId)setPending([])
      if(!sessionId)return
      function receive(frame){
        voice.current?.event(frame)
        switch(frame.kind){
          case 'snapshot':{
            setOnline(true)
            setMessages(frame.messages);setBefore(frame.before)
            setLive(frame.live||'');setProgress(frame.step)
            const ids=new Set(frame.messages.map(m=>m.requestId))
            setPending(items=>items.filter(m=>!ids.has(m.id)))
            break
          }
          case 'progress':setProgress(frame.step);break
          case 'memory-updated':refreshMemory(n=>n+1);break
          case 'managed-task':notifyTask(true);break
          case 'start':setLive('');break
          case 'delta':setLive(text=>text+frame.text);break
          case 'clear':case 'end':setLive('');break
          case 'message':{
            const m=frame.message
            if(m.role==='assistant')setLive('')
            setMessages(items=>items.some(i=>i.id===m.id)?items:[...items,m])
            if(m.requestId)setPending(items=>items.filter(i=>i.id!==m.requestId))
            break
          }
          case 'switch':reload(n=>n+1);break
        }
      }
      async function connect(){
        try{await streamEvents(instance,sessionId,signal,receive)}
        catch(e){if(!signal.aborted&&/会话|重启/.test(e.message))setLoadError(e.message)}
        if(!signal.aborted){
          setOnline(false)
          if(voice.current)voice.current.stop()
          retryTimer=setTimeout(connect,2400)
        }
      }
      void connect()
      return ()=>{controller.abort();clearTimeout(retryTimer)}
    },[sessionId,instance,retry])
    useLayoutEffect(()=>{
      if(!input.current)return
      input.current.style.height='auto'
      input.current.style.height=Math.min(180,input.current.scrollHeight)+'px'
    },[draft,blank,calling])
    function bottom(){
      if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight
      follow.current=true;pin(true)
    }
    useLayoutEffect(()=>{if(follow.current)bottom()},[live,messages,progress,pending,view,calling])
    async function older(){
      if(!before||paging)return
      setPaging(true)
      try{
        const data=await request(instance+'/history',{sessionId,before})
        const node=scroll.current,old=node.scrollHeight
        follow.current=false
        setBefore(data.before);setMessages(items=>[...data.messages,...items])
        requestAnimationFrame(()=>{node.scrollTop+=node.scrollHeight-old})
      }catch(e){warn(e.message)}
      finally{setPaging(false)}
    }
    async function task(job){
      if(busyRef.current)return
      busyRef.current=true;markBusy(true);warn('')
      try{await job()}catch(e){warn(e.message||'操作失败，请重试。')}
      finally{busyRef.current=false;markBusy(false)}
    }
    async function ensure(){
      if(recent.current.sessionId)return recent.current.sessionId
      if(remote||!loaded||loadError)throw new Error('请先检查 Dog 的运行状态。')
      const data=await request('create')
      if(!data.sessionId)throw new Error('未能创建助理会话。')
      const info=await request('dog/status')
      update(info)
      return info.sessionId
    }
    function run(action,body={},done){
      return task(async()=>{
        const id=await ensure()
        if(action==='wechat/repair'){
          const current=await request(instance+'/status')
          if(current.sessionId!==id||!current.linked||current.health!=='login-expired'){
            update(current)
            throw new Error('微信连接状态已变化，请重新检查。')
          }
          update(await request(instance+'/wechat/disconnect',{sessionId:id}))
          action='wechat/connect'
        }
        const data=await request(instance+'/'+action,{...body,sessionId:id})
        update(data)
        done?.(data)
      })
    }
    function local(){
      return task(async()=>{await ensure();close();input.current?.focus()})
    }
    function deploy(action,body,done){
      return task(async()=>{
        markDeploy(true)
        try{
          const data=await request('deploy/'+action,body)
          if(action==='configure'){
            setCloud(prev=>({...prev,model:data.model}))
            if(remote)setState(prev=>({...prev,model:data.model}))
          }else if(action!=='test')setCloud(data)
          done?.(data)
          if(['stop','detach'].includes(action)&&remote)switchTo(false)
          if(['install','start','attach'].includes(action)&&data.phase==='ready')switchTo(true)
        }finally{markDeploy(false)}
      })
    }
    async function send(value,spoken=false){
      const text=value.trim()
      if(!text||sendLock.current)return
      if(remote&&state.model==='待配置'){go('deploy');return}
      sendLock.current=true;sending(true);warn('')
      const id=crypto.randomUUID()
      const requestId='dog:'+(spoken?'voice':'chat')+':'+id
      try{
        const sid=await ensure()
        if(lifecycle.current?.signal.aborted)return
        bottom()
        setPending(items=>[...items,{id:requestId,text}])
        if(!spoken)change('')
        await request(instance+'/send',{sessionId:sid,text,id,voice:spoken,steer:!remote&&!spoken&&!!active})
      }catch(e){
        setPending(items=>items.filter(m=>m.id!==requestId))
        if(!spoken&&!drafts.current[instance])change(value)
        warn(e.message||'消息未发出，请重试。')
        if(spoken)throw e
      }finally{
        sendLock.current=false;sending(false)
        if(!spoken)requestAnimationFrame(()=>input.current?.focus())
      }
    }
    async function stop(){
      if(!active||stopping)return
      setStopping(true)
      try{await request(instance+'/stop',{sessionId,turn:progress.turn})}
      catch(e){warn(e.message)}
      finally{setStopping(false)}
    }
    function begin(){
      return task(async()=>{
        await ensure()
        if(!lifecycle.current?.signal.aborted){close();await voice.current.start()}
      })
    }
    function button(name,label,onClick,props={},show=false){
      return h('button',{type:'button',title:label,'aria-label':label,onClick,...props},icon(name),show&&h('span',null,label))
    }
    const nav=(glyph,name,label)=>{
      const expired=name==='channels'&&state.linked&&state.health==='login-expired'
      return button(glyph,label,()=>view===name?close():go(name),{'aria-expanded':view===name,
          ...(name==='admin'&&attention&&view!=='admin'?{className:'dog-attention',title:'跟踪的任务有新进展','aria-description':'跟踪的任务有新进展'}:{}),
        ...(expired?{className:'dog-attention',title:'微信授权已过期，点这里重新扫码','aria-description':'微信授权已过期'}:{})},true)
    }
    const chip=(glyph,label,onClick)=>button(glyph,label,onClick,{className:'dog-chip',disabled:busy},true)
    const bar=h('header',{className:'dog-bar'},
      !standalone&&button('back','返回对话',()=>ctx.get('layout')?.selectPanel(null),{className:'dog-back'}),
      h('button',{type:'button',className:'dog-identity','aria-label':'自定义 '+state.nickname,'aria-expanded':view==='profile',onClick:()=>go('profile')},
        h(Dog,{size:32,avatar:state.avatar}),h('strong',null,state.nickname),icon('down',14)),
      h('div',{className:'dog-actions'},!remote&&nav('desktop','admin','管理'),nav('memory','memory','记忆'),nav('activity','activity','活动'),nav('link','channels','连接应用'),nav('cloud','deploy','部署')))
    const voiceButton=()=>button('voice','实时语音',begin,{className:'dog-voice dog-dark',disabled:busy||sendBusy||!!loadError||!loaded},true)
    const problem=(loadError||alert)&&!view?h('div',{className:'dog-banner',role:'alert'},loadError||alert,
      loadError?h('button',{type:'button',onClick:()=>{warn('');reload(n=>n+1)}},'重试'):button('close','关闭提示',()=>warn(''))):null
    function composer(){
      const hasText=!!draft.trim()
      const canSend=loaded&&!sendBusy&&!selecting&&!loadError&&!deployBusy
      const label=remote?(state.model||'云端'):(sessionId?'本机 · DSH':'本机')
      return h('div',{className:'dog-foot'},
        !pinned&&!blank&&button('scroll','回到最新消息',bottom,{className:'dog-up'}),
        problem,
        h('div',{className:'dog-composer'},
          h('textarea',{rows:1,maxLength:12000,'aria-label':'给 '+state.nickname+' 发消息',ref:input,
            placeholder:!loaded&&!loadError?'正在连接…':active?'补充消息或调整方向…':'给 '+state.nickname+' 发消息…',
            value:draft,onChange:e=>change(e.target.value),
            onCompositionStart:()=>{ime.current=true;setSelecting(true)},onCompositionEnd:()=>{ime.current=false;setSelecting(false)},
            onKeyDown:e=>{
              if(e.key!=='Enter'||e.shiftKey||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229||ime.current)return
              e.preventDefault()
              if(canSend&&hasText&&!e.repeat)void send(draft)
            }}),
          h('div',{className:'dog-controls'},
            h('button',{className:'dog-host',type:'button',title:sessionId?(online?'管理运行位置':'正在连接会话'):'首次发消息会自动创建本机助理',
              'data-health':loadError?'error':online?'online':'idle',onClick:()=>go('deploy')},icon(remote?'cloud':'desktop',16),
              h('span',null,label),icon('down',13)),
            draft.length>11000&&h('span',{className:'dog-count'},draft.length+'/12000'),
            h('div',{className:'dog-end'},
              active&&button('stop',stopping?'正在停止':'停止生成',stop,{className:'dog-round dog-dark',disabled:stopping}),
              (hasText||selecting)?button('send',selecting?'选字':active?'补充消息':'发送',()=>send(draft),{className:'dog-round dog-dark',disabled:!canSend||!hasText}):
                !active&&(standalone?button('send','发送',()=>send(draft),{className:'dog-round dog-dark',disabled:true}):voiceButton())))),
        blank&&h('div',{className:'dog-quick'},
          remote&&state.model==='待配置'?chip('cloud','配置模型',()=>go('deploy')):!sessionId&&!remote?chip('desktop','本机部署',local):chip('memory','我的偏好',()=>go('profile')),
          !remote&&chip('cloud','一键上云',()=>go('deploy')),
          chip('wechat','连接微信',()=>go('wechat')),chip('onebot','连接 QQ',()=>go('channels'))))
    }
    function history(){
      const needs=['approval','question'].includes(progress?.phase)
      return h('div',{className:'dog-conversation',ref:scroll,onScroll:e=>{
        const el=e.currentTarget,atEnd=el.scrollHeight-el.clientHeight-el.scrollTop<40
        follow.current=atEnd;pin(atEnd)
      }},h('div',{className:'dog-messages','aria-label':'对话记录'},
        before&&h('button',{className:'dog-more',type:'button',disabled:paging,onClick:older},paging?'正在加载…':'查看更早的消息'),
        messages.map(item=>h(Bubble,{key:item.id,item,avatar:state.avatar})),
        pending.map(m=>h('div',{className:'dog-message user',key:m.id},h('div',null,h('p',null,m.text),h('small',null,'等待接收')))),
        live&&h('div',{className:'dog-message live'},h(Dog,{size:29,avatar:state.avatar}),h('div',null,h(Reply,{text:live}))),
        (active||progress?.phase==='error'||progress?.phase==='stopped'||!online)&&h('div',{className:'dog-progress',role:'status','data-state':progress?.phase},
          h('button',{type:'button',onClick:()=>go('activity')},!online?'正在连接会话…':progress?.text),
          (needs||progress?.phase==='error')&&!remote&&h('button',{className:'dog-resolution',type:'button',onClick:openSession},'前往 DSH 处理',icon('open',15)))))
    }
    function voiceCall(){
      const caption=(live||messages.at(-1)?.text||'').slice(-116)
      return h('div',{className:'dog-call'},
        h('div',{className:'dog-call-visual',ref:level},h(Dog,{avatar:state.avatar,large:true,size:168})),
        h('h2',{role:'status'},callText[call.status]),
        h('small',null,call.status==='starting'?'正在检查麦克风和本机语音…':(call.engine==='windows'?'Windows 离线转写':'DSH 语音转写')+' · '+(remote?'文字发送到云端':'本机会话')),
        h('p',{className:'dog-call-caption'},caption||'直接说话就好，随时可以打断我。'),
        problem,
        h('div',{className:'dog-call-buttons'},
          button(call.muted?'mute':'mic',call.muted?'打开麦克风':'静音',()=>voice.current.toggle(),{'aria-pressed':call.muted,disabled:call.status==='starting'}),
          button('stop','打断回答',()=>voice.current.interrupt(),{disabled:!active&&call.status!=='speaking'}),
          button('phone','挂断',()=>voice.current.stop(),{className:'dog-hangup'})))
    }
    return h('div',{className:'dog-page',ref:root},
      h('style',null,css),
      h('main',{className:'dog-main',inert:view&&compact?'':undefined},bar,
        calling?voiceCall():blank?h('div',{className:'dog-empty'},
          h('div',{className:'dog-welcome'},h('button',{className:'dog-portrait',type:'button',onClick:()=>go('profile'),'aria-label':'更换头像'},
            h(Dog,{large:true,avatar:state.avatar,size:147})),
            h('h1',null,'嗨，我是 '+state.nickname),h('p',null,remote?state.model==='待配置'?'云端已连接，配置模型后即可开始对话。':'我在云端，随时听你说。':'今天想让我帮你做点什么？')),composer()):
          h(React.Fragment,null,history(),composer())),
      view&&compact&&h('div',{className:'dog-scrim',onClick:close}),
      view&&h(Panel,{standalone:!!standalone,view,go,close,compact,state,cloud,remote,switchTo,local,deploy,memoryRevision,
        alert,busy,progress,messages,run,query:(path,signal,args)=>request(instance+'/'+path,{...args,sessionId},signal),openNative:openSession}))
  }
  function Page({context}){
    const [remote,switchTo]=useState(!!standalone),drafts=useRef({})
    return h(Screen,{ctx:context,remote,switchTo,drafts,key:remote?'cloud':'local'})
  }
  if(standalone)return Page
  return {apply(ctx){
    ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:panel,order:-5,label:()=>'Dog 助手'},
      ({size})=>icon('paw',size||17)))
    ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panel,inject:()=>({context:ctx})},Page))
  }}
}
