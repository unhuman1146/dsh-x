import assert from "node:assert/strict"
import test from "node:test"
import vm from "node:vm"
import { createUsage } from "../client.js"

function loadFeature(extra = {}) {
  const factory = vm.runInNewContext("(" + createUsage.toString() + ")", { console, ...extra })
  assert.equal(typeof factory, "function")
  return factory((name) => {
    if (name === "react") return fakeReact()
    throw new Error(`unexpected module: ${name}`)
  })
}

function fakeReact() {
  return {
    Fragment: Symbol("Fragment"),
    createElement(type, props, ...children) {
      return { type, props, children }
    },
    useState(initial) {
      return [initial, () => {}]
    },
    useRef(initial) {
      return { current: initial }
    },
    useCallback(fn) {
      return fn
    },
    useEffect() {},
    useLayoutEffect() {},
  }
}

test('the account footer stays independent of navigation overflow and quota availability', () => {
  const state = [], effects = []
  let cursor = 0, observe, disconnected = false, signedOut = true
  const button = {
    getAttribute: key => key === 'data-signed-out' ? String(signedOut) : 'false',
    querySelector: key => key.includes('_label') ? { textContent: '登录账号' } : null,
  }
  const row = { querySelector: () => button }
  const area = {
    querySelector(selector) {
      assert.match(selector, /_settingsArea.*_triggerRow/)
      assert.doesNotMatch(selector, /nav|_moreAnchor/)
      return row
    },
  }
  const marker = { closest: key => key.includes('_footArea') ? area : null }
  const react = {
    ...fakeReact(),
    useRef: () => ({current: marker}),
    useLayoutEffect: fn => effects.push(fn),
    useState(initial) {
      const i = cursor++
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial
      return [state[i], value => { state[i] = value }]
    },
  }
  const factory = vm.runInNewContext('(' + createUsage.toString() + ')', {
    MutationObserver: class {
      constructor(fn) { observe = fn }
      observe(target) { assert.equal(target, area) }
      disconnect() { disconnected = true }
    },
  })
  const feature = factory(key => key === 'react' ? react : {createPortal: (content, parent) => ({content, parent})})
  const {registrations} = harness(feature)
  const render = registrations.find(item => item.meta.id === 'dshx-quota-rings').component
  const draw = () => { cursor = 0; return render({wide: true}).children }
  draw()
  const cleanup = effects[0]()
  const [, , rings, account] = draw()
  assert.equal(rings.parent, row)
  assert.equal(rings.content, null)
  const identity = account.type(account.props).children[0]
  assert.equal(identity.parent, button)
  assert.equal(identity.content.children[1].children[0], '本地用户')
  signedOut = false
  observe()
  const live = draw()[3]
  assert.equal(live.props.footer.name, '登录账号')
  assert.equal(live.type(live.props).children[0], null)
  cleanup()
  assert.equal(disconnected, true)
})

test('0.2 uses the expanded account portal even with a trigger row and a hashed viewport class',()=>{
  let render,footer,layout,holder,cleanup=false
  const menu={parentElement:null,contains:()=>false,
    getBoundingClientRect:()=>({left:12,right:170,bottom:496}),
    querySelector:selector=>selector.includes('aria-keyshortcuts')?{}:
      selector.includes('[role="presentation"]')&&!selector.includes('_viewport')?{prepend:n=>{holder=n}}:null,
    setAttribute(){},removeAttribute(){},style:{setProperty(){},removeProperty(){}},
  }
  const unrelated={...menu,getBoundingClientRect:()=>({left:500,right:720,bottom:496}),setAttribute(){assert.fail('wrong menu')}}
  const doc={
    body:{querySelectorAll:()=>[unrelated,menu]},addEventListener(){},removeEventListener(){},
    createElement:()=>({setAttribute(){},remove(){cleanup=true}}),
  }
  const button={
    ownerDocument:doc,closest:()=>null,getAttribute:key=>key==='aria-expanded'?'true':'false',
    getBoundingClientRect:()=>({left:12,right:190,top:500}),querySelector:()=>null,
  }
  const row={querySelector:()=>button,clientWidth:250}
  const marker={closest:()=>({querySelector:()=>row})}
  const react={...fakeReact(),useRef:()=>({current:marker}),
    useLayoutEffect:fn=>{layout??=fn},
    useState:init=>[init===null?footer:init,value=>{if(value?.row)footer=value}]}
  const factory=vm.runInNewContext('('+createUsage.toString()+')',{
    MutationObserver:class{observe(){} disconnect(){}},
    requestAnimationFrame:()=>1,cancelAnimationFrame(){},
  })
  const feature=factory(k=>k==='react'?react:{createPortal:value=>value})
  render=harness(feature).registrations.find(x=>x.meta.id==='dshx-quota-rings').component
  render({wide:true})
  const stop=layout()
  assert.equal(footer.button,button)
  const panel=render({wide:true}).children[3]
  layout=null
  panel.type(panel.props)
  const unmount=layout()
  assert.ok(holder)
  unmount();stop()
  assert.ok(cleanup)
})

