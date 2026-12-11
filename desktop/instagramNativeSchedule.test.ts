import vm from "node:vm"
import { describe, expect, it, vi } from "vitest"

import {
  buildNativeConfigureExpression,
  buildNativeUploadExpression,
  sanitizeNativeConfigureResult,
  sanitizeNativeUploadResult,
} from "./instagramNativeSchedule"

const COOKIE =
  "mid=abc; csrftoken=Csrf1234567890abcdef; sessionid=SECRET_SESSION; ds_user_id=42"
const SCHEDULED_SEC = Math.floor(Date.now() / 1000) + 2 * 24 * 60 * 60

interface FakeResponse {
  readonly status: number
  readonly json?: unknown
  readonly unreadable?: boolean
}

function makePage(options: {
  responses?: FakeResponse[]
  fetchThrows?: boolean
  hostname?: string
  cookie?: string
  bitmap?: { width: number; height: number }
}) {
  const queue = [...(options.responses ?? [])]
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => {
    if (options.fetchThrows) throw new TypeError("Failed to fetch")
    const next = queue.shift() ?? { status: 200, json: {} }
    return {
      status: next.status,
      ok: next.status >= 200 && next.status < 300,
      json: async () => {
        if (next.unreadable) throw new SyntaxError("Unexpected token <")
        return next.json
      },
    }
  })
  class FakeCanvas {
    constructor(
      readonly width: number,
      readonly height: number
    ) {}
    getContext() {
      return { fillStyle: "", fillRect: () => {}, drawImage: () => {} }
    }
    async convertToBlob() {
      return { size: 4321 }
    }
  }
  const context = vm.createContext({
    location: { hostname: options.hostname ?? "www.instagram.com" },
    document: { cookie: options.cookie ?? COOKIE },
    fetch,
    atob: (value: string) => Buffer.from(value, "base64").toString("latin1"),
    Blob: class {},
    createImageBitmap: async () =>
      options.bitmap ?? { width: 1080, height: 1350 },
    OffscreenCanvas: FakeCanvas,
    URLSearchParams,
  })
  const run = (expression: string) =>
    vm.runInContext(expression, context) as Promise<Record<string, unknown>>
  return { fetch, run }
}

const configure = (count = 1) =>
  buildNativeConfigureExpression({
    caption: "Holiday drop — mentions sessionid in text",
    uploads: Array.from({ length: count }, (_, i) => ({
      uploadId: `17330000000${i}0`,
      width: 1080,
      height: 1350,
    })),
    scheduledPublishTimeSec: SCHEDULED_SEC,
  })

