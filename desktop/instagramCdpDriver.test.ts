import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import {
  assertAllowedInstagramWebUrl,
  INSTAGRAM_HOME_URL,
  INSTAGRAM_LOGIN_URL,
  InstagramCdpDriver,
  InstagramCdpError,
} from "./instagramCdpDriver"
import type { BrowserRuntime } from "./localBrowser"

// Browser-level CDP domains run without a session; every other domain
// (Runtime, Page, DOM, Input, …) must be routed to a page target through the
// message envelope's `sessionId`, exactly like `cdp-pipe.send(method, params,
// { sessionId })`. Real Chrome rejects page-domain commands sent to the
// browser target with "'<method>' wasn't found".
const BROWSER_LEVEL_CDP_DOMAINS = new Set(["Target", "Browser", "Storage"])

function createMockRuntime(
  sendCdpImpl: (
    method: string,
    params?: Record<string, unknown>,
    opts?: { sessionId?: string }
  ) => Promise<unknown>
): BrowserRuntime {
  const routedSendCdp = async (
    method: string,
    params?: Record<string, unknown>,
    opts?: { sessionId?: string }
  ): Promise<unknown> => {
    const domain = method.split(".")[0] ?? ""
    if (!BROWSER_LEVEL_CDP_DOMAINS.has(domain)) {
      if (params && "sessionId" in params) {
        throw new Error(
          `Mock CDP: ${method} passed sessionId as a command param instead of envelope routing`
        )
      }
      if (!opts?.sessionId) {
        throw new Error(`'${method}' wasn't found`)
      }
    }
    return sendCdpImpl(method, params, opts)
  }
  return {
    status: () => ({ running: true }),
    discoverBrowsers: () => ({
      recommended: { binaryPath: "/usr/bin/chrome" },
    }),
    launch: vi.fn(async () => ({ running: true })),
    ensureRunning: vi.fn(async () => ({ running: true })),
    relaunch: vi.fn(async () => ({ running: true })),
    getWindowBounds: vi.fn(async () => ({
      windowId: 1,
      targetId: "t1",
      bounds: {},
    })),
    setWindowBounds: vi.fn(async () => ({
      windowId: 1,
      targetId: "t1",
      bounds: {},
    })),
    setWindowState: vi.fn(async () => ({
      windowId: 1,
      targetId: "t1",
      bounds: {},
    })),
    stopAutomation: vi.fn(async () => ({})),
    close: vi.fn(async () => ({})),
    wipeProfile: vi.fn(async () => ({ wiped: true, profileDir: "/tmp" })),
    getProfileDir: () => "/tmp/ditto-browser-profile",
    sendCdp: vi.fn(routedSendCdp),
  }
}

