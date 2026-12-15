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
})
