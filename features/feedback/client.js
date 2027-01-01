// Mounted inside the existing account panel. The official row retains its
// native button, keyboard handling and DSH questionnaire destination.
export function createFeedback(require){
  const React=require('react')
  const {createElement:h,useState,useRef,useLayoutEffect,useEffect}=React
  const {createPortal}=require('react-dom')
  const repo='unhuman1146/dsh-x'
  const issues='https://github.com/'+repo+'/issues'
  const css=[
    '.dxf{box-sizing:border-box;width:min(464px,calc(100vw - 28px));max-height:calc(100dvh - 40px);overflow:auto;margin:auto;padding:21px;border-radius:20px;border:1px solid #80808033;background:var(--dsw-alias-bg-layer-1,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:0 14px 62px #0003;font:inherit;font-size:13px;line-height:1.55;--muted:var(--dsw-alias-label-secondary,#777);--hover:var(--dsw-alias-interactive-bg-hover,#80808014);-webkit-app-region:no-drag}',
    '.dxf::backdrop{background:rgb(0 0 0 / .28)}',
    '.dxf *{box-sizing:border-box}.dxf h2,.dxf p{margin:0}.dxf h2{font-size:17px;font-weight:600}',
    '.dxf header,.dxf footer,.dxf .dxf-row{display:flex;align-items:center;justify-content:space-between;gap:10px}',
    '.dxf footer{margin-top:20px;justify-content:flex-end;flex-wrap:wrap}',
    '.dxf button,.dxf a{font:inherit;color:inherit;cursor:pointer}.dxf a{text-decoration:underline;text-underline-offset:3px}',
    '.dxf button{display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:9px;background:transparent;padding:7px 12px;min-height:32px;font-weight:500}',
    '.dxf button:enabled:hover{background:var(--hover)}.dxf button.dxf-icon{padding:6px;border-radius:50%;color:var(--muted)}',
    '.dxf button.dxf-primary{background:var(--dsw-alias-label-primary,CanvasText);color:var(--dsw-alias-bg-layer-1,Canvas);padding:8px 16px;border-radius:18px}',
    '.dxf button.dxf-primary:enabled:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary,CanvasText) 86%,var(--dsw-alias-bg-layer-1,Canvas))}',
    '.dxf button:disabled{opacity:.42;cursor:default}.dxf :is(button,a):focus-visible{outline:2px solid #4285f4;outline-offset:2px}',
    '.dxf .dxf-account{margin:12px 0 18px;padding:10px 12px;background:var(--hover);border-radius:12px;overflow-wrap:anywhere}',
    '.dxf .dxf-account b{font-weight:550}.dxf .dxf-account button{padding:4px 8px;flex:none}',
    '.dxf p,.dxf small{font-size:12px;color:var(--muted)}.dxf p[role=alert]{margin-top:10px;color:var(--dsw-alias-state-error-primary,#c34b46)}',
    '.dxf .dxf-login{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:9px 0}.dxf code{font:600 16px/1.4 monospace;letter-spacing:.09em;user-select:all}',
    '.dxf .dxf-account .dxf-row{flex-wrap:wrap;gap:6px}.dxf .dxf-account p{margin-top:4px}.dxf .dxf-account a{font-weight:500;color:var(--dsw-alias-label-primary,CanvasText)}',
    '.dxf .dxf-account .dxf-go{display:inline-flex;align-items:center;font-size:12px;font-weight:500;border-radius:16px;padding:6px 12px;background:var(--dsw-alias-label-primary,CanvasText);color:var(--dsw-alias-bg-layer-1,Canvas);text-decoration:none}.dxf .dxf-account .dxf-go:hover{background:var(--dsw-alias-label-primary,CanvasText);opacity:.86}',
    '.dxf label{display:block;margin:14px 0 6px;font-weight:500}.dxf label small{font-weight:400}',
    '.dxf input,.dxf textarea{display:block;width:100%;margin-top:6px;border:1px solid #80808048;border-radius:11px;padding:9px 11px;color:inherit;background:transparent;font:inherit;font-weight:400;line-height:1.55;user-select:text}',
    '.dxf textarea{min-height:100px;height:clamp(110px,21vh,210px);resize:vertical}.dxf input:focus,.dxf textarea:focus{outline:2px solid #4285f4;outline-offset:-1px}',
    '.dxf .dxf-disclosure{margin-top:12px;overflow-wrap:anywhere}.dxf .dxf-result{padding:18px 0 6px;overflow-wrap:anywhere}.dxf .dxf-result p{margin-top:6px}',
  ].join('\n')
  const icon=path=>h('svg',{width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:path}))
  const link=(href,label)=>h('a',{href,target:'_blank',rel:'noopener noreferrer'},label)
  async function request(data){
    try{
      const res=await fetch('/plugins/dsh-x/feedback',{
        method:'POST',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(data.action==='submit'?45000:24000),
        headers:{'content-type':'application/json','x-dsh-x-feedback':'1'},body:JSON.stringify(data),
      })
      if(res.status===404) return {ok:false,error:'尚未加载反馈服务，请重新启动 DSH。'}
      const result=await res.json()
      if(res.status<500&&typeof result?.ok==='boolean')return result
    }catch{}
    return data.action==='submit'?{ok:false,uncertain:true,error:'无法确认提交结果，请先查看 Issues，避免重复提交。'}:
      {ok:false,error:'无法连接本机反馈服务，请重试。'}
  }

  function Form({dismiss}){
    const dialog=useRef(null),sending=useRef(false)
    const [check,setCheck]=useState({action:'status'})
    const [account,setAccount]=useState({state:'checking'})
    const [title,setTitle]=useState(''),[body,setBody]=useState('')
    const [result,setResult]=useState(null)
    const [copied,setCopied]=useState('')
    const [registering,setRegistering]=useState(false)
    useLayoutEffect(()=>{
      const el=dialog.current
      el.showModal()
      return()=>el.close()
    },[])
    useEffect(()=>{
      let disposed=false,timer,waiting=check.action==='login'
      async function refresh(data){
        const reply=await request(data)
        if(disposed)return
        setAccount(reply)
        if(reply.state==='pending'){
          timer=setTimeout(()=>refresh({action:'poll',id:check.id}),1000*(reply.retryAfter||5))
        }else{
          if(waiting&&!reply.ok)void request({action:'cancel',id:check.id})
          waiting=false
        }
      }
      void refresh(check)
      return()=>{
        disposed=true
        clearTimeout(timer)
        if(waiting)void request({action:'cancel',id:check.id})
      }
    },[check])
    function inspect(action='status'){
      setAccount({state:'checking'});setCopied('');setRegistering(false)
      if(!result?.uncertain)setResult(null)
      setCheck({action,id:crypto.randomUUID()})
    }
    function close(){
      if(!sending.current)dismiss()
    }
    const busy=result?.busy
    const ready=account.state==='ready'
    const valid=ready&&title.trim()&&body.trim()&&!busy&&!result?.uncertain
    async function submit(){
      if(!valid||sending.current)return
      sending.current=true
      setResult({busy:true})
      const reply=await request({action:'submit',id:crypto.randomUUID(),confirm:true,login:account.login,title:title.trim(),body:body.trim()})
      sending.current=false
      if(reply.state)setAccount({state:reply.state,login:reply.login})
      setResult(reply)
    }
    async function copy(){
      try{await navigator.clipboard.writeText(account.code);setCopied('验证码已复制')}
      catch{setCopied('未能自动复制，请手动输入上面的验证码。')}
    }
    function accountView(){
      const register=h('a',{href:'https://github.com/signup',target:'_blank',rel:'noopener noreferrer',
        onClick:()=>setRegistering(true)},'免费注册 GitHub ↗')
      if(ready)return h('div',{className:'dxf-row'},
        h('span',null,h('b',null,'@'+account.login),h('p',null,'当前 GitHub 账号')),
        h('button',{type:'button',onClick:()=>inspect('logout'),disabled:busy,title:'仅退出此插件的 GitHub 登录'},'退出登录'))
      if(account.state==='checking')return check.action==='login'?'正在获取 GitHub 验证码…':'正在检查登录状态…'
      if(account.state==='pending')return h(React.Fragment,null,
        h('div',{className:'dxf-row'},h('b',null,'在 GitHub 网页完成授权'),
          h('button',{type:'button',onClick:()=>inspect()},'取消登录')),
        h('div',{className:'dxf-login'},h('code',null,account.code),
          h('a',{className:'dxf-go',href:'https://github.com/login/device',target:'_blank',rel:'noopener noreferrer',onClick:copy},'复制验证码并打开 GitHub ↗')),
        copied?h('p',null,copied):null,
        h('p',null,'在网页粘贴验证码，确认应用为 DSH X Feedback 后点授权。回到这里即可提交。请勿向他人分享验证码。'),
        account.notice?h('p',null,account.notice):null)
      if(account.state==='signedOut')return h(React.Fragment,null,
        h('div',{className:'dxf-row'},h('b',null,'登录后即可提交反馈'),
          h('button',{type:'button',className:'dxf-go',onClick:()=>inspect('login')},'登录 GitHub')),
        h('p',null,'还没有账号？',register),
        registering?h('p',null,'在网页填写邮箱、密码和用户名，按提示验证邮箱。完成后回到这里点「登录 GitHub」，已填内容会保留。'):null,
        account.error?h('p',{role:'alert'},account.error):null)
      return h(React.Fragment,null,
        h('div',{className:'dxf-row'},account.error,h('button',{type:'button',onClick:()=>inspect()},'重新检查')),
        h('p',null,'也可以',link(issues+'/new','在 GitHub 网页填写反馈 ↗'),'。还没有账号？',register))
    }
    return h('dialog',{ref:dialog,className:'dxf','aria-label':'DSH·X 插件反馈',onCancel:e=>{e.preventDefault();close()}},
      h('style',null,css),
      h('header',null,h('h2',null,'DSH·X 插件反馈'),
        h('button',{type:'button',className:'dxf-icon','aria-label':'关闭',disabled:busy,onClick:close},icon('M6 6l12 12M6 18 18 6'))),
      result?.number?h('div',{className:'dxf-result',role:'status'},
        h('b',null,'已提交 ',link(issues+'/'+result.number,'Issue #'+result.number+' ↗')),
        h('p',null,title.trim()),h('footer',null,h('button',{type:'button',className:'dxf-primary',onClick:close},'完成'))):
      h(React.Fragment,null,
        h('div',{className:'dxf-account',role:'status'},accountView()),
        h('label',null,'标题',h('input',{autoFocus:true,placeholder:'一句话描述问题或建议',maxLength:160,value:title,disabled:busy,required:true,
          onChange:e=>setTitle(e.target.value)})),
        h('label',null,h('span',{className:'dxf-row'},'反馈内容',h('small',null,body.length+' / 10000')),
          h('textarea',{placeholder:'你做了什么？实际发生了什么？希望改成什么样？',maxLength:10000,value:body,disabled:busy,required:true,
            onChange:e=>setBody(e.target.value)})),
        h('p',{className:'dxf-disclosure'},'提交后，任何人都能在 ',link(issues,repo),' 看到你的 GitHub 用户名、标题和正文。请勿填写密码、密钥或个人信息。'),
        result?.error?h('p',{role:'alert'},result.error,result.uncertain?link(issues,' 查看 Issues ↗'):
          result.web?link(issues+'/new',' 在 GitHub 网页填写反馈 ↗'):null):null,
        h('footer',null,h('button',{type:'button',disabled:busy,onClick:close},'取消'),
          result?.uncertain?h('button',{type:'button',onClick:()=>setResult(null)},'已核对，允许重新提交'):
          h('button',{type:'button',className:'dxf-primary',disabled:!valid,onClick:submit},busy?'正在提交…':'提交公开 Issue'))))
  }

  return function Feedback({mount,button,close}){
    const [slot,setSlot]=useState(null)
    const [open,setOpen]=useState(false)
    useLayoutEffect(()=>{
      const viewport=mount?.parentElement
      if(!viewport)return
      // Some builds hash both ends of the label's CSS class. Match only
      // the localized text node in this account menu, leaving the icon intact.
      const feedback=/^(意见反馈|Feedback)$/i
      const native=Array.from(viewport.querySelectorAll('button[role="menuitem"]')).find(el=>feedback.test(el.textContent.trim()))
      const text=native&&[native,...native.querySelectorAll('span')].flatMap(el=>Array.from(el.childNodes))
        .find(n=>n.nodeType===3&&feedback.test(n.nodeValue.trim()))
      const original=text?.nodeValue
      if(text)text.nodeValue='DSH 官方反馈'
      const holder=mount.ownerDocument.createElement('div')
      holder.setAttribute('role','presentation')
      if(native)(native.closest('[class$="_itemWrap"]')||native).after(holder)
      else mount.after(holder)
      setSlot(holder)
      return()=>{
        if(text?.nodeValue==='DSH 官方反馈')text.nodeValue=original
        holder.remove();setSlot(null)
      }
    },[mount])
    return h(React.Fragment,null,
      slot&&mount?createPortal(h('button',{type:'button',role:'menuitem',className:'dx-account-entry','aria-haspopup':'dialog',
        onClick:e=>{e.stopPropagation();close();setOpen(true)}},
        icon('M8 4h2a2.5 2.5 0 1 1 5 0h4v5a2.5 2.5 0 1 1 0 5v5h-5a2.5 2.5 0 1 0-5 0H4v-5a2.5 2.5 0 1 0 0-5V4Z'),'DSH·X 插件反馈'),slot):null,
      open?createPortal(h(Form,{dismiss:()=>{setOpen(false);button.focus({preventScroll:true})}}),button.ownerDocument.body):null)
  }
}
