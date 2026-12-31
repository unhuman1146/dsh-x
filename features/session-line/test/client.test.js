import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {createSessionLine} from '../client.js'

function dashboard(usage,stats,legacy=false){
  let content,observer
  const fields=new Map(),slots=new Map(),cleanups=[]
  const flags=new Set()
  const attrs={setAttribute:k=>flags.add(k),removeAttribute:k=>flags.delete(k)}
  const dock={
    ...attrs,
    style:{setProperty:(k,v)=>fields.set(k,JSON.parse(v)),removeProperty:k=>fields.delete(k)},
    querySelector:key=>key.includes('svg')?attrs:{textContent:content},
  }
  const react={
    createElement:(type,props,...children)=>({type,props,children}),
    useRef:()=>({current:{closest:selector=>legacy&&selector==='[data-composer-dock]'?null:dock}}),
    useLayoutEffect:f=>cleanups.push(f()),
  }
  const factory=vm.runInNewContext('('+createSessionLine.toString()+')',{
    MutationObserver:class{constructor(f){observer=f} observe(){} disconnect(){observer=null}},
  })
  factory(()=>react).apply({effect:f=>f(),slots:{inject:(_,cb)=>cb(),register:({name},render)=>slots.set(name,render)}})
  assert.ok(slots.has('conversation.input.right'))
  const entry=slots.get('conversation.composer.dock')({sessionId:'s',useProjection:k=>k==='tokenUsage'?usage:stats})
  const tree=entry.type(entry.props)
  return {fields,flags,tree,update(text){content=text;observer();return fields.get('--dx-price')},close:()=>cleanups.forEach(f=>f?.())}
}
test('0.2 marks only its own dock and context meter, then cleans up both on reload',()=>{
  const d=dashboard(null,null,true)
  assert.deepEqual([...d.flags],['data-dx-legacy-dock','data-dx-legacy-meter'])
  assert.equal(d.update('本会话 ¥1.25'),'API 等值 ¥1.25')
  d.close()
  assert.equal(d.flags.size,0)
  assert.equal(d.fields.size,0)
  const native=dashboard(null,null)
  assert.equal(native.flags.size,0)
  native.close()
})
test('session stats count all prompt buckets once and use the same cache denominator',()=>{
  const d=dashboard({uncachedInputTokens:25,cacheReadTokens:150,cacheWriteTokens:25,outputTokens:1200,reasoningTokens:60},
    {decodeTokens:158,decodeMs:2000})
  assert.equal(d.fields.get('--dx-speed'),'79 tok/s')
  assert.equal(d.fields.get('--dx-tokens'),'1.4K tok')
  assert.equal(d.tree.children.at(-1).children[0],'缓存命中 75%')
  d.close()
  assert.equal(d.fields.size,0)
})
test('session price combines the separately displayed equivalent and actual API spend exactly once',()=>{
  const d=dashboard(null,null)
  assert.equal(d.update('本会话 ¥0(API)· Plan 等值 ¥4.5649 · 命中 97.0% · 输入 2.1M'),'API 等值 ¥4.5649')
  assert.equal(d.update('本会话 ¥1.50(API)· Plan 等值 ¥4.5649'),'API 等值 ¥6.0649')
  assert.equal(d.update('This session $2.11 (API) · Plan equiv. $4.11'),'API 等值 $6.22')
  assert.equal(d.update('本会话 ¥6.0649 · 命中 97.0%'),'API 等值 ¥6.0649')
  assert.equal(d.update('本会话 ¥2(API)· Plan 等值 $1'),'API 等值 —')
  assert.equal(d.update('加载中…'),'API 等值 —')
  assert.equal(d.fields.get('--dx-speed'),'— tok/s')
  assert.equal(d.fields.get('--dx-tokens'),'— tok')
  d.close()
})
