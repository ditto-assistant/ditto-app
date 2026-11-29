import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import { DittoBackendError } from "@/types/errors"

const { fetchDittoAPIOrThrowMock, mockUser } = vi.hoisted(() => ({
  fetchDittoAPIOrThrowMock: vi.fn(),
  mockUser: {
    current: { uid: "owner-1" } as User | null,
  },
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    fetchDittoAPIOrThrowMock(...args),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mockUser.current }),
}))

import { DesktopChatSync, LocalChatCloudSync } from "./chat-sync"

function installMockSyncBridge(overrides: Record<string, unknown> = {}) {
  const bridge = {
    chatSyncStatus: vi.fn().mockResolvedValue([]),
    chatSyncPrepare: vi.fn().mockResolvedValue(null),
    chatSyncSelect: vi.fn().mockResolvedValue([]),
    chatSyncRegistered: vi.fn().mockResolvedValue(undefined),
    chatSyncAck: vi.fn().mockResolvedValue(undefined),
    chatSyncPaused: vi.fn().mockResolvedValue(undefined),
    chatSyncFailed: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
    channels: bridge,
  }
  return bridge
}

describe("DesktopChatSync and LocalChatCloudSync", () => {
  beforeEach(() => {
    mockUser.current = { uid: "owner-1" } as User
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("does not report a failure or stall for 60s when toggling sync aborts an in-flight request", async () => {
    let prepareCalls = 0
    let abortObserved = false
    const registerStarted = Promise.withResolvers<void>()
    fetchDittoAPIOrThrowMock.mockImplementation(
      (_path: string, _schema: unknown, opts?: { signal?: AbortSignal }) => {
        if (prepareCalls === 1) {
          registerStarted.resolve()
          return new Promise((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => {
              abortObserved = true
              const err = new Error("Aborted")
              err.name = "AbortError"
              reject(err)
            })
          })
        }
        return Promise.resolve({
          sourceId: "11111111-1111-4111-8111-111111111111",
          cursor: "",
        })
      }
    )

    const bridge = installMockSyncBridge({
      chatSyncPrepare: vi.fn().mockImplementation(async () => {
        prepareCalls += 1
        if (prepareCalls <= 2) {
          return {
            kind: "register",
            key: "k-1",
            provider: "discord",
            registration: {
              accountId: "acct-1",
              deviceId: "dev-1",
              displayName: "Me",
              consentVersion: "2026-10-desktop-chat-v1",
            },
          }
        }
        return null
      }),
      chatSyncSelect: vi.fn().mockResolvedValue([
        {
          key: "k-1",
          provider: "discord",
          accountId: "acct-1",
          chats: [{ id: "chan-1", enabled: true, complete: false }],
          error: "",
          lastSynced: "",
          queued: false,
        },
      ]),
    })

    const { getByText } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <LocalChatCloudSync
          selection={{
            service: "discord",
            conversation: {
              id: "chan-1",
              accountId: "acct-1",
              title: "general",
              kind: "channel",
            },
          }}
          accountId="acct-1"
        />
      </>
    ))

    await registerStarted.promise
    await fireEvent.click(getByText("Sync this chat to Ditto Cloud"))
    await fireEvent.click(getByText("Enable cloud sync for this chat"))

    await waitFor(() => {
      expect(abortObserved).toBe(true)
      expect(bridge.chatSyncRegistered).toHaveBeenCalledTimes(1)
    })
    expect(bridge.chatSyncFailed).not.toHaveBeenCalled()
  })

  it("passes actionable backend error detail (status, code, reason) to chatSyncFailed on 503", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    fetchDittoAPIOrThrowMock.mockRejectedValueOnce(
      new DittoBackendError({
        status: 503,
        code: "desktop_chat_unavailable",
        message: "Desktop chat sync is not available.",
      })
    )

    const bridge = installMockSyncBridge({
      chatSyncPrepare: vi
        .fn()
        .mockResolvedValueOnce({
          kind: "register",
          key: "k-503",
          provider: "discord",
          registration: {
            accountId: "acct-1",
            deviceId: "dev-1",
            displayName: "Me",
            consentVersion: "2026-10-desktop-chat-v1",
          },
        })
        .mockResolvedValue(null),
    })

    render(() => <DesktopChatSync user={() => mockUser.current} />)

    await waitFor(() => {
      expect(bridge.chatSyncFailed).toHaveBeenCalledWith("owner-1", "k-503", {
        status: 503,
        code: "desktop_chat_unavailable",
        reason:
          "Desktop cloud sync is not enabled on this Ditto server yet. Your local chats are safe.",
      })
    })
    warnSpy.mockRestore()
  })

  it("keeps the polling loop alive when chatSyncStatus rejects transiently", async () => {
    vi.useFakeTimers()
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    let statusCalls = 0
    const bridge = installMockSyncBridge({
      chatSyncStatus: vi.fn().mockImplementation(async () => {
        statusCalls += 1
        if (statusCalls <= 2) throw new Error("IPC busy")
        return []
      }),
      chatSyncPrepare: vi.fn().mockResolvedValue(null),
    })

    render(() => <DesktopChatSync user={() => mockUser.current} />)
    await vi.advanceTimersByTimeAsync(10)
    expect(bridge.chatSyncPrepare).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(15_000)
    expect(bridge.chatSyncPrepare).toHaveBeenCalledTimes(2)
    warnSpy.mockRestore()
  })

  it("shows an update hint gracefully when running inside an older Electron shell without chatSyncSelect", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      channels: {},
    }

    const { getByText, getByRole } = render(() => (
      <LocalChatCloudSync
        selection={{
          service: "discord",
          conversation: {
            id: "chan-1",
            title: "general",
            kind: "channel",
          },
        }}
      />
    ))

    await fireEvent.click(getByText("Sync this chat to Ditto Cloud"))
    await fireEvent.click(getByText("Enable cloud sync for this chat"))

    await waitFor(() => {
      expect(getByRole("alert").textContent).toMatch(/Update Ditto Desktop/i)
    })
  })

  it("clears a stale prepare error and Retry button after a subsequent empty prepare succeeds", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const prepare = vi
      .fn()
      .mockRejectedValueOnce(new Error("Local SQLite busy"))
      .mockResolvedValue(null)
    installMockSyncBridge({
      chatSyncPrepare: prepare,
      chatSyncStatus: vi.fn().mockResolvedValue([
        {
          key: "k-1",
          provider: "discord",
          accountId: "acct-1",
          chats: [{ id: "chan-1", enabled: true, complete: false }],
          error: "",
          lastSynced: "",
          queued: false,
        },
      ]),
    })

    const { getByText, queryByText } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <LocalChatCloudSync
          selection={{
            service: "discord",
            conversation: {
              id: "chan-1",
              accountId: "acct-1",
              title: "general",
              kind: "channel",
            },
          }}
          accountId="acct-1"
        />
      </>
    ))

    await waitFor(() => {
      expect(getByText("Local SQLite busy")).toBeTruthy()
      expect(getByText("Retry")).toBeTruthy()
    })

    await fireEvent.click(getByText("Retry"))

    await waitFor(() => {
      expect(prepare).toHaveBeenCalledTimes(2)
      expect(queryByText("Local SQLite busy")).toBeNull()
      expect(queryByText("Retry")).toBeNull()
    })
    warnSpy.mockRestore()
  })

  it("preserves actionable plain Error messages when forwarding failure details to chatSyncFailed", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    fetchDittoAPIOrThrowMock.mockResolvedValueOnce({
      sourceId: "11111111-1111-4111-8111-111111111111",
      cursor: "server-cursor",
    })
    const bridge = installMockSyncBridge({
      chatSyncPrepare: vi
        .fn()
        .mockResolvedValueOnce({
          kind: "register",
          key: "k-plain",
          provider: "discord",
          registration: {
            accountId: "acct-1",
            deviceId: "dev-1",
            displayName: "Me",
            consentVersion: "2026-10-desktop-chat-v1",
          },
        })
        .mockResolvedValue(null),
      chatSyncRegistered: vi
        .fn()
        .mockRejectedValueOnce(
          new Error(
            "Cloud sync checkpoint differs from this Mac. Pause sync and reconnect."
          )
        ),
    })

    render(() => <DesktopChatSync user={() => mockUser.current} />)

    await waitFor(() => {
      expect(bridge.chatSyncFailed).toHaveBeenCalledWith("owner-1", "k-plain", {
        reason:
          "Cloud sync checkpoint differs from this Mac. Pause sync and reconnect.",
      })
    })
    warnSpy.mockRestore()
  })
})
