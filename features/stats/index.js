/**
 * Token usage statistics — Host half.
 *
 * Reads every session log in the current profile through the session-query
 * service, folds the provider-reported usage of each committed Assistant
 * settlement with the same replacement rules as the Harness' own `tokenUsage`
 * session projection, and serves the aggregate over a loopback route. The
 * browser half only renders JSON: it never touches session state.
 */
import { BUCKET_KEYS, emptyBuckets, foldSessionUsage, totalOf } from './usage-fold.js'
import { profileCollector } from './profile.js'

const ROUTE = '/plugins/dsh-token-stats/stats'
const DEFAULT_CACHE_TTL_MS = 15000
const DEFAULT_STALE_TTL_MS = 300000
const READ_CONCURRENCY = 4
const DEFAULT_MAX_ROWS = 100
const DEFAULT_WINDOW_DAYS = 14

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

function isLoopback(req) {
  const address = req.socket?.remoteAddress
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return false
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '')
}

function addInto(target, source) {
  for (const key of BUCKET_KEYS) target[key] = (target[key] ?? 0) + (source[key] ?? 0)
}

function positiveInteger(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function nonNegativeInteger(value, fallback) {
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback
}

/** Local calendar day (`YYYY-MM-DD`) plus its midnight for one instant. */
function localDay(time) {
  const date = new Date(time)
  const pad = (value) => (value < 10 ? '0' + value : String(value))
  return {
    key: date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()),
    start: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(),
  }
}

function workspaceName(cwd) {
  if (typeof cwd !== 'string' || cwd === '') return ''
  const parts = cwd.split(/[\\/]+/).filter(Boolean)
  return parts.length === 0 ? cwd : parts[parts.length - 1]
}

/** Run `worker` over `items` with a bounded number of concurrent calls. */
async function runPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let next = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * Mount the aggregation route.
 * @param ctx - plugin context.
 * @param config - optional row knobs: `cacheTtlMs`, `maxSessions`.
 */
