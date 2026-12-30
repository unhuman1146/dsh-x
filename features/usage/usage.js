/**
 * Read-only client for the OpenCode Go allowance.
 *
 * Plans may expose one, two or three windows:
 *   { usage: { rolling, weekly, monthly } }
 * with `{ status: "ok" | "rate-limited", percent, resetsAt }`.
 * Validate each reported window before it is shown to a user or agent.
 */

export const WINDOW_IDS = Object.freeze(["rolling", "weekly", "monthly"])

export const USAGE_ENDPOINTS = Object.freeze([
  "https://opencode.ai/zen/go/v1/usage",
  "https://opencode.ai/inference/go/v1/usage",
])

export const DEFAULT_TIMEOUT_MS = 12_000

export const USER_AGENT = "dsh-opencode-go-usage/1.0.0"

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parsePercent(value) {
  let number = value
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) number = Number(value)
  if (typeof number !== "number" || !Number.isFinite(number)) return null
  if (number < 0 || number > 100) return null
  return number
}

function parseReset(value) {
  let timestamp = Number.NaN
  if (typeof value === "number") timestamp = value
  else if (typeof value === "string" && value.trim() !== "") timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return null
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function parseMeter(id, row) {
  if (!isRecord(row)) return null
  const percent = parsePercent(row.percent)
  const resetsAt = parseReset(row.resetsAt)
  if (percent === null || resetsAt === null) return null

  let limited
  if (typeof row.limited === "boolean") limited = row.limited
  else if (row.status === "ok") limited = false
  else if (row.status === "rate-limited") limited = true
  else return null

  return { id, percent, limited, resetsAt }
}

/**
 * Validate a Go usage payload.
 * @param {unknown} payload
 * @returns {{ windows: Array<{ id: string, percent: number, limited: boolean, resetsAt: string }> } | null}
 */
export function parseUsagePayload(payload) {
  if (!isRecord(payload) || !isRecord(payload.usage)) return null
  const windows = []
  for (const id of WINDOW_IDS) {
    if (!Object.hasOwn(payload.usage, id)) continue
    const meter = parseMeter(id, payload.usage[id])
    if (meter === null) return null
    windows.push(meter)
  }
  return windows.length ? { windows } : null
}

function discard(response) {
  try {
    const canceled = response.body?.cancel()
    if (canceled && typeof canceled.catch === "function") canceled.catch(() => {})
  } catch {
    // A response that cannot be canceled is harmless for this short request.
  }
}

/**
 * Fetch and validate the Go allowance for one API key.
 *
 * The current OpenCode core uses /zen/go/v1/usage; the public docs use
 * /inference/go/v1/usage. The second path is tried only when the first
 * answers 404, so a rename on either side keeps this working.
 *
 * @param {string} apiKey
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, userAgent?: string }} [options]
 * @returns {Promise<
 *   { ok: true, windows: Array<{ id: string, percent: number, limited: boolean, resetsAt: string }>, checkedAt: string } |
 *   { ok: false, error: string, status?: number, message: string }
 * >}
 */
export async function readGoUsage(apiKey, options = {}) {
  const key = typeof apiKey === "string" ? apiKey.trim() : ""
  if (!key) {
    return { ok: false, error: "NO_KEY", message: "OpenCode Go API key is not configured." }
  }

  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS
  const headers = {
    accept: "application/json",
    authorization: `Bearer ${key}`,
    "user-agent": typeof options.userAgent === "string" && options.userAgent ? options.userAgent : USER_AGENT,
  }

  let lastStatus = 404
  for (let index = 0; index < USAGE_ENDPOINTS.length; index++) {
    let response
    try {
      response = await fetchImpl(USAGE_ENDPOINTS[index], {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      const name = isRecord(error) || error instanceof Error ? error.name : ""
      const timedOut = name === "TimeoutError" || name === "AbortError"
      return {
        ok: false,
        error: timedOut ? "TIMEOUT" : "NETWORK",
        message: timedOut
          ? "The OpenCode Go usage request timed out."
          : "Could not reach opencode.ai. Check the network or proxy and try again.",
      }
    }

    lastStatus = response.status
    if (response.status === 404 && index < USAGE_ENDPOINTS.length - 1) {
      discard(response)
      continue
    }
    if (response.status === 401) {
      discard(response)
      return {
        ok: false,
        error: "UNAUTHORIZED",
        status: 401,
        message: "The OpenCode Go API key is invalid or expired.",
      }
    }
    if (response.status === 403) {
      discard(response)
      return {
        ok: false,
        error: "NO_SUBSCRIPTION",
        status: 403,
        message: "This API key's workspace has no active OpenCode Go subscription.",
      }
    }
    if (!response.ok) {
      discard(response)
      return {
        ok: false,
        error: "HTTP",
        status: response.status,
        message: `The OpenCode Go usage request failed with HTTP ${response.status}.`,
      }
    }

    let payload
    try {
      payload = await response.json()
    } catch {
      return { ok: false, error: "BAD_PAYLOAD", message: "OpenCode returned unreadable usage data." }
    }
    const parsed = parseUsagePayload(payload)
    if (parsed === null) {
      return { ok: false, error: "BAD_PAYLOAD", message: "OpenCode returned unexpected usage data." }
    }
    return { ok: true, windows: parsed.windows, checkedAt: new Date().toISOString() }
  }

  return {
    ok: false,
    error: "HTTP",
    status: lastStatus,
    message: `The OpenCode Go usage request failed with HTTP ${lastStatus}.`,
  }
}
