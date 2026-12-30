import assert from "node:assert/strict"
import test from "node:test"
import { apply } from "../index.js"

const validPayload = {
  usage: {
    rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
    weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-23T00:00:00.000Z" },
    monthly: { status: "ok", percent: 50, resetsAt: "2026-12-01T00:00:00.000Z" },
  },
}

const ROUTE = "/plugins/opencode-go-usage/usage"

function harness({ key = "test-key", admission = { peer: {} }, credentialRef = "OPENCODE_GO_API_KEY" } = {}) {
  const state = { route: null, tool: null, calls: [], fixtures: null, registered: [], admitCalls: 0 }

  const toolCtx = {
    effect(register) {
      state.registered.push(register())
    },
    tools: {
      register(definition) {
        state.tool = definition
        return () => {}
      },
    },
  }
  const hostCtx = {
    effect(register) {
      state.registered.push(register())
    },
    connection: {
      admit: () => {
        state.admitCalls++
        return admission
      },
    },
    webServer: {
      register(route) {
        state.route = route
        return () => {}
      },
    },
  }
  const credentialsCtx = {
    credentials: {
      resolve: async () => (key ? { value: key, source: "store" } : undefined),
    },
    inject(services, callback) {
      if (services.includes("tools")) callback(toolCtx)
      if (services.includes("webServer")) callback(hostCtx)
    },
  }
  const ctx = {
    inject(services, callback) {
      if (services.includes("credentials")) callback(credentialsCtx)
    },
  }

  apply(ctx, { credentialRef })
  return state
}

function request(url = ROUTE, overrides = {}) {
  return {
    method: "GET",
    url,
    headers: { host: "127.0.0.1:49988" },
    socket: { remoteAddress: "127.0.0.1" },
    ...overrides,
  }
}

function response() {
  return {
    status: null,
    headers: {},
    body: "",
    writeHead(status, headers) {
      this.status = status
      this.headers = headers
    },
    end(body) {
      this.body = body ?? ""
    },
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
    },
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

test("route rejects an unauthenticated connection and relies on connection admission", async () => {
  const harnessed = harness({ admission: { rejection: 401 } })
  assert.ok(harnessed.route)

  let res = response()
  await harnessed.route.handler(request(), res)
  assert.equal(res.status, 401)
  assert.equal(JSON.parse(res.body).error, "UNAUTHENTICATED")

  const refused = harness({ admission: { rejection: 403 } })
  res = response()
  await refused.route.handler(request(), res)
  assert.equal(res.status, 403)
  assert.equal(JSON.parse(res.body).error, "FORBIDDEN")
})

test("route accepts a request DSH 0.3 already admitted and passes the Peer", async () => {
  const originalFetch = globalThis.fetch
  // If the handler tried connection.admit again it would be refused; the
  // admitted Peer passed by WebServer must be enough.
  const harnessed = harness({ admission: { rejection: 401 } })
  globalThis.fetch = async () => jsonResponse(validPayload)
  try {
    const res = response()
    await harnessed.route.handler(request(ROUTE, { headers: { host: "trusted.example" } }), res, { peer: {} })
    assert.equal(res.status, 200)
    assert.equal(JSON.parse(res.body).ok, true)
    assert.equal(harnessed.admitCalls, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("route falls back to connection.admit for DSH versions that pass no Peer", async () => {
  const originalFetch = globalThis.fetch
  const harnessed = harness({ admission: { peer: {} } })
  globalThis.fetch = async () => jsonResponse(validPayload)
  try {
    const res = response()
    await harnessed.route.handler(request(ROUTE, { headers: { host: "trusted.example" } }), res)
    assert.equal(res.status, 200)
    assert.equal(JSON.parse(res.body).ok, true)
    assert.equal(harnessed.admitCalls, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("route returns normalized usage and caches until fresh=1", async () => {
  const originalFetch = globalThis.fetch
  const harnessed = harness()
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return jsonResponse(validPayload)
  }
  try {
    let res = response()
    await harnessed.route.handler(request(), res)
    assert.equal(res.status, 200)
    const first = JSON.parse(res.body)
    assert.equal(first.ok, true)
    assert.equal(first.windows.length, 3)
    assert.equal(first.windows[1].limited, true)
    assert.equal(calls, 1)

    res = response()
    await harnessed.route.handler(request(), res)
    assert.equal(JSON.parse(res.body).ok, true)
    assert.equal(calls, 1)

    res = response()
    await harnessed.route.handler(request(`${ROUTE}?fresh=1`), res)
    assert.equal(JSON.parse(res.body).ok, true)
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("route reports a missing credential without calling upstream", async () => {
  const originalFetch = globalThis.fetch
  const harnessed = harness({ key: "" })
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return jsonResponse(validPayload)
  }
  try {
    const res = response()
    await harnessed.route.handler(request(), res)
    const body = JSON.parse(res.body)
    assert.equal(body.ok, false)
    assert.equal(body.error, "NO_KEY")
    assert.equal(body.credentialRef, "OPENCODE_GO_API_KEY")
    assert.equal(calls, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("route reports the configured credential reference when the key is missing", async () => {
  const harnessed = harness({ key: "", credentialRef: "CUSTOM_GO_KEY" })
  const res = response()
  await harnessed.route.handler(request(), res)
  const body = JSON.parse(res.body)
  assert.equal(body.error, "NO_KEY")
  assert.equal(body.credentialRef, "CUSTOM_GO_KEY")
})

test("route rejects non-GET methods", async () => {
  const harnessed = harness()
  const res = response()
  await harnessed.route.handler(request(ROUTE, { method: "POST" }), res)
  assert.equal(res.status, 405)
  assert.equal(res.headers.allow, "GET")
})

test("registers the opencode_go_usage tool and renders its canonical result", async () => {
  const originalFetch = globalThis.fetch
  const harnessed = harness()
  assert.ok(harnessed.tool)
  assert.equal(harnessed.tool.name, "opencode_go_usage")
  assert.deepEqual(harnessed.tool.parameters.properties, {})
  assert.equal(harnessed.tool.parameters.additionalProperties, false)

  globalThis.fetch = async () => jsonResponse(validPayload)
  try {
    const value = await harnessed.tool.execute({}, { signal: new AbortController().signal })
    assert.equal(value.provider, "opencode-go")
    assert.equal(value.windows[0].id, "rolling")
    assert.equal(value.windows[1].limited, true)
    assert.match(value.checkedAt, /^\d{4}-\d{2}-\d{2}T/)

    const content = harnessed.tool.output.render({}, value)
    assert.match(content[0].text, /OpenCode Go usage/)
    assert.match(content[0].text, /5-hour rolling: 30% used/)
    assert.match(content[0].text, /Weekly: 100% used, rate limited/)
    assert.match(content[0].text, /Monthly: 50% used/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("registers a row and rejects an invalid credentialRef at load", () => {
  const harnessed = harness()
  assert.equal(harnessed.registered.length, 2)
  assert.throws(
    () => {
      apply(
        {
          credentials: { resolve: async () => undefined },
          inject() {},
        },
        { credentialRef: "not valid!" },
      )
    },
    /credentialRef/,
  )
})
