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
        status: statusSpy,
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
        status: statusSpy,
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
})
