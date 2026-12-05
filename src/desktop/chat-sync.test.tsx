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

import {
  AccountCloudSyncControl,
  DesktopChatSync,
  DiscordAccountCloudSyncControl,
  DiscordChatSyncHeaderButton,
  LocalChannelDataFlowContract,
  LocalChannelPrivacyModes,
  LocalChatCloudSync,
} from "./chat-sync"

function installMockSyncBridge(overrides: Record<string, unknown> = {}) {
  const bridge = {
    chatSyncStatus: vi.fn().mockResolvedValue([]),
    chatSyncPrepare: vi.fn().mockResolvedValue(null),
    chatSyncSelect: vi.fn().mockResolvedValue([]),
    chatSyncAccount: vi.fn().mockResolvedValue([]),
    chatSyncTouch: vi.fn().mockResolvedValue(undefined),
    chatSyncCatalogAck: vi.fn().mockResolvedValue(undefined),
    chatSyncRegistered: vi.fn().mockResolvedValue(undefined),
    chatSyncAck: vi.fn().mockResolvedValue(undefined),
    chatSyncPaused: vi.fn().mockResolvedValue(undefined),
    chatSyncFailed: vi.fn().mockResolvedValue(undefined),
    onChannelEvent: vi.fn().mockReturnValue(() => {}),
    ...overrides,
  }
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
    channels: bridge,
  }
  return bridge
}

