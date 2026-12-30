import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import test from 'node:test'
import vm from 'node:vm'

import { createDraft } from '../client.js'
const source = 'window.__ModuleLoader__.load({factory: ' + createDraft.toString() + '})'

function makeHooks() {
  let cursor = 0
  let states = []
  let refs = []
  let effects = []
  let pendingEffects = []

  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState(initial) {
      const id = cursor++
      if (!(id in states)) states[id] = typeof initial === 'function' ? initial() : initial
      return [states[id], (next) => {
        states[id] = typeof next === 'function' ? next(states[id]) : next
      }]
    },
    useRef(initial) {
      const id = cursor++
      if (!(id in refs)) refs[id] = { current: initial }
      return refs[id]
    },
    useCallback(fn) {
      return fn
    },
    useEffect(fn, deps) {
      pendingEffects.push({ fn, deps })
    },
  }

  function sameDeps(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((value, index) => Object.is(value, right[index]))
  }

  react.useLayoutEffect = react.useEffect

  function render(component, props, button) {
    cursor = 0
    pendingEffects = []
    let tree = component(props)
    if (typeof tree?.type === 'function') tree = tree.type(tree.props)
    if (button && tree?.props.ref) tree.props.ref.current = button
    const nextEffects = []
    for (let index = 0; index < pendingEffects.length; index += 1) {
      const entry = pendingEffects[index]
      const previous = effects[index]
      if (previous === undefined) {
        nextEffects.push({ ...entry, cleanup: entry.fn() })
      } else if (!sameDeps(previous.deps, entry.deps)) {
        previous.cleanup?.()
        nextEffects.push({ ...entry, cleanup: entry.fn() })
      } else {
        nextEffects.push(previous)
      }
    }
    for (let index = pendingEffects.length; index < effects.length; index += 1) effects[index].cleanup?.()
    effects = nextEffects
    return tree
  }

  return { react, render }
}

function mount({ wrapped = false } = {}) {
  const hooks = makeHooks()
  let plugin
  const registrations = { right: [], item: [] }
  const pending = []
  const document = { activeElement: null }
  const original = 'Message or run a task, / commands, @ files or sessions'
  const node = { nodeType: 3, data: original }
  // DSH 0.3 renders the prompt through an inline chain outlet span; older
  // composers rendered the fallback as the placeholder's direct text child.
  const outlet = {
    nodeType: 1, childNodes: [node],
    get firstChild() { return this.childNodes[0] },
    getAttribute: key => key === 'data-slot' ? 'conversation.input.placeholder'
      : key === 'style' ? 'display: contents;' : null,
  }
  const hint = wrapped
    ? { firstChild: outlet, hasAttribute: key => key === 'data-composer-placeholder' }
    : { firstChild: node, hasAttribute: key => key === 'data-composer-placeholder' }
  const attrs = new Map([['data-placeholder', original]])
  const editor = {
    textContent: '', nextElementSibling: hint,
    getAttribute: key => attrs.get(key) ?? null,
    setAttribute: (key, value) => attrs.set(key, value),
    removeAttribute: key => attrs.delete(key),
    hasAttribute: key => attrs.has(key),
    contains: el => el === editor,
    focus: () => { document.activeElement = editor },
  }
  const listeners = new Set(), observers = new Set()
  const card = {
    querySelector: () => editor,
    addEventListener: (type, fn) => { if (type === 'keydown') listeners.add(fn) },
    removeEventListener: (type, fn) => { listeners.delete(fn) },
  }
  const button = { closest: () => card }
  function key(key, props = {}) {
    let blocked = false
    for (const handler of listeners) handler({ key, target: editor, preventDefault() { blocked = true }, stopPropagation() {}, ...props })
    return blocked
  }
  const windowObject = {
    __ModuleLoader__: { load({ factory }) { plugin = factory(() => hooks.react) } },
  }
  vm.runInNewContext(source, {
    window: windowObject,
    document,
    fetch(url, options) {
      return new Promise((resolve) => pending.push({ url, options, resolve }))
    },
    setInterval: () => 1,
    clearInterval() {},
    MutationObserver: class {
      constructor(fn) { this.fn = fn }
      observe() { observers.add(this.fn) }
      disconnect() { observers.delete(this.fn) }
    },
    AbortController,
  })
  plugin.apply({
    effect: (fn) => fn(),
    get: () => undefined,
    locale: { register() {}, bind: ns => key => ns === 'conversation' && key === 'placeholder.default' ? original : key },
    slots: {
      inject: (_, fn) => fn(),
      register(options, component) {
        if (options.name === 'conversation.input.right') registrations.right.push({ options, component })
        else if (options.name === 'plugins.item') registrations.item.push({ options, component })
        return () => {}
      },
    },
  })

  function renderInput(props) {
    const component = registrations.right[0].component
    hooks.render(component, props, button)
    return hooks.render(component, props, button)
  }
  function renderCard(props) {
    return hooks.render(registrations.item[0].component, props)
  }
  async function deliver(index, body, ok = true, status = 200) {
    pending[index].resolve({ ok, status, json: async () => body })
    await tick()
  }
  return { pending, document, registrations, renderInput, renderCard, deliver, editor, node, hint, outlet, original,
    key, button, sync: () => { for (const notify of observers) notify() } }
}

