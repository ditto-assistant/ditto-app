import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import { FLAG_CHAT_CARD_OPEN_IN_APP } from "@/api/features"
import { clearHydratedChatCardStates } from "@/lib/chatCardState"
import { clearAllGenUIDrafts } from "@/lib/genUIDrafts"
import { ToolApprovalCard } from "./ToolApprovalCard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"
import MessagePartsRenderer from "./MessagePartsRenderer"

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  grantStanding: vi.fn(),
  user: () => ({ uid: "user-1" }) as { uid: string } | undefined,
  flags: new Map<string, boolean>(),
  isNativePlatform: vi.fn(() => false),
  isDesktopApp: vi.fn(() => false),
  openInExternalBrowser: vi.fn(async (_opts: { url: string }) => {}),
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return { ...actual, fetchDittoAPIOrThrow: mocks.get }
})
vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: mocks.approve,
    rejectToolApproval: mocks.reject,
  }
})
vi.mock("@/api/standingApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/standingApprovals")>()
  return {
    ...actual,
    grantToolStandingApproval: mocks.grantStanding,
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(),
}))
vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => vi.fn(),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: (key: string) => () => mocks.flags.get(key) === true,
  useFeature: (key: string) => () => mocks.flags.get(key) === true,
  useFeatureFlags: (keys: readonly string[]) =>
    keys.map((key) => () => mocks.flags.get(key) === true),
}))
vi.mock("@/lib/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform")>()
  return {
    ...actual,
    isNativePlatform: () => mocks.isNativePlatform(),
    isDesktopApp: () => mocks.isDesktopApp(),
  }
})
vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    openInExternalBrowser: (opts: { url: string }) =>
      mocks.openInExternalBrowser(opts),
  },
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

function envelope(
  toolName: string,
  args: Record<string, unknown>
): ToolApprovalProposal {
  return parseToolApprovalProposal({
    kind: "tool_approval_proposal",
    approvalId: "approval-open-1",
    spec: {
      approvalId: "approval-open-1",
      toolName,
      arguments: args,
      expiresAt: future(),
    },
  }) as ToolApprovalProposal
}

function renderApprovalCard(proposal: ToolApprovalProposal) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading>
        <ToolApprovalCard proposal={proposal} />
      </Loading>
    </QueryClientProvider>
  ))
}

