import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { createPersistent } from '../client.js'

function fakeReact() {
  return {
    createElement(type, props, ...children) { return { type, props, children } },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useRef(initial) { return { current: initial } },
  }
}

function loadFeature(react = fakeReact(), globals = {}, dom) {
  const factory = vm.runInNewContext('(' + createPersistent.toString() + ')', { console, ...globals })
  assert.equal(typeof factory, 'function')
  return factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom' && dom) return dom
    throw new Error(`unexpected module: ${name}`)
  })
}

test('0.2 bridges only an unlocked session model trigger and yields to the modern menu slot', () => {
  let render, installModern, listener, opened, loads=0
  const effects=[]
  const react={...fakeReact(),useLayoutEffect:f=>effects.push(f),
    useState:initial=>[initial,value=>{opened=value}]}
  const feature=loadFeature(react,{}, {createPortal(){}})
  const row={
    addEventListener(name,fn){assert.equal(name,'click');listener=fn},
    removeEventListener(name,fn){assert.equal(fn,listener);listener=null},
    contains:()=>true,
  }
  const directory={store:{getSnapshot:()=>({current:{model:'m'}})},select(){},async load(){loads++}}
  const scope={
    modelDirectories:{directoryFor:id=>{assert.equal(id,'s');return directory}},
    locale:{bind:()=>key=>key},effect(){},
    slots:{
      inject(name,fn){
        if(name==='conversation.input.right')fn()
        if(name==='conversation.input.model.options')installModern=fn
      },
      register(meta,fn){if(meta.id==='dshx-rgb-edge')render=fn;return ()=>{}},
    },
  }
  feature.apply({inject:(_,fn)=>fn(scope)})
  const edge=render({sessionId:'s'})
  const child=edge.type(edge.props).children[1]
  child.props.marker.current={closest:()=>row}
  child.type(child.props)
  const cleanup=effects[1]()
  const button={getAttribute:()=> 'false',querySelector:()=>({})}
  const click=(shiftKey=false)=>{
    let intercepted=false
    listener({target:{closest:()=>button},shiftKey,preventDefault(){intercepted=true},stopPropagation(){}})
    return intercepted
  }
  button.disabled=true
  assert.equal(click(),false)
  button.disabled=false
  assert.equal(click(true),false)
  assert.equal(click(),true)
  assert.equal(opened,button)
  const dispose=installModern()
  assert.equal(click(),false)
  assert.equal(loads,1)
  dispose()
  cleanup()
  assert.equal(listener,null)
})

test('opening the DSH menu with its material layer goes straight to the slider', () => {
  const nodes = ['模型', '推理等级', '扩展项'].map((textContent, index) => ({
    firstElementChild: { textContent },
    closest: () => menu,
    querySelector: () => index === 0 ? {} : null,
    setAttribute(name) { this[name] = true },
    removeAttribute(name) { delete this[name] },
  }))
  const menu = {
    children: [{ className: 'surface_material' }, ...nodes],
    querySelectorAll: () => nodes,
  }
  const ref = { current: { closest: () => menu, contains: () => false } }
  const values = []
  let cursor = 0, layout, bridge
  const react = {
    ...fakeReact(),
    useRef: () => ref,
    useLayoutEffect(fn) { layout = fn },
    useState(initial) {
      const i = cursor++
      if (!(i in values)) values[i] = initial
      return [values[i], value => { values[i] = value }]
    },
  }
  const feature = loadFeature(react, { window: { CSS: { supports: () => true } } })
  const scope = {
    modelDirectories: {}, locale: { bind: () => key => key }, effect() {},
    slots: {
      inject: (_, fn) => fn(),
      register(meta, render) { if (meta.name === 'conversation.input.model.options') bridge = render },
    },
  }
  feature.apply({ inject: (_, fn) => fn(scope) })
  const view = bridge({ sessionId: 's', openPane() { assert.fail('should not need a second click') } })
  view.type(view.props)
  const cleanup = layout()
  cursor = 0
  const result = view.type(view.props)
  assert.equal(result.props['data-dshx-inline'], '')
  assert.equal(result.children[0].type.name, 'ReasoningPane')
  assert.deepEqual(nodes.map(row => !!row['data-dshx-native-row']), [true, true, false])
  cleanup()
  assert.ok(nodes.every(row => !row['data-dshx-native-row']))
})

const tm = (key, params, fallback) => {
  if (key === 'menu.effort') return '推理等级'
  if (key === 'effort.providerDefault') return '默认'
  return fallback ?? key
}