describe("Instagram-held scheduling page protocol", () => {
  it("uploads a JPEG with the csrf header and returns only ids and sizes", async () => {
    const page = makePage({ responses: [{ status: 200, json: {} }] })
    const raw = await page.run(
      buildNativeUploadExpression({
        base64: Buffer.from("png-bytes").toString("base64"),
        mimeType: "image/png",
        isSidecar: true,
      })
    )
    const result = sanitizeNativeUploadResult(raw)

    expect(result).toMatchObject({
      ok: true,
      code: "uploaded",
      width: 1080,
      height: 1350,
    })
    const [url, init] = page.fetch.mock.calls[0]
    expect(url).toMatch(/^\/rupload_igphoto\/fb_uploader_\d+$/)
    const headers = init.headers as Record<string, string>
    expect(headers["X-CSRFToken"]).toBe("Csrf1234567890abcdef")
    expect(headers["X-Entity-Type"]).toBe("image/jpeg")
    expect(JSON.parse(headers["X-Instagram-Rupload-Params"])).toMatchObject({
      is_sidecar: "1",
      upload_media_width: 1080,
    })
    expect(JSON.stringify(raw)).not.toMatch(/Csrf1234|SECRET_SESSION/)
  })

  it("refuses photos outside Instagram's feed aspect ratios before uploading", async () => {
    const page = makePage({ bitmap: { width: 3000, height: 1000 } })
    const raw = await page.run(
      buildNativeUploadExpression({
        base64: Buffer.from("x").toString("base64"),
        mimeType: "image/jpeg",
        isSidecar: false,
      })
    )
    expect(sanitizeNativeUploadResult(raw).code).toBe("unsupported_aspect")
    expect(page.fetch).not.toHaveBeenCalled()
  })

  it("reports needs_sign_in without a csrf token or on 403 uploads", async () => {
    const noCookie = makePage({ cookie: "mid=abc" })
    const expr = buildNativeUploadExpression({
      base64: Buffer.from("x").toString("base64"),
      mimeType: "image/jpeg",
      isSidecar: false,
    })
    expect((await noCookie.run(expr)).code).toBe("needs_sign_in")
    const forbidden = makePage({ responses: [{ status: 403 }] })
    expect((await forbidden.run(expr)).code).toBe("needs_sign_in")
  })

  it("sends scheduled_publish_time and classifies a held post as scheduled", async () => {
    const page = makePage({
      responses: [
        {
          status: 200,
          json: {
            status: "ok",
            media: { pk: "3500000000000000001", code: "DHeld123" },
          },
        },
      ],
    })
    const result = sanitizeNativeConfigureResult(await page.run(configure()))

    expect(result).toEqual({
      ok: true,
      code: "scheduled",
      mediaId: "3500000000000000001",
      postUrl: "https://www.instagram.com/p/DHeld123/",
    })
    const [url, init] = page.fetch.mock.calls[0]
    expect(url).toBe("/api/v1/media/configure/")
    const body = new URLSearchParams(String(init.body))
    expect(body.get("scheduled_publish_time")).toBe(String(SCHEDULED_SEC))
    expect(body.get("caption")).toContain("sessionid")
  })

  it("uses configure_sidecar with children for a carousel", async () => {
    const page = makePage({
      responses: [
        { status: 200, json: { status: "ok", media: { code: "DCar1234" } } },
      ],
    })
    await page.run(configure(3))
    const [url, init] = page.fetch.mock.calls[0]
    expect(url).toBe("/api/v1/media/configure_sidecar/")
    const body = new URLSearchParams(String(init.body))
    expect(JSON.parse(body.get("children_metadata") ?? "[]")).toHaveLength(3)
  })

  it("detects that Instagram ignored the schedule and published now", async () => {
    const page = makePage({
      responses: [
        {
          status: 200,
          json: {
            status: "ok",
            media: {
              code: "DNow1234",
              taken_at: Math.floor(Date.now() / 1000),
            },
          },
        },
      ],
    })
    expect(
      sanitizeNativeConfigureResult(await page.run(configure())).code
    ).toBe("published_immediately")
  })

  it("only treats a readable 4xx fail as nothing created", async () => {
    const cases: [FakeResponse, string][] = [
      [
        {
          status: 400,
          json: {
            status: "fail",
            message: "Scheduling is not available for this account",
          },
        },
        "schedule_unsupported",
      ],
      [
        { status: 400, json: { status: "fail", message: "Bad request" } },
        "configure_failed",
      ],
      [
        { status: 400, json: { status: "fail", message: "login_required" } },
        "needs_sign_in",
      ],
      [{ status: 500, json: { status: "fail" } }, "configure_uncertain"],
      [{ status: 200, unreadable: true }, "configure_uncertain"],
      [{ status: 200, json: { status: "ok" } }, "configure_uncertain"],
    ]
    for (const [response, code] of cases) {
      const page = makePage({ responses: [response] })
      expect(
        sanitizeNativeConfigureResult(await page.run(configure())).code
      ).toBe(code)
    }
    const offline = makePage({ fetchThrows: true })
    expect(
      sanitizeNativeConfigureResult(await offline.run(configure())).code
    ).toBe("configure_uncertain")
  })

  it("refuses to run off instagram.com", async () => {
    const page = makePage({ hostname: "evil.example" })
    expect((await page.run(configure())).code).toBe("wrong_host")
    expect(page.fetch).not.toHaveBeenCalled()
  })

  it("sanitizers drop unknown keys and treat mismatched results as uncertain", () => {
    expect(
      sanitizeNativeConfigureResult({
        ok: true,
        code: "scheduled",
        csrftoken: "leak",
        postUrl: "https://evil.example/p/x/",
      })
    ).toEqual({ ok: true, code: "scheduled" })
    expect(
      sanitizeNativeConfigureResult({ ok: false, code: "scheduled" }).code
    ).toBe("configure_uncertain")
    expect(
      sanitizeNativeConfigureResult({ ok: false, code: "nope" }).code
    ).toBe("configure_uncertain")
    expect(sanitizeNativeUploadResult({ ok: true, code: "uploaded" }).ok).toBe(
      false
    )
  })

  it("rejects malformed builder input", () => {
    expect(() =>
      buildNativeUploadExpression({
        base64: "not base64!",
        mimeType: "image/jpeg",
        isSidecar: false,
      })
    ).toThrow()
    expect(() =>
      buildNativeConfigureExpression({
        caption: "x",
        uploads: [{ uploadId: "abc", width: 1, height: 1 }],
        scheduledPublishTimeSec: SCHEDULED_SEC,
      })
    ).toThrow()
  })
})
