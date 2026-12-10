import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import vm from "node:vm"
import { afterEach, describe, expect, it } from "vitest"
import {
  type InstagramBrowser,
  InstagramLocalController,
} from "./instagramLocalService"

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
)

class FakeBrowser implements InstagramBrowser {
  readonly methods: string[] = []
  cookie = "csrftoken=csrf-secret-value; sessionid=session-secret-value"
  configureMessage = ""
  configureOk = true
  mediaCode = "Post01"
  running = false
  uploads = 0
  failNextConfigure = false
  ambiguousNextConfigure = false
  targets: { type: string; url: string; targetId: string }[] | null = null

  isRunning() {
    return this.running
  }

  getProfileDir() {
    return "/ditto/browser-profile"
  }

  async ensureRunning() {
    this.running = true
    return { running: true }
  }

  async sendCdp(method: string, params?: Record<string, unknown>) {
    this.methods.push(method)
    if (method === "Target.getTargets") {
      return {
        targetInfos: this.targets ?? [
          {
            type: "page",
            url: "https://www.instagram.com/",
            targetId: "tab-1",
          },
        ],
      }
    }
    if (method === "Target.attachToTarget") return { sessionId: "sess-1" }
    if (method === "Target.detachFromTarget") return {}
    if (method === "Runtime.evaluate") {
      const expression = String(params?.expression ?? "")
      const value = await vm.runInNewContext(expression, {
        fetch: async (input: string) => {
          const url = String(input)
          if (url.includes("rupload")) {
            this.uploads += 1
            return { ok: true, json: async () => ({}) }
          }
          if (this.ambiguousNextConfigure) {
            this.ambiguousNextConfigure = false
            return {
              ok: true,
              json: async () => {
                throw new Error("unreadable")
              },
            }
          }
          if (this.failNextConfigure) {
            this.failNextConfigure = false
            return {
              ok: false,
              json: async () => ({ status: "fail", message: "media expired" }),
            }
          }
          return {
            ok: this.configureOk,
            json: async () =>
              this.configureOk
                ? { status: "ok", media: { pk: "99", code: this.mediaCode } }
                : { status: "fail", message: this.configureMessage },
          }
        },
        document: { cookie: this.cookie },
        location: { hostname: "www.instagram.com" },
        URLSearchParams,
        atob: (value: string) =>
          Buffer.from(value, "base64").toString("binary"),
        JSON,
      })
      return { result: { value } }
    }
    throw new Error(`unexpected cdp ${method}`)
  }
}

