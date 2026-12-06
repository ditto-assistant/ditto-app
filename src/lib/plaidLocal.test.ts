import { afterEach, describe, expect, it, vi } from "vitest"
import {
  PLAID_LOCAL_AGENT_TOOL_DEFINITION,
  plaidLocalClient,
} from "./plaidLocal"

describe("plaidLocalClient", () => {
  afterEach(() => {
    delete window.dittoDesktop
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it("does nothing when plaid_local_first flag is OFF", async () => {
    const hasLocalDataSpy = vi.fn(async () => ({
      ok: true as const,
      hasLocalData: false,
    }))
    const statusSpy = vi.fn()
    const configureByoSpy = vi.fn()
    const connectSpy = vi.fn()
    const syncSpy = vi.fn()
    const querySpy = vi.fn()
    const disconnectSpy = vi.fn(async () => ({
      ok: true as const,
      value: {
        disconnected: true as const,
        revokedRemotely: false,
        localSecretsDeleted: true as const,
        localCacheDeleted: true as const,
      },
    }))
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    window.dittoDesktop = {
      platform: "electron",
      plaidLocal: {
        hasLocalData: hasLocalDataSpy,
        status: statusSpy,
        configureByoCredentials: configureByoSpy,
        connect: connectSpy,
        sync: syncSpy,
        query: querySpy,
        disconnect: disconnectSpy,
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    expect(await plaidLocalClient.status({ flagEnabled: false })).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    expect(await plaidLocalClient.connect({ flagEnabled: false })).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    expect(await plaidLocalClient.sync({ flagEnabled: false })).toMatchObject({
      ok: false,
      code: "flag_disabled",
      cachePreserved: true,
    })
    expect(
      await plaidLocalClient.queryAccountsAndRecentTransactions({
        flagEnabled: false,
      })
    ).toEqual({ ok: false, code: "flag_disabled" })
    expect(
      await plaidLocalClient.configureByoCredentials({
        flagEnabled: false,
        clientId: "cid",
        secret: "sec",
      })
    ).toEqual({ ok: false, code: "flag_disabled" })

    expect(statusSpy).not.toHaveBeenCalled()
    expect(configureByoSpy).not.toHaveBeenCalled()
    expect(connectSpy).not.toHaveBeenCalled()
    expect(syncSpy).not.toHaveBeenCalled()
    expect(querySpy).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()

    // Teardown remains callable even when the feature flag is OFF.
    expect(await plaidLocalClient.disconnect()).toMatchObject({
      ok: true,
      value: { disconnected: true },
    })
    expect(disconnectSpy).toHaveBeenCalledTimes(1)
  })

  it("fails closed on web browsers with zero storage or cloud fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    expect(await plaidLocalClient.status({ flagEnabled: true })).toEqual({
      ok: false,
      code: "unsupported_web",
    })
    expect(await plaidLocalClient.connect({ flagEnabled: true })).toEqual({
      ok: false,
      code: "unsupported_web",
    })
    expect(await plaidLocalClient.sync({ flagEnabled: true })).toMatchObject({
      ok: false,
      code: "unsupported_web",
      cachePreserved: true,
    })
    expect(
      await plaidLocalClient.queryAccountsAndRecentTransactions({
        flagEnabled: true,
      })
    ).toEqual({ ok: false, code: "unsupported_web" })
    expect(await plaidLocalClient.disconnect()).toEqual({
      ok: false,
      code: "unsupported_web",
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    expect(PLAID_LOCAL_AGENT_TOOL_DEFINITION.readOnly).toBe(true)
    expect(PLAID_LOCAL_AGENT_TOOL_DEFINITION.zdrRequired).toBe(true)
  })
})
