import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import SecurityKeysTabContent from "./SecurityKeysTabContent"
import type {
  DesktopSecurityKeyBridgeStatus,
  DittoDesktopSecurityKeyBridgeAPI,
} from "@/types/desktop"
import type { UserPasskey } from "@/api/passkeys"

const mockListPasskeys = vi.fn()
const mockRegisterNewPasskey = vi.fn()
const mockRenamePasskey = vi.fn()
const mockDeletePasskey = vi.fn()
const mockGetServerStatus = vi.fn()

const MOCK_USER = { uid: "user-1", email: "user@example.com" }

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => MOCK_USER,
  }),
}))

const mockIsBundledDesktopPasskeyUnsupported = vi.fn(() => false)

vi.mock("@/api/passkeys", () => ({
  listPasskeys: (...args: unknown[]) => mockListPasskeys(...args),
  registerNewPasskey: (...args: unknown[]) => mockRegisterNewPasskey(...args),
  renamePasskey: (...args: unknown[]) => mockRenamePasskey(...args),
  deletePasskey: (...args: unknown[]) => mockDeletePasskey(...args),
  removePasskeyWithStepUp: (...args: unknown[]) => mockDeletePasskey(...args),
  isBundledDesktopPasskeyUnsupported: () =>
    mockIsBundledDesktopPasskeyUnsupported(),
  formatPasskeyError: (err: unknown) => ({
    message: err instanceof Error ? err.message : "Error",
    isUnexpected: true,
  }),
  getDesktopSecurityKeyServerStatus: (...args: unknown[]) =>
    mockGetServerStatus(...args),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => false,
}))

vi.mock("@/lib/webauthn", () => ({
  isWebAuthnSupported: () => true,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

function makeDesktopStatus(
  patch: Partial<DesktopSecurityKeyBridgeStatus> = {}
): DesktopSecurityKeyBridgeStatus {
  return {
    enabled: true,
    supported: true,
    platform: "darwin",
    state: "connected",
    connected: true,
    helperAvailable: true,
    pendingRequest: null,
    ...patch,
  }
}

function makeDesktopBridge(
  initial: DesktopSecurityKeyBridgeStatus
): DittoDesktopSecurityKeyBridgeAPI {
  let current = initial
  let listener: ((status: DesktopSecurityKeyBridgeStatus) => void) | null = null
  return {
    status: vi.fn(async () => ({ ok: true as const, value: current })),
    setEnabled: vi.fn(async (enabled: boolean) => {
      current = {
        ...current,
        enabled,
        state: enabled ? "connected" : "off",
        connected: enabled,
      }
      listener?.(current)
      return { ok: true as const, value: current }
    }),
    link: vi.fn(async () => ({ ok: true as const, value: current })),
    unlink: vi.fn(async () => ({ ok: true as const, value: current })),
    approveRequest: vi.fn(async () => ({ ok: true as const, value: current })),
    denyRequest: vi.fn(async () => ({ ok: true as const, value: current })),
    onStatus: vi.fn((cb) => {
      listener = cb
      return () => {
        listener = null
      }
    }),
  }
}

function renderWithQueryClient() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <SecurityKeysTabContent />
    </QueryClientProvider>
  ))
}