describe("InstagramLocalController", () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
    dirs.length = 0
  })

  function setup(
    now: () => number = () => Date.parse("2026-12-09T12:00:00.000Z")
  ) {
    const dir = mkdtempSync(path.join(tmpdir(), "ig-local-"))
    dirs.push(dir)
    const photo = path.join(dir, "cat.png")
    const photo2 = path.join(dir, "dog.png")
    writeFileSync(photo, TINY_PNG)
    writeFileSync(photo2, TINY_PNG)
    const browser = new FakeBrowser()
    const controller = new InstagramLocalController({
      runtime: browser,
      userDataDir: dir,
      allowedRoots: [dir],
      now,
      confirm: async () => true,
    })
    return { dir, photo, photo2, browser, controller }
  }

  it("posts through the page session and never asks Chrome for cookies", async () => {
    const { photo, browser, controller } = setup()
    const result = await controller.execute({
      proposalId: "p1",
      caption: "hello instagram",
      imagePaths: [photo],
    })
    expect(result.receipt).toMatchObject({
      ok: true,
      code: "posted",
      mediaId: "99",
      permalink: "https://www.instagram.com/p/Post01/",
    })
    expect(browser.methods).not.toContain("Network.getCookies")
    expect(browser.methods).not.toContain("Storage.getCookies")
    expect(JSON.stringify(result)).not.toContain("csrf-secret-value")
    expect(JSON.stringify(result)).not.toContain("session-secret-value")
    await controller.execute({
      proposalId: "p1b",
      caption: "again",
      imagePaths: [photo],
    })
    expect(
      browser.methods.filter((method) => method === "Target.detachFromTarget")
    ).toHaveLength(2)
  })

  it("queues a local schedule when Instagram will not hold it, without storing cookies", async () => {
    const { dir, photo, photo2, browser, controller } = setup()
    browser.configureOk = false
    browser.configureMessage = "schedule not available for this account"
    const result = await controller.execute({
      proposalId: "p2",
      caption: "later",
      imagePaths: [photo, photo2],
      scheduleAt: "2026-12-09T18:00:00.000Z",
    })
    expect(result.receipt.code).toBe("queued_locally")
    const saved = readFileSync(
      path.join(dir, "instagram-local-schedule.json"),
      "utf8"
    )
    expect(saved).toContain("pending")
    expect(saved).not.toContain("csrf-secret-value")
    expect(saved).not.toContain("sessionid")
    browser.configureOk = true
    await controller.publishDueJobs()
    const stillPending = readFileSync(
      path.join(dir, "instagram-local-schedule.json"),
      "utf8"
    )
    expect(stillPending).toContain("pending")
  })

  it("uploads a locally queued photo once", async () => {
    let now = Date.parse("2026-12-09T12:00:00.000Z")
    const { photo, browser, controller } = setup(() => now)
    browser.configureOk = false
    browser.configureMessage = "schedule not available for this account"
    await controller.execute({
      proposalId: "sched-once",
      caption: "later",
      imagePaths: [photo],
      scheduleAt: "2026-12-09T18:00:00.000Z",
    })
    expect(browser.uploads).toBe(1)
    browser.configureOk = true
    now = Date.parse("2026-12-09T18:00:00.000Z")
    await controller.publishDueJobs()
    expect(browser.uploads).toBe(1)
  })

  it("publishes from the saved photo when a stored upload has expired", async () => {
    let now = Date.parse("2026-12-09T12:00:00.000Z")
    const { dir, photo, browser, controller } = setup(() => now)
    browser.configureOk = false
    browser.configureMessage = "schedule not available for this account"
    await controller.execute({
      proposalId: "sched-expire",
      caption: "later",
      imagePaths: [photo],
      scheduleAt: "2026-12-09T18:00:00.000Z",
    })
    expect(browser.uploads).toBe(1)
    browser.configureOk = true
    browser.failNextConfigure = true
    now = Date.parse("2026-12-09T18:00:00.000Z")
    await controller.publishDueJobs()
    expect(browser.uploads).toBe(2)
    const saved = readFileSync(
      path.join(dir, "instagram-local-schedule.json"),
      "utf8"
    )
    expect(saved).toContain("posted")
  })

  it("refuses photos outside the allowed folders", async () => {
    const { controller } = setup()
    const outside = mkdtempSync(path.join(tmpdir(), "ig-outside-"))
    dirs.push(outside)
    const photo = path.join(outside, "secret.png")
    writeFileSync(photo, TINY_PNG)
    await expect(
      controller.execute({ caption: "nope", imagePaths: [photo] })
    ).rejects.toThrow(/path_not_allowed/)
  })

  it("does not open Instagram just to read status", async () => {
    const { browser, controller } = setup()
    browser.running = true
    browser.targets = [
      { type: "page", url: "https://example.com/", targetId: "other" },
    ]
    const status = await controller.status()
    expect(status.signedIn).toBe(false)
    expect(browser.methods).not.toContain("Target.createTarget")
  })

  it("does not upload again when a reused configure response is unreadable", async () => {
    let now = Date.parse("2026-12-09T12:00:00.000Z")
    const { dir, photo, browser, controller } = setup(() => now)
    browser.configureOk = false
    browser.configureMessage = "schedule not available for this account"
    await controller.execute({
      proposalId: "sched-ambiguous",
      caption: "later",
      imagePaths: [photo],
      scheduleAt: "2026-12-09T18:00:00.000Z",
    })
    expect(browser.uploads).toBe(1)
    browser.configureOk = true
    browser.ambiguousNextConfigure = true
    now = Date.parse("2026-12-09T18:00:00.000Z")
    await controller.publishDueJobs()
    expect(browser.uploads).toBe(1)
    const saved = readFileSync(
      path.join(dir, "instagram-local-schedule.json"),
      "utf8"
    )
    expect(saved).toContain("configure_uncertain")
    expect(saved).not.toContain('"status":"posted"')
  })
})
