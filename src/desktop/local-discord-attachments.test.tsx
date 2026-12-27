import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { classifyChannelError } from "../../desktop/channelErrors"
import type { Session } from "@/api/sessions"
import { localSessionID } from "./local-chat-model"
import {
  clearLocalSelection,
  setChannels,
  setLocalSelection,
} from "./local-chat-state"

const mocks = vi.hoisted(() => ({
  setMediaUrl: vi.fn(),
  setMediaGallery: vi.fn(),
  updateMediaGalleryItem: vi.fn(),
  openModal: vi.fn(),
  downloadBlob: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  channelMessages: vi.fn(),
  channelSend: vi.fn(),
  channelRefreshAttachments: vi.fn(),
  channelFetchAttachment: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    accountScopedStateVersion: () => 1,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({
    setMediaUrl: mocks.setMediaUrl,
    setMediaGallery: mocks.setMediaGallery,
    updateMediaGalleryItem: mocks.updateMediaGalleryItem,
  }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { imageViewer: "image-viewer" },
  useModal: () => ({
    createOpenHandler: () => mocks.openModal,
  }),
}))

vi.mock("@/lib/artifactDownloads", () => ({
  downloadBlob: mocks.downloadBlob,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
  },
}))

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}))

vi.mock("@/hooks/useAudioInputAvailability", () => ({
  useAudioInputAvailability: () => ({ hasAudioInput: () => false }),
}))

vi.mock("@/hooks/useComposerDraft", () => ({
  useComposerDraft: (opts: { agentID?: () => string | null }) => ({
    scope: () => ({
      uid: "user-1",
      accountVersion: 1,
      agentID: opts?.agentID?.() ?? "",
    }),
    scopeKey: () => `user-1:1:${opts?.agentID?.() ?? ""}`,
    hydration: () => null,
    isDurable: () => true,
    save: vi.fn(),
    discard: vi.fn(),
    discardSent: vi.fn(),
    retireRejected: vi.fn(() => true),
  }),
}))

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorAutoSync: () => {},
  useConnectorConnections: () => ({ data: [], isSuccess: true }),
  useConnectorMessages: () => {
    throw new Error("cloud transport should not be used for local sessions")
  },
  useConnectorParticipants: () => ({ data: [], isSuccess: true }),
}))

import ConnectorChatSurface, {
  ConnectorAttachmentView,
} from "@/components/shell/ConnectorChatSurface"

