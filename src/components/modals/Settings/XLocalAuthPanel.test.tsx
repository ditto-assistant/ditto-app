import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FLAG_X_LOCAL_AUTH } from "@/api/features"
import { setTestFlags } from "@/test/featureFlags"

vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})

import { XLocalAuthPanel } from "./XLocalAuthPanel"

describe("XLocalAuthPanel", () => {
  beforeEach(() => {
    setTestFlags({ [FLAG_X_LOCAL_AUTH]: false })
  })

  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    vi.restoreAllMocks()
  })

  it("renders nothing when x_local_auth feature flag is OFF (default)", () => {
    render(() => <XLocalAuthPanel clientId="pub-client" />)
    expect(screen.queryByTestId("x-local-auth-panel")).toBeNull()
  })

  it("shows capabilities, connects locally, and supports one-tap disconnect without calling backend fetch", async () => {
    setTestFlags({ [FLAG_X_LOCAL_AUTH]: true })
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    let connected = false
    const desktopBridge = {
      status: vi.fn(async () => ({
        ok: true as const,
        value: {
          connected,
          vaultAvailable: true,
          storageBackend: "macos_keychain" as const,
          pendingAuth: false,
          clientConfigured: true,
          account: connected
            ? { id: "u-1", username: "peyton_test", name: "Peyton Test" }
            : null,
          scopes: connected
            ? ["tweet.read", "tweet.write", "users.read", "offline.access"]
            : [],
          connectedAt: connected ? "2026-12-05T22:00:00Z" : null,
          expiresAtMs: connected ? Date.now() + 3600_000 : null,
          canRefresh: connected,
        },
      })),
      connect: vi.fn(async () => {
        connected = true
        return {
          ok: true as const,
          value: {
            connected: true,
            vaultAvailable: true,
            storageBackend: "macos_keychain" as const,
            pendingAuth: false,
            clientConfigured: true,
            account: {
              id: "u-1",
              username: "peyton_test",
              name: "Peyton Test",
            },
            scopes: [
              "tweet.read",
              "tweet.write",
              "users.read",
              "offline.access",
            ],
            connectedAt: "2026-12-05T22:00:00Z",
            expiresAtMs: Date.now() + 3600_000,
            canRefresh: true,
          },
        }
      }),
      cancel: vi.fn(async () => ({ ok: true as const, value: false })),
      disconnect: vi.fn(async () => {
        connected = false
        return {
          ok: true as const,
          value: { disconnected: true as const, revokedRemotely: true },
        }
      }),
    }

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      xLocalAuth: desktopBridge,
    }

    render(() => <XLocalAuthPanel clientId="pub-client" />)

    // Shows capabilities & device-only guarantee.
    await screen.findByText("Connect X on this device")
    expect(screen.getByText("What this connection can do")).toBeTruthy()
    expect(screen.getByText(/macOS Keychain \(device-only\)/i)).toBeTruthy()

    // Connect flow.
    fireEvent.click(screen.getByText("Connect X on this device"))
    await screen.findByText("@peyton_test")
    expect(desktopBridge.connect).toHaveBeenCalledTimes(1)

    // One-tap disconnect revokes with X and clears locally.
    fireEvent.click(screen.getByText("Disconnect X"))
    await screen.findByText(/Disconnected and revoked your token with X/i)
    await waitFor(() =>
      expect(screen.getByText("Connect X on this device")).toBeTruthy()
    )
    expect(desktopBridge.disconnect).toHaveBeenCalledTimes(1)

    // Zero backend HTTP calls occurred from the UI.
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