function find(tree, predicate) {
  if (tree === null || tree === undefined || typeof tree !== 'object') return undefined
  if (predicate(tree)) return tree
  for (const child of tree.children?.flat(Infinity) ?? []) {
    const found = find(child, predicate)
    if (found !== undefined) return found
  }
  return undefined
}

function textOf(tree) {
  if (tree === null || tree === undefined) return ''
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (typeof tree !== 'object') return ''
  return (tree.children?.flat(Infinity) ?? []).map(textOf).join('')
}

const t = (key) => (key === 'summaryModel' ? 'model {model}' : key)

function ghostProps(overrides = {}) {
  const accepted = []
  return {
    accepted,
    props: {
      sessionId: 'session-1',
      useInput: (selector) => selector({ draft: '', phase: 'plain' }),
      inputActions: { setDraft: (text) => accepted.push(text) },
      t,
      ...overrides,
    },
  }
}

test('registers the suggestion action in the toolbar and the card on the Plugins page', () => {
  const ui = mount()
  const entry = ui.registrations.right[0]
  assert.equal(entry.options.name, 'conversation.input.right')
  assert.equal(entry.options.id, 'draft-suggest')
  assert.equal(entry.options.locale, 'draftSuggest')
  const item = ui.registrations.item[0]
  assert.equal(item.options.name, 'plugins.item')
  assert.equal(item.options.label(), 'settingsTitle')
})

test('replaces only the native placeholder text and leaves clicks on the editor alone', async () => {
  const ui = mount()
  const { accepted, props } = ghostProps()
  ui.renderInput(props)
  assert.equal(ui.pending.length, 1)
  assert.match(ui.pending[0].url, /\/suggestion\?session=session-1$/)
  assert.equal(ui.pending[0].options.method, 'POST')
  await ui.deliver(0, { status: 'ready', text: '把测试补上' })
  const tree = ui.renderInput(props)
  assert.equal(ui.node.data, '把测试补上')
  assert.equal(ui.editor.getAttribute('aria-placeholder'), ui.node.data)
  assert.equal(ui.editor.textContent, '')
  assert.equal(tree.type, 'button')
  assert.equal(tree.props.hidden, false)
  assert.equal(textOf(tree), 'Tab')
  assert.equal(tree.props.style.position, undefined)
  assert.deepEqual(accepted, [])
})

test('a failed generation shows a subtle unavailable hint instead of nothing', async () => {
  const ui = mount()
  const { props } = ghostProps()
  ui.renderInput(props)
  await ui.deliver(0, { status: 'error', code: 'AUTH', message: 'provider said no' })
  ui.renderInput(props)
  assert.ok(ui.node.data.includes('errorUnavailable'))
  assert.ok(ui.node.data.includes('AUTH'))
})

