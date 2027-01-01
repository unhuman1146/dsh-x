// Read-only quota rings share the host cache. Credentials never enter the browser.
export function createUsage(require, profilePage, Feedback) {
    const React = require("react")
    const h = React.createElement

    const ROUTE = "/plugins/opencode-go-usage/usage"
    const AUTO_REFRESH_MS = 30_000
    const HTTP_TIMEOUT_MS = 15_000

    function clampPercent(value) {
      const number = typeof value === "number" ? value : Number(value)
      if (!Number.isFinite(number)) return 0
      return Math.min(100, Math.max(0, number))
    }

    function createUsageStore() {
      let snapshot = { data: null, error: null, refreshing: false }
      const listeners = new Set()
      let sequence = 0
      let active = null

      const emit = (patch) => {
        snapshot = { ...snapshot, ...patch }
        for (const listener of listeners) listener(snapshot)
      }

      const refresh = async (fresh) => {
        const seq = ++sequence
        if (active) active.abort()
        const controller = new AbortController()
        active = controller
        const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
        emit({ refreshing: true })
        try {
          const response = await fetch(ROUTE + (fresh ? "?fresh=1" : ""), {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            headers: { accept: "application/json" },
            signal: controller.signal,
          })
          const payload = await response.json().catch(() => null)
          if (seq !== sequence) return
          if (!response.ok) {
            const error = payload && typeof payload === "object"
              ? {
                  code: typeof payload.error === "string" ? payload.error : "HTTP",
                  status: response.status,
                  ref: typeof payload.credentialRef === "string" ? payload.credentialRef : undefined,
                }
              : { code: "HTTP", status: response.status }
            emit({ refreshing: false, error })
            return
          }
          if (!payload || payload.ok !== true) {
            const error = payload && typeof payload === "object" && typeof payload.error === "string"
              ? {
                  code: payload.error,
                  status: typeof payload.status === "number" ? payload.status : undefined,
                  ref: typeof payload.credentialRef === "string" ? payload.credentialRef : undefined,
                }
              : { code: "BAD_RESPONSE" }
            emit({ refreshing: false, error })
            return
          }
          const windows = Array.isArray(payload.windows) ? payload.windows : []
          if (windows.length === 0) {
            emit({ refreshing: false, error: { code: "BAD_RESPONSE" } })
            return
          }
          emit({
            data: {
              windows,
              checkedAt: typeof payload.checkedAt === "string" ? payload.checkedAt : new Date().toISOString(),
            },
            error: null,
            refreshing: false,
          })
        } catch {
          if (seq !== sequence) return
          emit({
            refreshing: false,
            error: { code: controller.signal.aborted ? "TIMEOUT" : "NETWORK" },
          })
        } finally {
          clearTimeout(timer)
        }
      }

      return {
        get: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        refresh,
        stop() {
          sequence += 1
          if (active) active.abort()
          active = null
          listeners.clear()
        },
      }
    }

    const usageStore = createUsageStore()

    function useUsageStore() {
      const [snapshot, setSnapshot] = React.useState(usageStore.get())
      React.useEffect(() => usageStore.subscribe(setSnapshot), [])
      return snapshot
    }

    function meterOf(data, id) {
      if (!data || !Array.isArray(data.windows)) return undefined
      return data.windows.find((window) => window && window.id === id)
    }

    // Keep only known plan windows, without retaining the cost service's state.
    let plans=new Map()
    const planListeners=new Set()
    function readPlans(state){
      const result=new Map()
      const source={...state?.codingPlans}
      if(state?.goQuota)source.go={...state.goQuota,windows:state.goQuota}
      for(const [name,plan] of Object.entries(source)){
        if(plan?.status!=='ok'||!plan.windows)continue
        const windows=[]
        for(const [id,aliases] of [['rolling',['rolling','5h']],['weekly',['weekly','7d','week']],['monthly',['monthly','month','30d','1m']]]){
          const w=aliases.map(key=>plan.windows[key]).find(Boolean)
          if(!Number.isFinite(w?.percent)||w.unlimited||w.percent<0||w.percent>100)continue
          windows.push({id,percent:w.percent,limited:w.status==='rate-limited'})
        }
        if(!windows.length&&name!=='go'){
          const single=Object.entries(plan.windows).filter(([,w])=>Number.isFinite(w?.percent)&&!w.unlimited)
          if(single.length===1)windows.push({id:'plan',percent:single[0][1].percent,limited:single[0][1].status==='rate-limited'})
        }
        if(windows.length)result.set(name.toLowerCase(),windows)
      }
      plans=result
      for(const refresh of planListeners)refresh(result)
    }
    function currentPlan(s){
      const id=s.byId?.[s.current]?.retainedBy?.mainView?s.current:Object.values(s.byId||{}).find(row=>row?.retainedBy?.mainView)?.id??s.current
      const model=s.projectionsBySession?.[id]?.values?.modelSelection
      const provider=String(model?.next?.provider??model?.lastUsed?.provider??'').toLowerCase()
      if(!provider||['go','opencode-go','opencode-go-plus','dsh-opencode-go'].includes(provider))return 'go'
      const aliases={'openai-codex':'codex','dsh-openai-codex':'codex','codex-chatgpt':'codex','claude-subscription':'anthropic','kimi-code':'kimi','minimax-code':'minimax','glm-coding-plan':'zai'}
      return aliases[provider]||provider
    }
    // cost includes the plan equivalent. apiCost is the billed-only subtotal.
    // Prefer the local amounts fixed at settlement over today's exchange rate.
    function planTotal({today,config}={}){
      if(!today||!config||!Number.isFinite(today.cost)||!Number.isFinite(today.apiCost))return null
      const suffix=({CNY:'Cny',EUR:'Eur'})[config.currency]
      const rate=config.exchangeRate>0?Number(config.exchangeRate):1
      function amount(field){
        const frozen=suffix&&today[field+suffix]
        return Number.isFinite(frozen)&&(frozen>0||today[field]===0)?frozen:today[field]*rate
      }
      const total=Math.max(0,amount('cost')-amount('apiCost'))
      if(!Number.isFinite(total))return null
      const digits=Math.max(0,Math.min(10,Number.isInteger(config.decimals)?config.decimals:4))
      const precision=total>0&&total<10**(-digits)?digits+2:digits
      const value=Number(total.toFixed(precision))
      return (config.symbol||({CNY:'¥',EUR:'€'})[config.currency]||'$')+value
    }

    function observePlan(api){
      if(typeof document==='undefined'||typeof api?.getLocalState!=='function')return
      const selector='[data-cm-display="today"] [data-cm-today="cost"]'
      let active=true,reading=false,timer,latestPrice
      const previousTitles=new WeakMap()
      function clear(el){
        el.removeAttribute('data-dx-plan')
        el.style.removeProperty('--dx-today-size')
        const old=previousTitles.get(el)
        if(old!=null)el.title=old
        else el.removeAttribute('title')
        previousTitles.delete(el)
      }
      function display(){
        for(const el of document.querySelectorAll(selector)){
          if(!latestPrice){if(el.hasAttribute('data-dx-plan'))clear(el);continue}
          if(!el.hasAttribute('data-dx-plan')){
            el.style.setProperty('--dx-today-size',getComputedStyle(el).fontSize)
            previousTitles.set(el,el.getAttribute('title'))
          }
          el.setAttribute('data-dx-plan',latestPrice)
          el.title='今日套餐折算价格 '+latestPrice
        }
      }
      // The sidebar and the cost meter mount independently of one another.
      const observer=new MutationObserver(changes=>{
        if(changes.some(change=>Array.from(change.addedNodes).some(node=>
          node.nodeType===1&&(node.matches(selector)||node.querySelector(selector)))))display()
      })
      const watch=()=>document.querySelectorAll('[class*="_footArea"]').forEach(el=>
        observer.observe(el,{childList:true,subtree:true}))
      async function refresh(){
        clearTimeout(timer)
        if(!active||document.hidden||reading)return
        if(!document.querySelector(selector)&&!document.querySelector('[data-dx-quota-mount]')){
          timer=setTimeout(refresh,2500)
          return
        }
        watch()
        reading=true
        let price,snapshot
        try{
          const result=await api.getLocalState()
          if(active&&result?.ok){snapshot=result.value;price=planTotal(snapshot)}
        }catch{}finally{reading=false}
        if(!active)return
        latestPrice=price
        readPlans(snapshot)
        display()
        timer=setTimeout(refresh,60000)
      }
      document.addEventListener('visibilitychange',refresh)
      void refresh()
      return()=>{
        active=false;clearTimeout(timer);observer.disconnect();readPlans(null)
        document.removeEventListener('visibilitychange',refresh)
        for(const el of document.querySelectorAll(selector+'[data-dx-plan]'))clear(el)
      }
    }

    // The sidebar owns the More menu. Add a sibling control so clicking the
    // quota never activates More or creates a nested button.
    let portal
    try { portal = require("react-dom").createPortal } catch {}
    const ringCSS = `
      /* DSH uses an alpha menu fill for the backing, the panel and its blur.
         Use opaque theme colors on every layer, including body portals. */
      body:has([data-dx-quota-mount]),[data-menu-material],[role="dialog"],[role="tooltip"],.dx-profile,.dxp-page,
      .dx-quota-detail,[data-dx-account-menu]{
        --dx-solid:var(--dsw-alias-bg-layer-2,Canvas);
        --dsw-menu-surface-fill:var(--dx-solid)!important;
        --dsw-specific-menu:var(--dx-solid)!important;
        --dsw-menu-backdrop-filter:none!important
      }
      @supports(color:rgb(from red r g b / 1)){
        body:has([data-dx-quota-mount]),[data-menu-material],[role="dialog"],[role="tooltip"],.dx-profile,.dxp-page,
        .dx-quota-detail,[data-dx-account-menu]{--dx-solid:rgb(from var(--dsw-alias-bg-layer-2,Canvas) r g b / 1)}
      }
      [data-menu-material],[data-menu-material]>[class$="_material"],.dx-profile,
      [data-dx-account-menu],.dx-quota .dx-quota-detail{background:var(--dx-solid)!important;backdrop-filter:none!important}
  [data-cm-display="today"] [data-cm-today="cost"][data-dx-plan]{font-size:0}
  [data-cm-display="today"] [data-cm-today="cost"][data-dx-plan]::after{content:attr(data-dx-plan);font-size:var(--dx-today-size,12px);font-variant-numeric:tabular-nums}

      .dx-quota{position:relative;flex:none;display:inline-flex;align-items:center;gap:4px;order:1;margin-inline-start:auto;color:var(--dsw-alias-label-secondary,#70747c)}

      [class$="_triggerRow"]:has(>.dx-quota){gap:6px}
      [class$="_triggerRow"]>.dx-quota{margin-inline-end:4px}
      [class$="_settingsArea"] button[data-signed-out][aria-haspopup="menu"]:not([data-collapsed=true]){
        height:34px;gap:7px;padding:5px 8px;border:0;border-radius:10px;font-size:13px;min-width:0}
      [class$="_settingsArea"] button[data-signed-out][aria-expanded=true]{background-color:var(--dsw-alias-interactive-bg-hover,#80808016)}
      [class$="_settingsArea"] button[data-signed-out] [class$="_avatar"]{height:20px;width:20px;overflow:hidden}
      button[data-signed-out=true]:has(>.dx-identity)>:not(.dx-identity){display:none}
      .dx-identity{display:inline-flex;min-width:0;gap:7px;align-items:center;pointer-events:none;color:inherit}
      .dx-face{display:inline-grid;place-items:center;flex:none;box-sizing:border-box;border-radius:50%;width:20px;height:20px;
        color:#43515d;background:linear-gradient(140deg,#e3e8ee,#bcc7d2);font:600 11px/1 system-ui;object-fit:cover;overflow:hidden}
      .dx-account-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      [data-dx-account-menu][role=menu]{
        box-sizing:border-box;width:var(--dx-account-width,244px);max-width:calc(100vw - 20px);min-width:0;
        padding:6px;border-radius:17px;color:var(--dsw-alias-label-primary,CanvasText);
        background:var(--dsw-specific-menu,Canvas);box-shadow:0 0 0 1px #8080801a,0 5px 22px #00000016}
      [data-dx-account-menu][role=menu] button[role=menuitem]{display:flex;align-items:center;box-sizing:border-box;
        gap:9px;font-size:13px;line-height:20px;min-height:30px;padding:5px 10px;border-radius:9px}
      [data-dx-account-menu] button[role=menuitem] svg{width:15px;height:15px}
      [data-dx-account-menu] [class$="_itemIcon"]{width:15px;min-width:15px}
      [data-dx-account-menu] [class$="_itemWrap"]:has([data-icon="dsw-icon-paper-plane-outline-regular"])::before{
        content:"";display:block;border-top:1px solid var(--dsw-alias-border-secondary,#80808029);margin:4px 6px}
      .dx-account-header{display:flex;align-items:center;gap:8px;padding:7px 4px 9px;
        border-bottom:1px solid var(--dsw-alias-border-secondary,#80808029);margin:0 6px 4px}
      .dx-account-header>span:last-child{display:flex;min-width:0;flex-direction:column;gap:1px;font-size:13px;line-height:18px}
      .dx-account-header small{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#888)}
      .dx-account-entry{appearance:none;width:100%;text-align:left;color:inherit;background:none;border:none;font:inherit;cursor:pointer}
      .dx-account-entry:hover,.dx-account-entry:focus-visible{background:var(--dsw-alias-interactive-bg-hover,#80808016)}
      .dx-profile{font:inherit;box-sizing:border-box;border:1px solid #80808030;border-radius:20px;padding:20px;color:var(--dsw-alias-label-primary,CanvasText);
        background:var(--dsw-specific-menu,Canvas);width:min(328px,90vw);box-shadow:0 12px 60px #0002}
      .dx-profile::backdrop{background:#13171b45}
      .dx-profile h3{font-size:16px;margin:0 0 15px}
      .dx-profile .dx-face{width:42px;height:42px;font-size:18px}
      .dx-profile div{display:flex;align-items:center;gap:8px;margin:8px 0 15px}
      .dx-profile button,.dx-profile input{font:inherit;font-size:13px;color:inherit;padding:7px 11px;border:1px solid #80808035;border-radius:9px;background:none}
      .dx-profile button{cursor:pointer}
      .dx-profile button:hover{background:var(--dsw-alias-interactive-bg-hover,#80808014)}
      .dx-profile input[type=text]{width:100%;box-sizing:border-box;margin:6px 0}
      .dx-profile label{font-size:13px}
      .dx-profile small{display:block;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#84868a)}
      .dx-profile div:last-child{justify-content:flex-end;margin:18px 0 0}
      .dx-profile button[type=submit]{color:var(--dsw-specific-menu,Canvas);background:var(--dsw-alias-label-primary,CanvasText)}
      .dx-profile button:disabled{opacity:.45;cursor:default}
      .dx-profile small[role=alert]{color:var(--dsw-alias-state-error-primary,#c14545)}


      .dx-quota button{appearance:none;cursor:pointer;color:inherit;display:inline-flex;gap:5px;align-items:center;background:none;border:0;border-radius:10px;padding:3px}
      .dx-quota button:hover,.dx-quota button[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover,#80808016)}
      .dx-quota svg{display:block;flex:none}
      .dx-quota .dx-quota-detail{position:absolute;z-index:35;right:0;bottom:calc(100% + 7px);width:max-content;max-width:min(230px,85vw);background:var(--dsw-specific-menu,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:0 0 0 1px #80808027,0 6px 22px #0002;padding:11px 13px;border-radius:13px;display:none;font-size:12px;line-height:1.7;pointer-events:none;font-variant-numeric:tabular-nums}
      .dx-quota .dx-quota-detail b{font-size:12px;font-weight:550;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .dx-quota .dx-quota-detail div{display:flex;gap:20px;justify-content:space-between}
      .dx-quota .dx-quota-detail small{display:block;color:var(--dsw-alias-label-secondary,#81848a);font-size:11px}
      .dx-quota button[aria-expanded=true]+.dx-quota-detail,.dx-quota button:focus-visible+.dx-quota-detail{display:block}
      @media(hover:hover){.dx-quota button:hover+.dx-quota-detail{display:block}}
      .dx-quota[data-rail] button{flex-direction:column}
      .dx-quota[data-rail] .dx-quota-detail{right:auto;left:0}
      @media(prefers-reduced-motion:no-preference){.dx-quota circle{transition:stroke-dasharray .42s ease,stroke .3s}}
    `
    function available(meter) {
      return meter.limited ? 0 : 100 - clampPercent(meter.percent)
    }
    function QuotaRing({meters}) {
      const split = meters.length === 2
      return h("svg", {width:26, height:26, viewBox:"0 0 26 26", "aria-hidden":true},
        meters.map((meter, index) => {
          const span = split ? 92 * (index ? .65 : .35) : 100
          const angle = split ? (index ? 90 : -90) - span * 1.8 : -90
          // A clockwise circle starts the upper arc at the left, but the
          // lower arc at the right. Mirror only the latter about x = 13 so
          // both remaining strokes stay pinned to their left endpoints.
          const mirror = split && index === 1 ? "translate(26 0) scale(-1 1) " : ""
          const left = available(meter)
          const ink = left <= 10 ? "var(--dsw-alias-state-error-primary,#da4846)" :
            left <= 20 ? "var(--dsw-alias-state-warn-label,#cb8322)" : "currentColor"
          const circle = {cx:13,cy:13,r:10.5,pathLength:100,strokeWidth:1.9,fill:"none",
            strokeLinecap:"round",transform:mirror+"rotate("+angle+" 13 13)"}
          return h("g",{key:meter.id,"data-window":meter.id},
            h("circle",{...circle,stroke:"currentColor",opacity:.19,strokeDasharray:span+" 100"}),
            h("circle",{...circle,stroke:ink,opacity:left>0?1:0,strokeDasharray:span*left/100+" 100"}))
        }),
        split?null:h("path",{d:"M13 8.8 17.2 13 13 17.2 8.8 13Z",fill:"currentColor",opacity:.38}))
    }

    const localProfileKey='dsh-x.local-profile.v1'
    const validPhoto=value=>typeof value==='string'&&value.length<=1_500_000&&/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
    function loadProfile(){
      try{
        const saved=JSON.parse(localStorage.getItem(localProfileKey))
        if(typeof saved?.name==='string'&&saved.name.trim())return {
          name:saved.name.trim().slice(0,48),photo:validPhoto(saved.photo)?saved.photo:'',
          handle:typeof saved.handle==='string'&&/^[\p{L}\p{N}_.-]{1,32}$/u.test(saved.handle)?saved.handle:'local'
        }
      }catch{}
      return {name:'本地用户',photo:'',handle:'local'}
    }
    function Face({name,photo}) {
      if(!photo&&(!name.trim()||name==='本地用户'||/^(已登录|Signed in to)(\s*DeepSeek)?$/i.test(name))){
        return h('svg',{className:'dx-face',viewBox:'0 0 24 24',fill:'currentColor','aria-hidden':true},
          h('circle',{cx:12,cy:9,r:4}),h('path',{d:'M3 22a9 8 0 0 1 18 0v3H3Z'}))
      }
      return photo?h('img',{className:'dx-face',alt:'',referrerPolicy:'no-referrer',src:photo}):
        h('span',{className:'dx-face','aria-hidden':true},Array.from(name.trim())[0]?.toUpperCase()||'本')
    }
    function LocalProfile({profile,save,cancel}){
      const [name,setName]=React.useState(profile.name),[photo,setPhoto]=React.useState(profile.photo)
      const [handle,setHandle]=React.useState(profile.handle||'local')
      const [error,setError]=React.useState(''),[loading,setLoading]=React.useState(false)
      const dialog=React.useRef(null),input=React.useRef(null)
      React.useLayoutEffect(()=>{
        const box=dialog.current
        box.showModal()
        return()=>box.close()
      },[])
      async function choose(e){
        const file=e.target.files?.[0]
        e.target.value=''
        if(!file)return
        setLoading(true);setError('')
        try{
          if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024)
            throw Error('请选择 12 MB 以内的 JPG、PNG 或 WebP 图片。')
          const bitmap=await createImageBitmap(file)
          try{
            const canvas=document.createElement('canvas')
            canvas.width=canvas.height=160
            const side=Math.min(bitmap.width,bitmap.height)
            canvas.getContext('2d').drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,160,160)
            setPhoto(canvas.toDataURL('image/png'))
          }finally{bitmap.close()}
        }catch(err){setError(err?.message?.startsWith('请选择')?err.message:'无法加载这张图片，请换一张。')}
        finally{setLoading(false)}
      }
      function submit(e){
        e.preventDefault()
        if(loading||!name.trim())return
        const id=handle.trim().replace(/^@/,'')
        if(!/^[\p{L}\p{N}_.-]{1,32}$/u.test(id)){setError('用户名可使用字母、汉字、数字、点、下划线和短横线。');return}
        const next={name:name.trim(),photo,handle:id}
        try{localStorage.setItem(localProfileKey,JSON.stringify(next))}
        catch{setError('本机存储不可用，未保存。');return}
        save(next)
      }
      return h('dialog',{ref:dialog,className:'dx-profile','aria-label':'个人资料',onCancel:e=>{e.preventDefault();cancel()}},
        h('form',{onSubmit:submit},
          h('h3',null,'个人资料'),
          h('div',null,h(Face,{name,photo}),
            h('input',{ref:input,hidden:true,type:'file',accept:'image/png,image/jpeg,image/webp',onChange:choose}),
            h('button',{type:'button',onClick:()=>input.current.click(),disabled:loading},'更换头像'),
            photo?h('button',{type:'button',onClick:()=>{setPhoto('');setError('')},disabled:loading},'移除'):null),
          h('label',null,'显示名称',h('input',{type:'text',autoComplete:'off',maxLength:48,required:true,value:name,onChange:e=>setName(e.target.value)})),
          h('label',null,'用户名',h('input',{type:'text',autoComplete:'off',maxLength:33,required:true,value:handle,onChange:e=>setHandle(e.target.value),placeholder:'@local'})),
          h('small',null,'仅保存在本机，登录后显示 DSH 账号资料。'),
          error?h('small',{role:'alert'},error):null,
          h('div',null,h('button',{type:'button',onClick:cancel},'取消'),
            h('button',{type:'submit',disabled:loading||!name.trim()},'保存'))))
    }

    // Mount beside the bottom account launcher. The navigation overflow menu
    // above the workspace is unrelated and must never receive the rings.
    function useAccountFooter(marker,wide){
      const [footer,setFooter]=React.useState(null)
      React.useLayoutEffect(()=>{
        const area=marker.current?.closest('[class$="_footArea"]')
        if(!area||!portal)return
        let last
        const locate=()=>{
          const modernRow=area.querySelector('[class$="_settingsArea"] [class*="_triggerRow"]')
          const row=modernRow||area.querySelector('[class$="_settingsArea"]')
          const button=row?.querySelector('button[data-signed-out][aria-haspopup="menu"]')
          if(!button){if(last)setFooter(null);last=null;return}
          const local=button?.getAttribute('data-signed-out')==='true'
          const name=local?'':button?.querySelector('[class$="_label"]')?.textContent.trim()
          const photo=local?'':button?.querySelector('[class$="_avatar"] img')?.getAttribute('src')
          const expanded=button?.getAttribute('aria-expanded')==='true'
          if(last&&last.row===row&&last.button===button&&last.local===local&&last.name===name&&last.photo===photo&&last.expanded===expanded)return
          last={row,button,local,name,photo,expanded,hasRow:!!modernRow}
          setFooter(last)
        }
        locate()
        const observer=new MutationObserver(locate)
        observer.observe(area,{childList:true,subtree:true,characterData:true,attributes:true,
          attributeFilter:['aria-expanded','data-signed-out','src']})
        return()=>observer.disconnect()
      },[wide])
      return footer
    }

    // 0.2 portals use fixed coordinates and hashed CSS names. Match only the
    // settings menu above this expanded button, including after a hot reload.
    function legacyAccountMenu(doc,button){
      if(button.getAttribute('aria-expanded')!=='true')return
      const trigger=button.getBoundingClientRect()
      for(const popup of doc.body.querySelectorAll(':scope > [role="menu"][data-menu-material]')){
        if(!popup.contains(doc.activeElement)&&!popup.querySelector('button[role="menuitem"][aria-keyshortcuts]'))continue
        const box=popup.getBoundingClientRect()
        if(box.left<trigger.right&&box.right>trigger.left&&Math.abs(box.bottom-trigger.top)<=16)return popup
      }
    }
    function useAccountMenu(footer){
      const [mount,setMount]=React.useState(null)
      React.useLayoutEffect(()=>{
        if(!footer?.expanded)return
        const {button,row}=footer,doc=button.ownerDocument
        const anchor=button.closest('[style*="anchor-name"]')?.style.anchorName
        let menu,holder,resize
        const cleanup=()=>{
          resize?.disconnect()
          holder?.remove()
          menu?.removeAttribute('data-dx-account-menu')
          menu?.style.removeProperty('--dx-account-width')
          holder=menu=null
          setMount(null)
        }
        const locate=()=>{
          if(holder?.isConnected)return
          if(holder)cleanup()
          const popup=anchor?Array.from(doc.querySelectorAll('[role="menu"][style*="position-anchor"]')).find(el=>el.style.positionAnchor===anchor)
            :legacyAccountMenu(doc,button)
          const viewport=popup?.querySelector(!anchor?
            ':scope > [role="presentation"]:has(button[role="menuitem"])':'[class$="_viewport"][role="presentation"]')
          if(!viewport)return
          menu=popup
          menu.setAttribute('data-dx-account-menu','')
          const measure=()=>menu?.style.setProperty('--dx-account-width',Math.max(220,Math.min(300,row.clientWidth))+'px')
          measure()
          if(typeof ResizeObserver!=='undefined'){resize=new ResizeObserver(measure);resize.observe(row)}
          holder=doc.createElement('div')
          holder.setAttribute('role','presentation')
          viewport.prepend(holder)
          setMount(holder)
        }
        locate()
        const observer=new MutationObserver(locate)
        observer.observe(doc.body,{childList:true})
        const frame=!anchor?requestAnimationFrame(locate):null
        if(!anchor)doc.addEventListener('focusin',locate)
        return()=>{
          if(frame!==null)cancelAnimationFrame(frame)
          doc.removeEventListener('focusin',locate)
          observer.disconnect();cleanup()
        }
      },[footer?.button,footer?.row,footer?.expanded])
      return mount
    }

    let navigation
    function AccountPanel({footer,wide,plan}){
      const [profile,setProfile]=React.useState(loadProfile)
      const [editing,setEditing]=React.useState(false)
      const mount=useAccountMenu(footer)
      const {button,local}=footer
      const user=local?profile:{name:footer.name||'已登录',photo:footer.photo}
      const edit=()=>local?setEditing(true):navigation?.open({section:'account'})
      React.useLayoutEffect(()=>{
        if(!profilePage)return
        return profilePage.identify({user,local,Face,edit:local||navigation?edit:null})
      },[local,profile,footer.name,footer.photo,profilePage,navigation])
      function close(){
        if(button.getAttribute('aria-expanded')==='true')button.click()
        button.focus({preventScroll:true})
      }
      function item(label,path,action){
        return h('button',{role:'menuitem',type:'button',className:'dx-account-entry',onClick:e=>{e.stopPropagation();close();action()}},
          h('svg',{viewBox:'0 0 24 24',width:15,height:15,fill:'none',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
            h('path',{d:path})),label)
      }
      const label=h('span',{className:'dx-account-label',title:user.name},user.name)
      return h(React.Fragment,null,
        local?portal(h('span',{className:'dx-identity',title:user.name},h(Face,user),wide!==false?label:null),button):null,
        mount&&footer.expanded?portal(h(React.Fragment,null,
          h('div',{className:'dx-account-header'},h(Face,user),h('span',null,label,plan?h('small',{className:'dx-account-label'},plan):null)),
          navigation?item('个性化','M4 5h10m4 0h2M4 12h2m4 0h10M4 19h10m4 0h2M14 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
            ()=>navigation.open({section:'general'})):null,
          profilePage||local||navigation?item('个人资料','M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0M15.5 9a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M5.5 19a7 5 0 0 1 13 0',
            ()=>{if(!profilePage?.open())edit()}):null),mount):null,
        Feedback?h(Feedback,{mount,button,close}):null,
        editing&&local?portal(h(LocalProfile,{profile,save:value=>{setProfile(value);setEditing(false)},cancel:()=>setEditing(false)}),button.ownerDocument.body):null)
    }

    function AccountRings({wide,useSessions}) {
      const source=useSessions?.(currentPlan)||"go"
      const [known,setKnown]=React.useState(plans)
      React.useEffect(()=>{planListeners.add(setKnown);setKnown(plans);return()=>planListeners.delete(setKnown)},[])
      const {data,error}=useUsageStore()
      const marker=React.useRef(null), wrap=React.useRef(null)
      const footer=useAccountFooter(marker,wide)
      const [open,setOpen]=React.useState(false)
      React.useEffect(()=>{if(footer?.expanded)setOpen(false)},[footer?.expanded])
      React.useEffect(()=>{
        if(!open)return
        const doc=wrap.current?.ownerDocument
        const close=e=>{if(e.key==="Escape"||e.type==="pointerdown"&&!wrap.current?.contains(e.target))setOpen(false)}
        doc?.addEventListener("pointerdown",close)
        doc?.addEventListener("keydown",close)
        return()=>{doc?.removeEventListener("pointerdown",close);doc?.removeEventListener("keydown",close)}
      },[open])
      const go=source==="go"
      const windows=go&&data?.windows?.length?["rolling","weekly","monthly"].map(id=>meterOf(data,id)).filter(Boolean):known.get(source)||[]
      const provider=go?"OpenCode Go":source
      const names={plan:"套餐",rolling:"5 小时",weekly:"每周",monthly:"每月"}
      const percent=m=>Math.round(available(m)*10)/10+"%"
      const title=provider+" 剩余额度　"+windows.map(m=>names[m.id]+" "+percent(m)).join("，")
      const rings=windows.length?h("span",{className:"dx-quota",ref:wrap,"data-rail":wide===false||undefined},
        h("button",{type:"button","aria-label":title,"aria-expanded":open,onClick:()=>setOpen(o=>!o)},
          h(QuotaRing,{meters:windows.slice(0,2)}),
          windows.length===3?h(QuotaRing,{meters:windows.slice(2)}):null),
        h("span",{className:"dx-quota-detail",role:"tooltip"},
          h("b",null,provider+" · 剩余额度"),
          windows.map(m=>h("div",{key:m.id},h("span",null,names[m.id]),h("span",null,percent(m)))),
          go&&error?h("small",null,"暂未刷新，显示上次读取值"):null)):null
      return h(React.Fragment,null,h("span",{ref:marker,hidden:true,"data-dx-quota-mount":""}),
        h("style",null,ringCSS),footer?.hasRow&&wide!==false?portal(rings,footer.row):rings,
        footer?.button?h(AccountPanel,{footer,wide,plan:windows.length?provider:null}):null)
    }


    return {
      inject: ["slots"],
      apply(ctx) {
        ctx.inject?.(["settingsNavigation"],scope=>scope.effect(()=>{
          const service=scope.get?.("settingsNavigation")||scope.settingsNavigation
          if(typeof service?.open==="function")navigation=service
          return()=>{if(navigation===service)navigation=undefined}
        },"dsh-x: account menu shortcuts"))
        ctx.inject?.(['remote','remote:costMeter'],scope=>{
          scope.effect(()=>observePlan(scope.get?.('remote:costMeter')||scope.remote?.costMeter),'dsh-x: today plan equivalent')
        })

        // Refresh only the quota rings. No independent Go sidebar entry.
        // It pauses in hidden pages and resumes immediately when visible.
        ctx.effect(() => {
          if (typeof document === "undefined" || typeof fetch !== "function") return undefined
          const refreshIfVisible = () => {
            if (!document.hidden) void usageStore.refresh(false)
          }
          refreshIfVisible()
          const timer = setInterval(refreshIfVisible, AUTO_REFRESH_MS)
          document.addEventListener("visibilitychange", refreshIfVisible)
          return () => {
            clearInterval(timer)
            document.removeEventListener("visibilitychange", refreshIfVisible)
            usageStore.stop()
          }
        }, "opencode-go-usage: usage refresh")

        ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
          name: "sidebar.footer.action", id: "dshx-quota-rings", order: 90,
        }, AccountRings))
      },
    }
}
