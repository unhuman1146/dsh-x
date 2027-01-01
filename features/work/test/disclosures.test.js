import test from 'node:test'
import assert from 'node:assert/strict'
import {createWork} from '../client.js'

test('duration and command summaries follow virtualized rows without changing their disclosure state',t=>{
  let observe,cleanup,disconnected=false
  const caption='data-dx-caption'
  const row=(kind,title)=>({
    dataset:{},nodeType:1,isConnected:true,title,
    matches:selector=>selector.startsWith('button[data-turn-process]'),
    hasAttribute:key=>kind===key,
    removeAttribute(key){assert.equal(key,caption);delete this.dataset.dxCaption},
    closest(selector){if(selector==='[data-step-process]')return this;return this.matches(selector)?this:null},
    querySelector(){return {textContent:this.title}},
    querySelectorAll(selector){return selector.startsWith('[data-chat-flow-kind="tool-call"]')?[1,2].map(()=>({querySelector:()=>true})):[]}
  })
  const time=row('data-turn-process','已完成，用时 1小时38分25秒')
  const tools=row('data-process-activity','执行了命令')
  const failed=row('data-turn-process','本轮失败')
  const rows=[time,tools,failed]
  const response='[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]'
  const attrs=new Map([['hidden','until-found'],['data-turn-process-hidden','true']])
  const reply={
    nodeType:1,isConnected:true,dataset:{},matches:s=>s===response,
    getAttribute:k=>attrs.get(k),hasAttribute:k=>attrs.has(k),
    setAttribute:(k,v)=>attrs.set(k,v),
    removeAttribute:k=>{attrs.delete(k);if(k==='data-dx-response')delete reply.dataset.dxResponse}
  }
  const body={matches:()=>false,querySelectorAll:s=>{
    if(s===response||s==='[data-dx-response]'&&'dxResponse' in reply.dataset)return [reply]
    return s.startsWith('button[data-turn-process]')?rows:[]
  }}
  const style={remove(){}}
  const original={document:globalThis.document,MutationObserver:globalThis.MutationObserver}
  t.after(()=>{for(const [k,v] of Object.entries(original))if(v===undefined)delete globalThis[k];else globalThis[k]=v})
  globalThis.document={body,head:{appendChild(){}},createElement:()=>style,querySelectorAll:()=>rows}
  globalThis.MutationObserver=class {
    constructor(fn){observe=fn}
    observe(){}
    disconnect(){disconnected=true}
  }
  createWork(()=>({})).apply({effect:fn=>{cleanup=fn()},slots:{inject(){}}})
  assert.equal(time.dataset.dxCaption,'用时 1小时 38分钟 25秒')
  assert.equal(tools.dataset.dxCaption,'已运行 2 条命令')
  assert.equal(failed.dataset.dxCaption,undefined)
  // Active labels must keep the original DSH text and decorative layer together.
  assert.doesNotMatch(style.textContent,/dx-work-glint|background-clip:\s*text|\[data-shimmer\]\s*>\s*\[aria-hidden\][^{]*\{display:none/)
  for(const rule of style.textContent.split('\n').filter(s=>s.includes('[data-dx-caption]')&&s.includes('display:none'))){
    if(rule.includes('data-process-activity')||rule.includes('data-disclosure-row'))assert.match(rule,/:not\(:has\(>\[data-shimmer\]\)\)/)
  }
  tools.title='正在分析请求'
  observe([{target:tools,type:'childList',addedNodes:[]}])
  assert.equal(tools.dataset.dxCaption,'正在思考')
  tools.title='正在运行命令'
  observe([{target:tools,type:'childList',addedNodes:[]}])
  assert.equal(tools.dataset.dxCaption,undefined)
  assert.equal(attrs.has('hidden'),false)
  const change=()=>observe([{type:'attributes',attributeName:'hidden',target:reply,addedNodes:[]}])
  attrs.set('hidden','until-found')
  change()
  assert.equal(attrs.has('hidden'),false)
  attrs.delete('data-turn-process-hidden')
  attrs.set('hidden','')
  change()
  assert.equal(attrs.get('hidden'),'')
  assert.equal('dxResponse' in reply.dataset,false)
  attrs.set('data-turn-process-hidden','true')
  attrs.set('hidden','until-found')
  change()
  time.title='已完成，用时 6秒'
  tools.title='等待你的操作'
  observe([time,tools].map(target=>({target,type:'childList',addedNodes:[]})))
  assert.equal(time.dataset.dxCaption,'用时 6秒')
  assert.equal(tools.dataset.dxCaption,undefined)
  cleanup()
  assert.equal(disconnected,true)
  assert.equal(attrs.get('hidden'),'until-found')
  assert.deepEqual(time.dataset,{})
})
