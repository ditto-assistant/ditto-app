import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FLAG_X_LOCAL_AUTH } from "@/api/features"
import { setTestFlags } from "@/test/featureFlags"

vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})

import { XLocalAuthPanel } from "./XLocalAuthPanel"
import {
  clearXLocalChatAccounts,
  publishXLocalChatAccounts,
  xLocalChatAccounts,
} from "@/desktop/xLocalChatAccounts"

describe("XLocalAuthPanel", () => {
  beforeEach(() => {
    setTestFlags({ [FLAG_X_LOCAL_AUTH]: false })
  })

  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    vi.restoreAllMocks()
  })

  it("renders nothing when x_local_auth feature flag is OFF (default)", () => {
    render(() => <XLocalAuthPanel />)
    expect(screen.queryByTestId("x-local-auth-panel")).toBeNull()
  })

  it("connects locally, toggles autonomous mode and optional Touch ID, and disconnects without calling backend fetch", async () => {
    setTestFlags({ [FLAG_X_LOCAL_AUTH]: true })
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    let connected = false
    let policy: {
      requireUserPresence: boolean
      writeApprovalMode: "always_ask" | "allow_autonomous"
    } = {
      requireUserPresence: false,
      writeApprovalMode: "always_ask",
    }

    const buildStatus = () => ({
      connected,
      vaultAvailable: true,
      storageBackend: "macos_keychain" as const,
      pendingAuth: false,
      userPresenceSupported: true,
      account: connected
        ? { id: "9001", username: "peyton_test", name: "Peyton Test" }
        : null,
      connectedAt: connected ? "2026-12-08T04:00:00Z" : null,
      policy: { ...policy },
    })

    const desktopBridge = {
      status: vi.fn(async () => ({ ok: true as const, value: buildStatus() })),
      connect: vi.fn(async () => {
        connected = true
        return { ok: true as const, value: buildStatus() }
      }),
      cancel: vi.fn(async () => ({ ok: true as const, value: false })),
      disconnect: vi.fn(async () => {
        connected = false
        return {
          ok: true as const,
          value: { disconnected: true as const, revokedRemotely: true },
        }
      }),
      updatePolicy: vi.fn(
        async (patch: {
          requireUserPresence?: boolean
          writeApprovalMode?: "always_ask" | "allow_autonomous"
        }) => {
          policy = {
            requireUserPresence:
              patch.requireUserPresence ?? policy.requireUserPresence,
            writeApprovalMode:
              patch.writeApprovalMode ?? policy.writeApprovalMode,
          }
          return { ok: true as const, value: buildStatus() }
        }
      ),
    }

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      xLocalAuth: desktopBridge,
    }

    render(() => <XLocalAuthPanel />)

    await screen.findByText("Connect X on this computer")
    expect(screen.getByText(/macOS Keychain \(device-only\)/i)).toBeTruthy()

    // Connect locally.
    fireEvent.click(screen.getByText("Connect X on this computer"))
    await screen.findByText("@peyton_test")
    expect(desktopBridge.connect).toHaveBeenCalledTimes(1)

    // Toggle autonomous mode ON.
    const autonomousToggle = screen.getByRole("switch", {
      name: /allow autonomous x actions/i,
    })
    fireEvent.click(autonomousToggle)
    await waitFor(() =>
      expect(desktopBridge.updatePolicy).toHaveBeenCalledWith({
        accountId: "9001",
        writeApprovalMode: "allow_autonomous",
      })
    )

    // Toggle optional Touch ID ON (wait for first policy save to re-enable switch).
    const touchIdToggle = screen.getByRole("switch", {
      name: /require touch id before posting/i,
    })
    await waitFor(() =>
      expect((touchIdToggle as HTMLButtonElement).disabled).toBe(false)
    )
    fireEvent.click(touchIdToggle)
    await waitFor(() =>
      expect(desktopBridge.updatePolicy).toHaveBeenCalledWith({
        accountId: "9001",
        requireUserPresence: true,
      })
    )

    // One-tap disconnect revokes session on x.com and clears locally.
    await waitFor(() =>
      expect(
        (screen.getByText("Disconnect X") as HTMLButtonElement).disabled
      ).toBe(false)
    )
    fireEvent.click(screen.getByText("Disconnect X"))
    await screen.findByText(/Disconnected and signed out your session on X/i)
    await waitFor(() =>
      expect(screen.getByText("Connect X on this computer")).toBeTruthy()
    )
    expect(desktopBridge.disconnect).toHaveBeenCalledTimes(1)

    // Zero backend HTTP calls occurred from the UI.
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("stops offering the X account to chat once disconnect succeeds, even if the next status read fails", async () => {
    setTestFlags({ [FLAG_X_LOCAL_AUTH]: true })
    let connected = true
    const status = () => ({
      connected,
      vaultAvailable: true,
      storageBackend: "macos_keychain" as const,
      pendingAuth: false,
      userPresenceSupported: true,
      account: connected
        ? { id: "9001", username: "peyton_test", name: "Peyton Test" }
        : null,
      connectedAt: connected ? "2026-12-08T04:00:00Z" : null,
      policy: { requireUserPresence: false, writeApprovalMode: "always_ask" },
    })
    const desktopBridge = {
      status: vi.fn(async () => ({ ok: true as const, value: status() })),
      connect: vi.fn(),
      cancel: vi.fn(),
      disconnect: vi.fn(async () => {
        connected = false
        // The read after disconnect fails.
        desktopBridge.status.mockImplementation(
          async () => ({ ok: false, code: "failed" }) as never
        )
        return {
          ok: true as const,
          value: { disconnected: true as const, revokedRemotely: true },
        }
      }),
      updatePolicy: vi.fn(),
    }
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      xLocalAuth: desktopBridge,
    }
    publishXLocalChatAccounts("uid-1", [
      { app: "x", id: "9001", username: "peyton_test" },
    ])
    try {
      render(() => <XLocalAuthPanel />)
      fireEvent.click(await screen.findByText("Disconnect X"))
      await screen.findByText(/Disconnected and signed out your session on X/i)
      await waitFor(() => expect(desktopBridge.status).toHaveBeenCalledTimes(2))
      expect(xLocalChatAccounts("uid-1")).toEqual([])
    } finally {
      clearXLocalChatAccounts()
    }
  })

  it("adds a second X login and switches back without signing in again", async () => {
    setTestFlags({ [FLAG_X_LOCAL_AUTH]: true })
    const policy = {
      writeApprovalMode: "always_ask",
      requireUserPresence: false,
    }
    const first = { id: "111", username: "first", name: "First", policy }
    const second = { id: "222", username: "second", name: "Second", policy }
    const result = (accounts: (typeof first)[]) => ({
      ok: true,
      value: {
        connected: true,
        account: accounts[0],
        accounts,
        policy,
        vaultAvailable: true,
        storageBackend: "macos_keychain",
      },
    })
    const selectAccount = vi
      .fn(async () => result([first, second]))
      .mockRejectedValueOnce(new Error("IPC failed"))
    const connect = vi.fn(async () => result([second, first]))
    Object.assign(window, {
      dittoDesktop: {
        xLocalAuth: {
          status: async () => result([first]),
          connect,
          selectAccount,
        },
      },
    })
    render(() => <XLocalAuthPanel />)
    fireEvent.click(await screen.findByText("Add X account"))
    const picker = await screen.findByRole("combobox")
    expect((picker as HTMLSelectElement).value).toBe("222")
    fireEvent.change(picker, { target: { value: "111" } })
    await waitFor(() => expect(selectAccount).toHaveBeenCalledWith("111"))
    await waitFor(() =>
      expect((picker as HTMLSelectElement).disabled).toBe(false)
    )
    expect((picker as HTMLSelectElement).value).toBe("222")
    fireEvent.change(picker, { target: { value: "111" } })
    await screen.findByText("First")
    expect(connect).toHaveBeenCalledTimes(1)
  })
})