test('persistent client registers the model-menu bridge and combined reasoning pane', () => {
  const registrations = []
  const snapshot = {
    current: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' },
    routable: true,
    groups: [{
      id: 'opencode-go', name: 'OpenCode Go', models: [{
        id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash',
        reasoning: { defaultEffort: 'medium', efforts: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }] },
      }],
    }],
    failures: [], status: 'ready', pending: null, error: null,
  }
  const directory = {
    store: { getSnapshot: () => snapshot, subscribe: () => () => {} },
    select: async () => ({ ok: true }),
  }
  const scope = {
    modelDirectories: { directoryFor: () => directory },
    slots: {
      inject(_name, callback) { return callback() },
      register(meta, component) { registrations.push({ meta, component }); return () => {} },
    },
    effect(fn) { const cleanup = fn(); return typeof cleanup === 'function' ? cleanup : () => {} },
    locale: { bind: () => (key, params) => key === 'error.action' ? String(params?.message ?? key) : tm(key, params, key) },
  }
  const ctx = { inject(deps, callback) { assert.ok(deps.includes('modelDirectories')); callback(scope) } }
  loadFeature().apply(ctx)

  assert.equal(registrations.length, 3)
  assert.ok(registrations.some(row=>row.meta.id==='dshx-rgb-edge'))
  const bridge = registrations.find((item) => item.meta.name === 'conversation.input.model.options')
  const pane = registrations.find((item) => item.meta.name === 'conversation.input.model.pane')
  assert.ok(bridge)
  assert.ok(pane)
  assert.equal(bridge.meta.id, 'dshx-reasoning-bridge')
  assert.equal(pane.meta.key, 'dshx-reasoning-slider')
  assert.equal(typeof bridge.component, 'function')
  assert.equal(typeof pane.component, 'function')

  const bridgeElement = bridge.component({ openPane() {}, sessionId: 'session-1' })
  assert.equal(typeof bridgeElement.type, 'function')
  const marker = bridgeElement.type(bridgeElement.props)
  assert.equal(marker.type, 'span')
  assert.equal(marker.props['data-dshx-model-bridge'], '')

  const paneElement = pane.component({ sessionId: 'session-1', locked: false, dismiss() {}, reportFailure() {} })
  assert.equal(typeof paneElement.type, 'function')
  const tree = paneElement.type(paneElement.props)
  assert.equal(tree.type, 'div')

  const effort = tree.children[1]
  const control = effort.type(effort.props)
  const header = control.children[0]
  const title = header.type(header.props)
  assert.equal(title.children[0].children[1].children[0], 'High')
  assert.equal(header.props.modelName, 'DeepSeek V4.1 Flash')
  assert.equal(header.props.defaultName, 'Medium')
  assert.equal(typeof header.props.restore, 'function')
  const [track, sky, bottom] = control.children[1].children
  const [slider, rail] = track.children
  assert.equal(slider.props.type, 'range')
  assert.equal(slider.props.min, 0)
  assert.equal(slider.props.max, 2)
  assert.equal(slider.props.step, 1)
  assert.equal(slider.props.value, 2)
  assert.equal(slider.props['aria-label'], '推理等级')
  assert.equal(slider.props['aria-valuetext'], 'High')
  assert.equal(slider.props.autoFocus, true)
  assert.equal(rail.props.style['--snap'], '100%')
  const ticks = rail.children[1]
  assert.equal(ticks.map(item => item.props.title).join(','), 'Low,Medium,High')
  assert.equal(ticks.map(item => item.props.style.left).join(','), '0%,50%,100%')
  assert.equal(sky.children[0], null)

  const toggle = bottom.type(bottom.props)
  assert.equal(toggle.type, 'button')
  assert.equal(toggle.props.role, 'switch')
  assert.equal(toggle.props['aria-checked'], false)
  assert.equal(toggle.props['data-phase'], 'off')
  assert.equal(toggle.props['aria-label'], '持续模式')
  const fixed = effort.type({...effort.props,fixed:true,busy:true})
  assert.equal(fixed.children[1].children[0].children[0].props.disabled,true)
  assert.ok(fixed.children[1].children[1].children[0].length > 0)
  const activeTitle = header.type(fixed.children[0].props)
  assert.equal(activeTitle.children[0].children[1].children[0], '持续模式')
  assert.equal(activeTitle.children[0].children[2].props.disabled, true)
  const actions=[]
  const enabled=bottom.type({...bottom.props,on:true,disabled:false,run:a=>actions.push(a)})
  enabled.props.onClick({})
  assert.deepEqual(actions,['stop'])
  const selected=[]
  const resettable=effort.type({...effort.props,busy:false,select:c=>selected.push(c.effort)})
  resettable.children[0].props.restore()
  assert.deepEqual(selected,['medium'])
  const fixedControl=effort.type({...effort.props,fixed:true,busy:false,select:c=>selected.push(c.effort)})
  fixedControl.children[0].props.restore()
  assert.deepEqual(selected,['medium'])
})
