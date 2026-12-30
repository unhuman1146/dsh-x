export function createStats(require) {

  const React = require('react')
  const h = React.createElement
  const { useEffect, useState } = React

  const PANEL_ID = 'dsh-token-stats'
  const NS = 'token-stats'
  const ROUTE = '/plugins/dsh-token-stats/stats'
  const HTTP_TIMEOUT_MS = 20000
  const AUTO_REFRESH_MS = 30000
  /** Background cadence for the sidebar summary while the panel is closed. */
  const SUMMARY_REFRESH_MS = 60000

  /* ── copy ───────────────────────────────────────────────────────────────── */

  const ZH = {
    tabLabel: '用量',
    title: 'Token 用量统计',
    subtitle: '本机全部会话 · 打开期间每 30 秒自动刷新',
    refresh: '刷新',
    refreshing: '统计中',
    updatedAt: '更新于',
    never: '尚未统计',
    backToChat: '返回会话',
    total: '累计 tokens',
    sessions: '会话',
    sessionsWithUsage: '个有用量',
    emptySessions: '空会话',
    cacheHit: '缓存命中',
    input: '输入',
    inputHint: '未命中缓存的提示词',
    cacheRead: '缓存读取',
    cacheWrite: '缓存写入',
    output: '输出',
    composition: '构成',
    trend: '最近 14 天',
    trendHint: '按会话日志里每次结算的时间归日',
    models: '按模型',
    modelsHint: '轮次请求路由',
    details: '会话明细',
    detailsHint: '按累计用量排序',
    colSession: '会话',
    colTotal: '总计',
    colInput: '输入',
    colCacheRead: '缓存读',
    colCacheWrite: '缓存写',
    colOutput: '输出',
    colLast: '最后活动',
    live: '运行中',
    delegated: '子代理',
    loading: '正在统计本机会话用量…',
    noData: '还没有可统计的用量',
    noDataHint: '当前 profile 的会话日志里还没有提供方报告的 token 用量。',
    errorHint: '统计失败，显示的是上一次成功的数据。',
    retry: '重试',
    hiddenRows: '其余会话已省略',
    note: '数据来自本机会话日志中提供方报告的用量；同一步骤的重试按最终记账口径替换，缓存读写按报告原样分列。不包含 token 估算，也不上报任何数据。',
    failedSessions: '个会话读取失败',
    unknownModel: '未知路由',
    today: '今天',
    cached: '缓存快照',
    summaryToday: '今日',
    summaryTotal: '总',
  }

  const EN = {
    tabLabel: 'Usage',
    title: 'Token usage',
    subtitle: 'Every session in this profile · refreshes every 30s while open',
    refresh: 'Refresh',
    refreshing: 'Scanning',
    updatedAt: 'Updated',
    never: 'Not measured yet',
    backToChat: 'Back to chat',
    total: 'tokens used',
    sessions: 'sessions',
    sessionsWithUsage: 'with usage',
    emptySessions: 'empty',
    cacheHit: 'cache hit',
    input: 'Input',
    inputHint: 'prompt tokens not served from cache',
    cacheRead: 'Cache read',
    cacheWrite: 'Cache write',
    output: 'Output',
    composition: 'Composition',
    trend: 'Last 14 days',
    trendHint: 'grouped by the time of each settlement in the session log',
    models: 'By model',
    modelsHint: 'request route per turn',
    details: 'Sessions',
    detailsHint: 'sorted by total usage',
    colSession: 'Session',
    colTotal: 'Total',
    colInput: 'Input',
    colCacheRead: 'Cache R',
    colCacheWrite: 'Cache W',
    colOutput: 'Output',
    colLast: 'Last activity',
    live: 'running',
    delegated: 'subagent',
    loading: 'Measuring token usage across local sessions…',
    noData: 'No usage to measure yet',
    noDataHint: 'No session log in this profile reports provider token usage yet.',
    errorHint: 'Measurement failed; showing the last successful numbers.',
    retry: 'Retry',
    hiddenRows: 'more sessions not shown',
    note: 'Numbers come from provider-reported usage in local session logs; a retry within one step replaces that step’s sample, and cache read/write stay in their own columns. No token estimation, and nothing leaves this machine.',
    failedSessions: 'sessions could not be read',
    unknownModel: 'unknown route',
    today: 'today',
    cached: 'cached snapshot',
    summaryToday: 'Today',
    summaryTotal: 'Total',
  }

  /* ── palette ────────────────────────────────────────────────────────────── */

  const COLORS = {
    input: 'var(--dsw-alias-brand-primary)',
    cacheRead: 'var(--dsw-alias-state-success-primary)',
    cacheWrite: 'var(--dsw-alias-state-business-primary)',
    output: 'var(--dsw-alias-state-warn-primary)',
  }

  const CSS = `
    @keyframes dts-pulse { 0%,100% { opacity: .35 } 50% { opacity: .85 } }
    @keyframes dts-spin { to { transform: rotate(360deg) } }
    .dts-skeleton { animation: dts-pulse 1.4s ease-in-out infinite }
    .dts-spinning { animation: dts-spin .9s linear infinite }
    .dts-btn { transition: background-color .14s ease, border-color .14s ease, color .14s ease }
    .dts-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2) }
    .dts-btn:focus-visible, .dts-link:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px;
    }
    .dts-link:hover { color: var(--dsw-alias-label-primary) }
    .dts-card { transition: border-color .16s ease }
    .dts-card:hover { border-color: var(--dsw-alias-border-l2) }
    .dts-seg { transition: filter .14s ease }
    .dts-seg:hover { filter: brightness(1.12) }
    .dts-bar > i { transition: width .32s cubic-bezier(.22,.61,.36,1), height .32s cubic-bezier(.22,.61,.36,1) }
    .dts-row:hover { background: var(--dsw-alias-interactive-bg-hover) }
    .dts-model:hover { background: var(--dsw-alias-interactive-bg-hover) }
    .dts-table { scrollbar-width: thin }
  `

  const S = {
    page: {
      padding: '24px 28px 40px',
      maxWidth: 980,
      margin: '0 auto',
      height: '100%',
      minHeight: 0,
      overflowY: 'auto',
      overscrollBehavior: 'contain',
      boxSizing: 'border-box',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 13,
      lineHeight: 1.5,
    },
    head: {
      display: 'flex',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 16,
      flexWrap: 'wrap',
    },
    title: { fontSize: 20, fontWeight: 600, margin: 0, letterSpacing: '-0.01em' },
    subtitle: { margin: '4px 0 0', color: 'var(--dsw-alias-label-secondary)', fontSize: 12.5 },
    headActions: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    metaText: {
      fontSize: 11.5,
      color: 'var(--dsw-alias-label-secondary)',
      fontVariantNumeric: 'tabular-nums',
    },
    btn: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      height: 30,
      padding: '0 12px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 12.5,
      cursor: 'pointer',
    },
    btnDisabled: { opacity: 0.55, cursor: 'default' },
    linkBtn: {
      border: 'none',
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: 12.5,
      cursor: 'pointer',
      padding: '4px 2px',
      borderRadius: 6,
    },
    hero: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 20,
      alignItems: 'stretch',
      marginTop: 18,
      padding: '16px 18px',
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: 14,
    },
    heroMain: { flex: '1 1 240px', minWidth: 220, display: 'flex', flexDirection: 'column', gap: 6 },
    heroLabel: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
    heroValue: {
      fontSize: 42,
      fontWeight: 600,
      lineHeight: 1.05,
      letterSpacing: '-0.025em',
      fontVariantNumeric: 'tabular-nums',
    },
    heroSub: {
      display: 'flex',
      gap: 14,
      flexWrap: 'wrap',
      marginTop: 4,
      fontSize: 11.5,
      color: 'var(--dsw-alias-label-secondary)',
      fontVariantNumeric: 'tabular-nums',
    },
    heroStats: {
      flex: '2 1 380px',
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))',
      gap: 10,
      alignContent: 'center',
    },
    stat: {
      padding: '9px 11px',
      borderRadius: 10,
      background: 'var(--dsw-alias-bg-layer-2)',
      border: '1px solid var(--dsw-alias-border-l1)',
      display: 'flex',
      flexDirection: 'column',
      gap: 3,
      minWidth: 0,
    },
    statHead: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
    dot: { width: 7, height: 7, borderRadius: 999, flex: 'none' },
    statLabel: {
      fontSize: 11.5,
      color: 'var(--dsw-alias-label-secondary)',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    statValue: {
      fontSize: 17,
      fontWeight: 600,
      fontVariantNumeric: 'tabular-nums',
      letterSpacing: '-0.01em',
    },
    statShare: { fontSize: 10.5, color: 'var(--dsw-alias-label-tertiary)', fontVariantNumeric: 'tabular-nums' },
    section: { marginTop: 20 },
    sectionHead: {
      display: 'flex',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 10,
    },
    sectionTitle: { fontSize: 13.5, fontWeight: 600, margin: 0 },
    sectionHint: { fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' },
    card: {
      padding: '14px 16px',
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: 12,
    },
    bar: {
      display: 'flex',
      gap: 2,
      height: 8,
      borderRadius: 999,
      overflow: 'hidden',
      background: 'var(--dsw-alias-bg-layer-2)',
    },
    legend: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: '6px 18px',
      marginTop: 10,
      fontSize: 11.5,
      color: 'var(--dsw-alias-label-secondary)',
    },
    legendItem: { display: 'inline-flex', alignItems: 'center', gap: 6, fontVariantNumeric: 'tabular-nums' },
    legendValue: { color: 'var(--dsw-alias-label-primary)' },
    chart: {
      display: 'flex',
      alignItems: 'flex-end',
      gap: 6,
      height: 132,
      marginTop: 4,
    },
    chartCol: {
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'stretch',
      justifyContent: 'flex-end',
      gap: 5,
      minWidth: 0,
    },
    chartTrack: {
      position: 'relative',
      flex: 1,
      display: 'flex',
      alignItems: 'flex-end',
      background: 'var(--dsw-alias-bg-layer-2)',
      borderRadius: 5,
      minHeight: 8,
      overflow: 'hidden',
    },
    chartFill: { width: '100%', borderRadius: 5, minHeight: 2, display: 'block' },
    chartLabel: {
      fontSize: 9.5,
      color: 'var(--dsw-alias-label-tertiary)',
      textAlign: 'center',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
    },
    chartValue: {
      fontSize: 9.5,
      color: 'var(--dsw-alias-label-secondary)',
      textAlign: 'center',
      fontVariantNumeric: 'tabular-nums',
      height: 13,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
    },
    modelRow: {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) auto',
      alignItems: 'center',
      gap: '4px 14px',
      padding: '8px 8px',
      borderRadius: 8,
    },
    modelName: {
      fontSize: 12.5,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    },
    modelProvider: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 11.5 },
    modelValue: { fontSize: 12.5, fontWeight: 500, fontVariantNumeric: 'tabular-nums' },
    modelTrack: {
      gridColumn: '1 / -1',
      height: 4,
      borderRadius: 999,
      background: 'var(--dsw-alias-bg-layer-2)',
      overflow: 'hidden',
    },
    modelFill: { display: 'block', height: '100%', borderRadius: 999, background: 'var(--dsw-alias-brand-primary)' },
    table: {
      width: '100%',
      borderCollapse: 'separate',
      borderSpacing: 0,
      fontSize: 12,
    },
    th: {
      textAlign: 'right',
      fontWeight: 500,
      color: 'var(--dsw-alias-label-tertiary)',
      fontSize: 11,
      padding: '0 8px 8px',
      whiteSpace: 'nowrap',
    },
    thFirst: { textAlign: 'left' },
    td: {
      textAlign: 'right',
      padding: '8px',
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
    },
    tdFirst: { textAlign: 'left', maxWidth: 300 },
    tdTotal: { fontWeight: 600 },
    sessionTitle: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      minWidth: 0,
    },
    sessionName: {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      maxWidth: 250,
    },
    badge: {
      flex: 'none',
      fontSize: 9.5,
      lineHeight: '15px',
      padding: '0 5px',
      borderRadius: 999,
      border: '1px solid var(--dsw-alias-border-l2)',
      color: 'var(--dsw-alias-label-secondary)',
    },
    sessionMeta: {
      display: 'block',
      marginTop: 1,
      fontSize: 10.5,
      color: 'var(--dsw-alias-label-tertiary)',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    },
    tableWrap: { overflowX: 'auto' },
    note: {
      marginTop: 20,
      paddingTop: 12,
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      fontSize: 11.5,
      color: 'var(--dsw-alias-label-secondary)',
    },
    banner: {
      marginTop: 16,
      padding: '10px 12px',
      borderRadius: 10,
      border: '1px solid var(--dsw-alias-state-warn-primary)',
      color: 'var(--dsw-alias-label-primary)',
      background: 'var(--dsw-alias-bg-layer-1)',
      fontSize: 12,
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap',
    },
    bannerCode: { fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-tertiary)' },
    empty: {
      marginTop: 18,
      padding: '32px 20px',
      borderRadius: 12,
      border: '1px dashed var(--dsw-alias-border-l2)',
      color: 'var(--dsw-alias-label-secondary)',
      textAlign: 'center',
      fontSize: 12.5,
    },
    emptyTitle: { fontSize: 13.5, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginBottom: 4 },
    skeleton: { background: 'var(--dsw-alias-bg-layer-2)', borderRadius: 6 },
    hiddenNote: {
      marginTop: 8,
      fontSize: 11,
      color: 'var(--dsw-alias-label-tertiary)',
      textAlign: 'right',
    },
  }

  /* ── formatting ─────────────────────────────────────────────────────────── */

  /** Compact count: `982`, `1.2K`, `13K`, `4.8M`, `1.2B`. */
  function formatCount(value) {
    const number = Number(value)
    if (!Number.isFinite(number)) return '—'
    const scaled = (candidate) => (candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10))
    if (number < 1000) return String(Math.round(number))
    if (number < 1e6) return scaled(number / 1e3) + 'K'
    if (number < 1e9) return scaled(number / 1e6) + 'M'
    return scaled(number / 1e9) + 'B'
  }

  /** Full count with grouping separators, for tooltips. */
  function formatFull(value) {
    const number = Number(value)
    if (!Number.isFinite(number)) return '—'
    try {
      return number.toLocaleString('en-US')
    } catch {
      return String(Math.round(number))
    }
  }

  function formatShare(value, total) {
    if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return '—'
    const percent = (value / total) * 100
    if (percent >= 10) return Math.round(percent) + '%'
    if (percent >= 1) return (Math.round(percent * 10) / 10) + '%'
    if (percent > 0) return '<1%'
    return '0%'
  }

  const pad = (value) => (value < 10 ? '0' + value : String(value))

  function formatDateTime(ms) {
    if (!Number.isFinite(ms)) return '—'
    const date = new Date(ms)
    return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
  }

  function shortDate(dateKey) {
    if (typeof dateKey !== 'string' || dateKey.length < 10) return dateKey
    return dateKey.slice(5).replace('-', '/')
  }

  function dayLabel(dateKey, t) {
    const today = new Date()
    const key = today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate())
    if (dateKey === key) return t('today')
    return shortDate(dateKey)
  }

  /* ── data ───────────────────────────────────────────────────────────────── */

  function fetchStats(fresh) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
    return fetch(ROUTE + (fresh ? '?fresh=1' : ''), {
      method: 'GET',
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
      .then((response) =>
        response
          .json()
          .catch(() => null)
          .then((body) => {
            if (!response.ok) return { ok: false, error: 'HTTP ' + response.status, message: '' }
            if (!body || typeof body !== 'object') return { ok: false, error: 'BAD_RESPONSE', message: '' }
            return body
          }),
      )
      .catch((error) => ({
        ok: false,
        error: error && error.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK',
        message: '',
      }))
      .finally(() => clearTimeout(timer))
  }

  /**
   * Last successful read, shared by the panel and any other view. A manual
   * refresh supersedes a pending automatic read; only the active request may
   * publish data, errors, or completion.
   */
  const shared = { latest: null, error: null, active: null, listeners: new Set() }

  function viewSnapshot() {
    const { latest, error, active } = shared
    const status = error ? (latest ? 'stale' : 'error') : latest ? 'ready' : 'loading'
    return { status, data: latest, error, busy: active !== null, manualBusy: active !== null && active.fresh === true }
  }

  function notifyViews() {
    const view = viewSnapshot()
    for (const listener of [...shared.listeners]) {
      try {
        listener(view)
      } catch {
        /* A disposed slot must not prevent delivery to other views. */
      }
    }
  }

  function subscribeLatest(listener) {
    shared.listeners.add(listener)
    return () => shared.listeners.delete(listener)
  }

  function refreshLatest(fresh) {
    const active = shared.active
    if (active && (!fresh || active.fresh)) return active.promise
    const request = { fresh, promise: null }
    shared.active = request
    request.promise = fetchStats(fresh).then((result) => {
      if (shared.active !== request) return
      shared.active = null
      if (result?.ok) {
        shared.latest = result
        shared.error = null
      } else {
        shared.error = {
          code: result?.error || 'BAD_RESPONSE',
          message: result?.message || '',
        }
      }
      notifyViews()
    })
    notifyViews()
    return request.promise
  }

  /** Hidden-page guard for background reads; absent DOM means visible. */
  function isHidden() {
    return typeof document !== 'undefined' && document.hidden === true
  }

  /** Sidebar text: `今日 1.2M · 总 146.6M`, or '' before the first read. */
  function summaryOf(t) {
    const data = shared.latest
    if (!data) return ''
    const days = Array.isArray(data.days) ? data.days : []
    const today = days.length === 0 ? 0 : (days[days.length - 1].totalTokens ?? 0)
    const total = data.totals?.totalTokens ?? 0
    return t('summaryToday') + ' ' + formatCount(today) + ' · ' + t('summaryTotal') + ' ' + formatCount(total)
  }

  /* ── components ─────────────────────────────────────────────────────────── */

  function RefreshIcon({ size }) {
    const px = typeof size === 'number' ? size : 14
    return h(
      'svg',
      {
        width: px,
        height: px,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
      },
      h('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }),
      h('path', { d: 'M21 3v6h-6' }),
    )
  }

  /** The sidebar glyph: a coin over three usage bars. */
  function PanelIcon({ size }) {
    const px = typeof size === 'number' && size > 0 ? size : 16
    return h(
      'svg',
      {
        width: px,
        height: px,
        viewBox: '0 0 64 64',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 5,
        strokeLinecap: 'round',
        'aria-hidden': true,
        focusable: 'false',
      },
      h('circle', { cx: 32, cy: 26, r: 14, opacity: 0.5 }),
      h('path', { d: 'M32 20v12' }),
      h('path', { d: 'M20 50V42' }),
      h('path', { d: 'M32 50V36' }),
      h('path', { d: 'M44 50V45' }),
    )
  }

  function SnapshotSkeleton() {
    return h(
      'div',
      { style: S.hero },
      h(
        'div',
        { style: { ...S.heroMain, justifyContent: 'center' } },
        h('div', { className: 'dts-skeleton', style: { ...S.skeleton, height: 11, width: '38%' } }),
        h('div', { className: 'dts-skeleton', style: { ...S.skeleton, height: 40, width: '64%', marginTop: 8 } }),
        h('div', { className: 'dts-skeleton', style: { ...S.skeleton, height: 10, width: '52%', marginTop: 8 } }),
      ),
      h(
        'div',
        { style: S.heroStats },
        Array.from({ length: 4 }, (_, index) =>
          h('div', { key: index, style: S.stat },
            h('div', { className: 'dts-skeleton', style: { ...S.skeleton, height: 9, width: '60%' } }),
            h('div', { className: 'dts-skeleton', style: { ...S.skeleton, height: 18, width: '45%' } }),
          )),
      ),
    )
  }

  function StatCell({ tone, label, hint, value, share, t }) {
    return h(
      'div',
      { style: S.stat },
      h(
        'div',
        { style: S.statHead },
        h('span', { style: { ...S.dot, background: tone } }),
        h('span', { style: S.statLabel, title: hint }, label),
      ),
      h('span', { style: S.statValue }, formatCount(value)),
      h('span', { style: S.statShare, title: formatFull(value) + ' tokens' }, share),
    )
  }

  function CompositionBar({ totals }) {
    const segments = [
      { key: 'input', value: totals.uncachedInputTokens, color: COLORS.input },
      { key: 'cacheRead', value: totals.cacheReadTokens, color: COLORS.cacheRead },
      { key: 'cacheWrite', value: totals.cacheWriteTokens, color: COLORS.cacheWrite },
      { key: 'output', value: totals.outputTokens, color: COLORS.output },
    ].filter((segment) => segment.value > 0)
    const total = totals.totalTokens
    return h(
      'div',
      {
        style: S.bar,
        role: 'img',
        'aria-label': segments.map((segment) => segment.key + ': ' + formatFull(segment.value)).join(', '),
      },
      segments.map((segment) =>
        h('span', {
          key: segment.key,
          className: 'dts-seg',
          title: formatFull(segment.value) + ' (' + formatShare(segment.value, total) + ')',
          style: { flex: segment.value + ' 0 0', background: segment.color, minWidth: 2 },
        })),
    )
  }

  function DayChart({ days, t }) {
    const max = Math.max(1, ...days.map((day) => day.totalTokens ?? 0))
    return h(
      'div',
      { style: S.chart, className: 'dts-bar' },
      days.map((day) => {
        const value = day.totalTokens ?? 0
        const height = value <= 0 ? 0 : Math.max(3, Math.round((value / max) * 100))
        return h(
          'div',
          { key: day.date, style: S.chartCol, title: day.date + ' · ' + formatFull(value) + ' tokens' },
          h('span', { style: S.chartValue }, value > 0 ? formatCount(value) : ''),
          h(
            'div',
            { style: S.chartTrack },
            h('i', {
              className: 'dts-bar-fill',
              style: {
                ...S.chartFill,
                height: height + '%',
                background: value > 0 ? COLORS.input : 'transparent',
                opacity: day.date === days[days.length - 1]?.date ? 1 : 0.62,
              },
            }),
          ),
          h('span', { style: S.chartLabel }, dayLabel(day.date, t)),
        )
      }),
    )
  }

  function ModelList({ models, total, t }) {
    const max = Math.max(1, ...models.map((model) => model.usage.totalTokens ?? 0))
    return h(
      'div',
      null,
      models.map((model) =>
        h(
          'div',
          { key: model.key, style: S.modelRow, className: 'dts-model' },
          h(
            'span',
            { style: S.modelName, title: model.provider + '/' + model.model },
            model.model === 'unknown'
              ? t('unknownModel')
              : h('span', null, model.model, h('span', { style: S.modelProvider }, ' · ' + model.provider)),
          ),
          h(
            'span',
            { style: S.modelValue, title: formatFull(model.usage.totalTokens) + ' tokens' },
            formatCount(model.usage.totalTokens),
            h('span', { style: { ...S.modelProvider, marginLeft: 6 } }, formatShare(model.usage.totalTokens, total)),
          ),
          h('div', { style: S.modelTrack },
            h('i', {
              className: 'dts-bar',
              style: { ...S.modelFill, width: Math.max(2, Math.round((model.usage.totalTokens / max) * 100)) + '%' },
            }),
          ),
        )),
    )
  }

  function SessionTable({ sessions, hidden, t }) {
    return h(
      'div',
      { style: { ...S.card, ...S.tableWrap }, className: 'dts-table' },
      h(
        'table',
        { style: S.table },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            h('th', { style: { ...S.th, ...S.thFirst } }, t('colSession')),
            h('th', { style: S.th }, t('colTotal')),
            h('th', { style: S.th }, t('colInput')),
            h('th', { style: S.th }, t('colCacheRead')),
            h('th', { style: S.th }, t('colCacheWrite')),
            h('th', { style: S.th }, t('colOutput')),
            h('th', { style: S.th }, t('colLast')),
          ),
        ),
        h(
          'tbody',
          null,
          sessions.map((session) =>
            h(
              'tr',
              { key: session.id, className: 'dts-row' },
              h(
                'td',
                { style: { ...S.td, ...S.tdFirst } },
                h(
                  'span',
                  { style: S.sessionTitle },
                  h('span', { style: S.sessionName, title: session.title }, session.title),
                  session.live ? h('span', { style: { ...S.badge, color: 'var(--dsw-alias-state-success-primary)' } }, t('live')) : null,
                  session.delegated ? h('span', { style: S.badge }, t('delegated')) : null,
                ),
                h(
                  'span',
                  { style: S.sessionMeta, title: session.id },
                  (session.workspace ? session.workspace + ' · ' : '') + t('colTotal') + ' ' + formatFull(session.usage.totalTokens),
                ),
              ),
              h('td', { style: { ...S.td, ...S.tdTotal } }, formatCount(session.usage.totalTokens)),
              h('td', { style: S.td }, formatCount(session.usage.uncachedInputTokens)),
              h('td', { style: S.td }, formatCount(session.usage.cacheReadTokens)),
              h('td', { style: S.td }, formatCount(session.usage.cacheWriteTokens)),
              h('td', { style: S.td }, formatCount(session.usage.outputTokens)),
              h('td', { style: S.td }, formatDateTime(session.lastActivityAt)),
            ),
          ),
        ),
      ),
      hidden > 0 ? h('div', { style: S.hiddenNote }, t('hiddenRows') + ' · ' + hidden) : null,
    )
  }

  function useStats() {
    const [view, setView] = useState(viewSnapshot)

    useEffect(() => {
      const unsubscribe = subscribeLatest(setView)
      setView(viewSnapshot())
      refreshLatest(false)
      const timer = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return
        refreshLatest(false)
      }, AUTO_REFRESH_MS)
      return () => {
        unsubscribe()
        clearInterval(timer)
      }
    }, [])

    return view
  }

  function DashboardPage(props) {
    const { t: injectedT, backToConversation } = props || {}
    const t = typeof injectedT === 'function' ? injectedT : (key) => key
    const view = useStats()
    const [showAllModels, setShowAllModels] = useState(false)
    const data = view.data
    const busy = view.busy
    const manualBusy = view.manualBusy
    const loading = !data
    const totals = data?.totals
    const updatedAt = data && Number.isFinite(data.at) ? formatDateTime(data.at) : t('never')
    const sessions = Array.isArray(data?.sessions) ? data.sessions : []
    const models = Array.isArray(data?.models) ? data.models : []
    const days = Array.isArray(data?.days) ? data.days : []
    const todayTokens = days.length === 0 ? 0 : (days[days.length - 1].totalTokens ?? 0)
    const visibleModels = showAllModels ? models : models.slice(0, 5)
    const empty = data !== null && data !== undefined && (totals?.totalTokens ?? 0) === 0 && sessions.length === 0

    return h(
      'div',
      { style: S.page },
      h('style', null, CSS),
      h(
        'div',
        { style: S.head },
        h(
          'div',
          null,
          h('h1', { style: S.title }, t('title')),
          h('p', { style: S.subtitle }, t('subtitle')),
        ),
        h(
          'div',
          { style: S.headActions },
          h('span', { style: S.metaText }, t('updatedAt') + ' ' + updatedAt + (data?.cached ? ' · ' + t('cached') : '')),
          h(
            'button',
            {
              type: 'button',
              className: 'dts-btn',
              style: { ...S.btn, ...(manualBusy ? S.btnDisabled : null) },
              onClick: () => {
                refreshLatest(true)
              },
              disabled: manualBusy,
              title: t('refresh'),
              'aria-label': t('refresh'),
            },
            h('span', { className: busy ? 'dts-spinning' : undefined, style: { display: 'inline-flex' } },
              h(RefreshIcon, { size: 14 }),
            ),
            t(busy ? 'refreshing' : 'refresh'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dts-link',
              style: S.linkBtn,
              onClick: () => {
                if (typeof backToConversation === 'function') backToConversation()
              },
            },
            t('backToChat'),
          ),
        ),
      ),
      view.error
        ? h(
            'div',
            { style: S.banner },
            h('span', null, view.status === 'stale' ? t('errorHint') : view.error.message || t('noData')),
            h('span', { style: S.bannerCode }, view.error.code),
            h('button', { type: 'button', className: 'dts-btn', style: S.btn, onClick: () => refreshLatest(true) }, t('retry')),
          )
        : null,
      loading
        ? h(React.Fragment, null, h(SnapshotSkeleton), h('div', { style: S.empty }, t('loading')))
        : empty
          ? h(
              'div',
              { style: S.empty },
              h('div', { style: S.emptyTitle }, t('noData')),
              h('div', null, t('noDataHint')),
            )
          : h(
              React.Fragment,
              null,
              h(
                'div',
                { style: S.hero },
                h(
                  'div',
                  { style: S.heroMain },
                  h('span', { style: S.heroLabel }, t('total')),
                  h('span', { style: S.heroValue, title: formatFull(totals.totalTokens) + ' tokens' }, formatCount(totals.totalTokens)),
                  h(
                    'div',
                    { style: S.heroSub },
                    h('span', null, t('today') + ' ' + formatCount(todayTokens)),
                    h('span', null, data.sessionsWithUsage + ' ' + t('sessionsWithUsage')),
                    h('span', null, data.sessionCount + ' ' + t('sessions')),
                    h(
                      'span',
                      { title: formatFull(totals.cacheReadTokens) + ' / ' + formatFull(totals.cacheReadTokens + totals.uncachedInputTokens) },
                      t('cacheHit') + ' ' + (data.cacheHitRatio === null ? '—' : Math.round(data.cacheHitRatio * 100) + '%'),
                    ),
                  ),
                ),
                h(
                  'div',
                  { style: S.heroStats },
                  h(StatCell, {
                    tone: COLORS.input, label: t('input'), hint: t('inputHint'),
                    value: totals.uncachedInputTokens, share: formatShare(totals.uncachedInputTokens, totals.totalTokens), t,
                  }),
                  h(StatCell, {
                    tone: COLORS.cacheRead, label: t('cacheRead'), hint: t('cacheRead'),
                    value: totals.cacheReadTokens, share: formatShare(totals.cacheReadTokens, totals.totalTokens), t,
                  }),
                  h(StatCell, {
                    tone: COLORS.cacheWrite, label: t('cacheWrite'), hint: t('cacheWrite'),
                    value: totals.cacheWriteTokens, share: formatShare(totals.cacheWriteTokens, totals.totalTokens), t,
                  }),
                  h(StatCell, {
                    tone: COLORS.output, label: t('output'), hint: t('output'),
                    value: totals.outputTokens, share: formatShare(totals.outputTokens, totals.totalTokens), t,
                  }),
                ),
              ),
              h(
                'div',
                { style: S.section },
                h(
                  'div',
                  { style: S.sectionHead },
                  h('h2', { style: S.sectionTitle }, t('composition')),
                  h('span', { style: S.sectionHint }, t('cacheHit') + ' ' + (data.cacheHitRatio === null ? '—' : Math.round(data.cacheHitRatio * 100) + '%')),
                ),
                h(
                  'div',
                  { style: S.card },
                  h(CompositionBar, { totals }),
                  h(
                    'div',
                    { style: S.legend },
                    [
                      { color: COLORS.input, label: t('input'), value: totals.uncachedInputTokens },
                      { color: COLORS.cacheRead, label: t('cacheRead'), value: totals.cacheReadTokens },
                      { color: COLORS.cacheWrite, label: t('cacheWrite'), value: totals.cacheWriteTokens },
                      { color: COLORS.output, label: t('output'), value: totals.outputTokens },
                    ].map((item) =>
                      h(
                        'span',
                        { key: item.label, style: S.legendItem },
                        h('span', { style: { ...S.dot, background: item.color } }),
                        item.label,
                        h('span', { style: S.legendValue, title: formatFull(item.value) }, formatCount(item.value)),
                        h('span', { style: S.sectionHint }, formatShare(item.value, totals.totalTokens)),
                      )),
                  ),
                ),
              ),
              h(
                'div',
                { style: S.section },
                h(
                  'div',
                  { style: S.sectionHead },
                  h('h2', { style: S.sectionTitle }, t('trend')),
                  h('span', { style: S.sectionHint }, t('trendHint')),
                ),
                h('div', { style: S.card }, h(DayChart, { days, t })),
              ),
              models.length > 0
                ? h(
                    'div',
                    { style: S.section },
                    h(
                      'div',
                      { style: S.sectionHead },
                      h('h2', { style: S.sectionTitle }, t('models')),
                      h(
                        'span',
                        {
                          style: { ...S.sectionHint, cursor: models.length > 5 ? 'pointer' : 'default' },
                          onClick: models.length > 5 ? () => setShowAllModels((previous) => !previous) : undefined,
                        },
                        t('modelsHint') + (models.length > 5 ? (showAllModels ? ' · −' : ' · +' + (models.length - 5)) : ''),
                      ),
                    ),
                    h('div', { style: S.card }, h(ModelList, { models: visibleModels, total: totals.totalTokens, t })),
                  )
                : null,
              h(
                'div',
                { style: S.section },
                h(
                  'div',
                  { style: S.sectionHead },
                  h('h2', { style: S.sectionTitle }, t('details')),
                  h('span', { style: S.sectionHint }, t('detailsHint')),
                ),
                h(SessionTable, { sessions, hidden: data.hiddenSessionCount ?? 0, t }),
              ),
              data.failedSessionCount > 0
                ? h('div', { style: S.banner }, h('span', null, data.failedSessionCount + ' ' + t('failedSessions')))
                : null,
              h('p', { style: S.note }, t('note')),
            ),
    )
  }

  return {
    useStats, refreshLatest,
    inject: ['slots', 'locale'],
    apply(ctx) {
      ctx.effect(
        () => ctx.locale.register(NS, { zh: ZH, en: EN }),
        'token-stats: copy',
      )
      const t = ctx.locale.bind(NS)
      const backToConversation = () => {
        try {
          const layout = ctx.get('layout')
          if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null)
        } catch {
          /* older shell without the layout service */
        }
      }

      /**
       * The sidebar entry's label doubles as its hover tooltip (and as the row
       * text once the sidebar is expanded), so it carries today's and the
       * all-time total instead of the panel name. The shell re-reads a label
       * only when the slot registry or the locale changes, so the entry is
       * re-registered whenever the summary changes: same id, same order,
       * selection untouched, and the label function is re-evaluated by the
       * shell on the next locale change.
       */
      let panellistDispose = null
      let installedSummary = null
      const syncPanellist = () => {
        const label = summaryOf(t) || t('tabLabel')
        if (label === installedSummary && panellistDispose !== null) return
        installedSummary = label
        if (panellistDispose !== null) {
          panellistDispose()
          panellistDispose = null
        }
        panellistDispose = ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 56,
              label: () => summaryOf(t) || t('tabLabel'),
              locale: NS,
            },
            PanelIcon,
          ),
        )
      }
      syncPanellist()
      ctx.effect(() => subscribeLatest(() => syncPanellist()), 'token-stats: sidebar summary')

      /**
       * Keep the summary current before the panel is ever opened, and pause
       * while the page is hidden. One full corpus scan per minute is bounded
       * by the Host's own snapshot cache and reused by the open panel.
       */
      ctx.effect(() => {
        const prime = setTimeout(() => {
          if (!isHidden()) refreshLatest(false)
        }, 1200)
        const timer = setInterval(() => {
          if (isHidden()) return
          refreshLatest(false)
        }, SUMMARY_REFRESH_MS)
        return () => {
          clearTimeout(prime)
          clearInterval(timer)
        }
      }, 'token-stats: background reads')

      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => ({ t, backToConversation }),
          },
          DashboardPage,
        ),
      )
    },
  }
}
