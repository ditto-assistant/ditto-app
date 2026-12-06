import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"

vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})

import { FLAG_PLAID_LOCAL_FIRST } from "@/api/features"
import { PlaidLocalPanel } from "./PlaidLocalPanel"

describe("PlaidLocalPanel", () => {
  beforeEach(() => {
    setTestFlags({})
  })

  afterEach(() => {
    delete window.dittoDesktop
    vi.restoreAllMocks()
  })

  it("renders nothing and calls zero IPC when plaid_local_first flag is OFF", () => {
    const statusSpy = vi.fn()
    window.dittoDesktop = {
      platform: "electron",
      plaidLocal: {
        hasLocalData: vi.fn(async () => ({
          ok: true as const,
          hasLocalData: false,
        })),
        status: statusSpy,
        configureByoCredentials: vi.fn(),
        connect: vi.fn(),
        sync: vi.fn(),
        query: vi.fn(),
        disconnect: vi.fn(),
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    const { queryByTestId } = render(() => <PlaidLocalPanel />)
    expect(queryByTestId("plaid-local-panel")).toBeNull()
    expect(statusSpy).not.toHaveBeenCalled()
  })

  it("shows 'Data stays on this device', preserves cache notice on sync failure, and supports one-tap disconnect", async () => {
    setTestFlags({ [FLAG_PLAID_LOCAL_FIRST]: true })

    let connected = true
    const statusSpy = vi.fn(async () => ({
      ok: true as const,
      value: {
        connected,
        keychainAvailable: true,
        storageBackend: "macos_keychain" as const,
        hasByoCredentials: true,
        serverRelayApproved: false,
        connections: connected
          ? [
              {
                connectionId: "conn-1",
                environment: "sandbox" as const,
                connectedAt: "2026-12-05T19:00:00.000Z",
                hasLabel: true,
              },
            ]
          : [],
        cachedAccountCount: connected ? 2 : 0,
        cachedTransactionCount: connected ? 15 : 0,
        lastSyncedAt: connected ? "2026-12-05T19:00:00.000Z" : null,
        lastSyncAttemptAt: connected ? "2026-12-05T19:00:00.000Z" : null,
        lastSyncErrorCode: null,
        readOnly: true as const,
        dataLocality: "device_only" as const,
      },
    }))

    const syncSpy = vi.fn(async () => ({
      ok: false as const,
      code: "sync_failed" as const,
      cachePreserved: true,
      cachedAccountCount: 2,
      cachedTransactionCount: 15,
      lastSyncedAt: "2026-12-05T19:00:00.000Z",
    }))

    const disconnectSpy = vi.fn(async () => {
      connected = false
      return {
        ok: true as const,
        value: {
          disconnected: true as const,
          revokedRemotely: true,
          localSecretsDeleted: true as const,
          localCacheDeleted: true as const,
        },
      }
    })

    window.dittoDesktop = {
      platform: "electron",
      plaidLocal: {
        hasLocalData: vi.fn(async () => ({
          ok: true as const,
          hasLocalData: connected,
        })),
        status: statusSpy,
        configureByoCredentials: vi.fn(),
        connect: vi.fn(),
        sync: syncSpy,
        query: vi.fn(),
        disconnect: disconnectSpy,
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    const { getByTestId, getByRole, getByText } = render(() => (
      <PlaidLocalPanel />
    ))

    await waitFor(() => {
      expect(getByTestId("plaid-local-panel")).toBeTruthy()
      expect(getByText("Data stays on this device")).toBeTruthy()
      expect(getByText(/macOS Keychain \+ AES-256-GCM/i)).toBeTruthy()
      expect(getByText("Connected environment")).toBeTruthy()
      expect(getByText("sandbox")).toBeTruthy()
    })

    // Sync failure preserves cache and clearly says so.
    fireEvent.click(getByRole("button", { name: /sync now/i }))
    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledTimes(1)
      expect(
        getByText(/Cached data \(2 accounts, 15 transactions\) remains intact/i)
      ).toBeTruthy()
    })

    // One-tap disconnect revokes Plaid item and wipes local data.
    fireEvent.click(getByRole("button", { name: /disconnect bank/i }))
    await waitFor(() => {
      expect(disconnectSpy).toHaveBeenCalledTimes(1)
      expect(
        getByText(/revoked Plaid access, and deleted all local tokens/i)
      ).toBeTruthy()
    })
  })

  it("ignores stale status responses after flag turns off and handles rejected IPC calls", async () => {
    setTestFlags({ [FLAG_PLAID_LOCAL_FIRST]: true })

    let resolveDeferred!: (value: {
      ok: true
      value: {
        connected: boolean
        keychainAvailable: boolean
        storageBackend: "macos_keychain"
        hasByoCredentials: boolean
        serverRelayApproved: boolean
        connections: []
        cachedAccountCount: number
        cachedTransactionCount: number
        lastSyncedAt: null
        lastSyncAttemptAt: null
        lastSyncErrorCode: null
        readOnly: true
        dataLocality: "device_only"
      }
    }) => void
    const deferred = new Promise<Parameters<typeof resolveDeferred>[0]>(
      (res) => {
        resolveDeferred = res
      }
    )

    const onStatusChange = vi.fn()
    const statusSpy = vi.fn(() => deferred)
    window.dittoDesktop = {
      platform: "electron",
      plaidLocal: {
        hasLocalData: vi.fn(async () => ({
          ok: true as const,
          hasLocalData: false,
        })),
        status: statusSpy,
        configureByoCredentials: vi.fn(),
        connect: vi.fn(async () => {
          throw new Error("ipc boom")
        }),
        sync: vi.fn(),
        query: vi.fn(),
        disconnect: vi.fn(),
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    render(() => <PlaidLocalPanel onStatusChange={onStatusChange} />)
    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledTimes(1)
    })

    // Turn flag OFF before the pending status resolves.
    setTestFlags({})
    await waitFor(() => {
      expect(onStatusChange).toHaveBeenCalledWith(null)
    })
    onStatusChange.mockClear()

    resolveDeferred({
      ok: true,
      value: {
        connected: false,
        keychainAvailable: true,
        storageBackend: "macos_keychain",
        hasByoCredentials: false,
        serverRelayApproved: false,
        connections: [],
        cachedAccountCount: 0,
        cachedTransactionCount: 0,
        lastSyncedAt: null,
        lastSyncAttemptAt: null,
        lastSyncErrorCode: null,
        readOnly: true,
        dataLocality: "device_only",
      },
    })
    await Promise.resolve()
    await Promise.resolve()

    // Stale response must NOT notify parent after flag-off.
    expect(onStatusChange).not.toHaveBeenCalled()

    // Rejected status IPC renders error alert cleanly.
    const statusReject = vi.fn(async () => {
      throw new Error("vault read failed")
    })
    window.dittoDesktop.plaidLocal!.status = statusReject
    setTestFlags({ [FLAG_PLAID_LOCAL_FIRST]: true })

    const { findByRole } = render(() => <PlaidLocalPanel />)
    const alert = await findByRole("alert")
    expect(alert.textContent).toContain(
      "Could not complete this local Plaid action"
    )
  })
})