test('DSH 0.3 inline placeholder outlet: the suggestion paints, accepts with Tab, and survives its own DOM notification', async () => {
  const ui = mount({ wrapped: true })
  const { accepted, props } = ghostProps()
  ui.renderInput(props)
  await ui.deliver(0, { status: 'ready', text: '把 0.3.0 的回归测试补上', turn: 7 })
  const tree = ui.renderInput(props)
  assert.equal(ui.node.data, '把 0.3.0 的回归测试补上')
  assert.equal(ui.editor.getAttribute('aria-placeholder'), ui.node.data)
  assert.equal(tree.props.hidden, false)
  assert.equal(textOf(tree), 'Tab')
  assert.deepEqual(accepted, [])
  ui.sync()
  assert.equal(ui.node.data, '把 0.3.0 的回归测试补上')
  assert.equal(ui.key('Tab'), true)
  assert.deepEqual(accepted, ['把 0.3.0 的回归测试补上'])
})

test('DSH 0.3 inline placeholder outlet occupied by another provider is not overwritten', async () => {
  const ui = mount({ wrapped: true })
  ui.outlet.childNodes = [ui.node, { nodeType: 1 }]
  const { props } = ghostProps()
  ui.renderInput(props)
  await ui.deliver(0, { status: 'ready', text: '不要盖住别的提示', turn: 1 })
  const tree = ui.renderInput(props)
  assert.equal(ui.node.data, ui.original)
  assert.equal(tree.props.hidden, true)
  assert.equal(ui.key('Tab'), false)
})

test('pending, empty output and retry are visible without changing the draft', async () => {
  const ui = mount()
  const { accepted, props } = ghostProps()
  ui.renderInput(props)
  await ui.deliver(0, { status: 'empty', turn: 5 })
  const empty = ui.renderInput(props)
  assert.equal(ui.node.data, 'emptyHint')
  const button = find(empty, element => element.type === 'button' && textOf(element) === 'retry')
  assert.ok(button)
  button.props.onClick()
  assert.equal(ui.renderInput(props).props.hidden, true)
  assert.equal(ui.node.data, 'pendingHint')
  assert.match(ui.pending[1].url, /retry=5/)
  await ui.deliver(1, { status: 'ready', turn: 5, text: '再测一遍' })
  ui.renderInput(props)
  assert.equal(ui.node.data, '再测一遍')
  assert.deepEqual(accepted, [])
})

test('a response arriving after switching sessions never paints in the new composer', async () => {
  const ui = mount()
  const first = ghostProps(), next = ghostProps({ sessionId: 'session-2' })
  ui.renderInput(first.props)
  ui.renderInput(next.props)
  await ui.deliver(1, { status: 'ready', turn: 2, text: '当前会话' })
  await ui.deliver(0, { status: 'ready', turn: 1, text: '上一会话' })
  ui.renderInput(next.props)
  assert.equal(ui.node.data, '当前会话')
})

test('clicking the toolbar action fills the draft without dismissing the cached result', async () => {
  const ui = mount()
  const { accepted, props } = ghostProps()
  ui.renderInput(props)
  await ui.deliver(0, { status: 'ready', text: '把测试补上' })
  const button = ui.renderInput(props)
  button.props.onClick()
  assert.deepEqual(accepted, ['把测试补上'])
  await tick()
  const dismiss = ui.pending.find((entry) => String(entry.url).includes('/dismiss'))
  assert.equal(dismiss, undefined)
})

test('only Tab in the empty editor accepts; IME, ordinary typing, Enter and toolbar navigation pass through', async () => {
  const ui = mount()
  const first = ghostProps()
  ui.renderInput(first.props)
  await ui.deliver(0, { status: 'ready', text: '补 README' })
  ui.renderInput(first.props)
  for (const [key, option] of [['Tab', { isComposing: true }], ['Tab', { keyCode: 229 }],
    ['Tab', { shiftKey: true }], ['Tab', { target: ui.button }], ['Enter', {}], ['a', {}]]) {
    assert.equal(ui.key(key, option), false)
  }
  assert.deepEqual(first.accepted, [])
  assert.equal(ui.key('Tab'), true)
  assert.deepEqual(first.accepted, ['补 README'])
})

