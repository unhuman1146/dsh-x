/**
 * Pure token-usage fold over one persisted session log.
 *
 * The numbers mirror the Harness' own `tokenUsage` session projection
 * (`@deepseek-ai/dsh-token-meter`): every durable Assistant settlement carries
 * the provider-reported usage of its attempt, an identical `turn`/`step`
 * sample replaces the previous one, and `llm/retry-started` closes the
 * replacement slot so a retried attempt contributes a second billed sample.
 *
 * Buckets are disjoint: `uncachedInputTokens` is prompt input the provider did
 * not serve from cache, `cacheReadTokens` / `cacheWriteTokens` are the prompt
 * cache traffic it reported, `outputTokens` is the generated side.
 */

/** Ordered bucket keys; every bucket object carries exactly these fields. */
export const BUCKET_KEYS = Object.freeze([
  'uncachedInputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
])

/** @returns {Record<string, number>} a zeroed usage bucket. */
export function emptyBuckets() {
  return { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

/**
 * Translate one provider usage report into disjoint buckets.
 * @param usage - provider-reported usage (`inputTokens` and `outputTokens` required).
 * @returns bucket object, or `undefined` when the report is unusable.
 */
export function bucketsOf(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const { inputTokens, outputTokens } = usage
  if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) return undefined
  const cacheRead = Number.isFinite(usage.cacheReadTokens) ? usage.cacheReadTokens : 0
  const cacheWrite = Number.isFinite(usage.cacheWriteTokens) ? usage.cacheWriteTokens : 0
  return {
    uncachedInputTokens: Math.max(0, Math.trunc(inputTokens)),
    outputTokens: Math.max(0, Math.trunc(outputTokens)),
    cacheReadTokens: Math.max(0, Math.trunc(cacheRead)),
    cacheWriteTokens: Math.max(0, Math.trunc(cacheWrite)),
  }
}

/** @returns {number} the disjoint sum of one bucket object. */
export function totalOf(buckets) {
  let total = 0
  for (const key of BUCKET_KEYS) total += buckets[key] ?? 0
  return total
}

/** Add `buckets` into `target` (or subtract when `sign` is -1). */
function addInto(target, buckets, sign = 1) {
  for (const key of BUCKET_KEYS) target[key] = (target[key] ?? 0) + sign * (buckets[key] ?? 0)
}

/** The last usage sample a durable Assistant settlement reports, if any. */
function usageOf(event) {
  const data = event.data
  if (!data || typeof data !== 'object') return undefined
  const buckets = bucketsOf(data.usage)
  if (buckets !== undefined) return buckets
  const stream = data.stream
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (!record || record.type !== 'chunk' || !record.chunk) continue
    if (record.chunk.type !== 'usage') continue
    return bucketsOf(record.chunk.usage)
  }
  return undefined
}

/** Prompt-side route named by a request event. */
function routeOf(event) {
  if (event.type === 'request/context') {
    const { provider, model } = event.data ?? {}
    if (typeof provider === 'string' && typeof model === 'string') return { provider, model }
    return undefined
  }
  if (event.type === 'request/header') {
    const config = event.data?.header?.config
    if (config && typeof config.provider === 'string' && typeof config.model === 'string') {
      return { provider: config.provider, model: config.model }
    }
  }
  return undefined
}

/** Local calendar day (`YYYY-MM-DD`) of one event timestamp. */
function localDay(time) {
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return undefined
  const pad = (value) => (value < 10 ? '0' + value : String(value))
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}

function finiteNumber(value) {
  return Number.isFinite(value) ? value : undefined
}

/** First user prompt text of one session, trimmed for a fallback label. */
function promptTextOf(event) {
  if (event.type !== 'user/message') return undefined
  const content = event.data?.content
  let text
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    text = content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join(' ')
  }
  if (typeof text !== 'string') return undefined
  const trimmed = text.trim().replace(/\s+/g, ' ')
  return trimmed === '' ? undefined : trimmed.length > 80 ? trimmed.slice(0, 80) + '…' : trimmed
}

