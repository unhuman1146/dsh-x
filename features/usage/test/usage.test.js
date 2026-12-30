import assert from "node:assert/strict"
import test from "node:test"
import { parseUsagePayload, readGoUsage, USAGE_ENDPOINTS, WINDOW_IDS } from "../usage.js"

const validPayload = {
  usage: {
    rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
    weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-23T00:00:00.000Z" },
    monthly: { status: "ok", percent: 50, resetsAt: "2026-12-01T00:00:00.000Z" },
  },
}

test("parseUsagePayload accepts the three Go windows", () => {
  const parsed = parseUsagePayload(validPayload)
  assert.ok(parsed)
  assert.deepEqual(parsed.windows.map((window) => window.id), WINDOW_IDS)
  assert.equal(parsed.windows[0].percent, 30)
  assert.equal(parsed.windows[0].limited, false)
  assert.equal(parsed.windows[1].limited, true)
  assert.equal(parsed.windows[2].resetsAt, "2026-12-01T00:00:00.000Z")
})

test("parseUsagePayload accepts decimal strings and legacy limited meters", () => {
  const parsed = parseUsagePayload({
    usage: {
      rolling: { status: "ok", percent: "42.5", resetsAt: 1_900_000_000_000 },
      weekly: { limited: true, percent: 100, resetsAt: 1_900_100_000_000 },
      monthly: { status: "ok", percent: 0, resetsAt: "2026-12-01T00:00:00.000Z" },
    },
  })
  assert.ok(parsed)
  assert.equal(parsed.windows[0].percent, 42.5)
  assert.equal(parsed.windows[0].resetsAt, new Date(1_900_000_000_000).toISOString())
  assert.equal(parsed.windows[1].limited, true)
  assert.equal(parsed.windows[2].percent, 0)
})

test("parseUsagePayload accepts single and dual plans and keeps the window order", () => {
  const {rolling,weekly}=validPayload.usage
  assert.deepEqual(parseUsagePayload({usage:{rolling}}).windows.map(w=>w.id),['rolling'])
  assert.deepEqual(parseUsagePayload({usage:{weekly,rolling}}).windows.map(w=>w.id),['rolling','weekly'])
})
test("parseUsagePayload rejects empty or invalid meters", () => {
  assert.equal(parseUsagePayload(null), null)
  assert.equal(parseUsagePayload({}), null)
  assert.equal(parseUsagePayload({ usage: {} }), null)
  assert.equal(parseUsagePayload({ usage: { rolling:validPayload.usage.rolling,weekly:null } }), null)
  assert.equal(
    parseUsagePayload({
      usage: { ...validPayload.usage, monthly: { status: "ok", percent: 101, resetsAt: "2026-12-01T00:00:00.000Z" } },
    }),
    null,
  )
  assert.equal(
    parseUsagePayload({
      usage: { ...validPayload.usage, weekly: { status: "weird", percent: 10, resetsAt: "2026-11-23T00:00:00.000Z" } },
    }),
    null,
  )
  assert.equal(
    parseUsagePayload({
      usage: { ...validPayload.usage, rolling: { status: "ok", percent: -1, resetsAt: "2026-11-21T15:00:00.000Z" } },
    }),
    null,
  )
  assert.equal(
    parseUsagePayload({
      usage: { ...validPayload.usage, rolling: { status: "ok", percent: 10, resetsAt: "not a date" } },
    }),
    null,
  )
})

test("readGoUsage authenticates and validates the response", async () => {
  const calls = []
  const result = await readGoUsage("test-key", {
    fetchImpl: async (url, init) => {
      calls.push({ url, headers: init.headers })
      return new Response(JSON.stringify(validPayload), { status: 200 })
    },
  })
  assert.equal(result.ok, true)
  assert.equal(result.windows.length, 3)
  assert.ok(!Number.isNaN(Date.parse(result.checkedAt)))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, USAGE_ENDPOINTS[0])
  assert.equal(calls[0].headers.authorization, "Bearer test-key")
  assert.equal(calls[0].headers.accept, "application/json")
  assert.match(calls[0].headers["user-agent"], /^dsh-opencode-go-usage\//)
})

test("readGoUsage falls back only after a 404", async () => {
  const urls = []
  const result = await readGoUsage("test-key", {
    fetchImpl: async (url) => {
      urls.push(url)
      if (urls.length === 1) return new Response("missing", { status: 404 })
      return new Response(JSON.stringify(validPayload), { status: 200 })
    },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(urls, [...USAGE_ENDPOINTS])
})

test("readGoUsage maps auth and subscription failures without echoing the key", async () => {
  for (const [status, code] of [[401, "UNAUTHORIZED"], [403, "NO_SUBSCRIPTION"]]) {
    const result = await readGoUsage("secret-key", {
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: "secret-key rejected" } }), { status }),
    })
    assert.equal(result.ok, false)
    assert.equal(result.error, code)
    assert.equal(result.status, status)
    assert.doesNotMatch(result.message, /secret-key/)
  }
})

test("readGoUsage reports invalid JSON and malformed payloads", async () => {
  const invalidJson = await readGoUsage("test-key", {
    fetchImpl: async () => new Response("not-json", { status: 200 }),
  })
  assert.equal(invalidJson.error, "BAD_PAYLOAD")

  const invalidPayload = await readGoUsage("test-key", {
    fetchImpl: async () => new Response(JSON.stringify({ usage: { rolling: {} } }), { status: 200 }),
  })
  assert.equal(invalidPayload.error, "BAD_PAYLOAD")
})

test("readGoUsage reports missing keys", async () => {
  const result = await readGoUsage("   ")
  assert.equal(result.ok, false)
  assert.equal(result.error, "NO_KEY")
})

test("readGoUsage times out an unanswered upstream request", async () => {
  const result = await readGoUsage("test-key", {
    timeoutMs: 20,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true })
      }),
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "TIMEOUT")
})