describe("Local Discord attachment rendering, refresh, and IPC download", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.channelMessages.mockResolvedValue([])
    mocks.channelSend.mockResolvedValue({
      id: "sent-1",
      channelId: "chan-1",
      content: "",
      timestamp: "2026-11-29T12:00:00Z",
      author: { id: "acct-a", displayName: "Alpha", isSelf: true },
      attachments: [],
    })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      channels: {
        channelStatus: vi.fn(),
        channelConversations: vi.fn(),
        channelMessages: mocks.channelMessages,
        channelSend: mocks.channelSend,
        channelRefreshAttachments: mocks.channelRefreshAttachments,
        channelFetchAttachment: mocks.channelFetchAttachment,
        channelAck: vi.fn().mockResolvedValue({ ok: true }),
        channelEmojis: vi.fn().mockResolvedValue([]),
        channelLogin: vi.fn(),
        channelCancelLogin: vi.fn(),
        channelLogout: vi.fn(),
        messagesSettings: vi.fn(),
        createPacket: vi.fn(),
        onChannelEvent: () => () => {},
      },
    }
  })

  afterEach(() => {
    cleanup()
    clearLocalSelection()
    setChannels({})
  })

  it("auto-refreshes an expired Discord CDN image URL via the owning accountId and opens lightbox with IPC download", async () => {
    const expiredUrl =
      "https://cdn.discordapp.com/attachments/chan-1/att-1/photo.png?ex=old"
    const freshUrl =
      "https://cdn.discordapp.com/attachments/chan-1/att-1/photo.png?ex=new"
    mocks.channelRefreshAttachments.mockResolvedValue({
      accountId: "acct-a",
      refreshedUrls: [{ original: expiredUrl, refreshed: freshUrl }],
    })
    mocks.channelFetchAttachment.mockResolvedValue({
      bytes: new Uint8Array([137, 80, 78, 71]),
      contentType: "image/png",
      filename: "photo.png",
      url: freshUrl,
      refreshed: false,
    })

    render(() => (
      <ConnectorAttachmentView
        attachment={{
          type: "image",
          name: "photo.png",
          url: expiredUrl,
          contentType: "image/png",
          size: 4096,
        }}
        localDiscord={{
          accountId: "acct-a",
          channelId: "chan-1",
          messageId: "msg-1",
        }}
      />
    ))

    const img = await screen.findByRole("img", { name: "photo.png" })
    expect(img.getAttribute("src")).toBe(expiredUrl)

    // Simulate expired signed URL failing to decode.
    fireEvent.error(img)

    await waitFor(() => {
      expect(mocks.channelRefreshAttachments).toHaveBeenCalledWith(
        "discord",
        [expiredUrl],
        "acct-a",
        "chan-1",
        "msg-1"
      )
    })
    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: "photo.png" }).getAttribute("src")
      ).toBe(freshUrl)
    })

    // Clicking opens ImageViewer with metadata + custom IPC download callback.
    fireEvent.click(screen.getByRole("button", { name: /open image/i }))
    expect(mocks.openModal).toHaveBeenCalledTimes(1)
    expect(mocks.setMediaUrl).toHaveBeenCalledWith(
      freshUrl,
      expect.objectContaining({
        filename: "photo.png",
        contentType: "image/png",
        sizeBytes: 4096,
        onDownload: expect.any(Function),
      })
    )
    const meta = mocks.setMediaUrl.mock.calls[0][1]
    await meta.onDownload()
    expect(mocks.channelFetchAttachment).toHaveBeenCalledWith(
      "discord",
      freshUrl,
      "acct-a",
      "chan-1",
      "msg-1"
    )
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(1)
    expect(mocks.downloadBlob.mock.calls[0][1]).toBe("photo.png")
  })

  it("previews PDFs in-app and downloads non-PDF files via account-scoped channelFetchAttachment", async () => {
    const pdfUrl =
      "https://cdn.discordapp.com/attachments/chan-1/att-2/spec.pdf"
    const zipUrl =
      "https://cdn.discordapp.com/attachments/chan-1/att-3/bundle.zip"
    mocks.channelFetchAttachment
      .mockResolvedValueOnce({
        bytes: new Uint8Array([37, 80, 68, 70]),
        contentType: "application/pdf",
        filename: "spec.pdf",
        url: pdfUrl,
        refreshed: false,
      })
      .mockResolvedValueOnce({
        bytes: new Uint8Array([80, 75, 3, 4]),
        contentType: "application/zip",
        filename: "bundle.zip",
        url: zipUrl,
        refreshed: false,
      })

    render(() => (
      <>
        <ConnectorAttachmentView
          attachment={{
            type: "file",
            name: "spec.pdf",
            url: pdfUrl,
            contentType: "application/pdf",
            size: 2048,
          }}
          localDiscord={{
            accountId: "acct-b",
            channelId: "chan-1",
            messageId: "msg-2",
          }}
        />
        <ConnectorAttachmentView
          attachment={{
            type: "file",
            name: "bundle.zip",
            url: zipUrl,
            contentType: "application/zip",
            size: 5120,
          }}
          localDiscord={{
            accountId: "acct-b",
            channelId: "chan-1",
            messageId: "msg-3",
          }}
        />
      </>
    ))

    const pdfBtn = screen.getByRole("button", { name: /spec\.pdf · 2\.0 KB/i })
    fireEvent.click(pdfBtn)
    await waitFor(() => {
      expect(mocks.channelFetchAttachment).toHaveBeenCalledWith(
        "discord",
        pdfUrl,
        "acct-b",
        "chan-1",
        "msg-2"
      )
      expect(mocks.openModal).toHaveBeenCalledTimes(1)
      expect(mocks.setMediaUrl).toHaveBeenCalledWith(
        expect.stringMatching(/^blob:/),
        expect.objectContaining({
          ownedObjectURL: true,
          contentType: "application/pdf",
          filename: "spec.pdf",
        })
      )
    })

    const zipBtn = screen.getByRole("button", {
      name: /bundle\.zip · 5\.0 KB/i,
    })
    fireEvent.click(zipBtn)
    await waitFor(() => {
      expect(mocks.channelFetchAttachment).toHaveBeenCalledWith(
        "discord",
        zipUrl,
        "acct-b",
        "chan-1",
        "msg-3"
      )
      expect(mocks.downloadBlob).toHaveBeenCalledTimes(1)
      expect(mocks.downloadBlob.mock.calls[0][1]).toBe("bundle.zip")
    })
  })

  it("enables paste, drag-drop, and attachment-only sends for local Discord while keeping local Telegram text-only", async () => {
    setChannels({
      discord: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "acct-a",
              connected: true,
              user: { id: "acct-a", displayName: "Alpha" },
            },
            {
              accountId: "acct-b",
              connected: true,
              user: { id: "acct-b", displayName: "Beta" },
            },
          ],
        },
        rows: [],
      },
      telegram: {
        status: {
          connected: true,
          user: { id: "tg-1", displayName: "TG" },
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-1",
        accountId: "acct-b",
        title: "design",
        kind: "channel",
        guildId: "guild-1",
      },
    })
    flush()

    const discordSession: Session = {
      id: localSessionID("discord", "chan-1", "acct-b"),
      title: "design",
      metadata: {
        provider: "discord",
        connector: "Discord",
        threadKind: "channel",
      },
    } as Session

    const { unmount } = render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ConnectorChatSurface session={discordSession} />
      </QueryClientProvider>
    ))

    const textbox = await screen.findByRole("textbox")
    const composer = screen.getByTestId("connector-composer")

    // Paste an image via clipboardData.items (when files is empty).
    const pastedImage = new File(["PNG"], "clip.png", { type: "image/png" })
    fireEvent.paste(textbox, {
      clipboardData: {
        files: [],
        items: [{ kind: "file", getAsFile: () => pastedImage }],
      },
    })
    expect(await screen.findByTestId("composer-attachments")).toBeTruthy()
    expect(screen.getByText("clip.png")).toBeTruthy()

    // Drop a PDF onto the composer.
    const droppedPdf = new File(["%PDF"], "notes.pdf", {
      type: "application/pdf",
    })
    fireEvent.drop(composer, {
      dataTransfer: {
        types: ["Files"],
        files: [droppedPdf],
      },
    })
    expect(await screen.findByText("notes.pdf")).toBeTruthy()

    // Dropping an oversized (>25 MB) file shows a clear per-file rejection toast.
    const oversized = new File(["X"], "movie.mov", { type: "video/quicktime" })
    Object.defineProperty(oversized, "size", { value: 25 * 1024 * 1024 + 10 })
    fireEvent.drop(composer, {
      dataTransfer: {
        types: ["Files"],
        files: [oversized],
      },
    })
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/movie\.mov.*25 MB/i)
    )

    // Attachment-only send succeeds and routes explicitly to acct-b with exact contentTypes.
    const sendBtn = screen.getByRole("button", { name: /send message/i })
    expect(sendBtn).not.toBeDisabled()
    fireEvent.click(sendBtn)

    await waitFor(() => {
      expect(mocks.channelSend).toHaveBeenCalledTimes(1)
    })
    const sendCall = mocks.channelSend.mock.calls[0]
    expect(sendCall[0]).toBe("discord")
    expect(sendCall[1]).toBe("chan-1")
    expect(sendCall[2]).toBe("")
    expect(sendCall[5]).toBe("acct-b")
    expect(sendCall[6].attachments).toHaveLength(2)
    expect(sendCall[6].attachments[0]).toMatchObject({
      name: "clip.png",
      contentType: "image/png",
    })
    expect(sendCall[6].attachments[1]).toMatchObject({
      name: "notes.pdf",
      contentType: "application/pdf",
    })

    unmount()

    // Verify local Telegram still refuses attachments.
    mocks.toastError.mockClear()
    setLocalSelection({
      service: "telegram",
      conversation: {
        id: "tg-chat-1",
        title: "Saved",
        kind: "direct",
      },
    })
    flush()
    const tgSession: Session = {
      id: localSessionID("telegram", "tg-chat-1"),
      title: "Saved",
      metadata: {
        provider: "telegram",
        connector: "Telegram",
        threadKind: "direct",
      },
    } as Session
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ConnectorChatSurface session={tgSession} />
      </QueryClientProvider>
    ))
    const tgComposer = await screen.findByTestId("connector-composer")
    const dragOver = new Event("dragover", { bubbles: true, cancelable: true })
    Object.defineProperty(dragOver, "dataTransfer", {
      value: { types: ["Files"] },
    })
    tgComposer.dispatchEvent(dragOver)
    expect(dragOver.defaultPrevented).toBe(true)
    expect(tgComposer.classList.contains("is-dropping")).toBe(false)
    fireEvent.drop(tgComposer, {
      dataTransfer: { types: ["Files"], files: [droppedPdf] },
    })
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Local chats currently send text only"
    )
  })

  it("loads local Google Messages media attachments inline via channelFetchAttachment", async () => {
    const mediaUrl =
      "local-media://googlemessages/conv-gm/msg-gm-1/msg-gm-1-att-0"
    mocks.channelFetchAttachment.mockResolvedValueOnce({
      bytes: new Uint8Array([137, 80, 78, 71]),
      contentType: "image/png",
      filename: "PXL_20261202.png",
      url: mediaUrl,
      refreshed: false,
    })

    render(() => (
      <ConnectorAttachmentView
        attachment={{
          type: "image",
          name: "PXL_20261202.png",
          url: mediaUrl,
          contentType: "image/png",
          size: 1024,
        }}
        localDiscord={{
          service: "googlemessages",
          accountId: "gm-acct-1",
          channelId: "conv-gm",
          messageId: "msg-gm-1",
        }}
      />
    ))

    const img = await screen.findByRole("img", { name: "PXL_20261202.png" })
    expect(img.getAttribute("src")).toMatch(/^blob:/)
    expect(mocks.channelFetchAttachment).toHaveBeenCalledWith(
      "googlemessages",
      mediaUrl,
      "gm-acct-1",
      "conv-gm",
      "msg-gm-1"
    )
  })
})