export function apply(ctx, config = {}) {
  const cacheTtlMs = nonNegativeInteger(config.cacheTtlMs, DEFAULT_CACHE_TTL_MS)
  const staleTtlMs = Math.max(cacheTtlMs, nonNegativeInteger(config.staleTtlMs, DEFAULT_STALE_TTL_MS))
  const maxRows = positiveInteger(config.maxSessions, DEFAULT_MAX_ROWS)
  const windowDays = positiveInteger(config.windowDays, DEFAULT_WINDOW_DAYS)

  ctx.inject(['sessionQuery', 'webServer', 'connection'], (host) => {
    const state = { cache: null, inflight: null }

    async function compute() {
      const started = Date.now()
      const records = await host.sessionQuery.listSessions()
      const profile = profileCollector()
      const results = await runPool(records, READ_CONCURRENCY, async (record) => {
        const id = record.header.id
        try {
          const { events } = await host.sessionQuery.readSession(id)
          const folded = foldSessionUsage(events)
          profile.add(events)
          return { record, folded }
        } catch (error) {
          return { record, error: error?.code ?? 'SESSION_READ_FAILED' }
        }
      })

      const totals = emptyBuckets()
      const models = new Map()
      const days = new Map()
      const rows = []
      const failures = []
      let withUsage = 0

      for (const result of results) {
        const { record } = result
        const header = record.header ?? {}
        if (result.error !== undefined) {
          failures.push({ id: header.id, code: result.error })
          continue
        }
        const { folded } = result
        const usage = folded.usage
        if (usage.totalTokens > 0) withUsage += 1
        addInto(totals, usage)
        for (const day of folded.days) {
          let buckets = days.get(day.date)
          if (buckets === undefined) {
            buckets = emptyBuckets()
            days.set(day.date, buckets)
          }
          addInto(buckets, day.usage)
        }
        for (const model of folded.models) {
          let entry = models.get(model.key)
          if (entry === undefined) {
            entry = { key: model.key, provider: model.provider, model: model.model, usage: emptyBuckets(), sessions: 0 }
            models.set(model.key, entry)
          }
          addInto(entry.usage, model.usage)
          entry.sessions += 1
        }
        if (usage.totalTokens === 0) continue
        rows.push({
          id: header.id,
          title: folded.title ?? folded.prompt ?? '会话 ' + String(header.id).slice(-8),
          workspace: workspaceName(header.cwd),
          createdAt: Number.isFinite(header.createdAt) ? header.createdAt : folded.lastActivityAt ?? null,
          lastActivityAt: folded.lastActivityAt ?? null,
          live: record.live === true,
          persisted: record.persisted === true,
          delegated: (header.delegationDepth ?? 0) > 0,
          samples: folded.samples,
          usage: { ...usage },
        })
      }

      rows.sort((left, right) => right.usage.totalTokens - left.usage.totalTokens
        || (right.lastActivityAt ?? 0) - (left.lastActivityAt ?? 0))

      const totalTokens = totalOf(totals)
      const promptTokens = totals.uncachedInputTokens + totals.cacheReadTokens + totals.cacheWriteTokens
      const dayRows = []
      const today = localDay(Date.now())
      for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
        const start = today.start - offset * 86400000
        const key = localDay(start).key
        const buckets = days.get(key) ?? emptyBuckets()
        dayRows.push({
          date: key,
          uncachedInputTokens: buckets.uncachedInputTokens,
          outputTokens: buckets.outputTokens,
          cacheReadTokens: buckets.cacheReadTokens,
          cacheWriteTokens: buckets.cacheWriteTokens,
          totalTokens: totalOf(buckets),
        })
      }

      return {
        ok: true,
        at: Date.now(),
        tookMs: Date.now() - started,
        totals: { ...totals, totalTokens },
        profile: profile.snapshot(days, today.key),
        cacheHitRatio: promptTokens === 0 ? null : totals.cacheReadTokens / promptTokens,
        sessionCount: records.length,
        sessionsWithUsage: withUsage,
        emptySessionCount: records.length - withUsage - failures.length,
        failedSessionCount: failures.length,
        windowDays,
        days: dayRows,
        models: [...models.values()]
          .map((entry) => ({ ...entry, usage: { ...entry.usage, totalTokens: totalOf(entry.usage) } }))
          .filter((entry) => entry.usage.totalTokens > 0)
          .sort((left, right) => right.usage.totalTokens - left.usage.totalTokens),
        sessions: rows.slice(0, maxRows),
        hiddenSessionCount: Math.max(0, rows.length - maxRows),
        failures: failures.slice(0, 20),
      }
    }

    function snapshot(fresh) {
      const cached = state.cache
      if (!fresh && cached !== null && Date.now() - cached.at <= cacheTtlMs) {
        return Promise.resolve({ ...cached.value, cached: true })
      }
      if (state.inflight !== null) return state.inflight
      state.inflight = compute()
        .then((value) => {
          state.cache = { at: Date.now(), value }
          return { ...value, cached: false }
        })
        .catch((error) => {
          if (cached !== null && Date.now() - cached.at <= staleTtlMs) {
            return { ...cached.value, cached: true, stale: true, warning: error?.code ?? 'STATS_FAILED' }
          }
          throw error
        })
        .finally(() => {
          state.inflight = null
        })
      return state.inflight
    }

    async function handler(req, res, peer) {
      try {
        if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
        // DSH 0.3 has already admitted this route and passes the Peer.
        if (!peer) {
          let admission
          try { admission = host.connection.admit(req) } catch { admission = { rejection: 401 } }
          if ('rejection' in admission) {
            const status = admission.rejection === 401 ? 401 : 403
            return sendJson(res, status, { ok: false, error: status === 401 ? 'unauthorized' : 'forbidden' })
          }
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        }
        const url = new URL(req.url, 'http://127.0.0.1')
        return sendJson(res, 200, await snapshot(url.searchParams.get('fresh') === '1'))
      } catch {
        return sendJson(res, 500, { ok: false, error: 'INTERNAL', message: '宿主统计会话用量失败。' })
      }
    }

    host.effect(
      () => host.webServer.register({ kind: 'exact', path: ROUTE, handler }),
      'dsh-token-stats: route',
    )
  })
}