describe("SecurityKeysTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsBundledDesktopPasskeyUnsupported.mockReturnValue(false)
    delete window.dittoDesktop
    mockListPasskeys.mockResolvedValue({ ok: { passkeys: [] } })
    mockGetServerStatus.mockResolvedValue({
      ok: { connected: false, supported: false },
    })
  })

  it("renders Security key and Passkeys empty state matching expected copy", async () => {
    const bridge = makeDesktopBridge(makeDesktopStatus())
    window.dittoDesktop = {
      platform: "electron",
      securityKeyBridge: bridge,
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    const { getByText, getByTestId, getByRole } = renderWithQueryClient()

    expect(getByText("Use hardware security keys")).toBeTruthy()
    expect(
      getByText(
        "Allow Ditto to use a security key (such as a YubiKey) connected to your computer. You'll be asked to approve each use."
      )
    ).toBeTruthy()
    expect(
      getByText(
        "No passkeys yet. Add one to approve purchases from this computer."
      )
    ).toBeTruthy()
    expect(getByTestId("add-passkey-btn")).toBeTruthy()

    await waitFor(() => {
      expect(
        getByTestId("hardware-security-keys-status").textContent
      ).toContain("Connected")
    })

    const toggle = getByRole("switch", { name: "Use hardware security keys" })
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(bridge.setEnabled).toHaveBeenCalledWith(false)
    })
  })

  it("shows Linux unsupported state with toggle disabled", async () => {
    const bridge = makeDesktopBridge(
      makeDesktopStatus({
        supported: false,
        enabled: false,
        platform: "linux",
        state: "unsupported",
        connected: false,
      })
    )
    window.dittoDesktop = {
      platform: "electron",
      securityKeyBridge: bridge,
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    const { getByTestId, getByRole } = renderWithQueryClient()
    await waitFor(() => {
      expect(
        getByTestId("hardware-security-keys-status").textContent
      ).toContain("Linux is not supported yet")
    })
    const toggle = getByRole("switch", {
      name: "Use hardware security keys",
    }) as HTMLButtonElement
    expect(toggle.disabled).toBe(true)
  })

  it("registers, lists, and deletes passkeys", async () => {
    const passkey: UserPasskey = {
      id: "pk-1",
      name: "Mac passkey",
      transports: ["internal"],
      backupEligible: true,
      backupState: true,
      createdAt: "2026-11-29T12:00:00Z",
    }
    mockListPasskeys.mockResolvedValue({ ok: { passkeys: [passkey] } })
    mockDeletePasskey.mockResolvedValue({ ok: { deleted: true } })
    mockRegisterNewPasskey.mockResolvedValue({ ok: passkey })

    const { getByText, getByTestId, getByLabelText } = renderWithQueryClient()
    await waitFor(() => {
      expect(getByText("Mac passkey")).toBeTruthy()
    })

    fireEvent.click(getByTestId("add-passkey-btn"))
    await waitFor(() => {
      expect(mockRegisterNewPasskey).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(getByLabelText("Remove Mac passkey"))
    await waitFor(() => {
      expect(mockDeletePasskey).toHaveBeenCalledWith("pk-1")
    })
  })

  it("opens an isolated in-app passkey window on supported desktops", async () => {
    mockIsBundledDesktopPasskeyUnsupported.mockReturnValue(true)
    const openExternal = vi.fn(
      async (): Promise<{ ok: true } | { ok: false; error: string }> => ({
        ok: true,
      })
    )
    const openPasskeySettings = vi.fn(async () => true)
    window.dittoDesktop = {
      openPasskeySettings,
      platform: "electron",
      releaseChannel: "production",
      securityKeyBridge: makeDesktopBridge(makeDesktopStatus()),
      clearAuthSession: vi.fn(),
      openExternal,
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    const { getByTestId } = renderWithQueryClient()
    fireEvent.click(getByTestId("add-passkey-btn"))
    await waitFor(() => expect(openPasskeySettings).toHaveBeenCalledOnce())
    expect(openExternal).not.toHaveBeenCalled()
    expect(mockRegisterNewPasskey).not.toHaveBeenCalled()
  })
  it("starts registration in the browser and refreshes on Desktop focus", async () => {
    mockIsBundledDesktopPasskeyUnsupported.mockReturnValue(true)
    const openExternal = vi.fn(
      async (): Promise<{ ok: true } | { ok: false; error: string }> => ({
        ok: true,
      })
    )
    window.dittoDesktop = {
      platform: "electron",
      releaseChannel: "production",
      securityKeyBridge: makeDesktopBridge(makeDesktopStatus()),
      clearAuthSession: vi.fn(),
      openExternal,
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    mockListPasskeys.mockResolvedValueOnce({
      ok: {
        passkeys: [
          {
            id: "existing",
            name: "Existing key",
            transports: ["internal"],
            createdAt: "2026-11-29T12:00:00Z",
          },
        ],
      },
    })
    const { getByTestId, getByText } = renderWithQueryClient()
    await waitFor(() => expect(getByText("Existing key")).toBeTruthy())
    expect(getByText("Add passkey in browser")).toBeTruthy()
    fireEvent.click(getByTestId("add-passkey-btn"))
    await waitFor(() => {
      expect(openExternal).toHaveBeenCalledWith(
        expect.stringMatching(/\/settings\/security-keys$/)
      )
    })
    expect(mockRegisterNewPasskey).not.toHaveBeenCalled()
    mockListPasskeys.mockResolvedValue({
      ok: {
        passkeys: [
          {
            id: "new",
            name: "New browser key",
            transports: ["internal"],
            createdAt: "2026-11-29T12:00:00Z",
          },
        ],
      },
    })
    await waitFor(() => expect(mockListPasskeys).toHaveBeenCalled())
    window.dispatchEvent(new Event("focus"))
    await waitFor(() =>
      expect(mockListPasskeys.mock.calls.length).toBeGreaterThan(1)
    )
    await waitFor(() => expect(getByText("New browser key")).toBeTruthy())

    const { toast } = await import("@/lib/toast")
    openExternal.mockResolvedValueOnce({
      ok: false as const,
      error: "blocked",
    })
    fireEvent.click(getByTestId("add-passkey-btn"))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Could not open heyditto.ai in your browser."
      )
    })

    openExternal.mockRejectedValueOnce(new Error("ipc failed"))
    fireEvent.click(getByTestId("add-passkey-btn"))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledTimes(2)
    })
  })
})
