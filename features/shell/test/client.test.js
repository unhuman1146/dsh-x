import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { createShell } from '../client.js'
import { shapes } from '../artwork.js'
import { createWork } from '../../work/client.js'

const h = (type, props, ...children) => ({type, props, children})

test('the brand attaches to the sidebar logo only, follows remounts and cleans up', () => {
  let target, effect, component, refresh, disconnect = false
  const identity = {}
  const row = {querySelector:key=>key.includes('_brandIdentity') ? identity : null}
  const root = {querySelector:key=>key.includes('_logoRow') ? row : null}
  const react = {
    Fragment:Symbol(), createElement:h, useRef:()=>({current:{closest:()=>({parentElement:root})}}),
    useState:()=>[target, value=>{target=value}], useLayoutEffect:run=>{effect=run},
  }
  const factory=vm.runInNewContext('('+createShell+')',{
    MutationObserver:class {
      constructor(fn){refresh=fn}
      observe(el){assert.equal(el,row)}
      disconnect(){disconnect=true}
    },
  })
  factory(name=>name==='react'?react:{createPortal:(svg,parent)=>({svg,parent})},shapes).apply({
    effect:fn=>fn(), slots:{inject:(_,fn)=>fn(),register:(meta,fn)=>{
      assert.equal(meta.name,'sidebar.footer.action')
      component=fn
    }},
  })
  component({wide:true})
  const cleanup=effect()
  const logo=component({wide:true}).children[1]
  assert.equal(logo.parent,identity)
  assert.equal(logo.svg.props['aria-label'],'DSH·X')
  assert.equal(logo.svg.children[1].props.d,shapes.letters)
  assert.equal(logo.svg.children[2].props.d,shapes.accent)
  const next={}
  row.querySelector=()=>next
  refresh()
  assert.equal(component({wide:true}).children[1].parent,next)
  assert.equal(component({wide:false}).children[1],null)
  cleanup()
  assert.equal(disconnect,true)
})

test('history alone no longer leaves a work row above the composer', () => {
  let render, current
  const react = {
    // Render nested progress components before checking the visible output.
    createElement:(type,props,...children)=>typeof type==='function'?type(props||{}):h(type,props,...children),
    useRef:value=>({current:value}), useEffect(){},
    useState:initial=>[initial===null?current:typeof initial==='function'?initial():initial,()=>{}],
  }
  createWork(()=>react).apply({
    effect:fn=>fn(),slots:{inject:(_,fn)=>fn(),register:(_,fn)=>{render=fn}},
  })
  const draw=()=>render({sessionId:'example'})
  current={progress:{phase:'done',updatedAt:1,history:['first','second']}}
  assert.equal(draw(),null)
  current.persistent={phase:'resting',history:['first','second']}
  const active=JSON.stringify(draw())
  assert.doesNotMatch(active,/工作记录|second/)
  assert.match(active,/唤醒/)
  assert.match(active,/关闭/)
  current={persistent:{phase:'working'},progress:{phase:'working',startedAt:Date.now()-6000,history:['second']}}
  const running=JSON.stringify(draw())
  assert.match(running,/处理中/)
  assert.doesNotMatch(running,/second|唤醒/)
})

