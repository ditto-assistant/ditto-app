import { afterEach, describe, expect, it, vi } from "vitest"
import {
  assertXWebEndpoint,
  describeXCapabilities,
  formatXAccountLabel,
  xLocalAuthClient,
  xPlaceholderAccountId,
} from "./xLocalAuth"

describe("xLocalAuth shared module (local x.com session)", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it("strictly rejects non-X hosts including Ditto backend URLs", () => {
    expect(() =>
      assertXWebEndpoint("https://api.heyditto.ai/api/v5/x/session")
    ).toThrow(/disallowed host/i)
    expect(() =>
      assertXWebEndpoint("https://assistant.heyditto.ai/api/x")
    ).toThrow(/disallowed host/i)
    expect(() => assertXWebEndpoint("http://x.com/i/api/graphql")).toThrow(
      /disallowed host/i
    )
    expect(assertXWebEndpoint("https://x.com/i/api/graphql").host).toBe("x.com")
    expect(
      assertXWebEndpoint("https://upload.x.com/i/media/upload.json").host
    ).toBe("upload.x.com")
  })

  it("describes approval-gated defaults and autonomous mode accurately", () => {
    const defaultCaps = describeXCapabilities({
      requireUserPresence: false,
      writeApprovalMode: "always_ask",
    })
    expect(
      defaultCaps.some((c) =>
        c.detail.toLowerCase().includes("opens an approval card")
      )
    ).toBe(true)
    expect(
      defaultCaps.some((c) => c.label.toLowerCase().includes("pin-protected"))
    ).toBe(true)

    const autonomousCaps = describeXCapabilities({
      requireUserPresence: false,
      writeApprovalMode: "allow_autonomous",
    })
    expect(
      autonomousCaps.some((c) =>
        c.detail.toLowerCase().includes("autonomous mode is enabled")
      )
    ).toBe(true)
  })

  it("refuses non-desktop web storage and makes zero backend network calls", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    const status = await xLocalAuthClient.status()
    expect(status.ok).toBe(true)
    if (status.ok) {
      expect(status.value.supported).toBe(false)
      expect(status.value.storageBackend).toBe("requires_desktop")
    }

    const connect = await xLocalAuthClient.connect()
    expect(connect).toEqual({ ok: false, code: "requires_desktop" })

    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("normalizes rejected desktop IPC calls into structured failed results", async () => {
    const rejectAll = vi.fn(async () => {
      throw new Error("No handler registered")
    })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      xLocalAuth: {
        status: rejectAll,
        connect: rejectAll,
        cancel: rejectAll,
        disconnect: rejectAll,
        updatePolicy: rejectAll,
      },
    }

    await expect(xLocalAuthClient.status()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    await expect(xLocalAuthClient.connect()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    await expect(xLocalAuthClient.cancel()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    await expect(xLocalAuthClient.disconnect()).resolves.toEqual({
      ok: false,
      code: "failed",
    })
    await expect(
      xLocalAuthClient.updatePolicy({ writeApprovalMode: "allow_autonomous" })
    ).resolves.toEqual({
      ok: false,
      code: "failed",
    })
  })
})

describe("formatXAccountLabel", () => {
  it("formats real handles as @handle and twid placeholders as an account ID", () => {
    const t = ((key: string, vars?: Record<string, unknown>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_, k: string) =>
        String(vars?.[k] ?? "")
      )) as unknown as Parameters<typeof formatXAccountLabel>[1]
    expect(formatXAccountLabel("founder", t)).toBe("@founder")
    expect(formatXAccountLabel("@founder", t)).toBe("@founder")
    expect(formatXAccountLabel("id:123456789", t)).toBe(
      "X account ID 123456789"
    )
    expect(xPlaceholderAccountId("id:42")).toBe("42")
    expect(xPlaceholderAccountId("founder")).toBeNull()
  })
})
