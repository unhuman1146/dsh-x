export function createDogPanels(React,{Dog,icon}){
  const {createElement:h,useState,useEffect,useRef}=React
  const titles={admin:'DSH 管理',memory:'墨渊记忆',profile:'自定义',activity:'活动',reminders:'定时提醒',channels:'连接应用',wechat:'微信',onebot:'个人 QQ',qq:'QQ 官方机器人',frontend:'自写前端',computer:'电脑操作',deploy:'部署与运行'}
  const phases={connecting:'连接中',online:'已连接',reconnecting:'正在重连','delivery-delayed':'发送失败',error:'连接失败','login-expired':'授权已过期'}
  const note=text=>h('p',{className:'dog-note'},text)
  const title=text=>h('h3',null,text)
  const row=(...children)=>h('div',{className:'dog-row'},...children)
  const action=(text,onClick,disabled=false,kind='')=>h('button',{type:'button',className:'dog-btn '+kind,disabled,onClick},text)
  function field(label,value,change,placeholder='',type='text',props={}){
    return h('label',{className:'dog-field'},label,h('input',{value,type,autoComplete:'off',spellCheck:false,placeholder,
      onChange:e=>change(e.target.value),...props}))
  }
  function Copy({text,label='复制'}){
    const [state,set]=useState('')
    return h('button',{type:'button',className:'dog-btn small',onClick:async()=>{
      try{await navigator.clipboard.writeText(text);set('已复制')}catch{set('请手动复制')}
    }},icon(state==='已复制'?'check':'copy',15),state||label)
  }
  function Confirm({label,help,confirm='确认断开',run,busy}){
    const [show,set]=useState(false)
    return show?h('div',{className:'dog-confirm'},note(help),row(action('取消',()=>set(false),busy),action(confirm,()=>run(),busy,'danger'))):
      action(label,()=>set(true),busy,'negative')
  }
  function channelRow(key,detail,status,go){
    const good=status==='已连接'||status==='已启用'
    return h('button',{className:'dog-channel',type:'button',onClick:()=>go(key)},
      h('span',{className:'dog-channel-icon'},icon(({computer:'desktop',frontend:'code',channels:'link',deploy:'cloud',reminders:'clock'})[key]||key,23)),
      h('span',null,h('strong',null,titles[key]),h('small',null,detail)),
      h('small',{className:good?'dog-good':''},status),icon('next',16))
  }
  function Channels({state,go}){
    const q=link=>link?.state==='online'&&!link.paired?'待配对':phases[link?.state]||'连接'
    return h('div',null,
      note('这些入口共用当前 Dog 的上下文。请只连接你自己的账号和前端。'),
      channelRow('wechat','微信扫码 · 本人私聊',state.linked?phases[state.health]||'已绑定':state.login?'扫码中':'连接',go),
      channelRow('onebot','OneBot v11',q(state.onebot),go),
      channelRow('qq','QQ 开放平台 · 私聊',q(state.qq),go),
      channelRow('frontend','HTTP · 流式接口',phases[state.frontend.state]||'启用',go),
      state.computer?.available&&channelRow('computer','本机逐次审批',state.computer.phase==='active'?'已启用':'设置',go),
      state.linked&&note('微信会同步这段会话后续的回复。QQ 和自写前端只接收自己发起的回复。'))
  }
  function Wechat({state,run,busy}){
    const [pin,setPin]=useState('')
    const {login,linked}=state
    const stage=login?.stage
    const expired=linked&&state.health==='login-expired'
    const messages={loading:'正在获取二维码…',waiting:'用本人微信扫描下方二维码。',scanned:'已扫码，请在手机上确认。',pin:'请输入手机上显示的验证码。',expired:'二维码已过期。',error:'微信连接失败，请检查网络。'}
    return h('div',null,
      note(linked?(phases[state.health]||'微信已绑定'):messages[stage]||'扫码后，在微信机器人私聊里发第一条消息，之后的回复会同步到手机。'),
      login?.image&&h('img',{className:'dog-qr',src:login.image,alt:'微信登录二维码'}),
      stage==='pin'&&field('验证码',pin,setPin,'4 至 8 位数字','text',{inputMode:'numeric',maxLength:8}),
      row(!linked&&(!stage||['expired','error'].includes(stage))&&action(stage?'刷新二维码':'微信扫码连接',()=>run('wechat/connect'),busy,'solid'),
        stage==='pin'&&action('验证',()=>run('wechat/pin',{pin}),busy||!/^\d{4,8}$/.test(pin),'solid'),
        stage&&action('取消扫码',()=>run('wechat/cancel'),busy)),
      expired&&note('微信授权已过期。重新扫码前，桌面的会话和偏好仍可照常使用。'),
      expired&&h(Confirm,{label:'重新扫码连接',help:'将先解除旧微信绑定，清空待发的微信消息并撤销电脑操作授权。对话历史、偏好和其他渠道会保留。',confirm:'解除旧绑定并扫码',busy,run:()=>run('wechat/repair')}),
      linked&&!expired&&!state.contacted&&note('现在可以在微信私聊中发第一条消息。'),
      linked&&!expired&&note('发送 /记忆 查看偏好，发送 /帮助 查看可用指令。'),
      linked&&!expired&&state.goals&&note('例如 /目标 整理项目待办'),
      linked&&!expired&&state.scheduledTasks&&note('例如 /提醒 每天 09:00 汇总今天的待办'),
      linked&&h(Confirm,{label:'解除微信绑定',help:'将停止微信收发，并撤销当前电脑操作授权。',busy,run:()=>run('wechat/disconnect')}))
  }
  function QQ({state,view,run,busy}){
    const official=view==='qq',link=state[view]
    const [address,setAddress]=useState(official?'':'ws://127.0.0.1:6700/')
    const [secret,setSecret]=useState('')
    const [time,tick]=useState(Date.now())
    useEffect(()=>{
      if(!link.code)return
      const timer=setInterval(()=>tick(Date.now()),1000)
      return ()=>clearInterval(timer)
    },[link.code])
    const left=Math.ceil((link.expires-time)/1000)
    if(link.configured)return h('div',null,
      title(phases[link.state]||'正在连接'),
      link.state==='reconnecting'&&note(official?'请检查 AppID、密钥、IP 白名单和网关权限。':'请检查通用正向 WebSocket 地址和 Access Token。'),
      link.state==='delivery-delayed'&&note('上一条回复未送达，可以在活动中查看。'),
      link.paired?note('已绑定本人私聊，不会回应群聊或其他联系人。'):
        h('div',null,note('连接成功后，在与该账号的私聊中发送下方指令。请勿把配对码发到群聊。'),
          left>0&&link.code?h('div',null,h('code',{className:'dog-code'},'/绑定 '+link.code),row(h(Copy,{key:link.code,text:'/绑定 '+link.code,label:'复制指令'}),note(left+' 秒后失效'))):
            action('重新获取配对码',()=>run(view+'/pair'),busy)),
      h(Confirm,{label:'断开连接',busy,help:'断开会清除该渠道的密钥和配对关系。',run:()=>run(view+'/disconnect')}))
    return h('div',null,
      official?note('在 QQ 开放平台为机器人开启单聊事件，并允许网关连接。填写机器人的凭据。'):
        note('启动你自己的 OneBot v11 服务，开启通用正向 WebSocket 并设置访问令牌。地址以 Dog 所在主机为准。'),
      field(official?'AppID':'正向 WebSocket',address,setAddress,official?'机器人 AppID':'ws://127.0.0.1:6700/'),
      field(official?'AppSecret':'Access Token',secret,setSecret,'仅保存在当前实例','password'),
      action('连接并配对',()=>run(view+'/connect',{[official?'appId':'url']:address,secret},()=>setSecret('')),busy||!secret||!address,'solid'),
      official&&h('a',{href:'https://q.qq.com/',target:'_blank',rel:'noopener noreferrer'},'打开 QQ 开放平台 ↗'))
  }
  function Frontend({state,run,busy,remote,cloud}){
    const api=state.frontend
    const [port,setPort]=useState('18789'),[origin,setOrigin]=useState(''),[token,setToken]=useState('')
    const url='http://127.0.0.1:'+api.port+'/v1'
    const example="fetch('"+url+"/chat/completions', {\n  method: 'POST',\n  headers: {\n    'Content-Type': 'application/json',\n    Authorization: 'Bearer ' + token\n  },\n  body: JSON.stringify({\n    model: 'dog', stream: true,\n    messages: [{role: 'user', content: '你好'}]\n  })\n})"
    if(!api.port)return h('div',null,note('只监听 127.0.0.1。密钥持有人能向当前助理发消息、使用会话上下文，务必保密。'),
      field('本机监听端口',port,setPort,'18789','text',{inputMode:'numeric'}),
      field('浏览器来源（可选）',origin,setOrigin,'http://localhost:5173'),
      note('留空时仅允许服务端调用。网页直连时填写一个精确来源。'),
      action('启用并生成密钥',()=>run('frontend/enable',{port,origin},data=>setToken(data.token)),busy||!port,'solid'))
    return h('div',null,
      title(api.state==='online'?'已启用':'监听失败，请检查端口'),
      h('code',{className:'dog-code'},url),h(Copy,{text:url,label:'复制地址'}),
      token?h('div',null,note('密钥只显示一次。请保存到你自己的密钥管理器。'),
        h('code',{className:'dog-code'},token),row(h(Copy,{text:token,label:'复制密钥'}),action('已保存',()=>setToken('')))):
        note('忘记密钥时，撤销后可重新生成。'),
      note(api.origin?'允许网页来源 '+api.origin:'仅服务端调用'),
      remote&&cloud.server&&h('div',null,note('从自己的电脑访问时，先建立 SSH 隧道。'),
        h('code',{className:'dog-code'},'ssh -N -p '+cloud.sshPort+' -L 127.0.0.1:'+api.port+':127.0.0.1:'+api.port+' '+cloud.user+'@'+cloud.server)),
      h('details',null,h('summary',null,'调用示例'),note('按 OpenAI Chat Completions 格式发送最后一条用户文本，流式响应为 SSE。不要把密钥打包进公开网页。'),
        h('code',{className:'dog-code'},example),h(Copy,{text:example})),
      h(Confirm,{label:'撤销密钥并停用',confirm:'确认撤销',help:'现有客户端将失去访问权限。',busy,run:()=>run('frontend/disable',{},()=>setToken(''))}))
  }
  function Computer({state,busy,run}){
    const pc=state.computer
    return h('div',null,note(pc.notice||(pc.phase==='active'?'已在 Windows 允许整机操作。':pc.phase==='pending'?'请在 Windows 本地面板确认。':'开启后，助理可跨应用查看窗口。点击、输入、截图仍要单独确认。')),
      pc.phase==='off'?action('开启整机操作',()=>run('computer/start'),busy,'solid'):action(pc.phase==='pending'?'取消开启':'停止电脑操作',()=>run('computer/stop'),busy,'negative'))
  }
  function Profile({state,run,busy,go}){
    const [nickname,setName]=useState(state.nickname),[avatar,setAvatar]=useState(state.avatar),[text,setText]=useState('')
    return h('div',null,
      h('div',{className:'dog-avatars'},['honey','snow','ink'].map((color,index)=>h('button',{key:color,type:'button','aria-pressed':color===avatar,
        'aria-label':['杏色','雪白','墨灰'][index],onClick:()=>setAvatar(color)},h(Dog,{size:47,avatar:color})))),
      field('名字',nickname,setName,'Dog','text',{maxLength:20}),
      action('保存资料',()=>run('profile',{nickname,avatar}),busy||!nickname.trim()||nickname===state.nickname&&avatar===state.avatar,'solid'),
      h('hr'),channelRow('memory','整理和查找文字记忆','',go),
      title('记住我的偏好'),
      state.preferences.map((item,index)=>h('div',{className:'dog-memory',key:item+index},h('span',null,item),
        h('button',{type:'button','aria-label':'忘记偏好 '+item,disabled:busy,onClick:()=>run('forget',{index,text:item})},icon('close',15)))),
      field('新增偏好',text,setText,'例如，回答时先给结论','text',{maxLength:160}),
      row(action('记住',()=>run('remember',{text},()=>setText('')),busy||!text.trim()||state.preferences.length>=16),note(state.preferences.length+' / 16')),
      h('hr'),channelRow('channels','消息渠道和电脑权限','',go),channelRow('deploy','本机与云端','',go))
  }
  function Memory({state,remote,busy,run,query,go,local,memoryRevision}){
    const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const [text,write]=useState(''),[search,find]=useState(''),[term,submit]=useState(''),[page,change]=useState(0)
    const [refresh,reload]=useState(0),[loading,wait]=useState(false)
    const id=state.sessionId,place=remote?'云端':'本机'
    // Refresh recent entries after automatic filing. Never re-run a private
    // search in the background or send it in the conversation stream.
    const recentRevision=!term&&!page?memoryRevision:0
    useEffect(()=>{
      if(!id)return
      const c=new AbortController()
      wait(true);setError('')
      query('memory/view',c.signal,{query:term,page}).then(value=>{
        if(!c.signal.aborted)setData(value)
      }).catch(e=>{
        if(!c.signal.aborted){
          setData(last=>last?{...last,items:[],canClear:false}:null)
          setError(e.message)
        }
      }).finally(()=>{if(!c.signal.aborted)wait(false)})
      return ()=>c.abort()
    },[id,term,page,refresh,recentRevision])
    const again=()=>{wait(true);reload(v=>v+1)}
    const gotoPage=n=>{wait(true);change(n)}
    const reset=()=>{find('');submit('');change(0);again()}
    function save(action,body,message){
      setNotice('')
      run('memory/'+action,body,()=>{
        if(action==='write')write('')
        setNotice(message);setData(null);reset()
      })
    }
    if(!id)return h('div',null,note('先打开 Dog 会话，再管理它的文字记忆。'),!remote&&action('本机部署',local,busy,'solid'))
    if(!data)return h('div',null,error?note(error):h('p',{role:'status'},'正在读取记忆…'),error&&action('重试',again,busy||loading))
    const ready=data.available,paused=data.mode==='off',blocked=busy||loading
    const modes=[['auto','自动'],['manual','手动'],['off','暂停']]
    const info={auto:'回答前按话题回想，聊完后整理新消息。单条消息以「/不记 」开头即可跳过。',manual:'只记下你在这里添加的内容，回答时仍会回想。',off:'暂停写入和回想。你仍可以在这里查找和清空记忆。'}
    return h('div',{className:'dog-moyuan'},
      h('div',{className:'dog-group-title'},h('strong',null,place+' · Rust 核心版'+(data.version?' '+data.version:'')),
        h('button',{type:'button',title:'刷新记忆','aria-label':'刷新记忆',onClick:()=>{setNotice('');again()},disabled:blocked},icon('refresh',17))),
      data.warning&&h('p',{className:'dog-note',role:'status'},data.warning),
      error&&h('p',{className:'dog-note',role:'alert'},error),
      h('div',{className:'dog-memory-modes',role:'group','aria-label':'记忆模式'},modes.map(([key,label])=>
        h('button',{key,type:'button','aria-pressed':data.mode===key,disabled:blocked,
          onClick:()=>data.mode!==key&&save('mode',{mode:key},'记忆模式已更新。')},label))),
      note(ready?info[data.mode]:'可提前选择模式，核心版就绪后生效。'),
      notice&&h('p',{role:'status',className:'dog-note'},notice),
      ready&&h(React.Fragment,null,
        !paused&&h('form',{onSubmit:e=>{e.preventDefault();if(text.trim()&&!blocked)save('write',{text:text.trim()},'已保存到墨渊。')}},
          field('添加记忆',text,write,'例如，我喝咖啡不加糖','text',{maxLength:12000}),
          h('button',{type:'submit',className:'dog-btn solid',disabled:blocked||!text.trim()},'记住这条')),
        h('hr'),
        h('div',{className:'dog-group-title'},h('strong',null,term||data.lookupOnly?'回想测试':'已记住的内容'),Number.isInteger(data.count)&&h('small',null,data.count+' 条')),
        h('form',{className:'dog-memory-find',onSubmit:e=>{
          e.preventDefault();if(!blocked){setNotice('');change(0);submit(search.trim());again()}
        }},field('查找记忆',search,find,'输入关键词或问题','search',{'aria-label':'查找记忆',maxLength:500}),
          h('button',{className:'dog-btn small',disabled:blocked,type:'submit'},'查找')),
        term&&action(data.lookupOnly?'清除搜索':'查看全部',reset,blocked,'small'),
          loading?h('p',{role:'status'},'正在读取记忆…'):error?null:data.items?.length?
          h('ul',{className:'dog-facts'},data.items.map(item=>h('li',{key:item.id},
            h('p',null,item.text),
            h('small',null,item.label)))):
          note(term?'没有找到相关记忆。':data.lookupOnly?'输入问题，查看墨渊会想起什么。':'这里还没有记忆。'),
        (page>0||data.more)&&row(action('上一页',()=>gotoPage(page-1),blocked||!page,'small'),
          note('第 '+(page+1)+' 页'),action('下一页',()=>gotoPage(page+1),blocked||!data.more,'small')),
        data.retrieval==='local-lexical'&&note('按文字匹配'+(data.encrypted?' · 记忆库已加密':'')),
        data.canClear&&h(Confirm,{key:data.confirm,label:'清空墨渊记忆',confirm:'确认清空',busy:blocked,
          help:'将清空当前'+place+' Dog 的全部墨渊记忆，无法撤销。聊天记录和手动偏好会保留。',
          run:()=>save('clear',{confirm:data.confirm},'墨渊记忆已清空。')})),
      h('hr'),note('本机和云端各自保存。已配对的微信、QQ 和自写前端共用当前 Dog 的记忆。只处理文字和语音转写，不保存图片、录音或视频。'),
      action('管理固定偏好',()=>go('profile'),busy,'small'))
  }
  function Reminders({state,run,busy,query}){
    const [data,setData]=useState(null),[daily,mode]=useState(false),[when,setTime]=useState('09:00'),[minutes,setMinutes]=useState('20'),[text,setText]=useState('')
    const [error,setError]=useState('')
    useEffect(()=>{
      if(!state.sessionId)return
      const c=new AbortController()
      query('reminders',c.signal).then(value=>{if(!c.signal.aborted)setData(value)}).catch(()=>{if(!c.signal.aborted)setError('未能加载这段对话的提醒。')})
      return ()=>c.abort()
    },[state.sessionId])
    const update=({reminders,timeZone})=>{setData({reminders,timeZone});setError('')}
    const valid=daily?!!when:/^[1-9]\d{0,4}$/.test(minutes)
    return h('div',null,
      note('到时将内容交给当前 Dog 处理，可能产生模型费用。'+(state.linked?'完成后同步到微信。':'你可以在对话中查看回复。')),
      row(action('稍后',()=>mode(false),false,!daily?'solid':''),action('每天',()=>mode(true),false,daily?'solid':'')),
      daily?field('每天的时间',when,setTime,'','time'):field('多少分钟后',minutes,setMinutes,'20','text',{inputMode:'numeric',maxLength:5}),
      field('提醒内容',text,setText,'例如，提醒我提交周报','text',{maxLength:1500}),
      action('添加提醒',()=>run('reminder/create',{value:(daily?'每天 '+when:minutes+'分钟')+' '+text.trim()},next=>{update(next);setText('')}),busy||!text.trim()||!valid,'solid'),
      title('当前会话的提醒'),error&&note(error),
      data?.timeZone&&note('运行时区 · '+data.timeZone),
      !error&&!data?.reminders.length&&note('还没有提醒。'),
      data?.reminders.map(item=>h('div',{className:'dog-scheduled',key:item.id},
        h('strong',null,item.title),item.scheduledAt&&note((item.kind==='daily'?'每天 · ':'下次 · ')+new Date(item.scheduledAt).toLocaleString('zh-CN',{timeZone:data.timeZone})),
        h(Confirm,{label:'取消提醒',confirm:'确认取消',help:'取消后将不再触发此提醒。',busy,run:()=>run('reminder/delete',{id:item.id},update)}))))
  }
  function Activity({progress,openNative,remote,state,query,go}){
    const [rows,setRows]=useState([]),[selected,select]=useState(null),[problem,setProblem]=useState('')
    const done=['done','error','stopped'].includes(progress?.phase)
    useEffect(()=>{
      if(!state.sessionId)return
      const controller=new AbortController()
      query('activity',controller.signal).then(({rows})=>{
        if(!controller.signal.aborted){setRows(rows);setProblem('')}
      }).catch(()=>{if(!controller.signal.aborted)setProblem('未能读取历史任务。')})
      return ()=>controller.abort()
    },[state.sessionId,progress?.turn,done])
    const current=rows.find(row=>row.turn===selected)||rows[0]
    const active=!done&&progress&&(!current||current.turn===progress.turn)
    const steps=active?progress.history.map(text=>({text})):current?.steps||[]
    const time=(at,day)=>at?new Date(at).toLocaleString('zh-CN',{...(day?{month:'numeric',day:'numeric'}:{}),hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):''
    return h('div',null,
      state.scheduledTasks&&channelRow('reminders','一次或每天','',go),
      title(current&&current!==rows[0]?'任务时间线':'最近的任务'),
      problem&&note(problem),
      !progress&&!rows.length&&!problem&&note('第一条消息发出后，这里会显示任务进度。'),
      current&&note(current.title),
      !!steps.length&&h('ol',{className:'dog-timeline'},steps.map((step,i)=>h('li',{key:i},
        step.time&&h('time',null,time(step.time)),step.text))),
      !remote&&state.sessionId&&action('打开 DSH 原会话',openNative,false,'solid'),
      rows.length>0&&title('最近的请求'),
      rows.map(row=>h('button',{key:row.turn,type:'button',className:'dog-request','aria-pressed':row.turn===current?.turn,
        onClick:e=>{select(row.turn);e.currentTarget.closest('.dog-panel-content')?.scrollTo({top:0})}},
        h('small',null,[row.source,time(row.time,true),({done:'已完成',error:'已中断',stopped:'已停止'})[row.phase]||'进行中'].filter(Boolean).join(' · ')),
        h('p',null,row.title))))
  }
  function Deploy({standalone,cloud,remote,state,busy,deploy,local,switchTo}){
    const [existing,setExisting]=useState(''),[later,defer]=useState(false)
    const [form,edit]=useState({server:cloud.server||'',user:cloud.user||'',sshPort:String(cloud.sshPort||22),port:String(cloud.port||18788),
      baseUrl:'https://api.deepseek.com',model:cloud.model||'deepseek-flash',key:''})
    const [checked,setChecked]=useState(null),[confirm,setConfirm]=useState(''),[saved,setSaved]=useState(false)
    useEffect(()=>{
      if(cloud.id)edit(prev=>({...prev,server:cloud.server,user:cloud.user,sshPort:String(cloud.sshPort),port:String(cloud.port),model:cloud.model==='待配置'?'':cloud.model,
        baseUrl:cloud.phase==='ready'?'':prev.baseUrl,key:''}))
    },[cloud.id,cloud.model])
    const input=(key,label,placeholder,type,opts)=>field(label,form[key],value=>{edit({...form,[key]:value});setChecked(null);setSaved(false)},placeholder,type,opts)
    const configured=!!cloud.id,ready=cloud.phase==='ready',stopped=cloud.phase==='stopped'
    const target={user:form.user,server:form.server,sshPort:form.sshPort,port:form.port}
    return h('div',null,
      !standalone&&h(React.Fragment,null,h('div',{className:'dog-group-title'},icon('desktop'),h('strong',null,'本机运行'),!remote&&state.sessionId&&h('small',{className:'dog-good'},'当前')),
      note('沿用 DSH 的模型、工作区与审批。退出 DSH 后暂停。'),
      remote?action('切换到本机',()=>switchTo(false),busy):!state.sessionId?action('一键本机部署',local,busy,'solid'):null,
      h('hr')),h('div',{className:'dog-group-title'},icon('cloud'),h('strong',null,standalone?'独立运行 · SSH':'我的云主机'),remote&&h('small',{className:'dog-good'},'当前')),
      note('Linux · SSH · Docker。云端独立运行文字模型和消息渠道，电脑关机后仍能回复。'),
      configured&&h('div',null,
        h('code',{className:'dog-code'},cloud.user+'@'+cloud.server+':'+cloud.sshPort+'\n'+cloud.model+' · '+({ready:'已部署',stopped:'已停止',unverified:'尚未验证',building:'正在构建',checking:'正在检查'})[cloud.phase]),
        row(ready&&!remote&&action('进入云端',()=>switchTo(true),busy,'solid'),
          action(stopped?'启动云端':'检查连接',()=>deploy(stopped?'start':'check',{id:cloud.id}),busy)),
        ready&&h('details',{open:cloud.model==='待配置'||undefined},h('summary',null,cloud.model==='待配置'?'配置云端模型':'更换模型或密钥'),
          note('重新填写完整的模型接口和密钥。为保护密钥，这里不回显旧值。'),
          input('baseUrl','接口地址','https://…/v1'),input('model','模型 ID','模型服务商提供的 ID'),input('key','API Key','新的模型密钥','password'),
          action('更新云端模型',()=>deploy('configure',{id:cloud.id,baseUrl:form.baseUrl,key:form.key,model:form.model},()=>{edit({...form,key:''});setSaved(true)}),busy||!form.baseUrl||!form.model),
          saved&&note('模型配置已更新。')),
        !standalone&&ready&&h(Confirm,{label:'停止云端',help:'停止后，云端消息渠道也会下线。历史会保留。',confirm:'停止',busy,run:()=>deploy('stop',{id:cloud.id})}),
        standalone?note('实例编号 '+cloud.id+'。关闭本地连接不会停止云端服务。'):h('details',null,h('summary',null,'实例信息与解除管理'),
          note('容器 dsh-x-dog-'+cloud.id+' · 管理端口 '+cloud.port),
          note('解除后本机将丢失管理凭据，远端容器与数据仍保留。请先停机并自行备份。'),
          field('输入主机名确认',confirm,setConfirm,cloud.server),
          action('解除管理',()=>deploy('detach',{id:cloud.id,confirm}),busy||confirm!==cloud.server,'negative'))),
      !ready&&!stopped&&h('div',null,
        note('先用系统 SSH 登录一次，确认主机指纹并配置密钥登录。NAT 主机填写映射后的 SSH 端口。'),
        input('server','服务器地址','主机名或 IPv4'),row(input('user','SSH 用户','ubuntu'),input('sshPort','SSH 端口','22','text',{inputMode:'numeric'})),
        h('details',null,h('summary',null,'高级设置'),input('port','云端管理端口','18788','text',{inputMode:'numeric'}),note('仅绑定云主机 127.0.0.1，桌面通过 SSH 转发。')),
        action('检查环境',()=>deploy('test',target,setChecked),busy||!target.user||!target.server),
        checked&&note('SSH 和 Docker 可用。'+(checked.kvm?'当前用户可访问 /dev/kvm，尚未验证虚拟机启动。':'未检测到可用的 /dev/kvm，仍可运行容器。')),
        checked&&typeof checked.memoryReady==='boolean'&&note(checked.memoryReady?
          '墨渊核心版与这台主机匹配。新部署会启用独立记忆。':
          '本机没有适配这台主机的墨渊核心版。可以部署文字对话，长期记忆暂不可用。'),
        !configured&&h('details',null,h('summary',null,'连接已有 Dog 实例'),
          field('实例编号',existing,setExisting,'16 位编号'),
          action('连接已有实例',()=>deploy('attach',{...target,id:existing.trim()}),busy||!target.user||!target.server||!/^[a-f0-9]{16}$/.test(existing.trim()))),
        title('云端模型'),h('label',null,h('input',{type:'checkbox',checked:later,onChange:e=>defer(e.target.checked)}),' 部署后再配置模型'),
        !later&&h(React.Fragment,null,note('使用兼容 Chat Completions 的接口。单独填写云端密钥，本机对话和授权不会上传。'),
        input('baseUrl','接口地址','https://…/v1'),input('model','模型 ID','模型服务商提供的 ID'),input('key','API Key','仅保存到你的云主机','password')),
        note('部署会创建镜像、持久卷和常驻容器。如已安装对应的 Linux 墨渊核心版，将一并传输程序。本机记忆不会上传。模型调用可能产生费用。'),
        action(busy?'正在处理…':configured?'重试部署':'一键上云',()=>deploy('install',later?{...target,deferModel:true}:form,()=>edit({...form,key:''})),busy||!form.user||!form.server||(!later&&(!form.model||!form.baseUrl)),'solid')))
  }
  function Admin({state,remote,query,openNative,local,cloud}){
    const labels={sessions:'查看普通会话与进度',history:'读取近期对话',dispatch:'发送任务与中途补充',control:'新建、改名、停止和唤醒',watch:'持续跟踪与定时复查',linux:'操作指定 Linux 主机'}
    const [data,show]=useState(null),[editing,edit]=useState(false),[chosen,select]=useState(Object.keys(labels))
    const [target,pick]=useState(''),[search,filter]=useState(''),[text,write]=useState(''),[minutes,setMinutes]=useState('15')
    const [repeat,setRepeat]=useState(false),[busy,lock]=useState(false),[message,say]=useState(''),[server,setServer]=useState('')
    const [user,setUser]=useState(''),[port,setPort]=useState('22'),[result,print]=useState('')
    const ref=useRef(0)
    const id=state.sessionId
    useEffect(()=>{
      if(!id||remote||busy||editing)return
      const c=new AbortController()
      let timer
      const token=++ref.current
      async function load(){
        try{
          const next=await query('admin',c.signal,{action:'view'})
          if(!c.signal.aborted&&token===ref.current)show(next)
        }catch(e){if(!c.signal.aborted)say(e.message)}
        if(!c.signal.aborted)timer=setTimeout(load,5000)
      }
      load()
      return ()=>{clearTimeout(timer);c.abort()}
    },[id,remote,busy,editing])
    if(remote)return note('请切换到本机管理 DSH。')
    if(!id)return h('div',null,note('请先创建或绑定 Dog 会话。'),action('本机部署',local))
    async function submit(op,extra={}){
      if(busy)return
      ref.current++
      lock(true);say('');print('')
      try{
        const value=await query('admin',undefined,{action:op,target,...extra})
        if(['grant','revoke'].includes(op)){
          show(value);edit(false);pick('');write('')
        }else{
          if(op==='linux_status')print(value.result.output||'主机没有返回信息')
          if(op==='goal_status')print(value.result.status)
          if(op==='read')print(value.result.messages.map(m=>(m.role==='user'?'你':'助手')+' · '+m.text).join('\n\n')||'暂无消息')
          if(op==='create')pick(value.result.sessionId)
          if(['send','steer','schedule'].includes(op))write('')
        }
        say(({grant:'管理权限已保存',revoke:'全部权限和唤醒计划已撤销',schedule:'已安排复查',send:'任务已派发',steer:'已补充到当前任务'})[op]||'操作完成')
      }catch(e){say(e.message)}
      finally{lock(false)}
    }
    function setup(){
      select(data.enabled?data.scopes:Object.keys(labels))
      const address=data.machine||cloud||{}
      setServer(address.server||'');setPort(String(address.sshPort||22));setUser(address.user||'')
      say('');print('');edit(true)
    }
    const feedback=h('div',{'aria-live':'polite'},busy?note('正在处理…'):message&&note(message))
    if(!data)return h('div',null,message?feedback:note('正在读取权限…'))
    const revoke=action('全部撤销',()=>submit('revoke'),busy,'negative')
    if(editing)return h('div',null,title('确认 Dog 的管理权限'),
      note('授权保存在本机，重启后继续生效。当前 Dog 及已配对的微信、QQ 和自写前端都能发起管理请求。对话内容与执行结果可能发给所用模型及请求渠道。'),
      Object.entries(labels).map(([k,v])=>h('label',{className:'dog-scope',key:k},
        h('input',{type:'checkbox',checked:chosen.includes(k),disabled:busy,onChange:e=>{
          const on=e.target.checked
          select(on?[...new Set([...chosen,k,...(k==='linux'?[]:['sessions'])])]:
            chosen.filter(x=>x!==k&&(k!=='sessions'||x==='linux')))
        }}),v)),
      chosen.includes('watch')&&note('撤销跟踪会删除计划。撤销派发也会取消定时唤醒。'),
      chosen.includes('linux')&&h('div',null,h('hr'),title('Linux 主机 · 可稍后绑定'),
        note('沿用本机 SSH 密钥与已核验指纹。主机状态可直接查，执行自定义脚本需确认。'),
        field('主机',server,setServer,'server.example.com'),row(field('用户名',user,setUser,'deploy'),field('SSH 端口',port,setPort,'22'))),
      row(action('取消',()=>edit(false),busy),action(chosen.length===6?'确认完整授权':'确认所选权限',()=>submit('grant',{confirm:true,scopes:chosen,machine:{server,user,sshPort:port}}),busy||!chosen.length,'solid')),
      data.enabled&&revoke,feedback)
    if(!data.enabled)return h('div',null,title('让 Dog 管理 DSH'),note('在其他普通会话派任务、追踪进度、定时唤醒，也能操作指定的 Linux 主机。首次需在本机确认，可以随时缩减或撤销。'),
      action('查看并设置权限',setup,busy,'solid'),feedback)
    const can=k=>data.active&&data.scopes.includes(k)
    const selected=data.items.find(i=>i.id===target)
    const rows=data.items.filter(r=>(r.title+' '+r.id).toLowerCase().includes(search.toLowerCase())).sort((a,b)=>Number(b.tracking)-Number(a.tracking))
    const locked=busy||['approval','question'].includes(selected?.phase)
    return h('div',null,
      row(h('strong',null,data.active?data.scopes.length+' / 6 项权限':'管理暂未就绪'),action('调整权限',setup,busy,'small'),revoke),feedback,
      data.unavailable&&note('暂时无法读取会话，仍可调整或撤销权限。'),
      can('sessions')&&h('div',null,h('hr'),title('普通会话 · '+data.tracked+' 个跟踪中'),
        field('筛选会话',search,filter,'名称或编号'),
        h('div',{className:'dog-session-list'},rows.length?rows.map(r=>h('button',{key:r.id,type:'button','aria-pressed':r.id===target,disabled:busy,onClick:()=>{pick(r.id);print('');write('');say('')}},
          h('strong',null,(r.tracking?'● ':'')+r.title),h('small',null,r.status+' · '+r.id.slice(-8)))):note('没有匹配的普通会话。')),
        selected&&h('div',{key:target},title(selected.title),note(selected.status),
          selected.next&&note('下次唤醒 '+new Date(selected.next).toLocaleString()+(selected.interval?' · 每 '+selected.interval+' 分钟':'')),
          selected.notice&&note(selected.notice),
          row(action('打开原会话',()=>openNative(target),busy),can('history')&&action('近期对话',()=>submit('read'),busy),
            can('watch')&&action(selected.tracking?'结束跟踪':'持续跟踪',()=>submit(selected.tracking?'untrack':'track'),busy)),
          can('dispatch')&&field('任务或复查指令',text,write,'例如，跑完测试后汇总失败原因'),
          row(can('dispatch')&&action(selected.running?'中途补充':'派发任务',()=>submit(selected.running?'steer':'send',{text}),locked||!text.trim()||selected.resting,'solid'),
            can('control')&&selected.resting&&action('立即唤醒',()=>submit('wake'),locked),
            can('control')&&selected.running&&action('停止任务',()=>submit('stop'),busy,'negative'),
            can('control')&&action('同工作区新建',()=>submit('create'),busy)),
          (can('history')||can('control'))&&h('details',null,h('summary',null,'原生长期目标'),
            row(can('history')&&action('查看目标',()=>submit('goal_status'),busy),
              can('control')&&action('暂停目标',()=>submit('goal_pause'),busy),
              can('control')&&can('dispatch')&&action('恢复目标',()=>submit('goal_resume'),locked||selected.running))),
          can('watch')&&can('dispatch')&&h('details',null,h('summary',null,'定时唤醒'),
            note('DSH 运行时生效。忙碌或等待审批时顺延，休息中的持续任务直接恢复。重复复查会消耗额度，直到取消。'),
            field('多少分钟后',minutes,setMinutes,'15','number',{min:1,max:525600}),
            h('label',{className:'dog-scope'},h('input',{type:'checkbox',checked:repeat,onChange:e=>setRepeat(e.target.checked)}),'按相同间隔重复'),
            row(action(selected.next?'替换计划':'安排唤醒',()=>submit('schedule',{text,minutes:Number(minutes),repeat}),busy||!text.trim()),
              selected.next&&action('取消计划',()=>submit('unschedule'),busy,'negative'))))),
      can('linux')&&h('div',null,h('hr'),title('Linux 主机'),data.machine?h('div',null,
        note(data.machine.user+'@'+data.machine.server+':'+data.machine.sshPort),
        action('查询主机状态',()=>submit('linux_status'),busy),note('回到 Dog 对话即可交代操作。')):note('在「调整权限」中绑定主机。')),
      result&&h('pre',{className:'dog-code'},result))
  }
  const panes={admin:Admin,memory:Memory,profile:Profile,activity:Activity,reminders:Reminders,channels:Channels,wechat:Wechat,qq:QQ,onebot:QQ,frontend:Frontend,computer:Computer,deploy:Deploy}
  return function Panel({view,close,go,alert,busy,...props}){
    const ref=useRef(null)
    const parent=view==='reminders'?'activity':['wechat','qq','onebot','frontend','computer'].includes(view)?'channels':''
    useEffect(()=>{
      const prev=document.activeElement
      ref.current?.querySelector('button')?.focus({preventScroll:true})
      const onKey=e=>{
        if(e.key==='Escape'&&!e.isComposing){e.stopPropagation();parent?go(parent):close()}
        if(e.key==='Tab'&&ref.current?.getAttribute('aria-modal')==='true'){
          const focus=[...ref.current.querySelectorAll('button:not(:disabled),input:not(:disabled),a,summary')].filter(el=>el.getClientRects().length)
          if(focus.length&&(e.shiftKey&&document.activeElement===focus[0]||!e.shiftKey&&document.activeElement===focus.at(-1))){
            e.preventDefault();(e.shiftKey?focus.at(-1):focus[0]).focus()
          }
        }
      }
      document.addEventListener('keydown',onKey,true)
      return ()=>{document.removeEventListener('keydown',onKey,true);prev?.focus?.({preventScroll:true})}
    },[view])
    return h('aside',{className:'dog-panel',ref,role:'dialog','aria-modal':props.compact,'aria-label':titles[view]},
      h('div',{className:'dog-panel-heading'},parent&&h('button',{type:'button',onClick:()=>go(parent),'aria-label':'返回'+titles[parent]},icon('back')),
        h('h2',null,titles[view]),h('button',{type:'button',onClick:close,'aria-label':'关闭面板'},icon('close'))),
      h('div',{className:'dog-panel-content',key:view==='memory'||view==='admin'?view+props.state.sessionId:view},h(panes[view],{view,close,go,busy,...props})),
      (alert||busy)&&h('div',{className:'dog-panel-info',role:alert?'alert':'status'},alert||'正在处理…'))
  }
}
