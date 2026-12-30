// The shell owns the brand button, its click handler and the window drag area.
// Only replace the artwork while the wide sidebar is mounted.
export function createShell(require, shapes) {
  const {createElement:h,Fragment,useState,useLayoutEffect,useRef}=require('react')
  const {createPortal}=require('react-dom')
  const css=[
    ':is([class$="_headerActions"],[data-slot="conversation.session.header.actions"]) button:is([data-cm-display="session-header"],[data-rw-ide-toggle]){display:none!important}',
    '[class$="_logoRow"] [class$="_brandIdentity"]:has(>.dshx-wordmark)>:is([class$="_brandMark"],[class$="_brandName"]){display:none!important}',
    '[class$="_logoRow"] [class$="_brandIdentity"]:has(>.dshx-wordmark){gap:0;overflow:visible}',
    '.dshx-wordmark{width:112px;max-width:100%;height:28px;color:var(--dsw-alias-label-primary,currentColor);pointer-events:none;flex-shrink:1;display:block;overflow:visible}',
    '.dshx-wordmark .dshx-accent{fill:#5064f6}',
    '@media(forced-colors:active){.dshx-wordmark .dshx-accent{fill:ButtonText}}',
  ].join('\n')
  function Brand({wide}){
    const marker=useRef(null)
    const [target,setTarget]=useState(null)
    useLayoutEffect(()=>{
      const root=marker.current?.closest('[class$="_footArea"]')?.parentElement
      if(!root||wide===false||!createPortal){setTarget(null);return}
      const row=root.querySelector('[class$="_logoRow"]')
      if(!row)return
      const find=()=>setTarget(row.querySelector('[class$="_brandIdentity"]'))
      find()
      // DSH can switch between the button and a read-only brand container.
      const observer=new MutationObserver(find)
      observer.observe(row,{childList:true,subtree:true})
      return()=>observer.disconnect()
    },[wide])
    const logo=target&&wide!==false?h('svg',{className:'dshx-wordmark',viewBox:'0 0 160 40',
      'aria-label':'DSH·X',role:'img',preserveAspectRatio:'xMinYMid meet',fill:'currentColor'},
      h('title',null,'DSH·X'),
      h('path',{d:shapes.letters,fillRule:'evenodd'}),
      h('path',{d:shapes.accent,className:'dshx-accent'})):null
    return h(Fragment,null,h('span',{ref:marker,hidden:true,'aria-hidden':true}),logo?createPortal(logo,target):null)
  }
  return {apply(ctx){
    ctx.effect(()=>{
      if(typeof document==='undefined')return
      const style=document.createElement('style')
      style.textContent=css
      document.head.appendChild(style)
      return()=>style.remove()
    },'dsh-x: sidebar wordmark and compact header')
    ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({
      name:'sidebar.footer.action',id:'dshx-brand',order:91,
    },Brand))
  }}
}

