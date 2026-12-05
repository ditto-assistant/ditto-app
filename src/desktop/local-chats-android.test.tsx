import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LocalConversation } from "./local-chat-model"
import { setTestFlags } from "@/test/featureFlags"

const {
  mockPlugin,
  openGoogleMessagesApp,
  channelStatus,
  channelLogin,
  channelConversations,
} = vi.hoisted(() => {
  const openApp = vi.fn().mockResolvedValue({ opened: true })
  const status = vi.fn().mockResolvedValue({
    connected: false,
    configured: true,
    detail: "Sign in with Google to connect Google Messages locally.",
  })
  const login = vi.fn().mockResolvedValue({
    connected: false,
    configured: true,
    loginPending: true,
    pairingMethod: "google",
    pairingEmoji: "🦊",
    expiresInSeconds: 180,
  })
  const conversations = vi.fn().mockResolvedValue({
    conversations: [] as LocalConversation[],
  })
  const plugin = {
    channelStatus: status,
    channelLogin: login,
    channelCancelLogin: vi.fn().mockResolvedValue({ ok: true }),
    channelLogout: vi.fn().mockResolvedValue({ ok: true }),
    openGoogleMessagesApp: openApp,
    channelConversations: conversations,
    channelMessages: vi.fn().mockResolvedValue({ messages: [] }),
    channelSend: vi.fn(),
    channelReact: vi.fn().mockResolvedValue({ ok: true }),
    channelDelete: vi.fn().mockResolvedValue({ deleted: true }),
    channelAck: vi.fn().mockResolvedValue({ ok: true }),
    channelTyping: vi.fn().mockResolvedValue({ ok: true }),
    channelFetchAttachment: vi.fn(),
    chatSyncStatus: vi.fn().mockResolvedValue({ statuses: [] }),
    chatSyncSelect: vi.fn().mockResolvedValue({ statuses: [] }),
    chatSyncAccount: vi.fn().mockResolvedValue({ statuses: [] }),
    chatSyncTouch: vi.fn().mockResolvedValue({ ok: true }),
    chatSyncPrepare: vi.fn().mockResolvedValue({ work: null }),
    chatSyncRegistered: vi.fn().mockResolvedValue({ ok: true }),
    chatSyncCatalogAck: vi.fn().mockResolvedValue({ ok: true }),
    chatSyncAck: vi.fn().mockResolvedValue({ ok: true }),
    chatSyncPaused: vi.fn().mockResolvedValue({ ok: true }),
    chatSyncFailed: vi.fn().mockResolvedValue({ ok: true }),
    channelRelayLink: vi.fn().mockResolvedValue({ connected: true }),
    channelRelayUnlink: vi.fn().mockResolvedValue({ connected: false }),
    channelRelayStatus: vi.fn().mockResolvedValue({ connected: false }),
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
  }
  return {
    mockPlugin: plugin,
    openGoogleMessagesApp: openApp,
    channelStatus: status,
    channelLogin: login,
    channelConversations: conversations,
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => "android",
  },
  registerPlugin: () => mockPlugin,
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => null }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openChat: vi.fn(),
    openChatDirectory: vi.fn(),
    openLocalChat: vi.fn(),
    openPrimary: vi.fn(),
    openSettings: vi.fn(),
  }),
}))

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorConnections: () => ({
    data: [],
    isSuccess: false,
    isError: false,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sidebarCounts: () => ({ providers: [] }),
  }),
}))

import {
  clearLocalSelection,
  refreshChannel,
  setLocalSelection,
} from "./local-chat-state"
import { LocalChatSurface } from "./local-chats"

describe("Android native Google Messages UI", () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
    setTestFlags({})
    clearLocalSelection()
    vi.clearAllMocks()
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      detail: "Sign in with Google to connect Google Messages locally.",
    })
    channelConversations.mockResolvedValue({ conversations: [] })
  })

  it("shows Open Google Messages button and device copy on Android emoji pairing card", async () => {
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(
        surface.getByRole("button", { name: "Sign in with Google" })
      ).toBeTruthy()
    })

    // Unpaired screen must not duplicate Google Messages intro copy across back-to-back paragraphs
    const introMatches = surface.getAllByText(
      /Connect Google Messages locally/i
    )
    expect(introMatches).toHaveLength(1)
    expect(
      surface.queryByText(/Sign in with Google to connect Google Messages/i)
    ).toBeNull()

    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      loginPending: true,
      pairingMethod: "google",
      pairingEmoji: "🦊",
      detail: "Tap the matching emoji in Google Messages on this device.",
    })

    await fireEvent.click(
      surface.getByRole("button", { name: "Sign in with Google" })
    )

    await waitFor(() => {
      expect(channelLogin).toHaveBeenCalledWith({ method: "google" })
      expect(surface.getByTestId("local-gm-pairing-emoji")).toBeTruthy()
      expect(surface.getByText("🦊")).toBeTruthy()
      expect(
        surface.getByText(
          /Open Google Messages on this device and tap the matching emoji/i
        )
      ).toBeTruthy()
    })

    const openBtn = surface.getByTestId("local-gm-open-app-btn")
    expect(openBtn.textContent).toContain("Open Google Messages")
    await fireEvent.click(openBtn)
    expect(openGoogleMessagesApp).toHaveBeenCalledTimes(1)
  })

  it("hides Desktop-only Use in Ditto Code button when viewing a connected Android conversation", async () => {
    const conv: LocalConversation = {
      id: "conv-1",
      title: "Alice",
      kind: "direct",
      handle: "+15551234567",
      lastMessageId: "m-1",
    }
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "gm-1", displayName: "+15559990000" },
    })
    channelConversations.mockResolvedValue({ conversations: [conv] })
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages", conversation: conv })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(
        surface.getByRole("button", {
          name: "Reply in Google Messages as yourself",
        })
      ).toBeTruthy()
    })

    expect(
      surface.queryByRole("button", {
        name: "Use this local conversation in Ditto Code",
      })
    ).toBeNull()
  })
})