describe("DesktopChatSync, account controls, and LocalChatCloudSync", () => {
  beforeEach(() => {
    mockUser.current = { uid: "owner-1" } as User
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("uploads catalog work and calls chatSyncCatalogAck", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValueOnce({
      sourceId: "11111111-1111-4111-8111-111111111111",
      syncedThreads: 2,
    })

    const bridge = installMockSyncBridge({
      chatSyncPrepare: vi
        .fn()
        .mockResolvedValueOnce({
          kind: "catalog",
          key: "k-cat",
          provider: "discord",
          sourceId: "11111111-1111-4111-8111-111111111111",
          catalogDigest: "digest-1",
          batch: {
            accountDisplayName: "Peyton",
            accountHandle: "peyton",
            conversations: [
              {
                threadId: "ch-1",
                threadName: "general",
                threadKind: "channel",
              },
            ],
          },
        })
        .mockResolvedValue(null),
    })

    render(() => <DesktopChatSync user={() => mockUser.current} />)

    await waitFor(() => {
      expect(bridge.chatSyncCatalogAck).toHaveBeenCalledWith(
        "owner-1",
        "k-cat",
        "digest-1"
      )
    })
    expect(fetchDittoAPIOrThrowMock).toHaveBeenCalledWith(
      "/api/v5/users/owner-1/desktop-chats/discord/sources/11111111-1111-4111-8111-111111111111/catalog",
      expect.anything(),
      expect.objectContaining({ method: "POST" })
    )
  })

  it("toggles whole-account Discord cloud sync and per-chat exclusion cleanly", async () => {
    const bridge = installMockSyncBridge({
      chatSyncStatus: vi.fn().mockResolvedValue([
        {
          key: "k-1",
          provider: "discord",
          accountId: "acct-1",
          syncMode: "account",
          accountEnabled: true,
          excludedChatIds: [],
          catalogCount: 42,
          chats: [],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
      chatSyncAccount: vi.fn().mockResolvedValue([
        {
          key: "k-1",
          provider: "discord",
          accountId: "acct-1",
          syncMode: "account",
          accountEnabled: false,
          excludedChatIds: [],
          catalogCount: 42,
          chats: [],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
      chatSyncSelect: vi.fn().mockResolvedValue([
        {
          key: "k-1",
          provider: "discord",
          accountId: "acct-1",
          syncMode: "account",
          accountEnabled: true,
          excludedChatIds: ["chan-1"],
          catalogCount: 42,
          chats: [],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
    })

    const { getByText } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <DiscordAccountCloudSyncControl accountId="acct-1" accountLabel="@me" />
        <DiscordChatSyncHeaderButton
          conversationId="chan-1"
          accountId="acct-1"
        />
      </>
    ))

    await waitFor(() => {
      expect(getByText(/42 chats indexed/)).toBeTruthy()
      expect(getByText("Cloud sync: On")).toBeTruthy()
      expect(getByText("Cloud sync")).toBeTruthy()
    })

    // Exclude one chat from header button.
    await fireEvent.click(getByText("Cloud sync"))
    await waitFor(() => {
      expect(bridge.chatSyncSelect).toHaveBeenCalledWith(
        "owner-1",
        "discord",
        "chan-1",
        false,
        "acct-1"
      )
      expect(getByText("Sync off")).toBeTruthy()
    })

    // Pause whole account from account control.
    await fireEvent.click(getByText("Cloud sync: On"))
    await waitFor(() => {
      expect(bridge.chatSyncAccount).toHaveBeenCalledWith(
        "owner-1",
        "discord",
        "acct-1",
        false
      )
      expect(getByText("Cloud sync: Paused")).toBeTruthy()
    })
  })

  it("hides top banner for healthy Discord chats and only surfaces actionable errors", async () => {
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
          syncMode: "account",
          accountEnabled: true,
          excludedChatIds: [],
          chats: [],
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
    expect(queryByText("Pause cloud sync")).toBeNull()

    await fireEvent.click(getByText("Retry"))

    await waitFor(() => {
      expect(prepare).toHaveBeenCalledTimes(2)
      expect(queryByText("Local SQLite busy")).toBeNull()
      expect(queryByText("Retry")).toBeNull()
    })
    warnSpy.mockRestore()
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

    await vi.advanceTimersByTimeAsync(30_000)
    expect(bridge.chatSyncPrepare).toHaveBeenCalledTimes(2)
    warnSpy.mockRestore()
  })

  it("uses account-level cloud sync for Google Messages, hides per-chat banner, and shows update hint when bridge is older", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      channels: {
        chatSyncStatus: vi.fn().mockResolvedValue([]),
        chatSyncPrepare: vi.fn().mockResolvedValue(null),
        chatSyncSelect: vi.fn().mockResolvedValue([]),
        chatSyncRegistered: vi.fn().mockResolvedValue(undefined),
        chatSyncAck: vi.fn().mockResolvedValue(undefined),
        chatSyncPaused: vi.fn().mockResolvedValue(undefined),
        chatSyncFailed: vi.fn().mockResolvedValue(undefined),
      },
    }

    const { getByText, queryByText, getByRole } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <LocalChatCloudSync
          selection={{
            service: "googlemessages",
            conversation: {
              id: "chan-1",
              title: "SMS thread",
              kind: "direct",
            },
          }}
        />
        <AccountCloudSyncControl
          provider="googlemessages"
          accountId="gm-acct-1"
          accountLabel="user@example.com"
        />
      </>
    ))

    expect(queryByText("Sync this chat to Ditto Cloud")).toBeNull()
    await waitFor(() => {
      expect(getByText("Enable cloud sync")).toBeTruthy()
    })
    await fireEvent.click(getByText("Enable cloud sync"))

    await waitFor(() => {
      expect(getByRole("alert").textContent).toMatch(/Update Ditto Desktop/i)
    })
  })

  it("shows explicit account-scope disclosure when cloud sync is not yet enabled and ignores unopened guild message events", async () => {
    let channelListener: ((event: unknown) => void) | undefined
    const bridge = installMockSyncBridge({
      chatSyncStatus: vi.fn().mockResolvedValue([
        {
          key: "k-off",
          provider: "discord",
          accountId: "acct-new",
          syncMode: "account",
          accountEnabled: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [],
          error: "",
          lastSynced: "",
          queued: false,
        },
      ]),
      onChannelEvent: vi.fn().mockImplementation((cb) => {
        channelListener = cb
        return () => {}
      }),
    })

    const { getByText } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <DiscordAccountCloudSyncControl
          accountId="acct-new"
          accountLabel="@new"
        />
      </>
    ))

    await waitFor(() => {
      expect(getByText("Enable cloud sync")).toBeTruthy()
      expect(getByText(/including other people's messages/i)).toBeTruthy()
    })

    // Live message in an unopened guild channel must NOT trigger chatSyncTouch.
    channelListener?.({
      service: "discord",
      accountId: "acct-new",
      event: "message.created",
      data: { channelId: "busy-guild-chan", guildId: "guild-1" },
    })
    await new Promise((resolve) => setTimeout(resolve, 420))
    expect(bridge.chatSyncTouch).not.toHaveBeenCalled()
  })

  it("shows legacy per-chat Discord sources as syncing with a Stop action instead of Paused", async () => {
    const bridge = installMockSyncBridge({
      chatSyncStatus: vi.fn().mockResolvedValue([
        {
          key: "k-legacy",
          provider: "discord",
          accountId: "acct-legacy",
          syncMode: "chat",
          accountEnabled: false,
          hasConsented: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [{ id: "chan-legacy", enabled: true, complete: false }],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
      chatSyncAccount: vi.fn().mockResolvedValue([
        {
          key: "k-legacy",
          provider: "discord",
          accountId: "acct-legacy",
          syncMode: "account",
          accountEnabled: false,
          hasConsented: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [{ id: "chan-legacy", enabled: false, complete: false }],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
      chatSyncSelect: vi.fn().mockResolvedValue([
        {
          key: "k-legacy",
          provider: "discord",
          accountId: "acct-legacy",
          syncMode: "chat",
          accountEnabled: false,
          hasConsented: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [{ id: "chan-legacy", enabled: false, complete: false }],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
    })

    const { getByText, queryByText } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <DiscordAccountCloudSyncControl
          accountId="acct-legacy"
          accountLabel="@legacy"
        />
        <DiscordChatSyncHeaderButton
          conversationId="chan-legacy"
          accountId="acct-legacy"
        />
      </>
    ))

    await waitFor(() => {
      expect(getByText(/Syncing 1 chat \(per-chat\)/)).toBeTruthy()
      expect(getByText("Stop syncing")).toBeTruthy()
      expect(getByText("Cloud sync")).toBeTruthy()
    })
    expect(queryByText("Cloud sync: Paused")).toBeNull()
    expect(queryByText("Sync paused")).toBeNull()

    // Header button stops syncing the legacy chat without widening to whole-account sync.
    await fireEvent.click(getByText("Cloud sync"))
    await waitFor(() => {
      expect(bridge.chatSyncSelect).toHaveBeenCalledWith(
        "owner-1",
        "discord",
        "chan-legacy",
        false,
        "acct-legacy"
      )
    })
  })

  it("stops a legacy per-chat Discord source from the account control without widening scope", async () => {
    const bridge = installMockSyncBridge({
      chatSyncStatus: vi.fn().mockResolvedValue([
        {
          key: "k-legacy-stop",
          provider: "discord",
          accountId: "acct-legacy-stop",
          syncMode: "chat",
          accountEnabled: false,
          hasConsented: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [{ id: "chan-1", enabled: true, complete: false }],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
      chatSyncAccount: vi.fn().mockResolvedValue([
        {
          key: "k-legacy-stop",
          provider: "discord",
          accountId: "acct-legacy-stop",
          syncMode: "account",
          accountEnabled: false,
          hasConsented: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [],
          error: "",
          lastSynced: "2026-11-30T10:00:00Z",
          queued: false,
        },
      ]),
    })

    const { getByText } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <DiscordAccountCloudSyncControl
          accountId="acct-legacy-stop"
          accountLabel="@legacy"
        />
      </>
    ))

    await waitFor(() => {
      expect(getByText("Stop syncing")).toBeTruthy()
    })
    await fireEvent.click(getByText("Stop syncing"))
    await waitFor(() => {
      expect(bridge.chatSyncAccount).toHaveBeenCalledWith(
        "owner-1",
        "discord",
        "acct-legacy-stop",
        false
      )
    })
  })

  it("renders both privacy modes and the 3-line Data Flow Contract accurately without claiming E2EE for cloud inference", () => {
    const onDemand = render(() => (
      <>
        <LocalChannelPrivacyModes activeMode="on-demand" />
        <LocalChannelDataFlowContract mode="on-demand" />
      </>
    ))

    expect(
      onDemand.getByText("On-demand only (default — stays on this device)")
    ).toBeTruthy()
    expect(
      onDemand.getByText("Vault-encrypted cloud memory (opt-in)")
    ).toBeTruthy()
    expect(
      onDemand.getByTestId("privacy-mode-on-demand").getAttribute("data-active")
    ).toBe("true")
    expect(
      onDemand
        .getByTestId("privacy-mode-cloud-vault")
        .getAttribute("data-active")
    ).toBe("false")

    const contract = onDemand.getByTestId("local-channel-data-flow-contract")
    expect(contract.getAttribute("data-mode")).toBe("on-demand")
    expect(contract.textContent).toMatch(/Credentials/i)
    expect(contract.textContent).toMatch(/Storage/i)
    expect(contract.textContent).toMatch(/Inference/i)
    expect(contract.textContent).toMatch(/Zero message history stored/i)
    expect(contract.textContent).toMatch(/chosen AI model provider/i)
    // Never claim E2EE where a cloud LLM reads plaintext.
    expect(contract.textContent).not.toMatch(/e2ee|end-to-end encrypted/i)

    cleanup()

    const cloudVault = render(() => (
      <>
        <LocalChannelPrivacyModes activeMode="cloud-vault" />
        <LocalChannelDataFlowContract mode="cloud-vault" />
      </>
    ))
    expect(
      cloudVault
        .getByTestId("privacy-mode-cloud-vault")
        .getAttribute("data-active")
    ).toBe("true")
    const vaultContract = cloudVault.getByTestId(
      "local-channel-data-flow-contract"
    )
    expect(vaultContract.getAttribute("data-mode")).toBe("cloud-vault")
    expect(vaultContract.textContent).toMatch(/sealed under your Ditto Vault/i)
    expect(vaultContract.textContent).toMatch(/Media stays on this device/i)
    expect(vaultContract.textContent).not.toMatch(/e2ee|end-to-end encrypted/i)
  })

  it("updates AccountCloudSyncControl active privacy mode and Data Flow Contract when toggling between on-demand and cloud-vault", async () => {
    installMockSyncBridge({
      chatSyncStatus: vi.fn().mockResolvedValue([
        {
          key: "k-gm",
          provider: "googlemessages",
          accountId: "gm-1",
          syncMode: "account",
          accountEnabled: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [],
          error: "",
          lastSynced: "",
          queued: false,
        },
      ]),
      chatSyncAccount: vi.fn().mockResolvedValue([
        {
          key: "k-gm",
          provider: "googlemessages",
          accountId: "gm-1",
          syncMode: "account",
          accountEnabled: true,
          excludedChatIds: [],
          catalogCount: 5,
          chats: [],
          error: "",
          lastSynced: "2026-12-04T20:00:00Z",
          queued: false,
        },
      ]),
    })

    const { getByTestId, getByText } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <AccountCloudSyncControl
          provider="googlemessages"
          accountId="gm-1"
          accountLabel="Pixel 10"
        />
      </>
    ))

    await waitFor(() => {
      expect(getByText("Enable cloud sync")).toBeTruthy()
      expect(
        getByTestId("privacy-mode-on-demand").getAttribute("data-active")
      ).toBe("true")
      expect(
        getByTestId("local-channel-data-flow-contract").getAttribute(
          "data-mode"
        )
      ).toBe("on-demand")
    })

    await fireEvent.click(getByText("Enable cloud sync"))

    await waitFor(() => {
      expect(
        getByTestId("privacy-mode-cloud-vault").getAttribute("data-active")
      ).toBe("true")
      expect(
        getByTestId("local-channel-data-flow-contract").getAttribute(
          "data-mode"
        )
      ).toBe("cloud-vault")
    })
  })

  it("renders neutral unknown privacy disclosure while sync status is still loading", async () => {
    installMockSyncBridge({
      chatSyncStatus: vi.fn().mockReturnValue(new Promise(() => {})),
    })

    const { getByTestId } = render(() => (
      <>
        <DesktopChatSync user={() => mockUser.current} />
        <AccountCloudSyncControl
          provider="googlemessages"
          accountId="gm-loading"
          accountLabel="Pixel 10"
        />
      </>
    ))

    await waitFor(() => {
      expect(
        getByTestId("privacy-mode-on-demand").getAttribute("data-active")
      ).toBe("false")
      expect(
        getByTestId("privacy-mode-cloud-vault").getAttribute("data-active")
      ).toBe("false")
      const contract = getByTestId("local-channel-data-flow-contract")
      expect(contract.getAttribute("data-mode")).toBe("unknown")
      expect(contract.textContent).toMatch(/Checking cloud sync status/i)
      expect(contract.textContent).not.toMatch(/Zero message history stored/i)
    })
  })

  it("normalizes raw Failed to fetch errors to a friendly transient status message", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    fetchDittoAPIOrThrowMock.mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )

    const bridge = installMockSyncBridge({
      chatSyncPrepare: vi
        .fn()
        .mockResolvedValueOnce({
          kind: "ingest",
          key: "k-net",
          provider: "googlemessages",
          sourceId: "00000000-0000-4000-8000-000000000001",
          batch: { previousCursor: "", cursor: "c1", messages: [] },
        })
        .mockResolvedValue(null),
    })

    render(() => <DesktopChatSync user={() => mockUser.current} />)

    await waitFor(() => {
      expect(bridge.chatSyncFailed).toHaveBeenCalledWith("owner-1", "k-net", {
        code: "network_interrupted",
        reason:
          "Connection interrupted while syncing. Your local chats are safe and sync will resume automatically.",
      })
    })
    warnSpy.mockRestore()
  })

  it("pauses in-flight sync when hidden without recording Failed to fetch and resumes immediately when visible", async () => {
    let visibilityState: DocumentVisibilityState = "visible"
    const visibilitySpy = vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibilityState)

    let rejectInFlight: ((err: unknown) => void) | undefined
    fetchDittoAPIOrThrowMock
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectInFlight = reject
          })
      )
      .mockResolvedValueOnce({
        sourceId: "00000000-0000-4000-8000-000000000001",
        cursor: "c2",
      })

    const prepare = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "ingest",
        key: "k-bg",
        provider: "googlemessages",
        sourceId: "00000000-0000-4000-8000-000000000001",
        batch: { previousCursor: "", cursor: "c1", messages: [] },
      })
      .mockResolvedValueOnce({
        kind: "ingest",
        key: "k-bg",
        provider: "googlemessages",
        sourceId: "00000000-0000-4000-8000-000000000001",
        batch: { previousCursor: "", cursor: "c2", messages: [] },
      })
      .mockResolvedValue(null)

    const bridge = installMockSyncBridge({ chatSyncPrepare: prepare })

    render(() => <DesktopChatSync user={() => mockUser.current} />)

    await waitFor(() => {
      expect(prepare).toHaveBeenCalledTimes(1)
    })

    // Simulate locking/backgrounding the phone mid-fetch where Android WebView rejects with Failed to fetch
    visibilityState = "hidden"
    document.dispatchEvent(new Event("visibilitychange"))
    rejectInFlight?.(new TypeError("Failed to fetch"))

    await waitFor(() => {
      expect(bridge.chatSyncStatus).toHaveBeenCalled()
    })
    expect(bridge.chatSyncFailed).not.toHaveBeenCalled()
    expect(prepare).toHaveBeenCalledTimes(1)

    // Unlocking / foregrounding resumes immediately without waiting 60s
    visibilityState = "visible"
    document.dispatchEvent(new Event("visibilitychange"))

    await waitFor(() => {
      expect(prepare.mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(bridge.chatSyncAck).toHaveBeenCalledWith("owner-1", "k-bg", {
        sourceId: "00000000-0000-4000-8000-000000000001",
        cursor: "c2",
      })
    })
    expect(bridge.chatSyncFailed).not.toHaveBeenCalled()
    visibilitySpy.mockRestore()
  })
})
