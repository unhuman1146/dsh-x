// Self-contained browser factory. The account button and this main panel
// share a single identity, and the usage dashboard owns the data refresh.
export function createProfile(require, stats) {
  const React = require('react')
  const {createElement:h, useState, useEffect, useRef, useMemo} = React
  const key = 'dshx-profile'
  let identity, layout, context
  const subscribers = new Set()
  function publish(value) {
    identity = value
    for (const listener of subscribers) listener(value)
  }
  function identify(value) {
    publish(value)
    return () => { if (identity === value) publish(null) }
  }
  function select(panel) {
    try {
      const service = layout || context?.get?.('layout') || context?.layout
      if (typeof service?.selectPanel !== 'function') return false
      service.selectPanel(panel)
      return true
    } catch { return false }
  }
  const icons = {
    back:'M15 5 8 12l7 7',
    search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0M15 15l6 6',
    edit:'M14 5l5 5M3 21l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L4 16z',
    private:'M7 10V7a5 5 0 1 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2M12 14v3',
    share:'M12 16V3m-5 5 5-5 5 5M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6',
    retry:'M20 10a8 8 0 1 0 0 5M20 4v6h-6',
  }
  function icon(id) {
    return h('svg',{viewBox:'0 0 24 24',width:16,height:16,fill:'none',stroke:'currentColor',strokeWidth:1.65,
      strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:icons[id]}))
  }

  const css = `
    .dxp-page{
      --mute:var(--dsw-alias-label-secondary,#73777c);--soft:var(--dsw-alias-label-tertiary,#8b8f93);
      --line:var(--dsw-alias-border-l1,#80808029);--hover:var(--dsw-alias-interactive-bg-hover,#80808014);
      --paper:var(--dx-solid,Canvas);--blue:#0085ff;
      container-type:inline-size;display:flex;flex:1;flex-direction:column;min-width:0;min-height:0;height:100%;width:100%;
      background:var(--dsw-alias-bg-layer-1,Canvas);color:var(--dsw-alias-label-primary,CanvasText);
      line-height:1.5;font-size:13px;font-variant-numeric:tabular-nums;overflow:hidden}
    .dxp-page *{box-sizing:border-box}
    .dxp-page :where(h1,h2,p,dl,dt,dd){margin:0}
    .dxp-page button,.dxp-page input{font:inherit;color:inherit;border:0;background:none;padding:0;min-width:0}
    .dxp-page button{border-radius:9px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px}
    .dxp-page button:hover,.dxp-page button[aria-expanded=true]{background:var(--hover)}
    .dxp-page button:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
    .dxp-top{height:48px;flex-shrink:0;display:flex;align-items:center;gap:5px;padding:5px 14px 5px 8px;position:relative;z-index:5;-webkit-app-region:no-drag}
    .dxp-top>button,.dxp-actions>button{padding:6px 9px;min-height:32px}
    .dxp-top>button{color:var(--mute);padding:5px}
    .dxp-search{position:relative;width:min(256px,38%);color:var(--soft);min-width:0}
    .dxp-search>label{display:flex;align-items:center;gap:8px;padding:0 12px;height:36px;border:1px solid var(--line);border-radius:20px}
    .dxp-search input{width:100%;outline:none;color:var(--dsw-alias-label-primary,CanvasText)}
    .dxp-search input::placeholder{color:var(--soft)}
    .dxp-search label:focus-within{border-color:var(--blue)}
    .dxp-actions{margin-inline-start:auto;display:flex;align-items:center;gap:6px}
    .dxp-actions>button[data-private]{color:var(--mute)}
    .dxp-pop{position:absolute;z-index:3;top:calc(100% + 3px);right:14px;padding:14px;
      border-radius:15px;border:1px solid var(--line);box-shadow:0 6px 22px #0002;
      background:var(--paper);color:var(--dsw-alias-label-primary,CanvasText);width:min(278px,90cqw);text-align:left;overflow-wrap:anywhere}
    .dxp-pop p{margin:5px 0;color:var(--mute);white-space:pre-line;line-height:1.75}
    .dxp-pop .dxp-copy{color:var(--paper);background:var(--dsw-alias-label-primary,CanvasText);padding:6px 12px;margin-top:6px}
    .dxp-search .dxp-pop{top:calc(100% + 6px);right:auto;left:0;width:min(max(100%,215px),84cqw);padding:6px}
    .dxp-search .dxp-pop button{gap:9px;justify-content:flex-start;width:100%;padding:6px 9px;text-align:left}
    .dxp-search .dxp-pop p{margin:4px 8px}
    .dxp-search .dxp-pop small{color:var(--mute);display:block}
    .dxp-scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
    .dxp-body{width:min(736px,calc(100% - 56px));margin:0 auto;padding:clamp(38px,7cqw,82px) 0 60px}
    .dxp-hero{text-align:center;display:flex;align-items:center;flex-direction:column;word-break:break-word}
    .dxp-hero .dx-face{width:112px;height:112px;font-size:42px;border-radius:50%;object-fit:cover;overflow:hidden}
    .dxp-hero h1{margin-top:12px;font-size:23px;font-weight:600;line-height:32px}
    .dxp-hero p{color:var(--soft);margin-top:8px;font-size:13px}
    .dxp-metrics{border:1px solid var(--line);border-radius:16px;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));margin:44px 0 0;padding:12px 0}
    .dxp-metrics>div{display:flex;flex-direction:column-reverse;align-items:center;justify-content:center;gap:2px;text-align:center;font-size:12.5px;line-height:18px;padding:0 3px}
    .dxp-metrics>div+div{border-left:1px solid var(--line)}
    .dxp-metrics dt{color:var(--mute)}
    .dxp-block{margin-top:40px}
    .dxp-block h2{font-size:14px;font-weight:600;line-height:22px}
    .dxp-blockheader{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:16px}
    .dxp-tabs{display:flex;gap:13px}
    .dxp-tabs button{font-size:13px;color:var(--mute);padding:2px}
    .dxp-tabs button[aria-pressed=true]{color:inherit;font-weight:500}
    .dxp-chart{position:relative;touch-action:pan-y}
    .dxp-daygrid{display:grid;grid-template-rows:repeat(7,1fr);grid-auto-flow:column;grid-auto-columns:1fr;gap:clamp(1.2px,.39cqw,3px)}
    .dxp-daygrid button,.dxp-daygrid button:hover{background:var(--cell);width:100%;aspect-ratio:1;border-radius:clamp(1px,.5cqw,3.6px)}
    .dxp-daygrid button:is(:hover,:focus-visible),.dxp-bars button:is(:hover,:focus-visible){outline:1.5px solid currentColor;outline-offset:1px;z-index:1}
    .dxp-months{display:flex;justify-content:space-between;font-size:12px;color:var(--soft);margin-top:9px}
    .dxp-bars{height:100px;display:flex;align-items:stretch;gap:clamp(1px,.35cqw,3px)}
    .dxp-bars button{border-radius:3px;flex:1;align-items:flex-end}
    .dxp-bars i{width:100%;display:block;border-radius:3px;background:var(--blue)}
    .dxp-hint{position:absolute;bottom:calc(100% + 5px);transform:translateX(-50%);pointer-events:none;z-index:2;
      border:1px solid var(--line);box-shadow:0 2px 14px #0001;background:var(--paper);padding:6px 10px;border-radius:9px;
      max-width:100%;width:max-content;font-size:12px;line-height:18px}
    .dxp-tiles{display:flex;flex-wrap:wrap;gap:16px}
    .dxp-tiles button{border-radius:15px;width:56px;height:56px;border:1px solid var(--line);position:relative}
    .dxp-tiles button[aria-pressed=true]{border-color:var(--blue)}
    .dxp-tiles svg{width:40px;height:40px;flex:none;border-radius:11px;box-shadow:inset 0 0 0 1px #0001}
    .dxp-tiles .dxp-badge{width:40px;height:40px;color:white;background:linear-gradient(145deg,var(--start),var(--end));border-radius:11px;display:grid;place-items:center}
    .dxp-badge svg{padding:7px}
    .dxp-block .dxp-detail{display:flex;align-items:center;gap:8px;margin-top:12px}
    .dxp-detail small{font-size:12px;color:var(--mute)}
    .dxp-insight{margin-top:54px}
    .dxp-insight dl>div{display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:32px}
    .dxp-insight dt,.dxp-empty{color:var(--mute)}
    .dxp-insight dd{text-align:right}
    .dxp-info{display:flex;align-items:center;justify-content:center;gap:9px;color:var(--mute);margin-top:22px}
    .dxp-info button{padding:4px 8px}
    @container (max-width:620px){
      .dxp-body{width:calc(100% - 32px);padding-top:32px}
      .dxp-hero .dx-face{width:88px;height:88px}
      .dxp-metrics{margin-top:28px;grid-template-columns:repeat(6,1fr);gap:16px 0}
      .dxp-metrics>div{grid-column:span 2;font-size:12px}
      .dxp-metrics>div:nth-child(n+4){grid-column:span 3}
      .dxp-metrics>div:nth-child(4){border:0}
      .dxp-actions{gap:0}.dxp-actions>button{padding:7px}
      .dxp-actions>button span{display:none}
      .dxp-block{margin-top:32px}.dxp-months span:nth-child(even){display:none}
      .dxp-top{padding-inline:4px}.dxp-search{width:45%}.dxp-tiles{gap:9px}
    }
  `

  function compact(n) {
    if(!Number.isFinite(n))return '—'
    if(n<1e4)return String(n)
    // Promote a rounded 10000万 to 1亿.
    const wan=Math.round(n/100)/100
    return wan<1e4?wan+'万':Math.round(n/1e6)/100+'亿'
  }
  function duration(ms) {
    if(!Number.isFinite(ms))return '—'
    const minutes=Math.floor(ms/60000)
    if(!minutes)return Math.floor(ms/1000)+' 秒'
    return (minutes>=60?Math.floor(minutes/60)+' 小时 ':'')+minutes%60+' 分'
  }
  function summary(data) {
    const p=data?.profile
    const total=compact(data?.totals?.totalTokens),peak=compact(p?.peak)
    return [
      ['累计 Token 数',total,data?.totals?total+' Token':''],
      ['Token 用量峰值',peak,p?'单日最高 '+peak+' Token':''],
      ['最长任务用时',duration(p?.longestMs),'已结束的单轮任务中，开始到结束的最长时间'],
      ['最长连续天数',p?p.bestStreak+' 天':'—','连续产生 Token 用量的最长天数'],
      ['当前连续天数',p?p.streak+' 天':'—','截至今天的连续天数，今天尚未使用时保留昨天的记录'],
    ]
  }
  const day=86400000
  const iso=ms=>new Date(ms).toISOString().slice(0,10)
  // Work in UTC calendar coordinates for already-localized date keys.
  function series(p) {
    const today=Date.parse(p.today+'T00:00:00Z')
    const first=today-((new Date(today).getUTCDay()+6)%7+52*7)*day
    const values=new Map(p.activity.map(r=>[r.date,r.tokens]))
    const cells=[],weeks=[],months=[]
    let total=p.activity.reduce((sum,r)=>r.date<iso(first)?sum+r.tokens:sum,0)
    for(let i=0;i<371;i++){
      const time=first+i*day, date=iso(time)
      if(time>today)break
      const tokens=values.get(date)||0
      cells.push({label:date,tokens})
      if(i%7===0)weeks.push({start:date,tokens:0})
      const w=weeks.at(-1)
      w.label=w.start+' 至 '+date
      w.tokens+=tokens
      total+=tokens
      w.cumulative=total
    }
    for(let i=11;i>=0;i--)months.push((new Date(today).getUTCMonth()-i+12)%12+1+'月')
    return {cells,weeks,months}
  }
  const shades=['var(--hover)','#cce7ff','#91caff','#59adff','#0084fa','#00509d']
  function Activity({profile}){
    const [mode,change]=useState(0),[tip,show]=useState(null)
    const chart=useMemo(()=>series(profile),[profile])
    const entries=mode===0?chart.cells:chart.weeks
    const value=row=>mode===2?row.cumulative:row.tokens
    const max=Math.max(1,...entries.map(value))
    const buttons=entries.map((row,i)=>{
      const amount=value(row),label=(mode===2?'截至 '+row.label.slice(-10):row.label)+' · '+compact(amount)+' Token'
      const level=amount===0?0:Math.max(1,Math.ceil(5*Math.sqrt(amount/max)))
      const reveal=()=>show({text:label,x:((mode===0?Math.floor(i/7):i)+.5)*100/53})
      return h('button',{type:'button',key:mode+'-'+i,'aria-label':label,tabIndex:i===entries.length-1?0:-1,
        onPointerEnter:reveal,onClick:reveal,onFocus:reveal,onBlur:()=>show(null),
        onKeyDown:e=>{
          if(e.key==='Escape'){show(null);return}
          const jump=mode===0?7:1
          const offset={ArrowLeft:-jump,ArrowRight:jump,ArrowDown:1,ArrowUp:-1,Home:-i,End:entries.length-i-1}[e.key]
          if(offset===undefined)return
          e.preventDefault()
          e.currentTarget.parentElement.children[Math.max(0,Math.min(entries.length-1,i+offset))]?.focus()
        },
        style:mode===0?{'--cell':shades[level]}:undefined},
        mode?h('i',{style:{height:Math.max(2,amount/max*100)+'%',background:amount?shades[mode===2?3:4]:shades[0]}}):null)
    })
    return h('section',{className:'dxp-block'},
      h('div',{className:'dxp-blockheader'},h('h2',null,'Token 活动'),
        h('div',{className:'dxp-tabs',role:'group','aria-label':'统计方式'},
          ['每天','每周','累计总量'].map((label,i)=>h('button',{key:i,type:'button','aria-pressed':mode===i,onClick:()=>{show(null);change(i)}},label)))),
      h('div',{className:'dxp-chart',onPointerLeave:()=>show(null)},
        h('div',{className:mode?'dxp-bars':'dxp-daygrid'},buttons),
        tip?h('div',{className:'dxp-hint',role:'tooltip',style:{left:'clamp(min(50%, 150px), '+tip.x+'%, max(50%, 100% - 150px))'}},tip.text):null,
        h('div',{className:'dxp-months'},chart.months.map(label=>h('span',{key:label},label)))))
  }
  const pluginInfo={
    computer:['电脑操作','#665cf5','#3750c6','M4 4h16a2 2 0 0 1 2 2v10H2V6a2 2 0 0 1 2-2M9 20h6m-3-4v4M7 8l2 2-2 2m5 0h4'],
    video:['视频生成','#f76178','#a22ed3','M5 5h10v14H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M15 10l6-3v10l-6-3'],
    image:['图像生成','#0dcf9b','#0276c3','M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M3 17l6-6 4 4 3-3 5 5M16 7a1 1 0 1 1-2 0 1 1 0 1 1 2 0'],
    document:['文档工具','#249ffe','#1551df','M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6'],
    plugins:['插件管理','#ff9e42','#f15929','M3 9h4a3 3 0 1 1 5 0h4v4a3 3 0 1 1 0 5v3H3V9Z'],
    web:['网页工具','#30c5fe','#0a67e8','M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z'],
    timeline:['任务时间线','#00b8b7','#007773','M5 5h10m-6 7h11M5 19h8M3 3v4m4 3v4m-4 3v4'],
    team:['智能体团队','#ae69fa','#673ed2','M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20a7 6 0 0 1 14 0m0-15a4 4 0 0 1 0 7m2 2q4 1 4 6'],
    schedule:['定时任务','#fb7684','#e13242','M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v7l4 2'],
  }
  const levels={off:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'最高',default:'默认'}
  function More({profile:p}){
    const [picked,pick]=useState('')
    const tiles=p.plugins.filter(r=>Object.hasOwn(pluginInfo,r.id))
    const row=tiles.find(r=>r.id===picked)
    const percent=n=>Math.round(100*n/p.runs)+'%'
    const lines=[
      ['快速模式',p.runs?'占运行次数的 '+percent(p.fastRuns):'—'],
      ['最常用的推理强度',p.effort?(levels[p.effort.id]||'默认')+' · '+percent(p.effort.count):'—'],
      ['已探索技能数',p.skillCount],['使用的技能总数',p.skillUses]
    ]
    return h(React.Fragment,null,
      h('section',{className:'dxp-block'},h('div',{className:'dxp-blockheader'},h('h2',{title:'按已识别的插件工具调用次数排序'},'热门插件')),
        tiles.length?h('div',{className:'dxp-tiles'},tiles.map(({id,count})=>{
          const [label,start,end,path]=pluginInfo[id]
          const tip=label+' · '+count+' 次'
          return h('button',{type:'button',key:id,title:tip,'aria-label':tip,'aria-pressed':picked===id,onClick:()=>pick(id===picked?'':id)},
            h('span',{className:'dxp-badge',style:{'--start':start,'--end':end}},h('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.65,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:path}))))
        })):h('p',{className:'dxp-empty'},'还没有可识别的插件调用记录'),
        row?h('p',{className:'dxp-detail',role:'status'},pluginInfo[row.id][0],h('small',null,'调用 '+row.count+' 次')):null),
      h('section',{className:'dxp-block dxp-insight'},h('div',{className:'dxp-blockheader'},h('h2',null,'洞察')),
        h('dl',null,lines.map(([name,val])=>h('div',{key:name},h('dt',null,name),h('dd',null,val))))))
  }

  function Toolbar({account,scroll,details}) {
    const [panel,setPanel]=useState(''),[q,search]=useState(''),[result,setResult]=useState('')
    const bar=useRef(null)
    const {user,Face,edit}=account
    const handle=user.handle?'@'+user.handle:'DSH 账号'
    const match=(user.name+' '+handle).toLowerCase().includes(q.trim().toLowerCase())
    const summaryText=user.name+'  '+handle+'\n'+details.map(([label,value])=>label+'  '+value).join('\n')
    useEffect(()=>{
      if(!panel)return
      const onDown=e=>{if(!bar.current?.contains(e.target)||e.key==='Escape')setPanel('')}
      document.addEventListener('pointerdown',onDown)
      document.addEventListener('keydown',onDown)
      return()=>{document.removeEventListener('pointerdown',onDown);document.removeEventListener('keydown',onDown)}
    },[panel])
    function toggle(id){setPanel(panel===id?'':id);setResult('')}
    function choose(){search('');setPanel('');scroll.current?.scrollTo({top:0})}
    async function copy(){
      try{await navigator.clipboard.writeText(summaryText);setResult('已复制')}
      catch{setResult('无法自动复制，请选中上方文字复制。')}
    }
    return h('div',{ref:bar,className:'dxp-top'},
      h('button',{type:'button','aria-label':'返回会话',title:'返回会话',onClick:()=>select(null)},icon('back')),
      h('div',{className:'dxp-search'},
        h('label',null,icon('search'),
          h('input',{type:'search',value:q,'aria-label':'搜索本机用户',placeholder:'搜索用户',autoComplete:'off',
            onChange:e=>{search(e.target.value);setPanel('search')},onFocus:()=>setPanel('search'),onClick:()=>setPanel('search'),
            onKeyDown:e=>{if(e.key==='Enter'&&!e.nativeEvent?.isComposing&&match)choose()}})),
        panel==='search'?h('div',{className:'dxp-pop'},match?
          h('button',{type:'button',onClick:choose},h(Face,user),h('span',null,user.name,h('small',null,handle))):
          h('p',null,'本机没有匹配的用户')):null),
      h('div',{className:'dxp-actions'},
        edit?h('button',{type:'button',title:'编辑','aria-label':'编辑',onClick:()=>{setPanel('');edit()}},icon('edit'),h('span',null,'编辑')):null,
        h('button',{type:'button','data-private':'',title:'私有','aria-label':'私有','aria-expanded':panel==='private',onClick:()=>toggle('private')},icon('private'),h('span',null,'私有')),
        h('button',{type:'button',title:'分享','aria-label':'分享','aria-expanded':panel==='share',onClick:()=>toggle('share')},icon('share'),h('span',null,'分享'))),
      panel==='private'?h('div',{className:'dxp-pop'},h('strong',null,'仅自己可见'),h('p',null,'用量来自本机 DSH 会话。此页面没有公开链接，分享时只会复制你看到的摘要。')):null,
      panel==='share'?h('div',{className:'dxp-pop'},h('strong',null,'分享资料摘要'),h('p',{style:{userSelect:'text'}},summaryText),
        h('button',{type:'button',className:'dxp-copy',onClick:copy},result==='已复制'?result:'复制摘要'),
        result&&result!=='已复制'?h('p',{role:'status'},result):null):null)
  }

  function ProfilePage() {
    const [account,update]=useState(()=>identity)
    const scroll=useRef(null)
    useEffect(()=>{subscribers.add(update);update(identity);return()=>subscribers.delete(update)},[])
    const view=stats.useStats()
    const data=view.data,profile=data?.profile,details=summary(data)
    const status=!profile?(view.error?'暂时无法读取本机用量':data?'需要重新加载 DSH 统计服务':'正在读取本机用量…'):
      data.failedSessionCount?'有 '+data.failedSessionCount+' 个会话未能读取':view.error||data.stale?'正在显示上次的统计':''
    const {user,Face}=account||{}
    return h('div',{className:'dxp-page','aria-label':'个人资料'},
      h('style',null,css),
      account?h(Toolbar,{key:account.local?'local':'account',account,scroll,details}):
        h('div',{className:'dxp-top'},h('button',{type:'button',onClick:()=>select(null)},icon('back'),'返回会话')),
      h('div',{className:'dxp-scroll',ref:scroll},h('div',{className:'dxp-body'},
        account?h('div',{className:'dxp-hero'},h(Face,user),h('h1',null,user.name),h('p',null,user.handle?'@'+user.handle:'DSH 账号')):null,
        h('dl',{className:'dxp-metrics'},details.map(([label,value,hint])=>h('div',{key:label,title:hint},h('dt',null,label),h('dd',null,value)))),
        status?h('div',{role:'status',className:'dxp-info'},status,!view.busy?h('button',{type:'button',onClick:()=>stats.refreshLatest(true)},icon('retry'),'重试'):null):null,
        profile?h(Activity,{profile}):null,profile?h(More,{profile}):null)))
  }
  return {
    identify, open:()=>select(key),
    apply(ctx) {
      context=ctx
      ctx.inject?.(['layout'],scope=>scope.effect(()=>{
        layout=scope.get?.('layout')||scope.layout
        return()=>{layout=null}
      },'dsh-x: profile navigation'))
      ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key},ProfilePage))
    },
  }
}
