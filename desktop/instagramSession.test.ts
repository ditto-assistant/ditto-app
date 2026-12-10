import { describe, expect, it } from "vitest"
import {
  buildInstagramExpression,
  emptyScheduleFile,
  type InstagramScheduleJob,
  runInstagramPageCall,
  sanitizeInstagramResult,
  upsertScheduleJob,
  validateScheduleAt,
} from "./instagramSession"

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

const CSRF = "csrf-secret-value-do-not-leak"
const SESSION = "sessionid-secret-value-do-not-leak"

function env(fetchImpl: typeof fetch, hostname = "www.instagram.com") {
  return {
    fetch: fetchImpl,
    cookieHeader: `csrftoken=${CSRF}; sessionid=${SESSION}`,
    hostname,
    allowedHosts: ["www.instagram.com", "instagram.com"],
  }
}

describe("instagram page session", () => {
  it("publishes one photo and a carousel without returning cookies", async () => {
    const calls: { url: string; body?: unknown }[] = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, body: init?.body })
      if (url.includes("rupload_igphoto")) {
        return new Response("{}", { status: 200 })
      }
      const sidecar = url.includes("configure_sidecar")
      return Response.json({
        status: "ok",
        media: {
          pk: sidecar ? "77" : "42",
          code: sidecar ? "Side01" : "One01",
        },
        user: { email: "hidden@example.com" },
        sessionid: SESSION,
      })
    }) as unknown as typeof fetch

    const single = sanitizeInstagramResult(
      await runInstagramPageCall(
        "publish",
        {
          caption: "one",
          images: [{ name: "a.png", mimeType: "image/png", base64: TINY_PNG }],
        },
        env(fetchImpl)
      )
    )
    expect(single).toEqual({
      ok: true,
      code: "posted",
      mediaId: "42",
      permalink: "https://www.instagram.com/p/One01/",
    })
    expect(JSON.stringify(single)).not.toContain(CSRF)
    expect(JSON.stringify(single)).not.toContain(SESSION)
    expect(JSON.stringify(single)).not.toContain("hidden@example.com")

    calls.length = 0
    const carousel = sanitizeInstagramResult(
      await runInstagramPageCall(
        "publish",
        {
          caption: "two",
          images: [
            { name: "a.png", mimeType: "image/png", base64: TINY_PNG },
            { name: "b.png", mimeType: "image/png", base64: TINY_PNG },
          ],
          scheduledPublishTime: 1_900_000_000,
        },
        env(fetchImpl)
      )
    )
    expect(carousel.code).toBe("scheduled")
    expect(carousel.scheduled).toBe(true)
    expect(calls.some((call) => call.url.includes("configure_sidecar"))).toBe(
      true
    )
    const configure = calls.find((call) =>
      call.url.includes("configure_sidecar")
    )
    expect(String(configure?.body)).toContain("scheduled_publish_time")
    expect(String(configure?.body)).not.toContain(SESSION)
  })

  it("refuses a signed-out tab and a non-Instagram host", async () => {
    const fetchImpl = (async () =>
      new Response("no", { status: 500 })) as unknown as typeof fetch
    const signedOut = sanitizeInstagramResult(
      await runInstagramPageCall(
        "status",
        {},
        { ...env(fetchImpl), cookieHeader: "" }
      )
    )
    expect(signedOut).toMatchObject({
      ok: true,
      signedIn: false,
      code: "needs_sign_in",
    })
    const wrongHost = sanitizeInstagramResult(
      await runInstagramPageCall(
        "publish",
        { caption: "", images: [] },
        {
          ...env(fetchImpl),
          hostname: "evil.example",
        }
      )
    )
    expect(wrongHost.code).toBe("wrong_host")
  })

  it("reports auth failures as signed out and other status errors as unavailable", async () => {
    const status = async (statusCode: number) => {
      const fetchImpl = (async () =>
        new Response("no", { status: statusCode })) as unknown as typeof fetch
      return sanitizeInstagramResult(
        await runInstagramPageCall("status", {}, env(fetchImpl))
      )
    }
    expect(await status(401)).toMatchObject({
      ok: true,
      signedIn: false,
      code: "needs_sign_in",
    })
    expect(await status(429)).toEqual({
      ok: false,
      code: "status_unavailable",
    })
  })

  it("allows captions that mention cookie field names", () => {
    const expression = buildInstagramExpression("publish", {
      caption: "the word sessionid and csrftoken can appear in a caption",
      images: [{ name: "a.png", mimeType: "image/png", base64: TINY_PNG }],
    })
    expect(expression).toContain("sessionid")
    expect(expression).toContain("csrftoken")
  })

  it("does not embed the session cookie in the desktop expression", () => {
    const expression = buildInstagramExpression("status", {})
    expect(expression).toContain("document.cookie")
    expect(expression).not.toContain(CSRF)
    expect(expression).not.toContain("Network.getCookies")
  })

  it("rejects secret fields and unsafe page results", () => {
    expect(() =>
      buildInstagramExpression("publish", {
        caption: "hi",
        images: [],
        csrftoken: "nope",
      } as never)
    ).toThrow(/secret field/)
    expect(
      sanitizeInstagramResult({ ok: true, code: "posted", cookie: "x" }).code
    ).toBe("unsafe_response")
  })

  it("gives overlapping publishes different upload ids", async () => {
    const ids: string[] = []
    const fetchImpl = (async (
      _input: RequestInfo | URL,
      init?: RequestInit
    ) => {
      const headers = new Headers(init?.headers)
      const params = headers.get("X-Instagram-Rupload-Params")
      if (params) ids.push(JSON.parse(params).upload_id as string)
      if (String(_input).includes("rupload"))
        return new Response("{}", { status: 200 })
      return Response.json({ status: "ok", media: { pk: "1", code: "Ab" } })
    }) as unknown as typeof fetch
    const now = Date.now
    Date.now = () => 1_700_000_000_000
    try {
      const payload = {
        caption: "same instant",
        images: [
          { name: "a.png", mimeType: "image/png" as const, base64: TINY_PNG },
        ],
      }
      await runInstagramPageCall("publish", payload, env(fetchImpl))
      await runInstagramPageCall("publish", payload, env(fetchImpl))
    } finally {
      Date.now = now
    }
    expect(ids).toHaveLength(2)
    expect(ids[0]).not.toBe(ids[1])
  })

  it("keeps pending schedules when terminal history is trimmed", () => {
    const pending: InstagramScheduleJob = {
      id: "active",
      proposalId: "active",
      caption: "still waiting",
      imagePaths: ["/tmp/a.png"],
      publishAt: "2026-12-10T12:00:00.000Z",
      status: "pending",
    }
    let file = emptyScheduleFile()
    file = upsertScheduleJob(file, pending)
    for (let index = 0; index < 200; index += 1) {
      file = upsertScheduleJob(file, {
        id: `done-${index}`,
        proposalId: `done-${index}`,
        caption: "",
        imagePaths: [],
        publishAt: "2026-12-01T00:00:00.000Z",
        status: "posted",
      })
    }
    expect(file.jobs.some((job) => job.id === "active")).toBe(true)
    expect(file.jobs.some((job) => job.id === "done-0")).toBe(false)
    expect(file.jobs.filter((job) => job.status === "posted").length).toBe(199)
  })

  it("keeps a finished job when 200 other schedules are still active", () => {
    let file = emptyScheduleFile()
    const first: InstagramScheduleJob = {
      id: "first",
      proposalId: "first",
      caption: "done",
      imagePaths: ["/tmp/a.png"],
      publishAt: "2026-12-10T12:00:00.000Z",
      status: "pending",
    }
    file = upsertScheduleJob(file, first)
    for (let index = 0; index < 200; index += 1) {
      file = upsertScheduleJob(file, {
        id: `wait-${index}`,
        proposalId: `wait-${index}`,
        caption: "",
        imagePaths: [],
        publishAt: "2026-12-11T00:00:00.000Z",
        status: "pending",
      })
    }
    file = upsertScheduleJob(file, { ...first, status: "posted" })
    expect(
      file.jobs.some((job) => job.id === "first" && job.status === "posted")
    ).toBe(true)
  })

  it("bounds schedule times", () => {
    const now = Date.parse("2026-12-09T12:00:00.000Z")
    expect(() => validateScheduleAt("2026-12-09T12:05:00.000Z", now)).toThrow(
      /schedule_too_soon/
    )
    expect(validateScheduleAt("2026-12-09T12:20:00.000Z", now)).toBe(
      Math.floor(Date.parse("2026-12-09T12:20:00.000Z") / 1000)
    )
  })
})
