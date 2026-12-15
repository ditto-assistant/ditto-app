import { describe, expect, it, vi } from "vitest"
import {
  assertAllowedLinkedInWebUrl,
  LINKEDIN_LOGIN_URL,
  LINKEDIN_WEB_ORIGIN,
  LinkedInCdpDriver,
} from "./linkedinCdpDriver"
import type { BrowserRuntime } from "./localBrowser"

function createMockRuntime(sendCdp: BrowserRuntime["sendCdp"]): BrowserRuntime {
  return {
    status: () => ({ running: true }),
    discoverBrowsers: () => [],
    launch: vi.fn(async () => ({})),
    ensureRunning: vi.fn(async () => ({})),
    relaunch: vi.fn(async () => ({})),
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
    getProfileDir: () => "/tmp/profile",
    sendCdp,
  }
}

describe("LinkedInCdpDriver", () => {
  it("enforces HTTPS linkedin.com host allowlist and blocks signup paths", () => {
    expect(assertAllowedLinkedInWebUrl(LINKEDIN_LOGIN_URL).href).toBe(
      LINKEDIN_LOGIN_URL
    )
    expect(() =>
      assertAllowedLinkedInWebUrl("https://www.linkedin.com/signup/cold-join")
    ).toThrow(/signup is forbidden/i)
    expect(() =>
      assertAllowedLinkedInWebUrl("https://evil.example.com/login")
    ).toThrow(/disallowed linkedin host/i)
    expect(() =>
      assertAllowedLinkedInWebUrl("http://www.linkedin.com/login")
    ).toThrow(/disallowed linkedin host/i)
  })

  it("clears https://www.linkedin.com origin data via CDP without touching cookies APIs", async () => {
    const calls: string[] = []
    const runtime = createMockRuntime(async (method) => {
      calls.push(method)
      return {}
    })
    const driver = new LinkedInCdpDriver({ getRuntime: () => runtime })
    await driver.clearOriginData(LINKEDIN_WEB_ORIGIN)
    expect(calls).toEqual(["Storage.clearDataForOrigin"])
  })

  it("probes signed-in session and lists conversations through CDP Runtime.evaluate", async () => {
    const runtime = createMockRuntime(async (method, params) => {
      if (method === "Target.getTargets") {
        return {
          targetInfos: [
            {
              targetId: "t-li",
              type: "page",
              url: "https://www.linkedin.com/messaging/",
            },
          ],
        }
      }
      if (method === "Target.attachToTarget") {
        return { sessionId: "s-li" }
      }
      if (method === "Runtime.evaluate") {
        const expr = String(params?.expression ?? "")
        if (expr.includes("msg-conversation-listitem")) {
          return {
            result: {
              value: [
                {
                  id: "thread-1",
                  title: "Alex Rivera",
                  kind: "direct",
                  hasUnread: true,
                  latestMessageAt: "2026-12-14T10:00:00Z",
                },
              ],
            },
          }
        }
        return {
          result: {
            value: {
              signedIn: true,
              handle: "peyton-spencer",
              displayName: "Peyton Spencer",
              currentUrl: "https://www.linkedin.com/messaging/",
            },
          },
        }
      }
      return {}
    })

    const driver = new LinkedInCdpDriver({ getRuntime: () => runtime })
    const probe = await driver.probeSession()
    expect(probe.signedIn).toBe(true)
    expect(probe.handle).toBe("peyton-spencer")

    const convs = await driver.listConversations("li-1")
    expect(convs).toHaveLength(1)
    expect(convs[0]?.id).toBe("thread-1")
  })

  it("propagates CDP errors from probeSession and clearOriginData instead of reporting signed-out or logout success", async () => {
    const runtime = createMockRuntime(async (method) => {
      throw new Error(`cdp failure on ${method}`)
    })
    const driver = new LinkedInCdpDriver({ getRuntime: () => runtime })
    await expect(driver.probeSession()).rejects.toThrow(
      /cdp failure on Target\.getTargets/
    )
    await expect(driver.clearOriginData(LINKEDIN_WEB_ORIGIN)).rejects.toThrow(
      /cdp failure on Storage\.clearDataForOrigin/
    )
  })

  it("serializes concurrent page operations and waits for target navigation before evaluating", async () => {
    let currentUrl = "https://www.linkedin.com/messaging/thread/thread-a/"
    let navPendingTicks = 0
    const log: string[] = []
    const firstEvalEntered = Promise.withResolvers<void>()
    const firstEvalGate = Promise.withResolvers<void>()

    const runtime = createMockRuntime(async (method, params) => {
      if (method === "Target.getTargets") {
        log.push(`getTargets:${currentUrl}`)
        return {
          targetInfos: [{ targetId: "t-li", type: "page", url: currentUrl }],
        }
      }
      if (method === "Target.attachToTarget") {
        return { sessionId: "s-li" }
      }
      if (method === "Page.navigate") {
        const nextUrl = String(params?.url ?? "")
        log.push(`navigate:${nextUrl}`)
        navPendingTicks = 1
        currentUrl = nextUrl
        return {}
      }
      if (method === "Target.detachFromTarget") {
        log.push(`detach:${currentUrl}`)
        return {}
      }
      if (method === "Runtime.evaluate") {
        const expr = String(params?.expression ?? "")
        if (expr.includes("document.readyState")) {
          if (navPendingTicks > 0) {
            navPendingTicks -= 1
            return {
              result: {
                value: {
                  href: "https://www.linkedin.com/messaging/thread/thread-a/",
                  readyState: "loading",
                },
              },
            }
          }
          log.push(`navReady:${currentUrl}`)
          return {
            result: { value: { href: currentUrl, readyState: "complete" } },
          }
        }
        if (
          expr.includes("msg-s-message-list__event") &&
          !expr.includes("msg-form__send-button")
        ) {
          log.push(`readMessages:${currentUrl}`)
          firstEvalEntered.resolve()
          await firstEvalGate.promise
          return { result: { value: [] } }
        }
        if (expr.includes("msg-form__send-button")) {
          log.push(`sendMessage:${currentUrl}`)
          return {
            result: {
              value: {
                ok: true,
                id: "li-sent-b",
                timestamp: "2026-12-14T12:00:00Z",
              },
            },
          }
        }
        return {
          result: {
            value: {
              signedIn: true,
              handle: "peyton-spencer",
              displayName: "Peyton Spencer",
              currentUrl,
            },
          },
        }
      }
      return {}
    })

    const driver = new LinkedInCdpDriver({
      getRuntime: () => runtime,
      pollIntervalMs: 5,
      stepTimeoutMs: 500,
    })

    const readPromise = driver.readMessages("li-1", "thread-a")
    await firstEvalEntered.promise
    const sendPromise = driver.sendMessage(
      "li-1",
      "thread-b",
      "Hello thread B",
      "op-1"
    )
    // Yield microtasks: sendMessage must stay queued until readMessages detaches.
    await Promise.resolve()
    await Promise.resolve()
    expect(log).not.toContain(
      "navigate:https://www.linkedin.com/messaging/thread/thread-b/"
    )

    firstEvalGate.resolve()
    const [msgs, receipt] = await Promise.all([readPromise, sendPromise])
    expect(msgs).toEqual([])
    expect(receipt.id).toBe("li-sent-b")

    const detachIdx = log.indexOf(
      "detach:https://www.linkedin.com/messaging/thread/thread-a/"
    )
    const navIdx = log.indexOf(
      "navigate:https://www.linkedin.com/messaging/thread/thread-b/"
    )
    const readyIdx = log.indexOf(
      "navReady:https://www.linkedin.com/messaging/thread/thread-b/"
    )
    const sendIdx = log.indexOf(
      "sendMessage:https://www.linkedin.com/messaging/thread/thread-b/"
    )
    expect(detachIdx).toBeGreaterThan(-1)
    expect(navIdx).toBeGreaterThan(detachIdx)
    expect(readyIdx).toBeGreaterThan(navIdx)
    expect(sendIdx).toBeGreaterThan(readyIdx)
  })
})