describe("InstagramCdpDriver", () => {
  it("enforces strict Instagram HTTPS host allowlist and refuses signup paths", () => {
    expect(assertAllowedInstagramWebUrl(INSTAGRAM_HOME_URL).hostname).toBe(
      "www.instagram.com"
    )
    expect(assertAllowedInstagramWebUrl(INSTAGRAM_LOGIN_URL).pathname).toBe(
      "/accounts/login/"
    )
    expect(() => assertAllowedInstagramWebUrl("https://evil.example/")).toThrow(
      InstagramCdpError
    )
    expect(() =>
      assertAllowedInstagramWebUrl("http://www.instagram.com/")
    ).toThrow(InstagramCdpError)
    expect(() =>
      assertAllowedInstagramWebUrl(
        "https://www.instagram.com/accounts/emailsignup/"
      )
    ).toThrow(/account creation is not permitted/i)
  })

  it("publishes a 3-image carousel post through CDP without ever reading cookies", async () => {
    const calls: { method: string; params?: Record<string, unknown> }[] = []
    let nextClicks = 0

    const runtime = createMockRuntime(async (method, params) => {
      calls.push({ method, params })
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-tab-1",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.activateTarget":
        case "Target.detachFromTarget":
        case "Page.enable":
        case "DOM.enable":
        case "DOM.setFileInputFiles":
        case "Input.insertText":
          return {}
        case "Target.attachToTarget":
          return { sessionId: "sess-1" }
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) {
            return { result: { value: "clicked" } }
          }
          if (expr.includes("input_ready")) {
            return { result: { value: "input_ready" } }
          }
          if (expr.includes('"next"')) {
            nextClicks += 1
            return { result: { value: "clicked" } }
          }
          if (expr.includes("caption") && expr.includes("box.focus()")) {
            return { result: { value: "focused" } }
          }
          if (expr.includes("creation-location-input")) {
            return { result: { value: "filled" } }
          }
          if (expr.includes('"share"')) {
            return { result: { value: "clicked" } }
          }
          if (expr.includes("your post has been shared")) {
            return {
              result: {
                value: {
                  status: "shared",
                  postUrl: "https://www.instagram.com/p/C9xYz123/",
                },
              },
            }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 2_000,
      shareTimeoutMs: 2_000,
      now: () => 1_700_000_000_000,
    })

    const res = await driver.publishPost({
      mediaPaths: ["/tmp/slide1.jpg", "/tmp/slide2.png", "/tmp/slide3.webp"],
      caption: "3-slide launch carousel!",
      location: "Austin, TX",
    })

    expect(res.isCarousel).toBe(true)
    expect(res.mediaCount).toBe(3)
    expect(res.postId).toBe("C9xYz123")
    expect(res.postUrl).toBe("https://www.instagram.com/p/C9xYz123/")
    expect(nextClicks).toBe(2)

    // Verify all 3 carousel files passed together in slide order to DOM.setFileInputFiles.
    const uploadCall = calls.find((c) => c.method === "DOM.setFileInputFiles")
    expect(uploadCall?.params?.files).toEqual([
      "/tmp/slide1.jpg",
      "/tmp/slide2.png",
      "/tmp/slide3.webp",
    ])

    // Verify caption inserted via Input.insertText.
    const insertCall = calls.find((c) => c.method === "Input.insertText")
    expect(insertCall?.params?.text).toBe("3-slide launch carousel!")

    // Hard security invariant: zero cookie-reading CDP commands or document.cookie accesses.
    const forbiddenMethods = calls.filter(
      (c) =>
        c.method === "Storage.getCookies" ||
        c.method === "Network.getCookies" ||
        c.method === "Network.getAllCookies"
    )
    expect(forbiddenMethods).toHaveLength(0)
    const cookieEval = calls.filter(
      (c) =>
        c.method === "Runtime.evaluate" &&
        String(c.params?.expression ?? "").includes("document.cookie")
    )
    expect(cookieEval).toHaveLength(0)
  })

  it("fails closed with session_expired when instagram.com shows a login page", async () => {
    const runtime = createMockRuntime(async (method) => {
      if (method === "Target.getTargets") {
        return {
          targetInfos: [
            {
              targetId: "ig-tab-1",
              type: "page",
              url: "https://www.instagram.com/accounts/login/",
            },
          ],
        }
      }
      if (method === "Target.attachToTarget") return { sessionId: "s1" }
      if (method === "Runtime.evaluate") {
        return {
          result: {
            value: {
              signedIn: false,
              onLoginOrChallenge: true,
              username: "",
              displayName: "",
              currentUrl: "https://www.instagram.com/accounts/login/",
            },
          },
        }
      }
      return {}
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 50,
    })

    await expect(
      driver.publishPost({
        mediaPaths: ["/tmp/photo.jpg"],
        caption: "Hello",
      })
    ).rejects.toMatchObject({ code: "session_expired" })
  })

  it("does not treat a closed composer dialog without share confirmation as success", async () => {
    let clock = 1_700_000_000_000
    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-tab-1",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-closed" }
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) return { result: { value: "clicked" } }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) return { result: { value: "clicked" } }
          if (expr.includes("your post has been shared")) {
            clock += 20
            return { result: { value: { status: "closed", postUrl: "" } } }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 500,
      shareTimeoutMs: 50,
      now: () => clock,
    })

    await expect(
      driver.publishPost({
        mediaPaths: ["/tmp/photo.jpg"],
        caption: "Dismissed composer",
      })
    ).rejects.toMatchObject({ code: "share_timeout" })
  })

  it("serializes concurrent publishPost calls per driver instance and recovers after rejection", async () => {
    const events: string[] = []
    let releaseFirstShare!: () => void
    const firstShareGate = new Promise<void>((resolve) => {
      releaseFirstShare = resolve
    })
    let signalFirstReachedShare!: () => void
    const firstReachedShare = new Promise<void>((resolve) => {
      signalFirstReachedShare = resolve
    })
    let attachCount = 0

    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-tab-1",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.attachToTarget": {
          attachCount += 1
          const id = attachCount
          events.push(`attach:${id}`)
          return { sessionId: `sess-${id}` }
        }
        case "Target.detachFromTarget": {
          events.push(`detach:${String(params?.sessionId ?? "")}`)
          return {}
        }
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) return { result: { value: "clicked" } }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) return { result: { value: "clicked" } }
          if (expr.includes("your post has been shared")) {
            if (attachCount === 1) {
              signalFirstReachedShare()
              await firstShareGate
              return { result: { value: { status: "error", postUrl: "" } } }
            }
            return {
              result: {
                value: {
                  status: "shared",
                  postUrl: "https://www.instagram.com/p/C9second/",
                },
              },
            }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 2_000,
      shareTimeoutMs: 2_000,
    })

    const first = driver.publishPost({
      mediaPaths: ["/tmp/first.jpg"],
      caption: "First",
    })
    const second = driver.publishPost({
      mediaPaths: ["/tmp/second.jpg"],
      caption: "Second",
    })

    // Wait deterministically for the first run to reach the share gate; second must not attach yet.
    await firstReachedShare
    expect(events).toEqual(["attach:1"])

    releaseFirstShare()
    await expect(first).rejects.toMatchObject({ code: "upload_failed" })
    const secondResult = await second
    expect(secondResult.postId).toBe("C9second")
    expect(events).toEqual([
      "attach:1",
      "detach:sess-1",
      "attach:2",
      "detach:sess-2",
    ])
  })

  it("refuses with account_mismatch before upload or Share when the live Instagram account differs from expectedUsername", async () => {
    const methods: string[] = []
    const runtime = createMockRuntime(async (method) => {
      methods.push(method)
      if (method === "Target.getTargets") {
        return {
          targetInfos: [
            {
              targetId: "ig-tab-1",
              type: "page",
              url: "https://www.instagram.com/",
            },
          ],
        }
      }
      if (method === "Target.attachToTarget") return { sessionId: "sess-mm" }
      if (method === "Runtime.evaluate") {
        return {
          result: {
            value: {
              signedIn: true,
              onLoginOrChallenge: false,
              username: "personal.account",
              displayName: "Personal",
              currentUrl: "https://www.instagram.com/",
            },
          },
        }
      }
      return {}
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 500,
    })

    const onBeforeShareClick = vi.fn()
    await expect(
      driver.publishPost({
        mediaPaths: ["/tmp/brand.jpg"],
        caption: "Brand launch",
        expectedUsername: "brand.account",
        onBeforeShareClick,
      })
    ).rejects.toMatchObject({ code: "account_mismatch" })

    expect(methods).not.toContain("DOM.setFileInputFiles")
    expect(methods).not.toContain("Input.insertText")
    expect(onBeforeShareClick).not.toHaveBeenCalled()

    // Also confirm clearOriginSession clears both www.instagram.com and instagram.com.
    const clearedOrigins: string[] = []
    const clearRuntime = createMockRuntime(async (method, params) => {
      if (method === "Storage.clearDataForOrigin") {
        clearedOrigins.push(String(params?.origin ?? ""))
      }
      return {}
    })
    const clearDriver = new InstagramCdpDriver({
      getRuntime: () => clearRuntime,
    })
    expect(await clearDriver.clearOriginSession()).toBe(true)
    expect(clearedOrigins).toEqual([
      "https://www.instagram.com",
      "https://instagram.com",
    ])

    // Partial origin clear failure still attempts both origins and returns false.
    const partialOrigins: string[] = []
    const partialRuntime = createMockRuntime(async (method, params) => {
      if (method === "Storage.clearDataForOrigin") {
        const origin = String(params?.origin ?? "")
        partialOrigins.push(origin)
        if (origin === "https://instagram.com") {
          throw new Error("origin clear failed")
        }
      }
      return {}
    })
    const partialDriver = new InstagramCdpDriver({
      getRuntime: () => partialRuntime,
    })
    expect(await partialDriver.clearOriginSession()).toBe(false)
    expect(partialOrigins).toEqual([
      "https://www.instagram.com",
      "https://instagram.com",
    ])
  })

  it("retries username probe after navigation when signed-in username is transiently blank, and releases the dispatch mark if the Share button is never found", async () => {
    let probeCalls = 0
    let navigatedHome = false
    let shareButtonMissing = false
    let clock = 1_700_000_000_000

    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-tab-1",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-reprobe" }
        case "Page.navigate":
          navigatedHome = true
          return {}
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            probeCalls += 1
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: probeCalls === 1 ? "" : "studio.ditto",
                  displayName: probeCalls === 1 ? "" : "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) return { result: { value: "clicked" } }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) {
            if (shareButtonMissing) {
              clock += 30
              return { result: { value: "not_found" } }
            }
            return { result: { value: "clicked" } }
          }
          if (expr.includes("your post has been shared")) {
            return {
              result: {
                value: {
                  status: "shared",
                  postUrl: "https://www.instagram.com/p/C9reprobed/",
                },
              },
            }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 50,
      shareTimeoutMs: 50,
      now: () => clock,
    })

    const onBeforeShareClickOk = vi.fn()
    const ok = await driver.publishPost({
      mediaPaths: ["/tmp/ok.jpg"],
      caption: "Recovered username",
      expectedUsername: "studio.ditto",
      onBeforeShareClick: onBeforeShareClickOk,
    })
    expect(navigatedHome).toBe(true)
    expect(ok.postId).toBe("C9reprobed")
    expect(onBeforeShareClickOk).toHaveBeenCalledTimes(1)

    // The mark is taken before any Share click is sent. When every Share
    // evaluate reported the button missing, the driver releases it.
    shareButtonMissing = true
    const onBeforeShareClickMissing = vi.fn()
    const onShareNotClickedMissing = vi.fn()
    await expect(
      driver.publishPost({
        mediaPaths: ["/tmp/timeout.jpg"],
        caption: "Share missing",
        expectedUsername: "studio.ditto",
        onBeforeShareClick: onBeforeShareClickMissing,
        onShareNotClicked: onShareNotClickedMissing,
      })
    ).rejects.toMatchObject({ code: "composer_unavailable" })
    expect(onBeforeShareClickMissing).toHaveBeenCalledTimes(1)
    expect(onShareNotClickedMissing).toHaveBeenCalledTimes(1)
    expect(onBeforeShareClickMissing.mock.invocationCallOrder[0]).toBeLessThan(
      onShareNotClickedMissing.mock.invocationCallOrder[0]
    )

    // Post-navigation transient evaluate failure is retried cleanly; Page.navigate errorText fails with "failed" (not account_mismatch).
    let navEvalAttempts = 0
    let failNavWithErrorText = false
    const navRuntime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-tab-1",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-nav" }
        case "Page.navigate":
          return failNavWithErrorText
            ? { errorText: "net::ERR_INTERNET_DISCONNECTED" }
            : {}
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            navEvalAttempts += 1
            if (navEvalAttempts === 1) {
              return {
                result: {
                  value: {
                    signedIn: true,
                    onLoginOrChallenge: false,
                    username: "",
                    displayName: "",
                    currentUrl: "https://www.instagram.com/",
                  },
                },
              }
            }
            if (navEvalAttempts === 2) {
              throw new Error("Execution context was destroyed")
            }
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) return { result: { value: "clicked" } }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) return { result: { value: "clicked" } }
          if (expr.includes("your post has been shared")) {
            return {
              result: {
                value: {
                  status: "shared",
                  postUrl: "https://www.instagram.com/p/C9navok/",
                },
              },
            }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })
    const navDriver = new InstagramCdpDriver({
      getRuntime: () => navRuntime,
      pollIntervalMs: 1,
      stepTimeoutMs: 500,
      shareTimeoutMs: 500,
    })
    const navOk = await navDriver.publishPost({
      mediaPaths: ["/tmp/nav.jpg"],
      caption: "Transient eval error recovered",
      expectedUsername: "studio.ditto",
    })
    expect(navOk.postId).toBe("C9navok")

    navEvalAttempts = 0
    failNavWithErrorText = true
    await expect(
      navDriver.publishPost({
        mediaPaths: ["/tmp/nav-fail.jpg"],
        caption: "Navigation errorText",
        expectedUsername: "studio.ditto",
      })
    ).rejects.toMatchObject({ code: "failed" })

    // Closed CDP session during either post-navigation probe propagates the session failure
    // instead of spinning to deadline and misreporting session_expired or account_mismatch.
    for (const initialSignedIn of [false, true]) {
      let closedProbeCalls = 0
      const closedRuntime = createMockRuntime(async (method) => {
        switch (method) {
          case "Target.getTargets":
            return {
              targetInfos: [
                {
                  targetId: "ig-tab-1",
                  type: "page",
                  url: "https://www.instagram.com/",
                },
              ],
            }
          case "Target.attachToTarget":
            return { sessionId: "sess-closed-probe" }
          case "Page.navigate":
            return {}
          case "Runtime.evaluate": {
            closedProbeCalls += 1
            if (closedProbeCalls === 1) {
              return {
                result: {
                  value: {
                    signedIn: initialSignedIn,
                    onLoginOrChallenge: false,
                    username: "",
                    displayName: "",
                    currentUrl: "https://www.instagram.com/",
                  },
                },
              }
            }
            throw new Error("Target closed: CDP session disconnected")
          }
          default:
            return {}
        }
      })
      const closedDriver = new InstagramCdpDriver({
        getRuntime: () => closedRuntime,
        pollIntervalMs: 1,
        stepTimeoutMs: 500,
      })
      await expect(
        closedDriver.publishPost({
          mediaPaths: ["/tmp/closed.jpg"],
          caption: "Session closed during probe",
          expectedUsername: "studio.ditto",
        })
      ).rejects.toThrow("Target closed: CDP session disconnected")
      expect(closedProbeCalls).toBe(2)
    }
  })

  it("routes page commands for sign-in through the attached CDP session so the login probe can detect a signed-in user", async () => {
    const pageCalls: { method: string; sessionId?: string }[] = []
    const runtime = createMockRuntime(async (method, params, opts) => {
      if (opts?.sessionId) pageCalls.push({ method, sessionId: opts.sessionId })
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-home",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-login" }
        case "Target.activateTarget":
        case "Target.detachFromTarget":
        case "Page.navigate":
          return {}
        case "Runtime.evaluate":
          return {
            result: {
              value: {
                signedIn: true,
                onLoginOrChallenge: false,
                username: "studio.ditto",
                displayName: "Ditto Studio",
                currentUrl: "https://www.instagram.com/",
              },
            },
          }
        default:
          throw new Error(`unexpected ${method}`)
      }
    })
    const driver = new InstagramCdpDriver({ getRuntime: () => runtime })

    const { targetId } = await driver.openLoginTab()
    expect(targetId).toBe("ig-home")
    const probe = await driver.probeSession(targetId)

    expect(probe).toMatchObject({ signedIn: true, username: "studio.ditto" })
    expect(pageCalls).toEqual([
      { method: "Page.navigate", sessionId: "sess-login" },
      { method: "Runtime.evaluate", sessionId: "sess-login" },
    ])
  })

  it("schedules on Instagram through the attached session: uploads, records dispatch, then configures", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-ig-driver-native-"))
    const photo = join(dir, "photo.jpg")
    writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    const order: string[] = []
    const routed: { method: string; sessionId?: string }[] = []
    const runtime = createMockRuntime(async (method, params, opts) => {
      routed.push({ method, sessionId: opts?.sessionId })
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              { targetId: "ig-tab", type: "page", url: INSTAGRAM_HOME_URL },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-native" }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: INSTAGRAM_HOME_URL,
                },
              },
            }
          }
          if (expr.includes("rupload_igphoto")) {
            order.push("upload")
            return {
              result: {
                value: {
                  ok: true,
                  code: "uploaded",
                  uploadId: "1733000000001",
                  width: 1080,
                  height: 1080,
                },
              },
            }
          }
          if (expr.includes("scheduled_publish_time")) {
            order.push("configure")
            return {
              result: {
                value: {
                  ok: true,
                  code: "scheduled",
                  postUrl: "https://www.instagram.com/p/DHeld123/",
                },
              },
            }
          }
          return { result: { value: null } }
        }
        default:
          return {}
      }
    })
    const driver = new InstagramCdpDriver({ getRuntime: () => runtime })

    const result = await driver.scheduleNative({
      media: [{ path: photo, mimeType: "image/jpeg" }],
      caption: "Held by Instagram",
      scheduledForMs: Date.now() + 2 * 24 * 60 * 60 * 1000,
      expectedUsername: "studio.ditto",
      onBeforeConfigure: () => order.push("dispatched"),
    })

    expect(result).toEqual({
      outcome: "scheduled",
      postUrl: "https://www.instagram.com/p/DHeld123/",
    })
    expect(order).toEqual(["upload", "dispatched", "configure"])
    for (const call of routed.filter((c) => c.method === "Runtime.evaluate")) {
      expect(call.sessionId).toBe("sess-native")
    }
    expect(routed.some((c) => c.method === "Target.detachFromTarget")).toBe(
      true
    )
    expect(
      routed.some(
        (c) => c.method === "Storage.getCookies" || c.method.endsWith("Cookies")
      )
    ).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  it("returns not_created without configuring when an upload is refused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-ig-driver-native-"))
    const photo = join(dir, "wide.jpg")
    writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    const onBeforeConfigure = vi.fn()
    const runtime = createMockRuntime(async (method, params) => {
      if (method === "Target.getTargets") {
        return {
          targetInfos: [
            { targetId: "ig-tab", type: "page", url: INSTAGRAM_HOME_URL },
          ],
        }
      }
      if (method === "Target.attachToTarget") return { sessionId: "s" }
      if (method === "Runtime.evaluate") {
        const expr = String(params?.expression ?? "")
        if (expr.includes("onLoginOrChallenge")) {
          return {
            result: {
              value: {
                signedIn: true,
                onLoginOrChallenge: false,
                username: "studio.ditto",
                currentUrl: INSTAGRAM_HOME_URL,
              },
            },
          }
        }
        return { result: { value: { ok: false, code: "unsupported_aspect" } } }
      }
      return {}
    })
    const driver = new InstagramCdpDriver({ getRuntime: () => runtime })

    const result = await driver.scheduleNative({
      media: [{ path: photo, mimeType: "image/jpeg" }],
      caption: "Too wide",
      scheduledForMs: Date.now() + 2 * 24 * 60 * 60 * 1000,
      expectedUsername: "studio.ditto",
      onBeforeConfigure,
    })

    expect(result).toEqual({
      outcome: "not_created",
      reason: "unsupported_aspect",
    })
    expect(onBeforeConfigure).not.toHaveBeenCalled()
    rmSync(dir, { recursive: true, force: true })
  })

  it("handles a newly created tab still on about:blank without throwing Refused non-Instagram host and still refuses arbitrary external hosts", async () => {
    let probeCount = 0
    const navigatedUrls: string[] = []
    const onBeforeShareClick = vi.fn()

    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return { targetInfos: [] }
        case "Target.createTarget":
          return { targetId: "ig-fresh-tab" }
        case "Target.attachToTarget":
          return { sessionId: "sess-fresh" }
        case "Page.navigate":
          navigatedUrls.push(String(params?.url ?? ""))
          return {}
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 55 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            probeCount += 1
            if (probeCount === 1) {
              return {
                result: {
                  value: {
                    signedIn: false,
                    onLoginOrChallenge: false,
                    username: "",
                    displayName: "",
                    currentUrl: "about:blank",
                  },
                },
              }
            }
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) return { result: { value: "clicked" } }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) return { result: { value: "clicked" } }
          if (expr.includes("your post has been shared")) {
            return {
              result: {
                value: {
                  status: "shared",
                  postUrl: "https://www.instagram.com/p/C9fresh1/",
                },
              },
            }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 2_000,
      shareTimeoutMs: 2_000,
    })

    const res = await driver.publishPost({
      mediaPaths: ["/tmp/whats-new.png"],
      caption: "What's new in Ditto",
      expectedUsername: "studio.ditto",
      onBeforeShareClick,
    })

    expect(probeCount).toBeGreaterThanOrEqual(2)
    expect(navigatedUrls).toContain(INSTAGRAM_HOME_URL)
    expect(onBeforeShareClick).toHaveBeenCalledTimes(1)
    expect(res.postId).toBe("C9fresh1")

    // Arbitrary external host is still refused with disallowed_host.
    const evilRuntime = createMockRuntime(async (method) => {
      if (method === "Target.getTargets") {
        return {
          targetInfos: [
            { targetId: "ig-tab", type: "page", url: INSTAGRAM_HOME_URL },
          ],
        }
      }
      if (method === "Target.attachToTarget") return { sessionId: "sess-evil" }
      if (method === "Runtime.evaluate") {
        return {
          result: {
            value: {
              signedIn: false,
              onLoginOrChallenge: false,
              username: "",
              currentUrl: "https://evil.example/phish",
            },
          },
        }
      }
      return {}
    })
    const evilDriver = new InstagramCdpDriver({
      getRuntime: () => evilRuntime,
      pollIntervalMs: 1,
      stepTimeoutMs: 500,
    })
    await expect(
      evilDriver.publishPost({
        mediaPaths: ["/tmp/whats-new.png"],
        caption: "Blocked host",
      })
    ).rejects.toMatchObject({
      code: "disallowed_host",
      message: "Refused non-Instagram host: evil.example",
    })
  })

  it("accepts 2-image and 10-image carousels and refuses 11 images", async () => {
    const uploadedBatches: unknown[][] = []
    const makeDriver = () => {
      const runtime = createMockRuntime(async (method, params) => {
        switch (method) {
          case "Target.getTargets":
            return {
              targetInfos: [
                { targetId: "ig-tab", type: "page", url: INSTAGRAM_HOME_URL },
              ],
            }
          case "Target.attachToTarget":
            return { sessionId: "sess-car" }
          case "DOM.getDocument":
            return { root: { nodeId: 1 } }
          case "DOM.querySelector":
            return { nodeId: 42 }
          case "DOM.setFileInputFiles":
            uploadedBatches.push([...((params?.files ?? []) as unknown[])])
            return {}
          case "Runtime.evaluate": {
            const expr = String(params?.expression ?? "")
            if (expr.includes("onLoginOrChallenge")) {
              return {
                result: {
                  value: {
                    signedIn: true,
                    onLoginOrChallenge: false,
                    username: "studio.ditto",
                    currentUrl: INSTAGRAM_HOME_URL,
                  },
                },
              }
            }
            if (expr.includes("new post"))
              return { result: { value: "clicked" } }
            if (expr.includes("input_ready"))
              return { result: { value: "input_ready" } }
            if (expr.includes('"next"')) return { result: { value: "clicked" } }
            if (expr.includes("caption") && expr.includes("box.focus()"))
              return { result: { value: "focused" } }
            if (expr.includes('"share"'))
              return { result: { value: "clicked" } }
            if (expr.includes("your post has been shared")) {
              return {
                result: {
                  value: {
                    status: "shared",
                    postUrl: "https://www.instagram.com/p/C9car10/",
                  },
                },
              }
            }
            return { result: { value: "ok" } }
          }
          default:
            return {}
        }
      })
      return new InstagramCdpDriver({
        getRuntime: () => runtime,
        pollIntervalMs: 1,
        stepTimeoutMs: 2_000,
        shareTimeoutMs: 2_000,
      })
    }

    const twoPaths = ["/tmp/s1.png", "/tmp/s2.png"]
    const resTwo = await makeDriver().publishPost({
      mediaPaths: twoPaths,
      caption: "2-slide carousel",
    })
    expect(resTwo.isCarousel).toBe(true)
    expect(resTwo.mediaCount).toBe(2)

    const tenPaths = Array.from({ length: 10 }, (_, i) => `/tmp/s${i + 1}.png`)
    const resTen = await makeDriver().publishPost({
      mediaPaths: tenPaths,
      caption: "10-slide carousel",
    })
    expect(resTen.isCarousel).toBe(true)
    expect(resTen.mediaCount).toBe(10)
    expect(uploadedBatches).toEqual([twoPaths, tenPaths])

    const elevenPaths = Array.from(
      { length: 11 },
      (_, i) => `/tmp/s${i + 1}.png`
    )
    await expect(
      makeDriver().publishPost({
        mediaPaths: elevenPaths,
        caption: "Too many slides",
      })
    ).rejects.toMatchObject({ code: "upload_failed" })
  })

  it("recovers when Crop-to-Filters transition delays caption editor and formats empty-host URL refusals clearly", async () => {
    expect(() => assertAllowedInstagramWebUrl("about:blank")).toThrow(
      /Refused non-Instagram host: about/
    )

    let nextClicks = 0
    let captionPolls = 0
    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              { targetId: "ig-tab", type: "page", url: INSTAGRAM_HOME_URL },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-slow-next" }
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  currentUrl: INSTAGRAM_HOME_URL,
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) {
            nextClicks += 1
            return { result: { value: "clicked" } }
          }
          if (expr.includes("caption") && expr.includes("box.focus()")) {
            captionPolls += 1
            return {
              result: { value: nextClicks >= 3 ? "focused" : "not_found" },
            }
          }
          if (expr.includes('"share"')) return { result: { value: "clicked" } }
          if (expr.includes("your post has been shared")) {
            return {
              result: {
                value: {
                  status: "shared",
                  postUrl: "https://www.instagram.com/p/C9slownext/",
                },
              },
            }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 2_000,
      shareTimeoutMs: 2_000,
    })

    const res = await driver.publishPost({
      mediaPaths: ["/tmp/s1.png", "/tmp/s2.png"],
      caption: "Slow transition carousel",
    })
    expect(nextClicks).toBe(3)
    expect(captionPolls).toBeGreaterThanOrEqual(3)
    expect(res.postId).toBe("C9slownext")
  })
  it("marks dispatch before the Share click and keeps it when the Share evaluate reply is lost", async () => {
    const events: string[] = []
    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-tab-1",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-share-lost" }
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) return { result: { value: "clicked" } }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) {
            // The page ran the click, but the CDP reply never arrived.
            events.push("share-evaluate")
            throw new Error("Target closed while awaiting Runtime.evaluate")
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })
    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 50,
      shareTimeoutMs: 50,
    })
    const onShareNotClicked = vi.fn()
    await expect(
      driver.publishPost({
        mediaPaths: ["/tmp/lost.jpg"],
        caption: "Lost reply",
        expectedUsername: "studio.ditto",
        onBeforeShareClick: () => events.push("mark"),
        onShareNotClicked,
      })
    ).rejects.toThrow("Target closed")
    expect(events).toEqual(["mark", "share-evaluate"])
    expect(onShareNotClicked).not.toHaveBeenCalled()
  })
  it("releases the dispatch mark when the Share evaluate throws inside the page before clicking", async () => {
    const events: string[] = []
    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              {
                targetId: "ig-tab-1",
                type: "page",
                url: "https://www.instagram.com/",
              },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-share-exception" }
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: "https://www.instagram.com/",
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) return { result: { value: "clicked" } }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) {
            // The script threw before el.click(), so nothing was dispatched.
            events.push("share-evaluate")
            return { exceptionDetails: { text: "TypeError" } }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })
    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 50,
      shareTimeoutMs: 50,
    })
    const onShareNotClicked = vi.fn()
    await expect(
      driver.publishPost({
        mediaPaths: ["/tmp/exception.jpg"],
        caption: "Page exception",
        expectedUsername: "studio.ditto",
        onBeforeShareClick: () => events.push("mark"),
        onShareNotClicked,
      })
    ).rejects.toThrow("Instagram page evaluation failed")
    expect(events).toEqual(["mark", "share-evaluate"])
    expect(onShareNotClicked).toHaveBeenCalledTimes(1)
  })

  it("halts with a structured browsingIssue requiring human takeover on CAPTCHA or 429 rate limits", async () => {
    const runtime = createMockRuntime(async (method) => {
      if (method === "Target.getTargets") {
        return {
          targetInfos: [
            { targetId: "ig-tab", type: "page", url: INSTAGRAM_HOME_URL },
          ],
        }
      }
      if (method === "Target.attachToTarget") return { sessionId: "sess-cap" }
      if (method === "Runtime.evaluate") {
        return {
          result: {
            value: {
              signedIn: false,
              onLoginOrChallenge: true,
              username: "",
              displayName: "",
              currentUrl: "https://www.instagram.com/challenge/?token=secret",
              issueCode: "captcha_required",
              issueSignal: "captcha_element",
            },
          },
        }
      }
      return {}
    })
    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 50,
    })

    let caught: unknown
    try {
      await driver.publishPost({
        mediaPaths: ["/tmp/photo.jpg"],
        caption: "Hello",
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(InstagramCdpError)
    const err = caught as InstagramCdpError
    expect(err.code).toBe("challenge_required")
    expect(err.browsingIssue).toMatchObject({
      platform: "instagram",
      code: "captcha_required",
      requiresHumanTakeover: true,
      retryable: false,
      url: "https://www.instagram.com/challenge/",
    })
  })

  it("verifies published post via profile read-back when verifyReadBack is enabled and dialog omits postUrl", async () => {
    const navigatedUrls: string[] = []
    let nextClicks = 0
    const runtime = createMockRuntime(async (method, params) => {
      switch (method) {
        case "Target.getTargets":
          return {
            targetInfos: [
              { targetId: "ig-tab", type: "page", url: INSTAGRAM_HOME_URL },
            ],
          }
        case "Target.attachToTarget":
          return { sessionId: "sess-rb" }
        case "Page.navigate":
          navigatedUrls.push(String(params?.url ?? ""))
          return {}
        case "DOM.getDocument":
          return { root: { nodeId: 1 } }
        case "DOM.querySelector":
          return { nodeId: 42 }
        case "Runtime.evaluate": {
          const expr = String(params?.expression ?? "")
          if (expr.includes("onLoginOrChallenge")) {
            return {
              result: {
                value: {
                  signedIn: true,
                  onLoginOrChallenge: false,
                  username: "studio.ditto",
                  displayName: "Ditto Studio",
                  currentUrl: INSTAGRAM_HOME_URL,
                },
              },
            }
          }
          if (expr.includes("const ready = Boolean")) {
            return {
              result: {
                value: {
                  ready: true,
                  urls: ["https://www.instagram.com/p/ExistingOld1/"],
                },
              },
            }
          }
          if (expr.includes("new post")) return { result: { value: "clicked" } }
          if (expr.includes("input_ready"))
            return { result: { value: "input_ready" } }
          if (expr.includes('"next"')) {
            nextClicks += 1
            return { result: { value: "already_at_caption" } }
          }
          if (expr.includes("caption") && expr.includes("box.focus()"))
            return { result: { value: "focused" } }
          if (expr.includes('"share"')) return { result: { value: "clicked" } }
          if (expr.includes("your post has been shared")) {
            return {
              result: { value: { status: "shared", postUrl: "" } },
            }
          }
          if (expr.includes("const excluded = new Set")) {
            expect(expr).toContain("https://www.instagram.com/p/ExistingOld1/")
            return {
              result: {
                value: {
                  verified: true,
                  postUrl: "https://www.instagram.com/p/ReadBack77/",
                },
              },
            }
          }
          return { result: { value: "ok" } }
        }
        default:
          return {}
      }
    })

    const driver = new InstagramCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 1,
      stepTimeoutMs: 500,
      shareTimeoutMs: 500,
    })

    const res = await driver.publishPost({
      mediaPaths: ["/tmp/photo.jpg"],
      caption: "Read back check",
      verifyReadBack: true,
    })

    expect(nextClicks).toBe(1)
    expect(navigatedUrls).toContain("https://www.instagram.com/studio.ditto/")
    expect(res.readBackVerified).toBe(true)
    expect(res.postId).toBe("ReadBack77")
    expect(res.stateTransitions).toEqual([
      "idle",
      "account_verified",
      "create_opened",
      "media_attached",
      "crop_step",
      "caption_step",
      "submitting",
      "shared",
    ])
  })
})
