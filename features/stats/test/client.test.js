import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import test from 'node:test'
import vm from 'node:vm'

import { createStats } from '../client.js'
const source = 'window.__ModuleLoader__.load({factory: ' + createStats.toString() + '})'

function mount() {
  let plugin
  let dashboard
  let sidebar
  let main
  let sidebarRegistrations = 0
  let mounting = true
  let cursor = 0
  const states = []
  const effects = []
  const pending = []
  const intervals = new Map()
  let panelSelection
  const react = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState(initial) {
      const id = cursor++
      if (mounting) states[id] = typeof initial === 'function' ? initial() : initial
      return [states[id], (next) => { states[id] = typeof next === 'function' ? next(states[id]) : next }]
    },
    useEffect(effect) {
      if (mounting) effects.push(effect)
    },
  }
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load({ factory }) { plugin = factory(() => react) } } },
    AbortController,
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval(fn, ms) { intervals.set(ms, fn); return ms },
    clearInterval() {},
    fetch(url) {
      return new Promise((resolve) => pending.push({ url, resolve }))
    },
  })
  plugin.apply({
    effect: (fn) => fn(),
    get: (name) => (name === 'layout' ? { selectPanel: (value) => { panelSelection = value } } : undefined),
    locale: { register() {}, bind: () => (key) => key },
    slots: {
      inject: (_, fn) => fn(),
      register(options, component) {
        if (options.name === 'sidebar.panellist') {
          sidebar = options
          sidebarRegistrations += 1
        } else if (options.name === 'main') {
          main = options
          dashboard = component
        }
        return () => {}
      },
    },
  })

  function render() {
    cursor = 0
    const tree = dashboard({ ...(main?.inject?.() ?? {}), t: (key) => key })
    mounting = false
    for (const effect of effects.splice(0)) effect()
    return tree
  }

  async function deliver(index, body, ok = true, status = 200) {
    pending[index].resolve({ ok, status, json: async () => body })
    await tick()
  }

  return {
    render,
    deliver,
    pending,
    intervals,
    sidebar: () => sidebar,
    sidebarRegistrations: () => sidebarRegistrations,
    main: () => main,
    panelSelection: () => panelSelection,
  }
}

