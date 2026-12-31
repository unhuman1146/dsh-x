// A self-contained client factory, bundled by scripts/build-client.js.
export function createSessionLine(require) {
  const { createElement:h, useLayoutEffect, useRef } = require('react')
  const css=`
  /* Keep the ledger, task tree and message actions available in their own views. */
  [data-turn-tail] div:has(>details.cm-note:only-child>summary[title]),
  [data-turn-tail] .cm-turn-action,
  [data-composer-seat] section.timeline-dock{display:none!important}
  [data-composer-card]:has([data-dx-context-slot]) [class*="_teamMode"] [class$="_triggerCaption"]{font-size:0}
  [data-composer-card]:has([data-dx-context-slot]) [class*="_teamMode"] [class$="_triggerCaption"]::after{content:"Ultra";font-size:12px;color:var(--dsw-alias-brand-primary,#7951c7)}
  [data-composer-dock]:has([data-dx-line]) {
    flex-wrap:wrap; column-gap:clamp(6px,1.4vw,18px);row-gap:0;align-items:center;
    font:inherit;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);
    font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary,#747982);
  }
  [data-dx-line]{display:contents}
  [data-dx-line] span{display:inline-flex;align-items:center;white-space:nowrap;gap:5px;line-height:20px;padding:1px 5px}
  [data-dx-line] .dx-speed{order:-3}
  [data-dx-line] .dx-tokens{order:-2}
  [data-dx-line] .dx-amount{order:1}
  [data-dx-line] .dx-hit-rate{order:2}
  /* 0.2 combines speed, tokens and hit rate into two clickable pills. Keep
     their native breakdowns and only add a price when the meter is present. */
  [data-dx-legacy-dock]{
    flex-wrap:wrap;gap:2px 12px;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);
    font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary,#747982)
  }
  [data-dx-legacy-dock]:has([data-composer-stats]) [data-dx-line] :is(.dx-speed,.dx-tokens,.dx-hit-rate),
  [data-dx-legacy-dock] [data-dx-line] .dx-amount,
  [data-dx-legacy-dock] .cm-dp-status,[data-dx-legacy-dock] .cm-dp .cm-dl{display:none}
  [data-dx-legacy-dock] .cm-dp:has(.cm-dl)::after{content:var(--dx-price)}
  [data-dx-legacy-dock] [data-composer-stats]{flex-wrap:wrap;justify-content:center;row-gap:0}
  [data-dx-legacy-dock] [data-composer-stats] [class$="_pill"]{color:inherit;font-size:inherit}
  [data-composer-dock]:has([data-dx-line]) [data-composer-stat="activity"]{order:-3}
  [data-composer-dock]:has([data-dx-line]) [data-composer-stat="usage"]{order:-2}
  [data-composer-dock]:has([data-dx-line]) .cm-dp{order:1}
  [data-composer-dock]:has([data-composer-stat="activity"]) .dx-speed,
  [data-composer-dock]:has([data-composer-stat="usage"]) .dx-tokens,
  [data-composer-dock]:has(.cm-dp .cm-dl) .dx-amount,
  [data-composer-dock]:has([data-dx-line]) .cm-dp-status,
  [data-composer-dock]:has([data-dx-line]) .cm-dp .cm-dl,
  [data-composer-dock]:has([data-dx-line]) :is([data-composer-stat="activity"],[data-composer-stat="usage"]) [class$="_label"]{display:none}
  [data-composer-dock]:has([data-dx-line]) :is([data-composer-stat="activity"],[data-composer-stat="usage"]) [class$="_pill"],
  [data-composer-dock]:has([data-dx-line]) .cm-dp:has(.cm-dl){
    display:inline-flex;align-items:center;gap:5px;padding:1px 5px;line-height:20px;
    color:inherit;font-size:inherit;max-width:none;white-space:nowrap;font-variant-numeric:tabular-nums
  }
  [data-composer-dock]:has([data-dx-line]) [data-composer-stat="activity"] [class$="_pill"]::after{content:var(--dx-speed)}
  [data-composer-dock]:has([data-dx-line]) [data-composer-stat="usage"] [class$="_pill"]::after{content:var(--dx-tokens)}
  [data-composer-dock]:has([data-dx-line]) .cm-dp:has(.cm-dl)::after{content:var(--dx-price,"API 等值 —")}
  [data-dx-context-slot]{display:none}
  @supports (anchor-scope:--dx-window) and (top:anchor(center)) {
    :has(>[data-composer-card] [data-dx-context-slot]):has(>[data-dx-legacy-dock] > [data-dx-legacy-meter]),
    :has(>[data-composer-card] [data-dx-context-slot]):has(>[data-composer-dock] > span[style*="--dsh-context-"]){
      anchor-scope:--dx-window;position:relative
    }
    :has(>[data-dx-legacy-dock] > [data-dx-legacy-meter]) > [data-composer-card] [data-dx-context-slot],
    :has(>[data-composer-dock] > span[style*="--dsh-context-"]) > [data-composer-card] [data-dx-context-slot]{
      display:inline-block;anchor-name:--dx-window;flex:none;width:20px;height:24px;margin-right:-6px
    }
    :has(>[data-composer-card] [data-dx-context-slot]) > [data-dx-legacy-dock] > [data-dx-legacy-meter],
    :has(>[data-composer-card] [data-dx-context-slot]) > [data-composer-dock] > span[style*="--dsh-context-"]{
      position:absolute;position-anchor:--dx-window;left:anchor(center);top:anchor(center);
      transform:translate(-50%,-50%);z-index:2;display:inline-flex
    }
    [data-dx-legacy-meter] button[aria-haspopup="dialog"],
    :has(>[data-composer-card] [data-dx-context-slot]) > [data-composer-dock] > span[style*="--dsh-context-"] button{
      padding:4px;display:grid;place-items:center;border-radius:50%;width:24px;height:24px
    }
    [data-dx-legacy-meter] button[aria-haspopup="dialog"] >span,
    :has(>[data-composer-card] [data-dx-context-slot]) > [data-composer-dock] > span[style*="--dsh-context-"] button >span{display:none}
    :has(>[data-composer-card] [data-dx-context-slot]) > [data-composer-dock] > span[style*="--dsh-context-"] button >svg{width:16px;height:16px}
    :has(>[data-composer-card] [data-dx-context-slot]) > [data-composer-dock] > span[style*="--dsh-context-"] circle{stroke-width:1.65}
    @media(prefers-reduced-motion:no-preference){
      [data-composer-dock]>span[style*="--dsh-context-"] circle{transition:stroke-dasharray .25s ease}
    }
  }`

  function tokens(n) {
    if(n<1000)return String(n)
    const unit=n>=999500?1e6:1e3
    const scaled=n/unit
    return (scaled>=100?Math.round(scaled):Math.round(scaled*10)/10)+(unit===1e6?'M':'K')
  }

  // The meter already handles model prices, tiers and display currency. Its
  // split view separates real API charges and the equivalent of plan usage.
  function equivalent(text) {
    const line=text?.trim().replace(/[,，](?=\d{3}(?:\D|$))/g,'')
    const match=line?.match(/^(?:本会话|This session)\s*([^\s\d·+-]{1,6})\s*(\d+(?:\.\d+)?)(?=\s*(?:\(API\)|·|$))/iu)
    if(!match)return '—'
    const [,currency,api]=match
    if(!/\p{Sc}|^[a-zA-Z]{3}$/u.test(currency))return '—'
    if(!line.includes('(API)'))return currency+api
    const split=line.match(/Plan\s*(?:等值|equiv\.?)\s*([^\s\d·+-]{1,6})\s*(\d+(?:\.\d+)?)(?=\s*(?:·|$))/iu)
    if(!split||split[1]!==currency)return '—'
    const plan=split[2]
    if(Number(api)===0)return currency+plan
    if(Number(plan)===0)return currency+api
    const digits=Math.max(...[api,plan].map(n=>n.split('.')[1]?.length||0))
    if(digits>12)return '—'
    const sum=Number(api)+Number(plan)
    return Number.isFinite(sum)?currency+sum.toFixed(digits):'—'
  }

  function Summary({useProjection}) {
    const stats=useProjection('sessionStats')
    const usage=useProjection('tokenUsage')
    const ref=useRef(null)
    const rate=stats?.decodeMs>0?stats.decodeTokens*1000/stats.decodeMs:NaN
    const speed=(Number.isFinite(rate)&&rate>=0?(rate>=10?Math.round(rate):Math.round(rate*10)/10):'—')+' tok/s'
    const count=n=>Number.isFinite(n)&&n>=0?n:0
    const read=count(usage?.cacheReadTokens)
    const prompt=count(usage?.uncachedInputTokens)+read+count(usage?.cacheWriteTokens)
    const total=prompt+count(usage?.outputTokens)
    const amount=(usage?tokens(total):'—')+' tok'
    const ratio=prompt?read*100/prompt:null
    const hit=ratio===null?'—':read<prompt&&ratio>=99.5?'>99%':Math.round(ratio)+'%'
    useLayoutEffect(()=>{
      const dock=ref.current?.closest('[data-composer-dock]')
      if(!dock)return
      dock.style.setProperty('--dx-speed',JSON.stringify(speed))
      dock.style.setProperty('--dx-tokens',JSON.stringify(amount))
      return()=>{
        dock.style.removeProperty('--dx-speed')
        dock.style.removeProperty('--dx-tokens')
      }
    },[speed,amount])
    useLayoutEffect(()=>{
      const modern=ref.current?.closest('[data-composer-dock]')
      const dock=modern||ref.current?.closest('[class$="_dock"]')
      if(!dock)return
      if(!modern)dock.setAttribute('data-dx-legacy-dock','')
      let previous,meter
      const update=()=>{
        if(!modern){
          const node=dock.querySelector(':scope > span[class$="_root"]:has(button[aria-haspopup="dialog"] > svg[viewBox="0 0 14 14"])')
          if(node!==meter){
            meter?.removeAttribute('data-dx-legacy-meter')
            meter=node
            meter?.setAttribute('data-dx-legacy-meter','')
          }
        }
        const next=equivalent(dock.querySelector('.cm-dp .cm-dl')?.textContent)
        if(next===previous)return
        previous=next
        dock.style.setProperty('--dx-price',JSON.stringify('API 等值 '+next))
      }
      update()
      const observer=new MutationObserver(update)
      observer.observe(dock,{childList:true,characterData:true,subtree:true})
      return()=>{
        observer.disconnect()
        dock.style.removeProperty('--dx-price')
        meter?.removeAttribute('data-dx-legacy-meter')
        if(!modern)dock.removeAttribute('data-dx-legacy-dock')
      }
    },[])
    return h('span',{'data-dx-line':'',ref},
      h('span',{className:'dx-speed',title:'当前会话的输出速度'},speed),
      h('span',{className:'dx-tokens',title:'当前会话 Token 用量'},amount),
      h('span',{className:'dx-amount',title:'未读取到当前会话的费用'},'API 等值 —'),
      h('span',{className:'dx-hit-rate',title:'当前会话的缓存读取量占全部输入的比例'},'缓存命中 '+hit))
  }

  return {apply(ctx){
    ctx.effect(()=>{
      if(typeof document==='undefined')return
      const style=document.createElement('style')
      style.textContent=css
      document.head.appendChild(style)
      return()=>style.remove()
    },'dsh-x: compact session statistics and context meter')
    const add=(name,id,order,render)=>ctx.slots.inject(name,()=>ctx.slots.register({name,id,order},render))
    add('conversation.input.right','dshx-context-seat',1000,()=>h('span',{'data-dx-context-slot':'','aria-hidden':true}))
    add('conversation.composer.dock','dshx-session-line',6,props=>h(Summary,{...props,key:props.sessionId}))
  }}
}

