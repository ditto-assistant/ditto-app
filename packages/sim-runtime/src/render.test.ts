import { describe, expect, it } from "vitest"
import {
  parseRenderRoute,
  RENDER_ROUTE_PREFIX,
  type RenderHandler,
  renderMiddleware,
  renderResponse,
  renderRoute,
} from "./render"
import { simRuntime } from "./vite"

const handler: RenderHandler = (kind, query) => {
  if (kind !== "demo") return undefined
  if (query.get("bad")) throw new Error("bad parameter")
  return `<p>${query.get("amount") ?? ""}</p>`
}

describe("renderRoute", () => {
  it("encodes scalars as keys and arrays or objects as JSON", () => {
    const path = renderRoute("stripe-checkout", {
      amount: "$1,280.00",
      number: 128,
      highlightLast: false,
      labels: ["a", "b"],
      skipped: undefined,
      gone: null,
    })
    expect(path.startsWith(`${RENDER_ROUTE_PREFIX}stripe-checkout?`)).toBe(true)
    const parsed = parseRenderRoute(path)
    expect(parsed?.kind).toBe("stripe-checkout")
    expect(Object.fromEntries(parsed!.query)).toEqual({
      amount: "$1,280.00",
      number: "128",
      highlightLast: "false",
      labels: '["a","b"]',
    })
  })

  it("has no query string without params and refuses odd kinds", () => {
    expect(renderRoute("gmail-inbox")).toBe("/__ditto_sim/render/gmail-inbox")
    expect(() => renderRoute("../etc")).toThrow(/invalid render kind/)
    expect(() => renderRoute("Stripe")).toThrow(/invalid render kind/)
  })
})

describe("parseRenderRoute", () => {
  it("accepts full URLs and paths, and nothing else", () => {
    expect(
      parseRenderRoute("http://127.0.0.1:3011/__ditto_sim/render/demo?x=1")
        ?.kind
    ).toBe("demo")
    expect(parseRenderRoute("/invoices/1")).toBeNull()
    expect(parseRenderRoute("/__ditto_sim/render/")).toBeNull()
    expect(parseRenderRoute("/__ditto_sim/render/a/b")).toBeNull()
  })
})

describe("renderResponse", () => {
  it("serves the handler's HTML with no-network headers", async () => {
    const res = renderResponse(
      handler,
      new Request("http://sim.test/__ditto_sim/render/demo?amount=5")
    )
    expect(res?.status).toBe(200)
    expect(res?.headers.get("content-security-policy")).toContain(
      "default-src 'none'"
    )
    expect(res?.headers.get("x-ditto-sim-render")).toBe("demo")
    expect(await res?.text()).toBe("<p>5</p>")
  })

  it("is 404 for an unknown kind, 400 for bad params, null for other paths", async () => {
    expect(renderResponse(handler, "/__ditto_sim/render/nope")?.status).toBe(
      404
    )
    const bad = renderResponse(handler, "/__ditto_sim/render/demo?bad=1")
    expect(bad?.status).toBe(400)
    expect(await bad?.text()).toContain("bad parameter")
    expect(renderResponse(handler, "/api/invoices")).toBeNull()
  })
})

function fakeRes() {
  const headers: Record<string, string> = {}
  const res = {
    statusCode: 0,
    body: undefined as string | undefined,
    headers,
    setHeader: (k: string, v: string) => (headers[k] = v),
    end: (b?: string) => {
      res.body = b
    },
  }
  return res
}

describe("renderMiddleware", () => {
  it("answers GET on render paths and passes others on", () => {
    const mw = renderMiddleware(handler)
    const res = fakeRes()
    let passed = 0
    mw(
      { method: "GET", url: "/__ditto_sim/render/demo?amount=9" },
      res,
      () => passed++
    )
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe("<p>9</p>")
    mw(
      { method: "POST", url: "/__ditto_sim/render/demo" },
      fakeRes(),
      () => passed++
    )
    mw({ method: "GET", url: "/" }, fakeRes(), () => passed++)
    expect(passed).toBe(2)
  })
})

describe("simRuntime renders option", () => {
  const used: unknown[] = []
  const server = { middlewares: { use: (fn: unknown) => used.push(fn) } }

  it("mounts the render middleware only in simulator mode", () => {
    used.length = 0
    const off = simRuntime({ renders: handler, enabled: false })
    off.config({}, { mode: "production", command: "serve" })
    off.configureServer(server)
    expect(used).toHaveLength(0)

    const on = simRuntime({ renders: handler, enabled: true })
    on.config({}, { mode: "simulator", command: "serve" })
    on.configureServer(server)
    on.configurePreviewServer(server)
    expect(used).toHaveLength(2)
  })
})