describe("Open in <App> button on chat app cards", () => {
  let windowOpenSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mocks.flags.clear()
    mocks.get.mockReset()
    mocks.approve.mockReset()
    mocks.reject.mockReset()
    mocks.grantStanding.mockReset()
    mocks.isNativePlatform.mockReturnValue(false)
    mocks.isDesktopApp.mockReturnValue(false)
    mocks.openInExternalBrowser.mockReset().mockResolvedValue(undefined)
    clearHydratedChatCardStates()
    clearAllGenUIDrafts()
    windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(null)
  })

  afterEach(() => {
    windowOpenSpy.mockRestore()
    cleanup()
  })

  it("renders Open in Discord on a Discord send card with guild and channel ids, links to the exact channel, preserves Always approve and status text, and performs no send or approval", async () => {
    mocks.flags.set(FLAG_CHAT_CARD_OPEN_IN_APP, true)
    mocks.isNativePlatform.mockReturnValue(true)

    const row: ToolApproval = {
      id: "approval-open-1",
      status: "applied",
      toolName: "discord_send_message",
      arguments: {
        channel_id: "999888777666555444",
        guild_id: "111222333444555666",
        text: "Hello channel",
      },
      result: { sent: true },
      presentation: {
        kind: "connected_send",
        provider: "discord",
        recipient: "#engineering",
        channel: "Acme Corp",
        destinationKind: "channel",
        text: "Hello channel",
        editable: false,
        editableFields: [],
        maxLength: 4000,
        openTarget: {
          deepLink:
            "discord://discord.com/channels/111222333444555666/999888777666555444",
          webUrl:
            "https://discord.com/channels/111222333444555666/999888777666555444",
          guildId: "111222333444555666",
          channelId: "999888777666555444",
        },
      },
      standingApproval: {
        eligible: true,
        active: false,
        actionLabel: "Send Discord message",
        targetLabel: "#engineering",
        outbound: true,
      },
    }
    mocks.get.mockResolvedValue(row)

    renderApprovalCard(
      envelope("discord_send_message", {
        channel_id: "999888777666555444",
        guild_id: "111222333444555666",
        text: "Hello channel",
      })
    )

    await screen.findByText("Sent to #engineering")

    const openLink = screen.getByRole("link", { name: "Open in Discord" })
    expect(openLink).toHaveAttribute(
      "href",
      "https://discord.com/channels/111222333444555666/999888777666555444"
    )
    expect(openLink).toHaveAttribute(
      "data-deep-link",
      "discord://discord.com/channels/111222333444555666/999888777666555444"
    )
    expect(openLink).toHaveAttribute(
      "data-web-url",
      "https://discord.com/channels/111222333444555666/999888777666555444"
    )

    // Clicking Open in Discord opens the exact channel without toggling
    // collapse or performing any send/approval mutation.
    const cardRoot = openLink.closest("[data-approval-collapsed]")
    expect(cardRoot).toHaveAttribute("data-approval-collapsed", "true")

    await fireEvent.click(openLink)

    expect(mocks.openInExternalBrowser).toHaveBeenCalledWith({
      url: "https://discord.com/channels/111222333444555666/999888777666555444",
    })
    expect(cardRoot).toHaveAttribute("data-approval-collapsed", "true")
    expect(mocks.approve).not.toHaveBeenCalled()
    expect(mocks.reject).not.toHaveBeenCalled()
    expect(mocks.grantStanding).not.toHaveBeenCalled()

    // The server and the Always approve offer are one tap away.
    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()
    expect(screen.getAllByText("Acme Corp")).not.toHaveLength(0)
    expect(screen.getByText("Always approve")).toBeInTheDocument()
  })

  it("falls back to the web URL when a card has no deep-link id", async () => {
    mocks.flags.set(FLAG_CHAT_CARD_OPEN_IN_APP, true)
    mocks.isNativePlatform.mockReturnValue(true)

    const row: ToolApproval = {
      id: "approval-open-1",
      status: "applied",
      toolName: "google_messages_send_message",
      arguments: {
        channel_id: "conv-123",
        text: "On my way",
      },
      result: { status: "succeeded", is_from_self: true },
      presentation: {
        kind: "connected_send",
        provider: "googlemessages",
        recipient: "Alex",
        destinationKind: "dm",
        text: "On my way",
        editable: false,
        editableFields: [],
        maxLength: 4000,
        openTarget: {
          webUrl: "https://messages.google.com/web/conversations/conv-123",
          conversationId: "conv-123",
        },
      },
    }
    mocks.get.mockResolvedValue(row)

    renderApprovalCard(
      envelope("google_messages_send_message", {
        channel_id: "conv-123",
        text: "On my way",
      })
    )

    await screen.findByText("Sent to Alex")
    const openLink = screen.getByRole("link", {
      name: "Open in Google Messages",
    })
    expect(openLink).toHaveAttribute(
      "href",
      "https://messages.google.com/web/conversations/conv-123"
    )
    expect(openLink).not.toHaveAttribute("data-deep-link")

    await fireEvent.click(openLink)
    expect(mocks.openInExternalBrowser).toHaveBeenCalledWith({
      url: "https://messages.google.com/web/conversations/conv-123",
    })
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it("hides the button when a card has no URL at all", async () => {
    mocks.flags.set(FLAG_CHAT_CARD_OPEN_IN_APP, true)

    const row: ToolApproval = {
      id: "approval-open-1",
      status: "applied",
      toolName: "whatsapp_send_message",
      arguments: {
        session_id: "internal-session-id",
        text: "Hello group",
      },
      result: { status: "succeeded", is_from_self: true },
      presentation: {
        kind: "connected_send",
        provider: "whatsapp",
        recipient: "Family Group",
        destinationKind: "group",
        text: "Hello group",
        editable: false,
        editableFields: [],
        maxLength: 4000,
      },
    }
    mocks.get.mockResolvedValue(row)

    renderApprovalCard(
      envelope("whatsapp_send_message", {
        session_id: "internal-session-id",
        text: "Hello group",
      })
    )

    await screen.findByText("Sent to Family Group")
    expect(screen.queryByRole("link", { name: /Open in/i })).toBeNull()
  })

  it("renders exactly as today when the feature flag is off (default)", async () => {
    // Flag is unset / false by default.
    const row: ToolApproval = {
      id: "approval-open-1",
      status: "applied",
      toolName: "discord_send_message",
      arguments: {
        channel_id: "999888777666555444",
        guild_id: "111222333444555666",
        text: "Hello channel",
      },
      result: { sent: true },
      presentation: {
        kind: "connected_send",
        provider: "discord",
        recipient: "#engineering",
        channel: "Acme Corp",
        destinationKind: "channel",
        text: "Hello channel",
        editable: false,
        editableFields: [],
        maxLength: 4000,
        openTarget: {
          deepLink:
            "discord://discord.com/channels/111222333444555666/999888777666555444",
          webUrl:
            "https://discord.com/channels/111222333444555666/999888777666555444",
          guildId: "111222333444555666",
          channelId: "999888777666555444",
        },
      },
    }
    mocks.get.mockResolvedValue(row)

    const { container } = renderApprovalCard(
      envelope("discord_send_message", {
        channel_id: "999888777666555444",
        guild_id: "111222333444555666",
        text: "Hello channel",
      })
    )

    await screen.findByText("Sent to #engineering")
    expect(screen.queryByRole("link", { name: /Open in/i })).toBeNull()
    expect(container.querySelector("[data-open-in-app]")).toBeNull()
  })

  it("renders Open in Discord on chat app read tool cards when flag is on, and hides when off", async () => {
    const parts = [
      {
        type: "tool_call" as const,
        content: "",
        toolCall: {
          id: "call-1",
          name: "discord_read_messages",
          args: JSON.stringify({
            guild_id: "111222333444555666",
            channel_id: "999888777666555444",
          }),
        },
      },
      {
        type: "tool_result" as const,
        content: "",
        toolCallResponse: {
          id: "call-1",
          output: JSON.stringify({
            channel_id: "999888777666555444",
            guild_id: "111222333444555666",
            messages: [{ sender_name: "Sam", text: "Shipped!" }],
          }),
        },
      },
    ]

    // Flag off first
    const clientOff = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={clientOff}>
        <MessagePartsRenderer parts={parts} keyPrefix="test-off" />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: /Details/i }))
    expect(screen.queryByRole("link", { name: "Open in Discord" })).toBeNull()
    cleanup()

    // Flag on
    mocks.flags.set(FLAG_CHAT_CARD_OPEN_IN_APP, true)
    const clientOn = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={clientOn}>
        <MessagePartsRenderer parts={parts} keyPrefix="test-on" />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: /Details/i }))

    const openLink = screen.getByRole("link", { name: "Open in Discord" })
    expect(openLink).toHaveAttribute(
      "href",
      "https://discord.com/channels/111222333444555666/999888777666555444"
    )
    await fireEvent.click(openLink)
    expect(windowOpenSpy).toHaveBeenCalledWith(
      "https://discord.com/channels/111222333444555666/999888777666555444",
      "_blank",
      "noopener,noreferrer"
    )
  })
})
