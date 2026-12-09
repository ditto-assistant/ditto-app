import { afterEach, describe, expect, it, vi } from "vitest"
import {
  assertInstagramWebEndpoint,
  describeInstagramCapabilities,
  describeInstagramStorageBackend,
  instagramLocalAuthClient,
} from "./instagramLocalAuth"

describe("instagramLocalAuth client", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("enforces strict Instagram HTTPS host allowlist", () => {
    expect(
      assertInstagramWebEndpoint("https://www.instagram.com/").hostname
    ).toBe("www.instagram.com")
    expect(() =>
      assertInstagramWebEndpoint("https://api.heyditto.ai/ig")
    ).toThrow(/disallowed host/i)
    expect(() =>
      assertInstagramWebEndpoint("http://www.instagram.com/")
    ).toThrow(/disallowed host/i)
  })

  it("reports unsupported desktop status safely in hosted web browsers", async () => {
    expect(instagramLocalAuthClient.isDesktopSupported()).toBe(false)
    const status = await instagramLocalAuthClient.status()
    expect(status.ok).toBe(true)
    if (status.ok) {
      expect(status.value.supported).toBe(false)
      expect(status.value.storageBackend).toBe("requires_desktop")
    }
    const connect = await instagramLocalAuthClient.connect()
    expect(connect).toEqual({ ok: false, code: "requires_desktop" })
  })

  it("delegates to window.dittoDesktop.instagramLocalAuth when running in Ditto Desktop", async () => {
    const statusMock = vi.fn(async () => ({
      ok: true as const,
      value: {
        connected: true,
        browserAvailable: true,
        storageBackend: "local_chrome_profile" as const,
        pendingAuth: false,
        userPresenceSupported: true,
        account: { username: "studio.ditto", name: "Ditto Studio" },
        connectedAt: "2026-12-09T14:00:00.000Z",
        policy: {
          requireUserPresence: false,
          writeApprovalMode: "always_ask" as const,
        },
      },
    }))
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramLocalAuth: {
        status: statusMock,
        connect: statusMock,
        cancel: vi.fn(async () => ({ ok: true as const, value: false })),
        openSession: vi.fn(async () => ({ ok: true as const, value: true })),
        disconnect: vi.fn(async () => ({
          ok: true as const,
          value: { disconnected: true as const, clearedBrowserSession: true },
        })),
        updatePolicy: statusMock,
      },
    }

    expect(instagramLocalAuthClient.isDesktopSupported()).toBe(true)
    const res = await instagramLocalAuthClient.status()
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value.supported).toBe(true)
      expect(res.value.connected).toBe(true)
      expect(res.value.account?.username).toBe("studio.ditto")
    }
    expect(describeInstagramStorageBackend("local_chrome_profile")).toContain(
      "Chrome profile"
    )
    expect(describeInstagramCapabilities()).toHaveLength(3)
  })
})
