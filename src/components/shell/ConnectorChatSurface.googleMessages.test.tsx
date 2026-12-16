import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import { clearAllLocalDrafts, readLocalDraft } from "@/lib/composerDrafts"
import { localSessionID } from "@/desktop/local-chat-model"
import {
  localSessions,
  setChannels,
  setLocalSelection,
} from "@/desktop/local-chat-state"
import ConnectorChatSurface from "./ConnectorChatSurface"

const mocks = vi.hoisted(() => {
  const channelMessages = vi.fn()
  const channelSend = vi.fn()
  const channelStatus = vi.fn()
  const channelConversations = vi.fn()
  const onChannelEvent = vi.fn(() => () => {})
  if (typeof window !== "undefined") {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelStatus,
        channelConversations,
        channelMessages,
        channelSend,
        onChannelEvent,
      },
    }
  }
  return {
    channelMessages,
    channelSend,
    channelStatus,
    channelConversations,
    onChannelEvent,
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => null,
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))

vi.mock("@/hooks/useAudioInputAvailability", () => ({
  useAudioInputAvailability: () => ({ hasAudioInput: () => false }),
}))

vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({
    setMediaUrl: vi.fn(),
    setMediaGallery: vi.fn(),
    updateMediaGalleryItem: vi.fn(),
  }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { imageViewer: "imageViewer" },
  useModal: () => ({
    createOpenHandler: () => vi.fn(),
  }),
}))

vi.mock("@/api/userDrafts", () => ({
  AgentDraftSchema: {},
  agentDraftPath: (id: string) => `/draft/${id}`,
  saveAgentDraft: vi.fn(async () => ({ ok: {} })),
  deleteAgentDraft: vi.fn(async () => ({ ok: {} })),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  },
}))

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children?: string }) => <div>{props.children}</div>,
}))

describe("ConnectorChatSurface no-sign-in local Google Messages send", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    clearAllLocalDrafts()
    localStorage.clear()
    mocks.channelMessages.mockReset()
    mocks.channelSend.mockReset()
    mocks.channelStatus.mockReset()
    mocks.channelConversations.mockReset()
    mocks.onChannelEvent.mockClear()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelStatus: mocks.channelStatus,
        channelConversations: mocks.channelConversations,
        channelMessages: mocks.channelMessages,
        channelSend: mocks.channelSend,
        onChannelEvent: mocks.onChannelEvent,
      },
    }
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    setLocalSelection(null)
    setChannels({})
  })

  it.each(["web", "google"] as const)(
    "sends via %s without Ditto sign-in",
    async (pairingMethod) => {
      const conversation = {
        id: "conv-sms-1",
        accountId: "gm-pixel-9",
        title: "Mom",
        kind: "direct" as const,
        pairingMethod,
      }
      setChannels({
        googlemessages: {
          status: {
            connected: true,
            configured: true,
            pairingMethod,
            user: { id: "gm-pixel-9", displayName: "Pixel 9" },
            accounts: [
              {
                accountId: "gm-pixel-9",
                connected: true,
                user: { id: "gm-pixel-9", displayName: "Pixel 9" },
              },
            ],
          },
          rows: [conversation],
        },
      })
      setLocalSelection({
        service: "googlemessages",
        conversation,
      })
      flush()

      const canonical = {
        id: "gm-sent-42",
        channelId: "conv-sms-1",
        content: "Heading over now",
        timestamp: "2026-11-29T18:00:00.000Z",
        author: { id: "self", displayName: "You", isSelf: true },
        attachments: [],
      }
      mocks.channelMessages
        .mockResolvedValueOnce([])
        .mockResolvedValue([canonical])
      mocks.channelSend.mockResolvedValueOnce(canonical)

      const session: Session = localSessions()[0]!
      expect(session).toBeDefined()
      const view = render(() => (
        <QueryClientProvider client={queryClient}>
          <ConnectorChatSurface session={session} />
        </QueryClientProvider>
      ))

      const textbox = (await view.findByRole("textbox")) as HTMLTextAreaElement
      await fireEvent.input(textbox, { target: { value: "Heading over now" } })
      flush()

      const sendButton = view.getByRole("button", { name: /send/i })
      await waitFor(() => {
        expect((sendButton as HTMLButtonElement).disabled).toBe(false)
      })
      const attach = view.getByTestId("composer-attach")
      expect(
        attach.getAttribute("title") === "Local chats currently send text only"
      ).toBe(pairingMethod === "web")
      await fireEvent.click(sendButton)

      await waitFor(() => {
        expect(mocks.channelSend).toHaveBeenCalledTimes(1)
      })
      expect(mocks.channelSend.mock.calls[0][0]).toBe("googlemessages")
      expect(mocks.channelSend.mock.calls[0][1]).toBe("conv-sms-1")
      expect(mocks.channelSend.mock.calls[0][2]).toBe("Heading over now")
      expect(mocks.channelSend.mock.calls[0][4]).toMatch(/^[a-f0-9-]{36}$/i)
      expect(mocks.channelSend.mock.calls[0][5]).toBe("gm-pixel-9")

      await waitFor(() => {
        expect(textbox.value).toBe("")
        expect(view.getByText("Heading over now")).toBeTruthy()
      })

      const draftAfterSend = readLocalDraft({
        accountVersion: 0,
        uid: "local:googlemessages:gm-pixel-9",
        agentID: localSessionID("googlemessages", "conv-sms-1", "gm-pixel-9"),
        kgID: null,
        localOnly: true,
      })
      expect(draftAfterSend).toBeNull()
    }
  )
})