/**
 * Fold one session's committed events into usage totals, per-day and per-route
 * breakdowns, the latest title, and the last activity timestamp.
 *
 * @param events - raw session events in ascending `seq` order.
 * @returns `{ usage, days, models, title, lastActivityAt, samples }` where
 *   `usage` carries the four disjoint buckets plus `totalTokens`.
 */
export function foldSessionUsage(events) {
  const usage = emptyBuckets()
  const days = new Map()
  const models = new Map()
  let title
  let prompt
  let lastActivityAt
  let lastSample
  let route = { provider: 'unknown', model: 'unknown' }
  let samples = 0

  const dayEntry = (day) => {
    let buckets = days.get(day)
    if (buckets === undefined) {
      buckets = emptyBuckets()
      days.set(day, buckets)
    }
    return buckets
  }
  const modelEntry = (provider, model) => {
    const key = provider + '/' + model
    let entry = models.get(key)
    if (entry === undefined) {
      entry = { key, provider, model, usage: emptyBuckets() }
      models.set(key, entry)
    }
    return entry
  }

  if (!Array.isArray(events)) {
    return { usage: { ...usage, totalTokens: 0 }, days: [], models: [], title: undefined, prompt: undefined, lastActivityAt: undefined, samples: 0 }
  }

  for (const event of events) {
    if (!event || typeof event !== 'object' || typeof event.type !== 'string') continue
    const time = finiteNumber(event.time)
    if (time !== undefined) lastActivityAt = time

    const nextRoute = routeOf(event)
    if (nextRoute !== undefined) {
      route = nextRoute
      continue
    }
    if (event.type === 'session/title') {
      const value = event.data?.title
      if (typeof value === 'string' && value.trim() !== '') title = value.trim()
      continue
    }
    if (event.type === 'user/message') {
      if (prompt === undefined) prompt = promptTextOf(event)
      continue
    }
    if (event.type === 'llm/retry-started') {
      const data = event.data ?? {}
      if (lastSample !== undefined && lastSample.turn === data.turn && lastSample.step === data.step) {
        lastSample = undefined
      }
      continue
    }
    if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') continue

    const buckets = usageOf(event)
    if (buckets === undefined) continue
    const data = event.data ?? {}
    const turn = data.turn
    const step = data.step
    const sampleTime = time ?? lastActivityAt
    const day = sampleTime === undefined ? undefined : localDay(sampleTime)
    const provider = route.provider
    const model = route.model
    const modelKey = provider + '/' + model

    if (lastSample !== undefined && lastSample.turn === turn && lastSample.step === step) {
      addInto(usage, lastSample.buckets, -1)
      if (lastSample.day !== undefined) addInto(dayEntry(lastSample.day), lastSample.buckets, -1)
      addInto(modelEntry(lastSample.provider, lastSample.model).usage, lastSample.buckets, -1)
    }
    addInto(usage, buckets)
    if (day !== undefined) addInto(dayEntry(day), buckets)
    addInto(modelEntry(provider, model).usage, buckets)
    samples += 1
    lastSample = { turn, step, buckets, day, provider, model, modelKey }
  }

  const dayRows = [...days.entries()]
    .map(([date, buckets]) => ({ date, usage: { ...buckets, totalTokens: totalOf(buckets) } }))
    .filter((row) => row.usage.totalTokens > 0)
    .sort((left, right) => left.date.localeCompare(right.date))

  const modelRows = [...models.values()]
    .map((entry) => ({ ...entry, usage: { ...entry.usage, totalTokens: totalOf(entry.usage) } }))
    .filter((entry) => entry.usage.totalTokens > 0)
    .sort((left, right) => right.usage.totalTokens - left.usage.totalTokens)

  return {
    usage: { ...usage, totalTokens: totalOf(usage) },
    days: dayRows,
    models: modelRows,
    title,
    prompt,
    lastActivityAt,
    samples,
  }
}