function find(tree, predicate) {
  if (tree === null || tree === undefined || typeof tree !== 'object') return undefined
  if (predicate(tree)) return tree
  const children = tree.children?.flat(Infinity) ?? []
  for (const child of children) {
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

function containsText(tree, needle) {
  return textOf(tree).includes(needle)
}

function usages(input, output, cacheRead = 0, cacheWrite = 0) {
  return {
    uncachedInputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    totalTokens: input + output + cacheRead + cacheWrite,
  }
}

const NOW = Date.now()
const days = Array.from({ length: 14 }, (_, index) => ({
  date: '2026-11-' + String(8 + index).padStart(2, '0'),
  ...usages(index === 13 ? 9200 : index * 10, 0),
}))

const sample = {
  ok: true,
  at: NOW,
  cached: false,
  sessionsWithUsage: 2,
  sessionCount: 3,
  emptySessionCount: 1,
  failedSessionCount: 0,
  hiddenSessionCount: 0,
  windowDays: 14,
  totals: usages(1000, 200, 8000, 0),
  cacheHitRatio: 8000 / 9000,
  days,
  models: [
    { key: 'opencode-go/deepseek-v4.1-flash', provider: 'opencode-go', model: 'deepseek-v4.1-flash', sessions: 1, usage: usages(900, 180, 7000) },
    { key: 'openai/gpt-6', provider: 'openai', model: 'gpt-6', sessions: 1, usage: usages(100, 20, 1000) },
  ],
  sessions: [
    {
      id: 'session-aaaaaaaa-bbbb', title: '会话一', workspace: 'demo', createdAt: NOW - 5000,
      lastActivityAt: NOW, live: true, delegated: false, samples: 4, usage: usages(900, 180, 7000),
    },
    {
      id: 'session-cccccccc-dddd', title: '子会话', workspace: 'demo', createdAt: NOW - 9000,
      lastActivityAt: NOW - 1000, live: false, delegated: true, samples: 1, usage: usages(100, 20, 1000),
    },
  ],
  failures: [],
}

test('registers a sidebar panellist and a main page, localized', () => {
  const ui = mount()
  const sidebar = ui.sidebar()
  assert.equal(sidebar.name, 'sidebar.panellist')
  assert.equal(sidebar.id, 'dsh-token-stats')
  assert.equal(sidebar.locale, 'token-stats')
  assert.equal(sidebar.label(), 'tabLabel')
  assert.equal(ui.main().name, 'main')
  assert.equal(ui.main().key, 'dsh-token-stats')
})

test('renders loading, then the aggregate once the route answers', async () => {
  const ui = mount()
  const loading = ui.render()
  assert.ok(containsText(loading, 'loading'))
  assert.equal(ui.pending.length, 1)

  await ui.deliver(0, sample)
  const tree = ui.render()
  assert.ok(containsText(tree, '9.2K'), 'hero shows the compact total')
  assert.ok(containsText(tree, '2 sessionsWithUsage'))
  assert.ok(containsText(tree, 'cacheHit 89%'))
  assert.ok(!containsText(tree, 'loading'))

  const table = find(tree, (element) => element.type?.name === 'SessionTable')
  assert.ok(table)
  assert.equal(table.props.sessions.length, 2)
  assert.equal(table.props.hidden, 0)
  const rendered = table.type(table.props)
  assert.ok(containsText(rendered, '会话一'))
  assert.ok(containsText(rendered, '子会话'))
  assert.ok(containsText(rendered, 'live'))
  assert.ok(containsText(rendered, 'delegated'))

  const chart = find(tree, (element) => element.type?.name === 'DayChart')
  assert.equal(chart.props.days.length, 14)
  const models = find(tree, (element) => element.type?.name === 'ModelList')
  assert.equal(models.props.models.length, 2)
  assert.ok(containsText(models.type(models.props), 'deepseek-v4.1-flash'))
})

test('the sidebar label carries today and total usage, refreshed in the background', async () => {
  const ui = mount()
  assert.equal(ui.sidebar().label(), 'tabLabel', 'the panel name shows before the first read')
  const background = ui.intervals.get(60000)
  assert.equal(typeof background, 'function')
  background()
  assert.equal(ui.pending.length, 1)
  await ui.deliver(0, sample)

  assert.equal(ui.sidebar().label(), 'summaryToday 9.2K · summaryTotal 9.2K')
  const registrations = ui.sidebarRegistrations()
  assert.ok(registrations >= 2, 'the entry is re-registered so the shell re-reads its label')

  background()
  await ui.deliver(1, {
    ...sample,
    days: [...days.slice(0, 13), { ...days[13], totalTokens: 10000, outputTokens: 10000 }],
    totals: usages(1100, 200, 8000, 0),
  })
  assert.equal(ui.sidebar().label(), 'summaryToday 10K · summaryTotal 9.3K')
  assert.ok(ui.sidebarRegistrations() > registrations)
  assert.equal(ui.pending.length, 2)
})

test('the page shows today next to the session counts', async () => {
  const ui = mount()
  ui.render()
  await ui.deliver(0, sample)
  const tree = ui.render()
  assert.ok(containsText(tree, 'today 9.2K'))
})

test('a manual refresh supersedes an automatic read and is not racy', async () => {
  const ui = mount()
  ui.render()
  const refresh = find(ui.render(), (element) => element.props?.['aria-label'] === 'refresh')
  refresh.props.onClick()
  assert.equal(ui.pending.length, 2)
  assert.match(ui.pending[1].url, /fresh=1$/)

  ui.intervals.get(30000)()
  assert.equal(ui.pending.length, 2, 'the automatic tick reuses the in-flight manual read')

  await ui.deliver(1, sample)
  await ui.deliver(0, { ok: false, error: 'NETWORK' })
  const tree = ui.render()
  assert.ok(containsText(tree, '9.2K'), 'the superseded automatic failure cannot clear the manual result')
  assert.ok(!containsText(tree, 'retry'))
})

test('a failed first read renders the error banner with a retry action', async () => {
  const ui = mount()
  ui.render()
  await ui.deliver(0, { ok: false, error: 'NETWORK' })
  const tree = ui.render()
  assert.ok(containsText(tree, 'retry'))
  assert.ok(containsText(tree, 'NETWORK'))
  const retry = find(tree, (element) => element.type === 'button' && element.props?.className === 'dts-btn' && textOf(element).includes('retry'))
  retry.props.onClick()
  assert.equal(ui.pending.length, 2)
})

test('stale data stays visible behind the warning banner', async () => {
  const ui = mount()
  ui.render()
  await ui.deliver(0, sample)
  ui.render()
  const refresh = find(ui.render(), (element) => element.props?.['aria-label'] === 'refresh')
  refresh.props.onClick()
  await ui.deliver(1, { ok: false, error: 'TIMEOUT' })
  const tree = ui.render()
  assert.ok(containsText(tree, '9.2K'))
  assert.ok(containsText(tree, 'errorHint'))
})

test('an empty profile shows the dedicated empty state', async () => {
  const ui = mount()
  ui.render()
  await ui.deliver(0, {
    ok: true, at: NOW, cached: false, sessionsWithUsage: 0, sessionCount: 0, emptySessionCount: 0,
    failedSessionCount: 0, hiddenSessionCount: 0, windowDays: 14,
    totals: usages(0, 0), cacheHitRatio: null, days, models: [], sessions: [], failures: [],
  })
  const tree = ui.render()
  assert.ok(containsText(tree, 'noData'))
  assert.ok(containsText(tree, 'noDataHint'))
})

test('the back link selects the conversation panel again', async () => {
  const ui = mount()
  const tree = ui.render()
  const back = find(tree, (element) => element.type === 'button' && textOf(element).includes('backToChat'))
  assert.ok(back)
  back.props.onClick()
  assert.equal(ui.panelSelection(), null)
})

test('failed session reads are surfaced as a count, not a silent gap', async () => {
  const ui = mount()
  ui.render()
  await ui.deliver(0, { ...sample, failedSessionCount: 2, failures: [{ id: 'x', code: 'SESSION_QUERY_CORRUPT_SESSION' }] })
  const tree = ui.render()
  assert.ok(containsText(tree, '2 failedSessions'))
})