describe("classifyChannelError IPC safety", () => {
  it("maps known attachment and account errors to user-safe messages and hides raw internals", () => {
    expect(
      classifyChannelError(
        new Error('attachment "video.mov" exceeds the 25 MB local safety limit')
      )
    ).toEqual({
      code: "attachment_too_large",
      message: "An attachment exceeds the 25 MB upload limit.",
    })
    expect(
      classifyChannelError(
        new Error("Attachment expired or unavailable (HTTP 403).")
      )
    ).toEqual({
      code: "attachment_unavailable",
      message: "This attachment expired or is no longer available.",
    })
    expect(
      classifyChannelError(
        new Error("HTTP 413 Request Entity Too Large for /Users/secret/path")
      )
    ).toEqual({
      code: "payload_too_large",
      message:
        "Discord rejected this file because it exceeds the server's upload size limit.",
    })
    expect(
      classifyChannelError(
        new Error(
          "Multiple Discord accounts are connected; specify accountId explicitly."
        )
      )
    ).toEqual({
      code: "account_required",
      message: "Choose a specific Discord account before acting.",
    })
    expect(
      classifyChannelError(
        new Error("Discord account acct-1 is not connected.")
      )
    ).toEqual({
      code: "account_not_found",
      message:
        "This local account changed or is not connected. Refresh and try again.",
    })
    expect(classifyChannelError(new Error("socket is not connected"))).toEqual({
      code: "local-operation-failed",
    })
    expect(
      classifyChannelError(new Error("proxy is not connected to host"))
    ).toEqual({
      code: "local-operation-failed",
    })
    expect(
      classifyChannelError(
        new Error("unexpected token=SECRET_TOKEN_XYZ at /Users/peyton/.ditto")
      )
    ).toEqual({
      code: "local-operation-failed",
    })
  })
})
