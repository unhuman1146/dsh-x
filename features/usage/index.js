/**
 * Host half of the DSH OpenCode Go usage plugin.
 *
 * It keeps the OpenCode Go API key on the Host: the browser page reads the
 * sanitized result from a same-origin route, and the agent reads the same
 * cached result through an `opencode_go_usage` tool.
 */
import { createHash } from "node:crypto"
import { readGoUsage, WINDOW_IDS } from "./usage.js"

export const name = "opencode-go-usage"
export const inject = ["credentials"]

const DEFAULT_CREDENTIAL_REF = "OPENCODE_GO_API_KEY"
const ROUTE = "/plugins/opencode-go-usage/usage"
const CACHE_TTL_MS = 8_000
const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const WINDOW_LABELS = {
  rolling: "5-hour rolling",
  weekly: "Weekly",
  monthly: "Monthly",
}

function credentialRefOf(config) {
  const raw = config && typeof config === "object" ? config.credentialRef : undefined
  if (raw === undefined) return DEFAULT_CREDENTIAL_REF
  if (typeof raw !== "string" || !REF_PATTERN.test(raw)) {
    throw new Error("opencode-go-usage credentialRef must be an environment-style credential name such as OPENCODE_GO_API_KEY")
  }
  return raw
}

function resolvedKey(resolved) {
  if (typeof resolved === "string") return resolved.trim()
  if (resolved && typeof resolved === "object" && typeof resolved.value === "string") return resolved.value.trim()
  return ""
}

function createReader(ctx, credentialRef) {
  let state = { identity: null, cache: null, inflight: null }

  async function read(fresh) {
    let key
    try {
      key = resolvedKey(await ctx.credentials.resolve(credentialRef))
    } catch {
      return {
        ok: false,
        error: "CREDENTIALS",
        message: "Could not read the OpenCode Go API key from DSH credentials.",
      }
    }
    if (!key) {
      return {
        ok: false,
        error: "NO_KEY",
        message: `OpenCode Go API key is not configured. Store it in DSH credentials under ${credentialRef}.`,
      }
    }

    const identity = createHash("sha256").update(key).digest("hex")
    if (state.identity !== identity) state = { identity, cache: null, inflight: null }

    if (!fresh && state.cache !== null && Date.now() - state.cache.at < CACHE_TTL_MS) {
      return state.cache.result
    }
    if (state.inflight !== null) return state.inflight

    const current = state
    const pending = readGoUsage(key)
      .then((result) => {
        if (result.ok) current.cache = { at: Date.now(), result }
        return result
      })
      .finally(() => {
        if (current.inflight === pending) current.inflight = null
      })
    current.inflight = pending
    return pending
  }

  return { read }
}

function sendJson(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  })
  res.end(JSON.stringify(body))
}

function abortError(signal) {
  const reason = signal.reason
  if (reason instanceof Error) return reason
  return new DOMException("The operation was aborted", "AbortError")
}

/** Settle a shared read when this tool call is canceled, without canceling it for other callers. */
function withAbort(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError(signal))
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function windowLabel(id) {
  return WINDOW_LABELS[id] ?? id
}

function formatToolResult(result) {
  const lines = [`OpenCode Go usage (checked ${result.checkedAt})`]
  for (const window of result.windows) {
    const status = window.limited ? ", rate limited" : ""
    lines.push(`${windowLabel(window.id)}: ${Math.round(window.percent)}% used${status}; resets ${window.resetsAt}`)
  }
  return lines.join("\n")
}

function toolDefinition(reader) {
  return {
    name: "opencode_go_usage",
    description:
      "Read the OpenCode Go subscription allowance: 5-hour rolling, weekly, and monthly usage percentages, " +
      "rate-limit state, and reset times. Read-only and does not consume allowance. Use when the user asks how much " +
      "OpenCode Go quota they have used or left.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    output: {
      schema: {
        type: "object",
        properties: {
          provider: { type: "string" },
          checkedAt: { type: "string" },
          windows: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string", enum: [...WINDOW_IDS] },
                percent: { type: "number" },
                limited: { type: "boolean" },
                resetsAt: { type: "string" },
              },
              required: ["id", "percent", "limited", "resetsAt"],
              additionalProperties: false,
            },
          },
        },
        required: ["provider", "checkedAt", "windows"],
        additionalProperties: false,
      },
      render(_args, value) {
        return [{ type: "text", text: formatToolResult(value) }]
      },
    },
    timeoutMs: 15_000,
    async execute(_args, exec) {
      const result = await withAbort(reader.read(false), exec?.signal)
      if (!result.ok) throw new Error(result.message)
      return { provider: "opencode-go", checkedAt: result.checkedAt, windows: result.windows }
    },
  }
}

export function apply(ctx, config = {}) {
  const credentialRef = credentialRefOf(config)

  // DSHX is a single bundle without a top-level credentials injection, so
  // obtain the credentials service on a child context before creating readers.
  ctx.inject(["credentials"], (credCtx) => {
    const reader = createReader(credCtx, credentialRef)

    credCtx.inject(["tools"], (toolCtx) => {
      const definition = toolDefinition(reader)
      toolCtx.effect(() => toolCtx.tools.register(definition), "opencode-go-usage: tool")
    })

    credCtx.inject(["webServer", "connection"], (host) => {
    async function handler(req, res, peer) {
      try {
        // DSH 0.3 admits registered routes itself and passes the admitted Peer.
        // Re-running connection.admit on that request fails there, so only use
        // it as a fallback for DSH versions that call handlers without a Peer.
        if (!peer) {
          let admission
          try {
            admission = host.connection.admit(req)
          } catch {
            admission = { rejection: 401 }
          }
          if (!admission || typeof admission !== "object" || "rejection" in admission) {
            const status = admission && typeof admission === "object" && admission.rejection === 401 ? 401 : 403
            return sendJson(res, status, {
              ok: false,
              error: status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN",
              message: status === 401 ? "Open DSH through an authenticated page and try again." : "Request refused.",
            })
          }
        }
        if (req.method !== "GET") {
          return sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED", message: "Use GET." }, { allow: "GET" })
        }
        const url = new URL(req.url ?? "/", "http://127.0.0.1")
        const result = await reader.read(url.searchParams.get("fresh") === "1")
        return sendJson(res, 200, result.ok ? result : { ...result, credentialRef })
      } catch {
        return sendJson(res, 500, { ok: false, error: "INTERNAL", message: "The usage route failed." })
      }
    }

    host.effect(
      () => host.webServer.register({ kind: "exact", path: ROUTE, handler }),
      "opencode-go-usage: route",
    )
    })
  })
}