test('typing, clearing, accepting, editing and clearing again reuse the same ready suggestion immediately', async () => {
  const ui = mount()
  const input = { draft: '', phase: 'plain' }
  const { props } = ghostProps({ useInput: fn => fn(input), inputActions: { setDraft: text => { input.draft = text } } })
  ui.renderInput(props)
  await ui.deliver(0, { status: 'ready', text: '把测试补上', turn: 1 })
  ui.renderInput(props)
  input.draft = '我自己写'
  assert.equal(ui.renderInput(props).props.hidden, true)
  assert.equal(ui.key('Tab'), false)
  input.draft = ''
  ui.renderInput(props)
  assert.equal(ui.node.data, '把测试补上')
  assert.equal(ui.key('Tab'), true)
  assert.equal(input.draft, '把测试补上')
  input.draft += '，只测输入框'
  ui.renderInput(props)
  assert.equal(ui.key('Enter'), false)
  input.draft = ''
  ui.renderInput(props)
  assert.equal(ui.node.data, '把测试补上')
  ui.key('Escape')
  ui.renderInput(props)
  assert.equal(ui.node.data, ui.original)
  assert.equal(ui.pending.filter(req => req.url.includes('/dismiss')).length, 1)
})

test('IME, attachments and special host hints keep their own placeholder and keyboard behavior', async () => {
  const ui = mount(), { props } = ghostProps()
  ui.renderInput(props)
  await ui.deliver(0, { status: 'ready', text: '下一步', turn: 1 })
  ui.renderInput(props)
  ui.editor.setAttribute('data-composer-composing', 'true')
  ui.sync()
  assert.equal(ui.node.data, ui.original)
  assert.equal(ui.key('Tab'), false)
  ui.editor.removeAttribute('data-composer-composing')
  ui.sync()
  assert.equal(ui.node.data, '下一步')
  ui.editor.setAttribute('data-placeholder', 'Plan a task')
  ui.sync()
  assert.equal(ui.node.data, 'Plan a task')
  assert.equal(ui.editor.getAttribute('aria-placeholder'), null)
  ui.editor.nextElementSibling = null
  ui.sync()
  assert.equal(ui.key('Tab'), false)
})

test('sending a command invalidates the previous turn even after the input becomes empty', async () => {
  const ui = mount(), state = { running: false }
  const { props } = ghostProps({ useSession: fn => fn(state) })
  ui.renderInput(props)
  await ui.deliver(0, { status: 'ready', text: '旧建议', turn: 1 })
  ui.renderInput(props)
  state.running = true
  ui.renderInput(props)
  assert.equal(ui.node.data, ui.original)
  state.running = false
  ui.renderInput(props)
  assert.equal(ui.node.data, ui.original)
  await ui.deliver(1, { status: 'ready', text: '新建议', turn: 2 })
  ui.renderInput(props)
  assert.equal(ui.node.data, '新建议')
})

test('the settings card summarizes the configured model and edits it', async () => {
  const ui = mount()
  const summary = ui.renderCard({ view: 'summary', t })
  assert.ok(textOf(summary).includes('settingsSummary'))
  await ui.deliver(0, { ok: true, settings: { enabled: true, provider: '', model: 'hy4-flash-free' }, file: '/tmp/settings.json' })
  const settled = ui.renderCard({ view: 'summary', t })
  assert.ok(textOf(settled).includes('hy4-flash-free'))

  const page = ui.renderCard({ view: 'page', t })
  const modelInput = find(page, (element) => element.type === 'input' && element.props?.value === 'hy4-flash-free')
  assert.ok(modelInput)
  modelInput.props.onChange({ target: { value: 'other-model' } })
  const edited = ui.renderCard({ view: 'page', t })
  assert.ok(find(edited, (element) => element.type === 'input' && element.props?.value === 'other-model'))
})