function harness(feature) {
  const localeNamespaces = new Map()
  const registrations = []
  const cleanups = []
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === "function") cleanups.push(cleanup)
    },
    locale: {
      register(ns, dictionaries) {
        localeNamespaces.set(ns, dictionaries)
        return () => {}
      },
      bind(ns) {
        return (key) => {
          const dictionaries = localeNamespaces.get(ns) ?? {}
          return dictionaries.zh?.[key] ?? dictionaries.en?.[key] ?? key
        }
      },
    },
    slots: {
      inject(_name, callback) {
        return callback()
      },
      register(meta, component) {
        registrations.push({ meta, component })
        return () => {}
      },
    },
  }
  feature.apply(ctx)
  return { localeNamespaces, registrations, cleanups }
}

test('Go no longer contributes a sidebar row, trailing content or a standalone page', () => {
  const { registrations } = harness(loadFeature())
  assert.deepEqual(registrations.map(({meta})=>meta.name), ['sidebar.footer.action'])
  assert.equal(registrations[0].meta.id,'dshx-quota-rings')
})

test('quota refresh still feeds both rings and the three remaining percentages', async () => {
  let fetchCalls = 0
  const feature = loadFeature({
    fetch: async () => {
      fetchCalls++
      return {
        ok: true,
        json: async () => ({
          ok: true,
          checkedAt: "2026-12-29T04:42:37.051Z",
          windows: [
            { id: "rolling", percent: 2, limited: false, resetsAt: "2026-12-29T07:52:12.000Z" },
            { id: "weekly", percent: 1, limited: false, resetsAt: "2027-01-04T00:00:00.000Z" },
            { id: "monthly", percent: 3, limited: false, resetsAt: "2027-01-23T00:16:41.000Z" },
          ],
        }),
      }
    },
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
  })

  const { registrations, cleanups } = harness(feature)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(fetchCalls, 1)

  const footer = registrations.find(item=>item.meta.id==='dshx-quota-rings')
  const control = footer.component({wide:true}).children[2]
  const button=control.children[0]
  assert.match(button.props['aria-label'],/5 小时 98%，每周 99%，每月 97%/)
  assert.equal(button.children[0].props.meters.length,2)
  assert.equal(button.children[1].props.meters[0].id,'monthly')
  const ring=button.children[0].type(button.children[0].props)
  const arcs=ring.children[0].map(g=>Number.parseFloat(g.children[0].props.strokeDasharray))
  assert.ok(Math.abs(arcs[0]/(arcs[0]+arcs[1])-.35)<.00001)
  const [upper, lower] = ring.children[0]
  for (const circle of upper.children) assert.match(circle.props.transform,/^rotate\(/)
  for (const circle of lower.children) assert.match(circle.props.transform,/^translate\(26 0\) scale\(-1 1\) rotate\(/)
  const month=button.children[1].type(button.children[1].props)
  assert.equal(month.children[0][0].children[1].props.transform,'rotate(-90 13 13)')
  const render=button.children[0].type
  for (const percent of [0,25,50,75,100]) {
    const sample=render({meters:['rolling','weekly'].map(id=>({id,percent}))})
    for(const [i,g] of sample.children[0].entries()){
      const stroke=g.children[1].props
      const ratio=Number.parseFloat(stroke.strokeDasharray)/arcs[i]
      assert.ok(Math.abs(ratio-(100-percent)/100)<1e-6)
      assert.equal(stroke.opacity,percent===100?0:1)
    }
  }

  for (const cleanup of cleanups) cleanup()
})
