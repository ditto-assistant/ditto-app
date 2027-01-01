/** Native connector-chat rendering, composer, and Ditto ChatFeed handoff. */

import {
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, onCleanup } from "solid-js"
import type { JSX } from "@solidjs/web"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { TranslationProvider } from "solid-translate"
import german from "@/locales/de.json"
import type { Session } from "@/api/sessions"
import type { Memory } from "@/api/memories"
import type { ServerDraft } from "@/lib/composerDrafts"
import { liveDockObstacles } from "@/lib/liveDockObstacles"
import {
  recordConnectorTyping,
  resetConnectorTyping,
} from "@/lib/connectorTyping"
import ConnectorChatSurface, {
  ConnectorAttachmentView,
} from "./ConnectorChatSurface"
import { ConnectorChatSkeleton } from "./ConnectorChatSkeleton"

const mocks = vi.hoisted(() => ({
  recorderCleanup: vi.fn(),
  setMediaUrl: vi.fn(),
  setMediaGallery: vi.fn(),
  updateMediaGalleryItem: vi.fn(),
  openModal: vi.fn(),
  threadSend: vi.fn(),
  threadReact: vi.fn(),
  threadEdit: vi.fn(),
  threadRemove: vi.fn(),
  threadRefresh: vi.fn(() => Promise.resolve()),
  backfillWhatsAppThread: vi.fn(() => Promise.resolve({ ok: { imported: 0 } })),
  reactionOptions: {
    reactions: [
      { emoji: "👍", title: "Thumbs up" },
      { emoji: "❤️", title: "Red heart" },
      { emoji: "🔥", title: "Fire" },
      { emoji: "🎉", title: "Party" },
      { emoji: "😂", title: "Joy" },
      { emoji: "😮", title: "Surprised" },
      { emoji: "😢", title: "Sad" },
      { emoji: "🙏", title: "Thanks" },
      { emoji: "🤝", title: "Handshake" },
    ],
    customAllowed: false,
  },
  participants: [] as Array<Record<string, unknown>>,
  participantsPending: false,
  participantsFetching: false,
  participantsEnabled: undefined as (() => boolean) | undefined,
  connection: {
    id: "conn-1",
    provider: "telegram",
    status: "active",
    capabilities: {
      canSend: true,
      canSendTyping: true,
      sendHint: "",
      sendMode: "user",
    },
  } as Record<string, unknown>,
  messages: [] as Record<string, unknown>[],
  messagesSource: undefined as (() => Record<string, unknown>[]) | undefined,
  messagesPending: false,
  messagesError: false,
  threadSending: false,
  attachmentFetch: vi.fn(),
  setTyping: vi.fn(() => Promise.resolve({ ok: undefined })),
  threadSessionID: undefined as (() => string) | undefined,
  threadOnSendSuccess: undefined as ((sent: any) => void) | undefined,
  threadOnSendError: undefined as
    | ((
        text: string,
        sessionID: string,
        actionId: string,
        files: File[],
        error?: unknown
      ) => unknown)
    | undefined,
}))

vi.mock("@/hooks/useAudioInputAvailability", () => ({
  useAudioInputAvailability: () => ({ hasAudioInput: () => true }),
}))

vi.mock("@/components/InlineVoiceRecorder", () => ({
  default: () => {
    onCleanup(() => mocks.recorderCleanup())
    return <div data-testid="active-voice-recorder" />
  },
}))

/**
 * The connector composer's drafts go through the SAME store as the Ditto
 * composer. Only the draft hook's query wiring is replaced here; `@/lib/composerDrafts` itself is real, so
 * these tests exercise the actual keying, precedence and tombstone rules
 * rather than a stand-in for them. The hook's own query behaviour is covered
 * in src/hooks/useComposerDraft.test.tsx.
 */
const draftMocks = vi.hoisted(() => ({
  uid: "user-a",
  clock: 1_000,
  server: {} as Record<string, ServerDraft | undefined>,
  writeOutcomes: [] as boolean[],
  mirrorWrites: [] as Array<{
    prompt: string
    meta?: import("@/lib/composerDrafts").DraftMeta
  }>,
  save: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
  remove: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
}))

vi.mock("./ConnectorRecoveryDialog", () => ({
  default: (props: {
    provider: string
    providerLabel?: string
    onClose: () => void
  }) => (
    <div
      role="dialog"
      aria-label={`Manage ${props.provider}`}
      data-provider-label={props.providerLabel}
    >
      <button onClick={props.onClose}>Close recovery</button>
    </div>
  ),
}))

const authMocks = vi.hoisted(() => ({
  principal: { uid: "user-a" },
  version: (): number => 0,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => authMocks.principal,
    accountScopedStateVersion: () => authMocks.version(),
  }),
}))

vi.mock("@/api/userDrafts", () => ({
  AgentDraftSchema: {},
  agentDraftPath: (id: string) => `/draft/${id}`,
  saveAgentDraft: (
    id: string,
    kg: string | null,
    prompt: string,
    metadata?: unknown
  ) => draftMocks.save(id, kg, prompt, metadata),
  deleteAgentDraft: (id: string, kg: string | null) =>
    draftMocks.remove(id, kg),
}))

vi.mock("@/hooks/useComposerDraft", async () => {
  const store = await vi.importActual<typeof import("@/lib/composerDrafts")>(
    "@/lib/composerDrafts"
  )
  const solid = await vi.importActual<typeof import("solid-js")>("solid-js")
  return {
    useComposerDraft: (options: {
      agentID: () => string
      kgID: () => string | null
      localOnly?: boolean
    }) => {
      const [revision, setRevision] = solid.createSignal(0)
      const [durable, setDurable] = solid.createSignal(true)
      const scope = () => ({
        accountVersion: authMocks.version(),
        uid: draftMocks.uid,
        agentID: options.agentID(),
        kgID: options.kgID(),
        ...(options.localOnly ? { localOnly: true } : {}),
      })
      const hydration = solid.createMemo(() => {
        revision()
        const current = scope()
        const local = store.readLocalDraft(current)
        const server = options.localOnly
          ? { prompt: "", updatedAt: 0 }
          : draftMocks.server[current.agentID]
        if (!local && server === undefined) return undefined
        return store.resolveDraftHydration(local, server)
      })
      return {
        scope,
        scopeKey: () => store.draftStorageKey(scope()),
        hydration,
        isLoading: () => false,
        isDurable: durable,
        save: (prompt: string, meta?: unknown) => {
          draftMocks.mirrorWrites.push({
            prompt,
            meta: meta as import("@/lib/composerDrafts").DraftMeta | undefined,
          })
          const saved = store.saveDraft(scope(), {
            prompt,
            updatedAt: (draftMocks.clock += 10),
            ...(meta ? { meta: meta as never } : {}),
          })
          draftMocks.writeOutcomes.push(saved)
          setDurable(saved)
          setRevision((value) => value + 1)
        },
        discard: () => {
          store.discardDraft(scope())
          setRevision((value) => value + 1)
        },
        discardSent: (
          captured: import("@/lib/composerDrafts").DraftScope,
          actionId: string
        ) => {
          // Match the hook's recording-first contract using the real ledger.
          store.rememberConfirmedConnectorIntent(captured, actionId)
          if (
            captured.uid !== authMocks.principal.uid ||
            captured.accountVersion !== authMocks.version() ||
            store.readLocalDraft(captured)?.meta?.connectorSend?.actionId !==
              actionId
          )
            return false
          store.discardDraft(captured)
          setRevision((value) => value + 1)
          return true
        },
      }
    },
  }
})

vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  fetchConnectorAttachment: mocks.attachmentFetch,
  backfillWhatsAppThread: mocks.backfillWhatsAppThread,
  setConnectorTyping: mocks.setTyping,
}))

const platformMessage = {
  id: "m1",
  messageId: "p1",
  senderId: "U1",
  senderName: "Maya Chen",
  text: "who owns the status page?",
  sentAt: "2026-08-29T09:00:00Z",
  isFromSelf: false,
  attachments: [],
}

vi.mock("@/hooks/useConnectorSendOrigins", () => ({
  useConnectorSendOrigins: () => (message: { messageId: string }) =>
    message.messageId === "p-agent"
      ? {
          kind: "workflow",
          name: "Launch updates",
          agentId: "",
          threadId: "",
          kgId: "",
          authorization: "always_allowed",
        }
      : undefined,
}))

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorMessages: (
    sessionID: () => string,
    opts?: {
      onSendSuccess?: (sent: any) => void
      onSendError?: (
        text: string,
        sessionID: string,
        actionId: string,
        files: File[],
        error?: unknown
      ) => unknown
    }
  ) => {
    mocks.threadSessionID = sessionID
    mocks.threadOnSendSuccess = opts?.onSendSuccess
    mocks.threadOnSendError = opts?.onSendError
    return {
      messages: () => mocks.messagesSource?.() ?? mocks.messages,
      refresh: mocks.threadRefresh,
      hasMore: () => false,
      fetchOlder: () => Promise.resolve(),
      isFetchingOlder: () => false,
      isPending: () => mocks.messagesPending,
      isError: () => mocks.messagesError,
      decision: () => "native" as const,
      send: mocks.threadSend,
      react: mocks.threadReact,
      reactionOptions: () => mocks.reactionOptions,
      edit: mocks.threadEdit,
      remove: mocks.threadRemove,
      isSending: () => mocks.threadSending,
      isMutating: () => false,
    }
  },
  useConnectorParticipants: (_session: unknown, enabled: () => boolean) => {
    mocks.participantsEnabled = enabled
    return {
      get isSuccess() {
        return !mocks.participantsPending
      },
      get isPending() {
        return mocks.participantsPending
      },
      get isFetching() {
        return mocks.participantsFetching
      },
      get dataUpdatedAt() {
        return enabled() && !mocks.participantsPending ? 1 : 0
      },
      get data() {
        return enabled() && !mocks.participantsPending ? mocks.participants : []
      },
    }
  },
  useConnectorConnections: () => ({
    isPending: false,
    data: [mocks.connection],
  }),
  useConnectorAutoSync: () => () => false,
}))

// chat_connectors / chat_connectors_send are retired; the surface reads no
// flag itself, and children keep their other flags on.
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

// The surface opens media in the app's viewer (a modal over the thread) rather
// than navigating to a new tab; the providers for both live in FullApp.
vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({
    mediaUrl: () => "",
    setMediaUrl: mocks.setMediaUrl,
    setMediaGallery: mocks.setMediaGallery,
    updateMediaGalleryItem: mocks.updateMediaGalleryItem,
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { imageViewer: "imageViewer" },
  useModal: () => ({
    createOpenHandler: (id: string) => () => mocks.openModal(id),
  }),
}))

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span data-testid="connector-logo" />,
}))

vi.mock("@/components/shell/Brand", () => ({
  AppMark: () => <svg data-testid="ditto-app-mark" />,
  Glyph: () => <svg data-testid="ditto-glyph" />,
  BrandIcon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children?: string }) => <div>{props.children}</div>,
}))

let sessionSeq = 0
const session = (overrides: Partial<Session> = {}): Session => ({
  // Unique per test: the surface persists the chosen mode per session id in a
  // module-level map for the app session, and tests must not share it.
  id: `external:telegram-test-${++sessionSeq}`,
  type: "external",
  title: "Aurora Launch Crew",
  status: "active",
  pinned: false,
  metadata: {
    source: "telegram",
    provider: "telegram",
    logoKey: "telegram",
    connector: "Telegram",
    chat: "Aurora Launch Crew",
  },
  createdAt: "2026-08-29T08:00:00Z",
  updatedAt: "2026-08-29T09:00:00Z",
  ...overrides,
})

const field = () =>
  screen.getByRole("textbox") as unknown as HTMLTextAreaElement

const composer = () => screen.getByTestId("connector-composer")

// The surface reads the shared query cache (contact labels), as it does under
// the app's root provider. Each render gets its own empty cache.
const render = (ui: () => JSX.Element) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return renderBare(() => (
    <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
  ))
}

const type = (value: string) => {
  fireEvent.input(field(), { target: { value } })
  flush()
}

const submitViaEnter = () => {
  fireEvent.keyDown(field(), { key: "Enter" })
  flush()
}

beforeEach(() => {
  mocks.setMediaGallery.mockClear()
  mocks.updateMediaGalleryItem.mockClear()
  localStorage.clear()
  draftMocks.uid = "user-a"
  authMocks.principal = { uid: "user-a" }
  authMocks.version = () => 0
  draftMocks.clock = 1_000
  draftMocks.mirrorWrites = []
  draftMocks.writeOutcomes = []
  draftMocks.server = {}
  draftMocks.save.mockClear()
  draftMocks.remove.mockClear()
  mocks.messagesSource = undefined
  mocks.threadSend.mockReset()
  mocks.threadReact.mockClear()
  mocks.threadEdit.mockReset()
  mocks.threadEdit.mockImplementation((messageId, text) =>
    Promise.resolve({ ...platformMessage, messageId, text, isFromSelf: true })
  )
  mocks.threadRemove.mockClear()
  mocks.threadRefresh.mockClear()
  mocks.backfillWhatsAppThread.mockReset()
  mocks.backfillWhatsAppThread.mockResolvedValue({ ok: { imported: 0 } })
  mocks.participantsPending = false
  mocks.participantsFetching = false
  mocks.participants = [
    {
      id: "1",
      name: "Maya Chen",
      username: "maya",
      isSelf: false,
      isBot: false,
    },
    { id: "2", name: "Brian White", username: "", isSelf: false, isBot: false },
  ]
  mocks.connection.capabilities = {
    canSend: true,
    canSendTyping: true,
    sendHint: "",
    sendMode: "user",
  }
  mocks.messages = [platformMessage]
  mocks.messagesPending = false
  mocks.messagesError = false
  mocks.threadSending = false
  mocks.setTyping.mockClear()
  resetConnectorTyping()
  mocks.attachmentFetch.mockReset()
  mocks.attachmentFetch.mockResolvedValue({
    ok: new Blob(["photo"], { type: "image/jpeg" }),
  })
  mocks.connection.provider = "telegram"
  mocks.threadOnSendError = undefined
})

describe("ConnectorChatSurface title ownership", () => {
  it.each(["slack", "discord"])(
    "leaves the %s title to the shared shell while retaining conversation controls",
    (provider) => {
      const label = provider === "slack" ? "#launch-week" : "#general"
      render(() => (
        <ConnectorChatSurface
          session={session({
            title: label,
            metadata: {
              source: provider,
              provider,
              logoKey: provider,
              connector: provider,
              chat: label,
            },
          })}
        />
      ))

      expect(screen.queryByRole("heading", { name: label })).toBeNull()
      expect(
        screen.getByRole("textbox", { name: `Message ${label}` })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("log", {
          name: `${provider} conversation in ${label}`,
        })
      ).toBeInTheDocument()
    }
  )
})

describe("ConnectorChatSurface send origins", () => {
  it("says what sent an agent's message, outside the bubble", () => {
    mocks.messages = [
      {
        ...platformMessage,
        id: "typed",
        messageId: "p-typed",
        isFromSelf: true,
      },
      {
        ...platformMessage,
        id: "agent",
        messageId: "p-agent",
        isFromSelf: true,
      },
    ]
    render(() => <ConnectorChatSurface session={session()} />)
    const labels = screen.getAllByTestId("connector-sent-by")
    expect(labels).toHaveLength(1)
    expect(labels[0]).toHaveTextContent(
      "Sent by Launch updates · Always allowed"
    )
    expect(labels[0].closest(".connector-bubble")).toBeNull()
  })
})

describe("ConnectorChatSurface live dock", () => {
  // FB-3: while a Live call is minimized the orb floats bottom-right and must
  // lift above this composer, so the composer has to register itself.
  it("registers its composer so the minimized Live orb clears Send", () => {
    const { container, unmount } = render(() => (
      <ConnectorChatSurface session={session()} />
    ))
    flush()

    const dock = container.querySelector(".connector-composer-dock")
    expect(dock).toBeInstanceOf(HTMLElement)
    expect(liveDockObstacles().has(dock as HTMLElement)).toBe(true)

    unmount()
    flush()
    expect(liveDockObstacles().has(dock as HTMLElement)).toBe(false)
  })
})

describe("ConnectorChatSurface initial scroll", () => {
  it("shows a private jump overlay when the reader moves into history", async () => {
    render(() => <ConnectorChatSurface session={session()} privateMode />)
    const scroller = document.querySelector<HTMLElement>(
      ".connector-chat-scroll"
    )!
    const state = { top: 500, height: 1000, viewport: 500 }
    Object.defineProperties(scroller, {
      scrollTop: {
        configurable: true,
        get: () => state.top,
        set: (value: number) => {
          state.top = Math.max(0, Math.min(value, 500))
        },
      },
      scrollHeight: { configurable: true, get: () => state.height },
      clientHeight: { configurable: true, get: () => state.viewport },
    })

    fireEvent.wheel(scroller, { deltaY: -100 })
    flush()
    state.top = 200
    fireEvent.scroll(scroller)
    flush()
    const jump = await screen.findByTestId("chat-jump-to-latest")
    // The overlay is not part of the composer deck.
    expect(jump.closest(".composer-context-deck")).toBeNull()

    fireEvent.click(jump)
    expect(state.top).toBe(500)
    await waitFor(() => {
      expect(screen.queryByTestId("chat-jump-to-latest")).toBeNull()
    })
  })

  it("keeps the newest message in view through layout scrolls until the reader scrolls", async () => {
    render(() => <ConnectorChatSurface session={session()} />)
    const scroller = document.querySelector<HTMLElement>(
      ".connector-chat-scroll"
    )!
    const state = { top: 30, height: 662, viewport: 500 }
    Object.defineProperties(scroller, {
      scrollTop: {
        configurable: true,
        get: () => state.top,
        set: (value: number) => {
          state.top = Math.max(
            0,
            Math.min(value, state.height - state.viewport)
          )
        },
      },
      scrollHeight: { configurable: true, get: () => state.height },
      clientHeight: { configurable: true, get: () => state.viewport },
    })

    // A browser layout scroll can land away from the bottom before images and
    // the mobile dock settle, without a wheel or touch gesture from the reader.
    scroller.dispatchEvent(new Event("scroll"))
    expect(state.top).toBe(162)

    // A stable-height programmatic scroll to an older row remains visible.
    state.top = 120
    scroller.dispatchEvent(new Event("scroll"))
    expect(state.top).toBe(120)

    fireEvent.wheel(scroller)
    flush()
    state.top = 80
    scroller.dispatchEvent(new Event("scroll"))
    expect(state.top).toBe(80)
  })
})

describe("ConnectorChatSurface attachments", () => {
  it("shows a status instead of an inert retry button for URL-less MP4", () => {
    render(() => (
      <ConnectorAttachmentView
        attachment={{ type: "video", name: "demo.mp4", url: "" }}
      />
    ))
    expect(screen.getByRole("status")).toHaveTextContent(
      "demo.mp4 · Attachment unavailable"
    )
    expect(
      screen.queryByRole("button", {
        name: "Attachment unavailable · Try again",
      })
    ).toBeNull()
    expect(mocks.attachmentFetch).not.toHaveBeenCalled()
  })

  it.each([
    ["video", "demo.mp4", "VIDEO"],
    ["audio", "note.ogg", "AUDIO"],
  ] as const)(
    "downloads an authenticated Telegram %s only when it is played",
    async (type, name, tagName) => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:telegram-media")
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
      mocks.attachmentFetch.mockResolvedValue({ ok: new Blob([type]) })
      const view = render(() => (
        <ConnectorAttachmentView
          attachment={{ type, name, url: "/api/telegram-media" }}
        />
      ))
      const play = screen.getByRole("button", { name: `Play ${type}: ${name}` })
      expect(mocks.attachmentFetch).not.toHaveBeenCalled()

      play.focus()
      const focus = vi.spyOn(HTMLElement.prototype, "focus")
      fireEvent.click(play)
      flush()
      fireEvent.click(play)
      const player = await screen.findByLabelText(name)
      expect(player.tagName).toBe(tagName)
      expect(player).toHaveAttribute("src", "blob:telegram-media")
      expect(player).toHaveAttribute("autoplay")
      expect(mocks.attachmentFetch).toHaveBeenCalledTimes(1)
      // jsdom does not treat a media element with controls as focusable.
      await waitFor(() => expect(focus.mock.instances).toContain(player))

      view.unmount()
      vi.restoreAllMocks()
    }
  )

  it("offers a retry when a played video fails to download", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:telegram-media")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    mocks.attachmentFetch
      .mockResolvedValueOnce({ err: new Error("offline") })
      .mockResolvedValueOnce({ ok: new Blob(["video"]) })
    const view = render(() => (
      <ConnectorAttachmentView
        attachment={{ type: "video", name: "demo.mp4", url: "/api/video" }}
      />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Play video: demo.mp4" })
    )
    fireEvent.click(await screen.findByRole("button", { name: /Try again/ }))
    expect((await screen.findByLabelText("demo.mp4")).tagName).toBe("VIDEO")
    view.unmount()
    vi.restoreAllMocks()
  })

  it("groups a message's images into a stable collage and opens the selected gallery image", async () => {
    const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
      {
        ...platformMessage,
        text: "Three photos",
        attachments: [
          { type: "image", name: "Wide", url: "data:image/png;base64,AA==" },
          {
            type: "image",
            name: "Portrait",
            url: "data:image/png;base64,AQ==",
          },
          { type: "image", name: "Square", url: "data:image/png;base64,Ag==" },
        ],
      },
    ])
    mocks.messagesSource = messages
    const currentSession = session()
    render(() => <ConnectorChatSurface session={currentSession} />)
    const collage = await screen.findByRole("group", {
      name: "3 image attachments",
    })
    expect(collage.querySelectorAll(".image-collage-tile")).toHaveLength(2)
    expect(
      collage.querySelector(".image-collage-featured img")
    ).toHaveAttribute("alt", "Wide")
    expect(
      collage.querySelectorAll(".connector-attachment.is-image")
    ).toHaveLength(3)
    const originalRow = collage.closest("[data-message-id]")
    const originalImages = [...collage.querySelectorAll("img")]
    fireEvent.click(
      collage.querySelectorAll<HTMLButtonElement>(
        ".connector-attachment-image-link"
      )[1]
    )
    flush()
    expect(mocks.setMediaGallery).toHaveBeenCalledWith(
      expect.stringContaining(platformMessage.id),
      [
        { filename: "Wide", url: "data:image/png;base64,AA==" },
        { filename: "Portrait", url: "data:image/png;base64,AQ==" },
        { filename: "Square", url: "data:image/png;base64,Ag==" },
      ],
      1
    )
    expect(mocks.openModal).toHaveBeenCalledWith("imageViewer")
    setMessages([
      {
        ...messages()[0],
        attachments: [
          ...(messages()[0].attachments as Array<Record<string, unknown>>),
        ].map((image) => ({ ...image })),
      },
    ])
    flush()
    const reconciled = screen.getByRole("group", {
      name: "3 image attachments",
    })
    expect(
      reconciled.querySelectorAll(".connector-attachment.is-image")
    ).toHaveLength(3)
    expect({
      row: reconciled.closest("[data-message-id]") === originalRow,
      collage: reconciled === collage,
      images: [...reconciled.querySelectorAll("img")].map(
        (image, index) => image === originalImages[index]
      ),
    }).toEqual({ row: true, collage: true, images: [true, true, true] })
  })
  it("fetches an offscreen authenticated gallery image and offers retry after failure", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const createURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:gallery-image")
    const revokeURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})
    let finishFirst!: (result: unknown) => void
    mocks.attachmentFetch
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve
          })
      )
      .mockResolvedValueOnce({ ok: new Blob(["image"]) })
    mocks.messages = [
      {
        ...platformMessage,
        attachments: [
          { type: "image", name: "Ready", url: "data:image/png;base64,AA==" },
          { type: "image", name: "Offscreen", url: "/api/offscreen-image" },
        ],
      },
    ]
    const view = render(() => <ConnectorChatSurface session={session()} />)
    const firstImage = await screen.findByRole("button", {
      name: "Open Ready, image 1 of 2",
    })
    fireEvent.click(firstImage)
    flush()
    fireEvent.click(firstImage)
    flush()
    expect(mocks.attachmentFetch).toHaveBeenCalledTimes(1)
    expect(mocks.attachmentFetch).toHaveBeenCalledWith(
      "/api/offscreen-image",
      expect.any(AbortSignal)
    )
    finishFirst({ err: new Error("temporary failure") })
    await waitFor(() =>
      expect(mocks.updateMediaGalleryItem).toHaveBeenCalledWith(
        expect.stringContaining(platformMessage.id),
        1,
        "",
        true
      )
    )
    const galleryItems = mocks.setMediaGallery.mock.calls[0][1] as Array<{
      retry?: () => void
    }>
    galleryItems[1].retry?.()
    await waitFor(() =>
      expect(mocks.updateMediaGalleryItem).toHaveBeenCalledWith(
        expect.stringContaining(platformMessage.id),
        1,
        "blob:gallery-image"
      )
    )
    expect(mocks.attachmentFetch).toHaveBeenCalledTimes(2)
    view.unmount()
    expect(revokeURL).toHaveBeenCalledWith("blob:gallery-image")
    createURL.mockRestore()
    revokeURL.mockRestore()
    vi.unstubAllGlobals()
  })
  it("keeps an undecodable optimistic attachment downloadable", async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})
    const view = render(() => (
      <ConnectorAttachmentView
        attachment={{
          type: "image",
          name: "photo.heic",
          url: "blob:optimistic",
        }}
      />
    ))
    fireEvent.error(await screen.findByRole("img", { name: "photo.heic" }))
    flush()
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Download attachment: photo.heic",
      })
    )
    flush()
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
    expect(mocks.attachmentFetch).not.toHaveBeenCalled()
    view.unmount()
    click.mockRestore()
  })

  it("revokes the old fetched blob and loads a refreshed URL", async () => {
    vi.spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:old")
      .mockReturnValueOnce("blob:new")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const [url, setURL] = createSignal("/api/old")
    const view = render(() => (
      <ConnectorAttachmentView
        attachment={{ type: "image", name: "photo.png", url: url() }}
      />
    ))
    expect(
      (await screen.findByRole("img", { name: "photo.png" })).getAttribute(
        "src"
      )
    ).toBe("blob:old")
    setURL("/api/new")
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("img", { name: "photo.png" }).getAttribute("src")
      ).toBe("blob:new")
    )
    expect(revoke).toHaveBeenCalledWith("blob:old")
    view.unmount()
    expect(revoke).toHaveBeenCalledWith("blob:new")
    vi.restoreAllMocks()
  })

  it.each([
    ["image", "photo.heic"],
    ["image", "scan.tiff"],
    ["video", "movie.mkv"],
    ["audio", "recording.flac"],
  ] as const)(
    "downloads undecodable %s files (%s) without fetching again",
    async (type, name) => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:original-file")
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {})
      const view = render(() => (
        <ConnectorAttachmentView
          attachment={{ type, name, url: "/api/attachment" }}
        />
      ))
      if (type !== "image") {
        fireEvent.click(
          screen.getByRole("button", { name: `Play ${type}: ${name}` })
        )
      }
      await waitFor(() =>
        expect(view.container.querySelector("img, video, audio")).toBeTruthy()
      )
      fireEvent.error(view.container.querySelector("img, video, audio")!)
      flush()
      fireEvent.click(
        await screen.findByRole("button", {
          name: `Download attachment: ${name}`,
        })
      )
      flush()
      await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
      const anchor = click.mock.instances[0] as HTMLAnchorElement
      expect(anchor.download).toBe(name)
      expect(anchor.href).toBe("blob:original-file")
      expect(mocks.attachmentFetch).toHaveBeenCalledTimes(1)
      view.unmount()
      vi.restoreAllMocks()
    }
  )

  it.each(["report.pdf", "REPORT.PDF"])(
    "previews %s without downloading",
    async (name) => {
      vi.spyOn(URL, "createObjectURL")
        .mockReturnValueOnce("blob:document")
        .mockReturnValueOnce("blob:viewer")
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {})
      const view = render(() => (
        <ConnectorAttachmentView
          attachment={{ type: "file", name, url: "/api/document" }}
        />
      ))
      expect(mocks.attachmentFetch).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name }))
      flush()
      await waitFor(() =>
        expect(mocks.setMediaUrl).toHaveBeenCalledWith("blob:viewer", {
          ownedObjectURL: true,
          contentType: "application/pdf",
          filename: name,
        })
      )
      expect(mocks.openModal).toHaveBeenCalledWith("imageViewer")
      expect(click).not.toHaveBeenCalled()
      view.unmount()
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:document")
      expect(URL.revokeObjectURL).not.toHaveBeenCalledWith("blob:viewer")
      vi.restoreAllMocks()
    }
  )

  it.each(["reconcile", "unmount"])(
    "does not open a cached PDF after attachment %s",
    async (action) => {
      vi.spyOn(URL, "createObjectURL")
        .mockReturnValueOnce("blob:document")
        .mockReturnValueOnce("blob:viewer")
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
      const [url, setURL] = createSignal("/api/document")
      const view = render(() => (
        <ConnectorAttachmentView
          attachment={{ type: "file", name: "report.pdf", url: url() }}
        />
      ))
      fireEvent.click(screen.getByRole("button", { name: "report.pdf" }))
      await waitFor(() => expect(mocks.openModal).toHaveBeenCalled())
      mocks.openModal.mockClear()
      mocks.setMediaUrl.mockClear()
      // A cached load still yields at await; replace the attachment before
      // that continuation can hand its revoked URL to the viewer.
      fireEvent.click(screen.getByRole("button", { name: "report.pdf" }))
      if (action === "reconcile") {
        setURL("/api/replaced")
        flush()
      } else view.unmount()
      await Promise.resolve()
      expect(mocks.openModal).not.toHaveBeenCalled()
      expect(mocks.setMediaUrl).not.toHaveBeenCalled()
      view.unmount()
      vi.restoreAllMocks()
    }
  )

  it.each([
    "sheet.xlsx",
    "document.docx",
    "slides.pptx",
    "archive.zip",
    "source.rs",
    "unknown.custom",
  ])("downloads %s as an ordinary file", async (name) => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:document")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})
    const view = render(() => (
      <ConnectorAttachmentView
        attachment={{ type: "file", name, url: "/api/document" }}
      />
    ))
    expect(mocks.attachmentFetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name }))
    flush()
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
    expect((click.mock.instances[0] as HTMLAnchorElement).download).toBe(name)
    view.unmount()
    vi.restoreAllMocks()
  })

  it("discards an old request when reconciliation replaces the attachment URL", async () => {
    const create = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:current")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    let finishOld!: (value: unknown) => void
    mocks.attachmentFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve
        })
    )
    const [url, setURL] = createSignal("/api/old")
    const view = render(() => (
      <ConnectorAttachmentView
        attachment={{ type: "image", name: "photo.png", url: url() }}
      />
    ))
    await waitFor(() => expect(mocks.attachmentFetch).toHaveBeenCalledTimes(1))
    const oldSignal = mocks.attachmentFetch.mock.calls[0][1] as AbortSignal
    setURL("/api/new")
    flush()
    expect(
      (await screen.findByRole("img", { name: "photo.png" })).getAttribute(
        "src"
      )
    ).toBe("blob:current")
    expect(oldSignal.aborted).toBe(true)
    finishOld({ ok: new Blob(["old"]) })
    await Promise.resolve()
    expect(create).toHaveBeenCalledTimes(1)
    expect(mocks.attachmentFetch).toHaveBeenLastCalledWith(
      "/api/new",
      expect.any(AbortSignal)
    )
    view.unmount()
    vi.restoreAllMocks()
  })

  it("loads authenticated Telegram images and renders the actual media", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:telegram-photo")
    const revokeObjectURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})
    mocks.messages = [
      {
        ...platformMessage,
        text: "",
        attachments: [
          {
            type: "image",
            name: "",
            url: "/api/v5/users/u/connector-threads/t/messages/1/attachments/0",
          },
        ],
      },
    ]

    const view = render(() => <ConnectorChatSurface session={session()} />)
    const image = await screen.findByRole("img", { name: "Image attachment" })
    expect(image.getAttribute("src")).toBe("blob:telegram-photo")
    expect(mocks.attachmentFetch).toHaveBeenCalledWith(
      "/api/v5/users/u/connector-threads/t/messages/1/attachments/0",
      expect.any(AbortSignal)
    )

    // Tapping a chat photo opens it in the app's viewer, over the thread —
    // not in a new tab, which loses the reader's place in the conversation.
    fireEvent.click(
      screen.getByRole("button", { name: "Open image attachment" })
    )
    flush()
    expect(mocks.setMediaUrl).toHaveBeenCalledWith("blob:telegram-photo")
    expect(mocks.openModal).toHaveBeenCalledWith("imageViewer")
    expect(
      document.querySelector(
        'a[target="_blank"].connector-attachment-image-link'
      )
    ).toBeNull()

    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:telegram-photo")
    createObjectURL.mockRestore()
    revokeObjectURL.mockRestore()
  })

  it("never downloads a Telegram video near the viewport until it is played, and keeps it playing through transcript updates", async () => {
    const observers: Array<{
      cb: IntersectionObserverCallback
      elements: Set<Element>
      disconnected: boolean
    }> = []
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private state: (typeof observers)[number]
        constructor(cb: IntersectionObserverCallback) {
          this.state = { cb, elements: new Set(), disconnected: false }
          observers.push(this.state)
        }
        observe(el: Element) {
          this.state.elements.add(el)
        }
        unobserve(el: Element) {
          this.state.elements.delete(el)
        }
        disconnect() {
          this.state.disconnected = true
          this.state.elements.clear()
        }
      }
    )
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })

    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:telegram-video")
    const revokeObjectURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})
    let resolveFetch!: (value: { ok: Blob }) => void
    mocks.attachmentFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve
        })
    )

    const videoURL =
      "/api/v5/users/u/connector-threads/external:telegram-channel-1/messages/215060/attachments/0"
    const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
      {
        ...platformMessage,
        id: "row-video-1",
        messageId: "215060",
        text: "",
        attachments: [{ type: "video", name: "nerds-demo.mp4", url: videoURL }],
      },
    ])
    mocks.messagesSource = messages
    const currentSession = session()
    const view = render(() => <ConnectorChatSurface session={currentSession} />)

    // A transcript refresh before playback must keep the play button working.
    setMessages([
      {
        ...platformMessage,
        id: "row-video-1",
        messageId: "215060",
        text: "",
        attachments: [{ type: "video", name: "nerds-demo.mp4", url: videoURL }],
      },
      {
        ...platformMessage,
        id: "row-text-2",
        messageId: "215061",
        text: "it's from the live app",
        sentAt: "2026-10-01T12:01:00Z",
        attachments: [],
      },
    ])
    flush()

    for (const observer of observers) {
      for (const target of [...observer.elements]) {
        observer.cb(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          {} as IntersectionObserver
        )
      }
    }
    flush()
    expect(mocks.attachmentFetch).not.toHaveBeenCalled()

    const play = screen.getByRole("button", {
      name: "Play video: nerds-demo.mp4",
    })
    const target = play.closest(".connector-attachment")!
    expect(target.classList.contains("is-video-loading")).toBe(true)
    fireEvent.click(play)

    await waitFor(() => expect(mocks.attachmentFetch).toHaveBeenCalledTimes(1))
    const signal = mocks.attachmentFetch.mock.calls[0][1] as AbortSignal

    // A reaction / new message arriving mid-download must not abort the video fetch.
    setMessages([
      {
        ...platformMessage,
        id: "row-video-1",
        messageId: "215060",
        text: "",
        reactions: [{ emoji: "🔥", count: 1, reactedBySelf: false }],
        attachments: [{ type: "video", name: "nerds-demo.mp4", url: videoURL }],
      },
      {
        ...platformMessage,
        id: "row-text-2",
        messageId: "215061",
        text: "it's from the live app",
        sentAt: "2026-10-01T12:01:00Z",
        attachments: [],
      },
    ])
    flush()
    expect(signal.aborted).toBe(false)
    expect(mocks.attachmentFetch).toHaveBeenCalledTimes(1)

    resolveFetch({ ok: new Blob(["mp4"], { type: "video/mp4" }) })
    const video = await screen.findByLabelText("nerds-demo.mp4")
    expect(video.tagName).toBe("VIDEO")
    expect(video.getAttribute("src")).toBe("blob:telegram-video")
    expect(video.hasAttribute("playsinline")).toBe(true)
    expect(target.classList.contains("is-video-loading")).toBe(false)

    // Another transcript update after playback is ready must not revoke the
    // playing video's blob URL or reset it back to "Loading attachment…".
    setMessages([
      {
        ...platformMessage,
        id: "row-video-1",
        messageId: "215060",
        text: "",
        reactions: [{ emoji: "🔥", count: 2, reactedBySelf: true }],
        attachments: [{ type: "video", name: "nerds-demo.mp4", url: videoURL }],
      },
      {
        ...platformMessage,
        id: "row-text-2",
        messageId: "215061",
        text: "it's from the live app",
        sentAt: "2026-10-01T12:01:00Z",
        attachments: [],
      },
    ])
    flush()
    expect(revokeObjectURL).not.toHaveBeenCalled()
    expect(mocks.attachmentFetch).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText("nerds-demo.mp4").getAttribute("src")).toBe(
      "blob:telegram-video"
    )

    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:telegram-video")
    createObjectURL.mockRestore()
    revokeObjectURL.mockRestore()
  })

  /**
   * What the Slack bug looked like: a chat app handed out an image URL that
   * only a browser carrying that app's own session can open, so the thread
   * showed the browser's broken-image icon with "image.png" beside it. The
   * backend now proxies those files, but no attachment should ever be able to
   * leave a broken image in the transcript — an image that will not decode
   * becomes the retryable "unavailable" chip.
   */
  it("replaces media that will not load with a retryable chip", async () => {
    mocks.messages = [
      {
        ...platformMessage,
        text: "",
        attachments: [
          {
            type: "image",
            name: "image.png",
            url: "https://files.slack.com/files-pri/T1-F1/image.png",
          },
        ],
      },
    ]

    render(() => <ConnectorChatSurface session={session()} />)
    const image = await screen.findByRole("img", { name: "image.png" })
    // A direct provider URL is used as-is, so nothing was fetched through the
    // authenticated route and the failure can only surface as a load error.
    expect(mocks.attachmentFetch).not.toHaveBeenCalled()
    fireEvent.error(image)
    flush()

    const chip = await screen.findByRole("button", {
      name: "Attachment unavailable · Try again",
    })
    expect(chip.getAttribute("title")).toBe("Attachment unavailable")
    expect(screen.queryByRole("img", { name: "image.png" })).toBeNull()

    // Try again re-runs the load rather than sitting on the cached URL.
    fireEvent.click(chip)
    flush()
    expect(await screen.findByRole("img", { name: "image.png" })).toBeTruthy()
  })

  /**
   * The error event carries the element's *resolved* src, which is absolute
   * even when the attachment URL was not. Comparing the raw strings would make
   * a relative provider URL fail silently and leave the broken image up.
   */
  it("surfaces a load failure for an attachment URL that was not absolute", async () => {
    mocks.messages = [
      {
        ...platformMessage,
        text: "",
        attachments: [
          { type: "image", name: "shared.png", url: "/media/shared.png" },
        ],
      },
    ]

    render(() => <ConnectorChatSurface session={session()} />)
    const image = await screen.findByRole("img", { name: "shared.png" })
    fireEvent.error(image)
    flush()

    expect(
      await screen.findByRole("button", {
        name: "Attachment unavailable \u00b7 Try again",
      })
    ).toBeTruthy()
  })
})

/**
 * The Thread | Ditto toggle is the only affordance that tells a user where
 * their next keystroke goes, so it is unconditional by contract: no message
 * state, capability, or in-flight send may remove it from the composer.
 */
describe("ConnectorChatSurface WhatsApp history recovery", () => {
  const whatsappSession = () =>
    session({
      metadata: {
        provider: "whatsapp",
        threadId: "15551234567@s.whatsapp.net",
        threadKind: "dm",
        connector: "WhatsApp",
      },
    })

  it("explains when a listed chat has no recoverable messages", async () => {
    mocks.messages = []
    const selected = whatsappSession()
    render(() => <ConnectorChatSurface session={selected} />)
    await waitFor(() =>
      expect(mocks.backfillWhatsAppThread).toHaveBeenCalledWith(
        selected.id,
        "15551234567@s.whatsapp.net"
      )
    )
    expect(
      await screen.findByText(
        /WhatsApp may not provide messages from before this connection/
      )
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Try importing history" })
    ).toBeTruthy()
  })

  it("refreshes the transcript when WhatsApp supplies history", async () => {
    mocks.messages = []
    mocks.backfillWhatsAppThread.mockResolvedValue({ ok: { imported: 2 } })
    const selected = whatsappSession()
    render(() => <ConnectorChatSurface session={selected} />)
    await waitFor(() => expect(mocks.threadRefresh).toHaveBeenCalledTimes(1))
  })

  it("requests older WhatsApp history after the local pages are exhausted", async () => {
    const selected = whatsappSession()
    mocks.backfillWhatsAppThread.mockResolvedValue({ ok: { imported: 2 } })
    render(() => <ConnectorChatSurface session={selected} />)
    expect(mocks.backfillWhatsAppThread).not.toHaveBeenCalled()
    fireEvent.wheel(document.querySelector(".connector-chat-scroll")!, {
      deltaY: -100,
    })
    flush()
    await waitFor(() =>
      expect(mocks.backfillWhatsAppThread).toHaveBeenCalledWith(
        selected.id,
        "15551234567@s.whatsapp.net"
      )
    )
    await waitFor(() => expect(mocks.threadRefresh).toHaveBeenCalledTimes(1))
  })

  it("stops offering older history after WhatsApp returns no messages", async () => {
    const selected = whatsappSession()
    render(() => <ConnectorChatSurface session={selected} />)
    fireEvent.wheel(document.querySelector(".connector-chat-scroll")!, {
      deltaY: -100,
    })
    flush()
    await waitFor(() =>
      expect(mocks.backfillWhatsAppThread).toHaveBeenCalledTimes(1)
    )
    fireEvent.wheel(document.querySelector(".connector-chat-scroll")!, {
      deltaY: -100,
    })
    expect(mocks.backfillWhatsAppThread).toHaveBeenCalledTimes(1)
  })
})

describe("ConnectorChatSurface mode toggle is always visible", () => {
  const expectToggleVisible = () => {
    expect(screen.getByRole("group", { name: "Send to" })).toBeTruthy()
    expect(screen.getByTestId("composer-mode-thread")).toBeTruthy()
    expect(screen.getByTestId("composer-mode-ditto")).toBeTruthy()
  }

  it("renders in an empty thread with no messages at all", () => {
    mocks.messages = []
    render(() => <ConnectorChatSurface session={session()} />)
    expectToggleVisible()
  })

  it("renders while the messages query is still pending", () => {
    mocks.messages = []
    mocks.messagesPending = true
    render(() => <ConnectorChatSurface session={session()} />)
    expectToggleVisible()
  })

  it("renders when the messages query errored", () => {
    mocks.messages = []
    mocks.messagesError = true
    render(() => <ConnectorChatSurface session={session()} />)
    expectToggleVisible()
  })

  it("opens provider management over a blocked chat and keeps the draft on close", () => {
    mocks.connection.capabilities = {
      canSend: false,
      sendHint: "Reconnect Telegram to enable sending",
      sendMode: "read_only",
    }
    render(() => <ConnectorChatSurface session={session()} />)
    const composer = screen.getByRole("textbox")
    fireEvent.input(composer, { target: { value: "Keep this unsent draft" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Manage connection" }))
    flush()
    expect(
      screen.getByRole("dialog", { name: "Manage telegram" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Close recovery" }))
    flush()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox")).toBe(composer)
    expect(composer).toHaveValue("Keep this unsent draft")
    expect(mocks.threadSend).not.toHaveBeenCalled()
  })

  it("renders in a read-only thread, with Thread visibly disabled + hinted", () => {
    mocks.connection.capabilities = {
      canSend: false,
      sendHint: "Reconnect Telegram to enable sending",
      sendMode: "read_only",
    }
    render(() => <ConnectorChatSurface session={session()} />)
    expectToggleVisible()
    const threadToggle = screen.getByTestId(
      "composer-mode-thread"
    ) as unknown as HTMLButtonElement
    // Disabled, never hidden: the user must still see where Thread went.
    expect(threadToggle.disabled).toBe(true)
    expect(threadToggle.title).toBe("Reconnect Telegram to enable sending")
  })

  it("only exposes disabled native dock state in the native destination", () => {
    mocks.connection.capabilities = {
      canSend: false,
      sendHint: "Reconnect Telegram to enable sending",
      sendMode: "read_only",
    }
    const [privateMode, setPrivateMode] = createSignal(false)
    render(() => (
      <ConnectorChatSurface session={session()} privateMode={privateMode()} />
    ))
    const native = screen.getByTestId("connector-composer")
    expect(native).toHaveAttribute("data-composer-disabled", "true")
    setPrivateMode(true)
    flush()
    expect(native).not.toBeVisible()
    expect(native).not.toHaveAttribute("data-composer-disabled")
    setPrivateMode(false)
    flush()
    expect(native).toBeVisible()
    expect(native).toHaveAttribute("data-composer-disabled", "true")
    expect(
      screen.getByText("Reconnect Telegram to enable sending")
    ).toBeVisible()
  })

  it("renders mid-stream while a platform send is in flight", () => {
    mocks.threadSending = true
    render(() => <ConnectorChatSurface session={session()} />)
    expectToggleVisible()
  })

  it("keeps both destinations visible while the user is typing", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    field().focus()
    fireEvent.input(field(), { target: { value: "typing a reply" } })
    flush()

    expect(screen.getByTestId("composer-mode-thread")).toBeVisible()
    expect(screen.getByTestId("composer-mode-ditto")).toBeVisible()
  })

  it("keeps the toggle in the loading skeleton so it never blinks out", () => {
    render(() => <ConnectorChatSkeleton />)
    expect(document.querySelector(".connector-mode-toggle")).toBeTruthy()
  })
})

describe("ConnectorChatSurface Ditto ChatFeed handoff", () => {
  it("unmounts an active voice recorder when switching to Ditto", async () => {
    const [privateMode, setPrivateMode] = createSignal(false)
    render(() => (
      <ConnectorChatSurface
        session={session()}
        privateMode={privateMode()}
        onOpenDittoChat={() => setPrivateMode(true)}
      />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Add context or action" }),
      { button: 0, pointerType: "mouse" }
    )
    flush()
    fireEvent.pointerUp(await screen.findByTestId("composer-record"), {
      button: 0,
    })
    flush()
    expect(screen.getByTestId("active-voice-recorder")).toBeInTheDocument()
    fireEvent.click(screen.getByTestId("composer-mode-ditto"))
    flush()
    expect(
      screen.queryByTestId("active-voice-recorder")
    ).not.toBeInTheDocument()
    expect(mocks.recorderCleanup).toHaveBeenCalledTimes(1)
    setPrivateMode(false)
    flush()
    expect(
      screen.queryByTestId("active-voice-recorder")
    ).not.toBeInTheDocument()
  })

  it.each([
    new Date("2026-09-23T03:00:00Z"),
    "2026-09-23T03:00:00Z",
    1790132400000,
    "invalid-timestamp",
  ])(
    "keeps platform rows mounted and inserts a private pair with timestamp %s",
    async (timestamp) => {
      const [privateMode, setPrivateMode] = createSignal(false)
      const [pairs, setPairs] = createSignal<Memory[]>([])
      render(() => (
        <ConnectorChatSurface
          session={session()}
          privateMode={privateMode()}
          onOpenDittoChat={() => setPrivateMode(true)}
          privateMessages={pairs()}
          renderPrivateMessage={(pair) => (
            <div data-testid="standard-pair">
              {pair.input?.[0]?.content} {pair.output?.[0]?.content}
            </div>
          )}
        />
      ))
      type("unsent platform draft")
      const row = document.querySelector(
        `[data-message-id="${platformMessage.messageId}"]`
      )
      fireEvent.click(screen.getByTestId("composer-mode-ditto"))
      flush()
      expect(composer()).not.toBeVisible()
      expect(
        document.querySelector(
          `[data-message-id="${platformMessage.messageId}"]`
        )
      ).toBe(row)
      setPairs([
        {
          id: "private-1",
          score: 0,
          vector_distance: 0,
          depth: 0,
          // JSON-restored history can bypass the API schema's Date coercion.
          timestamp: timestamp as Date,
          input: [{ type: "text", content: "Summarize this thread" }],
          output: [{ type: "text", content: "Here is the summary" }],
        },
      ])
      flush()
      await waitFor(() =>
        expect(screen.getAllByTestId("standard-pair")).toHaveLength(1)
      )
      expect(screen.getByTestId("standard-pair")).toHaveTextContent(
        "Summarize this thread Here is the summary"
      )
      // ChatFeed owns the persistent destination toggle outside this surface.
      setPrivateMode(false)
      flush()
      expect(field()).toHaveValue("unsent platform draft")
      expect(screen.getAllByTestId("standard-pair")).toHaveLength(1)
      expect(mocks.threadSend).not.toHaveBeenCalled()
    }
  )

  it("opens the regular Ditto ChatFeed without changing the platform composer", () => {
    const onOpenDittoChat = vi.fn()
    render(() => (
      <ConnectorChatSurface
        session={session()}
        onOpenDittoChat={onOpenDittoChat}
      />
    ))
    const button = screen.getByTestId("composer-mode-ditto")
    button.focus()
    fireEvent.click(button)
    flush()
    expect(onOpenDittoChat).toHaveBeenCalledOnce()
    expect(composer()).toHaveAttribute("data-mode", "thread")
    expect(field()).not.toHaveFocus()
  })

  it("defaults to Thread mode and routes sends ONLY to the platform", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    expect(composer().getAttribute("data-mode")).toBe("thread")
    type("shipping now")
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith("shipping now", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "",
      mentions: [],
    })
  })

  it("keeps the Ditto handoff available when platform sending is read-only", () => {
    mocks.connection.capabilities = {
      canSend: false,
      sendHint: "Reconnect Slack to enable sending",
      sendMode: "read_only",
    }
    const onOpenDittoChat = vi.fn()
    render(() => (
      <ConnectorChatSurface
        session={session()}
        onOpenDittoChat={onOpenDittoChat}
      />
    ))
    fireEvent.click(screen.getByTestId("composer-mode-ditto"))
    flush()
    expect(onOpenDittoChat).toHaveBeenCalledOnce()
    expect(screen.getByTestId("composer-mode-thread")).toBeDisabled()
  })

  it("treats @Ditto as ordinary platform text instead of a hidden send path", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    expect(composer().getAttribute("data-mode")).toBe("thread")
    type("@Ditto what did we decide?")
    expect(composer().getAttribute("data-mode")).toBe("thread")
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith(
      "@Ditto what did we decide?",
      expect.any(Object)
    )
  })

  it("deleting the @ditto prefix reverts to the previous mode", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    type("@ditto hm")
    expect(composer().getAttribute("data-mode")).toBe("thread")
    type("hm actually")
    expect(composer().getAttribute("data-mode")).toBe("thread")
  })

  it("does not send on Enter during IME composition", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    type("こんにちは")
    fireEvent.keyDown(field(), { key: "Enter", isComposing: true })
    flush()
    expect(mocks.threadSend).not.toHaveBeenCalled()
    expect(field().value).toBe("こんにちは")
  })

  it("offers inline recovery after timeout and retries the persisted operation", () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    type("Retain this reply")
    submitViaEnter()
    const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
    const action = mocks.threadOnSendError?.(
      "Retain this reply",
      active.id,
      actionId,
      [],
      new DOMException("technical sentinel", "TimeoutError")
    )
    flush()
    expect(action).toBe(false)
    expect(screen.getByTestId("connector-send-recovery")).toHaveTextContent(
      "Send not confirmed. Your draft is still here."
    )
    expect(screen.queryByText("technical sentinel")).toBeNull()
    expect(field()).toHaveValue("Retain this reply")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).toBe(actionId)
    mocks.threadOnSendSuccess?.({
      text: "Retain this reply",
      sessionID: active.id,
      actionId,
      files: [],
      replyToMessageId: "",
      mentions: [],
    })
    flush()
    expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
    expect(field()).toHaveValue("")
  })

  it.each([false, true])(
    "reconciles a receipt after remount and preserves newer input=%s",
    async (newer) => {
      const active = session()
      const [messages, setMessages] = createSignal([platformMessage])
      mocks.messagesSource = messages
      let view = render(() => <ConnectorChatSurface session={active} />)
      type("Restored unconfirmed send")
      submitViaEnter()
      const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
      mocks.threadOnSendError?.(
        "Restored unconfirmed send",
        active.id,
        actionId,
        []
      )
      flush()
      view.unmount()
      view = render(() => <ConnectorChatSurface session={active} />)
      expect(screen.getByTestId("connector-send-recovery")).toBeVisible()
      if (newer) type("Preserve this newer input")
      setMessages([
        ...messages(),
        {
          ...platformMessage,
          id: "restored-receipt",
          messageId: "restored-provider-receipt",
          clientActionId: actionId,
          text: "Restored unconfirmed send",
          isFromSelf: true,
        },
      ])
      flush()
      await Promise.resolve()
      flush()
      expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
      expect(field()).toHaveValue(newer ? "Preserve this newer input" : "")
      expect(mocks.threadSend).toHaveBeenCalledOnce()
      type("Restored unconfirmed send")
      submitViaEnter()
      expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).not.toBe(
        actionId
      )
    }
  )

  it("keeps a newer send when a restored receipt cleanup is already queued", async () => {
    const active = session()
    const [messages, setMessages] = createSignal([platformMessage])
    mocks.messagesSource = messages
    let view = render(() => <ConnectorChatSurface session={active} />)
    type("Older restored send")
    submitViaEnter()
    const older = mocks.threadSend.mock.calls[0][1].retryActionId
    mocks.threadOnSendError?.("Older restored send", active.id, older, [])
    flush()
    view.unmount()
    view = render(() => <ConnectorChatSurface session={active} />)
    setMessages([
      ...messages(),
      {
        ...platformMessage,
        id: "older-receipt",
        messageId: "older-provider",
        clientActionId: older,
        isFromSelf: true,
      },
    ])
    flush()
    type("Newer active send")
    submitViaEnter()
    const newer = mocks.threadSend.mock.calls[1][1].retryActionId
    await Promise.resolve()
    flush()
    // The newer send emptied the box itself; the older receipt's queued
    // cleanup must not raise a recovery banner over it.
    expect(field()).toHaveValue("")
    expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
    mocks.threadOnSendSuccess?.({
      text: "Newer active send",
      sessionID: active.id,
      actionId: newer,
      files: [],
      replyToMessageId: "",
      mentions: [],
    })
    flush()
    type("Older restored send")
    submitViaEnter()
    expect(mocks.threadSend.mock.calls[2][1].retryActionId).not.toBe(older)
  })

  it("restores the failed draft's retry notice after switching threads", () => {
    const active = session()
    const other = session()
    const [current, setCurrent] = createSignal(active)
    render(() => <ConnectorChatSurface session={current()} />)
    type("Unconfirmed thread reply")
    submitViaEnter()
    const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
    mocks.threadOnSendError?.(
      "Unconfirmed thread reply",
      active.id,
      actionId,
      []
    )
    flush()
    expect(screen.getByTestId("connector-send-recovery")).toBeVisible()
    setCurrent(other)
    flush()
    expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
    setCurrent(active)
    flush()
    expect(field()).toHaveValue("Unconfirmed thread reply")
    expect(screen.getByTestId("connector-send-recovery")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).toBe(actionId)
  })

  it.each([false, true])(
    "accepts a late canonical receipt and preserves newer text=%s",
    async (newer) => {
      const active = session()
      const [messages, setMessages] = createSignal([platformMessage])
      mocks.messagesSource = messages
      render(() => <ConnectorChatSurface session={active} />)
      type("Late delivery")
      submitViaEnter()
      const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
      mocks.threadOnSendError?.("Late delivery", active.id, actionId, [])
      flush()
      expect(screen.getByTestId("connector-send-recovery")).toBeVisible()
      if (newer) type("Keep this newer draft")
      setMessages([
        ...messages(),
        {
          ...platformMessage,
          id: "late-row",
          messageId: "late-message",
          clientActionId: actionId,
          text: "Late delivery",
          isFromSelf: true,
        },
      ])
      flush()
      await Promise.resolve()
      flush()
      expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
      expect(field()).toHaveValue(newer ? "Keep this newer draft" : "")
      expect(mocks.threadSend).toHaveBeenCalledTimes(1)
    }
  )

  it("hides recovery when the draft changes or the user edits a message", () => {
    const active = session()
    mocks.messages = [{ ...platformMessage, isFromSelf: true }]
    render(() => <ConnectorChatSurface session={active} />)
    type("Uncertain send")
    submitViaEnter()
    const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
    mocks.threadOnSendError?.("Uncertain send", active.id, actionId, [])
    flush()
    expect(screen.getByTestId("connector-send-recovery")).toBeVisible()
    fireEvent.click(screen.getAllByTestId("action-more")[0])
    flush()
    fireEvent.click(screen.getByTestId("action-edit"))
    flush()
    expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
    flush()
    expect(screen.getByTestId("connector-send-recovery")).toBeVisible()
    type("Different intent")
    expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
  })

  it("reuses the failed send id only for the unchanged restored draft", () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)

    type("ship release")
    submitViaEnter()
    const original = mocks.threadSend.mock.calls[0][1].retryActionId
    mocks.threadOnSendError?.("ship release", active.id, original, [])
    flush()
    expect(field().value).toBe("ship release")

    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenLastCalledWith("ship release", {
      files: [],
      retryActionId: original,
      replyToMessageId: "",
      mentions: [],
    })

    mocks.threadOnSendError?.("ship release", active.id, original, [])
    flush()
    type("ship release tomorrow")
    submitViaEnter()
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).not.toBe(
      original
    )
    expect(mocks.threadSend).toHaveBeenLastCalledWith("ship release tomorrow", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "",
      mentions: [],
    })

    const edited = mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId
    mocks.threadOnSendError?.("ship release tomorrow", active.id, edited, [])
    flush()
    type("ship release!")
    type("ship release")
    submitViaEnter()
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).not.toBe(
      edited
    )
    expect(mocks.threadSend).toHaveBeenLastCalledWith("ship release", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "",
      mentions: [],
    })
  })

  it.each(["no-op input", "round-trip input"])(
    "keeps the uncertain operation through %s and remount",
    async (change) => {
      const active = session()
      let view = render(() => <ConnectorChatSurface session={active} />)
      type("Uncertain original")
      submitViaEnter()
      const sent = mocks.threadSend.mock.calls[0]
      if (change === "round-trip input") type("Temporary change")
      type("Uncertain original")
      mocks.threadOnSendError?.(sent[0], active.id, sent[1].retryActionId, [])
      flush()
      view.unmount()
      view = render(() => <ConnectorChatSurface session={active} />)
      expect(field().value).toBe("Uncertain original")
      expect(screen.getByTestId("connector-send-recovery")).toBeVisible()
      submitViaEnter()
      expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).toBe(
        sent[1].retryActionId
      )
    }
  )

  it.each([false, true])(
    "keeps Escape's reply dismissal across reload and only retries the exact reply payload, restore=%s",
    async (restore) => {
      const active = session()
      let view = render(() => <ConnectorChatSurface session={active} />)
      fireEvent.click(screen.getByTestId("action-reply"))
      flush()
      type("Uncertain reply")
      submitViaEnter()
      const sent = mocks.threadSend.mock.calls[0]
      expect(screen.queryByTestId("composer-context")).toBeNull()
      mocks.threadOnSendError?.(sent[0], active.id, sent[1].retryActionId, [])
      flush()
      // The failed send comes back whole, reply target included.
      expect(field().value).toBe("Uncertain reply")
      expect(screen.getByTestId("composer-context")).toBeTruthy()
      fireEvent.keyDown(field(), { key: "Escape" })
      flush()
      expect(screen.queryByTestId("composer-context")).toBeNull()
      view.unmount()
      view = render(() => <ConnectorChatSurface session={active} />)
      expect(screen.queryByTestId("composer-context")).toBeNull()
      if (restore) fireEvent.click(screen.getByTestId("action-reply"))
      flush()
      submitViaEnter()
      const retried = mocks.threadSend.mock.calls.at(-1)![1]
      expect(retried.replyToMessageId).toBe(
        restore ? platformMessage.messageId : ""
      )
      if (restore) expect(retried.retryActionId).toBe(sent[1].retryActionId)
      else expect(retried.retryActionId).not.toBe(sent[1].retryActionId)
    }
  )

  it("clears the draft when the surface switches to another thread", () => {
    const [current, setCurrent] = createSignal(session())
    render(() => <ConnectorChatSurface session={current()} />)
    type("half-typed message")
    expect(field().value).toBe("half-typed message")
    setCurrent(session())
    flush()
    expect(field().value).toBe("")
  })

  it("does not render a second custom private conversation inside the connector stream", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    expect(screen.queryByTestId("private-exchange")).toBeNull()
    expect(screen.getByText("who owns the status page?")).toBeInTheDocument()
  })
})

describe("ConnectorChatSurface Slack and Discord send parity", () => {
  it("renders the reported group-DM mentions using response metadata and preserves source text", () => {
    mocks.connection.provider = "slack"
    const text =
      "<@U0B08KTL8FN> <@U0B030MQMGE> re-review request: <https://github.com/ditto-assistant/heyditto-stack/pull/173|PR>"
    mocks.messages = [
      {
        id: "mention-message",
        attachments: [],
        reactions: [],
        isUnread: false,
        messageId: "Ggroup:1.0",
        senderId: "UPEYTON",
        senderName: "Peyton",
        sentAt: "2026-11-06T19:24:00Z",
        isFromSelf: true,
        text,
        mentionNames: {
          U0B08KTL8FN: "Omar Barazanji",
          U0B030MQMGE: "Nick Anderson",
        },
      },
    ]
    const { container } = render(() => (
      <ConnectorChatSurface
        session={{
          ...session(),
          metadata: { provider: "slack", threadKind: "group-dm" },
        }}
      />
    ))
    const bubble = container.querySelector(".connector-bubble")!
    expect(bubble.textContent).toContain(
      "@Omar Barazanji @Nick Anderson re-review request:"
    )
    expect(bubble.textContent).not.toContain("@U0B08KTL8FN")
    expect(bubble.textContent).toContain(
      "[PR](<https://github.com/ditto-assistant/heyditto-stack/pull/173>)"
    )
    expect(mocks.messages[0].text).toBe(text)
  })

  it("routes Slack thread sends through the platform composer as the user", () => {
    mocks.connection.provider = "slack"
    mocks.connection.capabilities = {
      canSend: true,
      sendHint: "",
      sendMode: "user",
    }
    render(() => (
      <ConnectorChatSurface
        session={session({
          metadata: {
            source: "slack",
            provider: "slack",
            logoKey: "slack",
            connector: "Slack",
            chat: "#launch",
          },
        })}
      />
    ))

    expect(
      screen.getByRole("button", { name: "Reply in Slack" })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Synced via Ditto/)).toBeNull()
    expect(screen.queryByTestId("thread-send-disclosure")).toBeNull()
    type("shipping now")
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith("shipping now", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "",
      mentions: [],
    })
  })

  it("routes Discord sends with transport status by the composer", () => {
    mocks.connection.provider = "discord"
    mocks.connection.capabilities = {
      canSend: true,
      sendHint: "Posts via a bot webhook",
      sendMode: "webhook",
    }
    render(() => (
      <ConnectorChatSurface
        session={session({
          metadata: {
            source: "discord",
            provider: "discord",
            logoKey: "discord",
            connector: "Discord",
            chat: "#general",
          },
        })}
      />
    ))

    expect(
      screen.getByRole("button", { name: "Reply in Discord" })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Synced via Ditto/)).toBeNull()
    expect(screen.getByTestId("thread-send-disclosure")).toHaveTextContent(
      "Posts via a bot webhook"
    )
    expect(
      screen.queryByRole("link", { name: /Invite or update bot/ })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Copy Discord invite link" })
    ).toBeNull()
    type("hello from Ditto")
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith("hello from Ditto", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "",
      mentions: [],
    })
  })
})

describe("ConnectorChatSurface Slack reply threads", () => {
  const slackSession = () =>
    session({
      metadata: {
        source: "slack",
        provider: "slack",
        logoKey: "slack",
        connector: "Slack",
        chat: "Maya Chen",
        threadKind: "dm",
      },
    })
  const row = (id: string, minute: number, extra = {}) => ({
    ...platformMessage,
    id,
    messageId: `D1:${id}`,
    text: `text ${id}`,
    sentAt: `2026-08-29T09:${String(minute).padStart(2, "0")}:00Z`,
    ...extra,
  })
  const transcript = () => [
    row("root", 0),
    row("reply-1", 1, { replyToMessageId: "D1:root" }),
    row("reply-2", 2, { replyToMessageId: "D1:root" }),
    row("later", 3),
  ]
  const main = () => within(screen.getByTestId("connector-chat"))
  const pane = () => within(screen.getByTestId("connector-thread"))
  const sendIn = (scope: ReturnType<typeof pane>, text: string) => {
    const box = scope.getByRole("textbox")
    fireEvent.input(box, { target: { value: text } })
    flush()
    fireEvent.keyDown(box, { key: "Enter" })
    flush()
  }

  beforeEach(() => {
    mocks.connection.provider = "slack"
    mocks.messages = transcript()
  })

  it("keeps replies out of the conversation and opens them from the parent", () => {
    const open = slackSession()
    render(() => <ConnectorChatSurface session={open} />)
    expect(main().queryByText("text reply-1")).toBeNull()
    expect(main().getByText("text later")).toBeInTheDocument()
    const link = main().getByTestId("reply-thread-link")
    expect(link).toHaveTextContent("2 replies")

    fireEvent.click(link)
    flush()
    expect(pane().getByText("text root")).toBeInTheDocument()
    expect(pane().getByText("text reply-1")).toBeInTheDocument()
    expect(pane().getByText("text reply-2")).toBeInTheDocument()
    expect(pane().queryByText("text later")).toBeNull()
    expect(pane().queryByTestId("reply-quote")).toBeNull()

    fireEvent.click(pane().getByRole("button", { name: "Close thread" }))
    flush()
    expect(screen.queryByTestId("connector-thread")).toBeNull()
  })

  it("sends each composer's message to its own place, with its own draft", () => {
    const open = slackSession()
    render(() => <ConnectorChatSurface session={open} />)
    fireEvent.input(main().getByRole("textbox"), {
      target: { value: "for the channel" },
    })
    flush()
    fireEvent.click(main().getByTestId("reply-thread-link"))
    flush()
    expect(pane().getByRole("textbox")).toHaveValue("")

    sendIn(pane(), "for the thread")
    expect(mocks.threadSend).toHaveBeenLastCalledWith("for the thread", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "D1:root",
      mentions: [],
    })
    expect(main().getByRole("textbox")).toHaveValue("for the channel")

    sendIn(main(), "for the channel")
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].replyToMessageId).toBe("")
  })

  it("brings a failed thread reply back into the thread", () => {
    const open = slackSession()
    render(() => <ConnectorChatSurface session={open} />)
    fireEvent.click(main().getByTestId("reply-thread-link"))
    flush()
    sendIn(pane(), "will fail")
    const [text, sent] = mocks.threadSend.mock.calls.at(-1)!
    const sessionID = mocks.threadSessionID!()
    mocks.threadOnSendError!(
      text,
      sessionID,
      sent.retryActionId,
      [],
      new Error("offline")
    )
    flush()
    expect(pane().getByRole("textbox")).toHaveValue("will fail")
    expect(main().getByRole("textbox")).toHaveValue("")
    sendIn(pane(), "will fail")
    expect(mocks.threadSend.mock.calls.at(-1)?.[1]).toMatchObject({
      retryActionId: sent.retryActionId,
      replyToMessageId: "D1:root",
    })
  })

  it("replying to any message opens its thread instead of quoting it", () => {
    const open = slackSession()
    render(() => <ConnectorChatSurface session={open} />)
    fireEvent.click(main().getAllByTestId("action-reply").at(-1)!)
    flush()
    expect(pane().getByText("text later")).toBeInTheDocument()
    sendIn(pane(), "first reply")
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].replyToMessageId).toBe(
      "D1:later"
    )
  })

  it("points out a new reply until its thread is opened", async () => {
    const [messages, setMessages] = createSignal(transcript())
    mocks.messagesSource = messages
    const open = slackSession()
    render(() => <ConnectorChatSurface session={open} />)
    expect(screen.queryByTestId("new-thread-replies")).toBeNull()

    setMessages([
      ...transcript(),
      row("fresh", 4, {
        replyToMessageId: "D1:root",
        sentAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    ])
    flush()
    fireEvent.click(await screen.findByTestId("new-thread-replies"))
    flush()
    expect(pane().getByText("text fresh")).toBeInTheDocument()
    expect(screen.queryByTestId("new-thread-replies")).toBeNull()
    fireEvent.click(pane().getByRole("button", { name: "Close thread" }))
    flush()
    expect(screen.queryByTestId("new-thread-replies")).toBeNull()
  })

  it("leaves other platforms' replies quoted in the conversation", () => {
    mocks.connection.provider = "telegram"
    render(() => <ConnectorChatSurface session={session()} />)
    expect(screen.getByText("text reply-1")).toBeInTheDocument()
    expect(screen.getAllByTestId("reply-quote")).toHaveLength(2)
    expect(screen.queryByTestId("reply-thread-link")).toBeNull()
  })
})

/**
 * Sending files into the platform thread: the paste that starts it, the
 * attachment-only send that has no text to validate, and the guarantee that
 * files never leak into a private Ditto exchange.
 */
describe("ConnectorChatSurface thread attachments", () => {
  const png = (name = "image.png") =>
    new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" })

  const pasteFiles = (files: File[]) => {
    fireEvent.paste(field(), { clipboardData: { files } })
    flush()
  }

  it.each([false, true])(
    "preserves newly staged files when a restored upload receipt arrives, matching=%s",
    async (matching) => {
      const active = session()
      const [messages, setMessages] = createSignal([platformMessage])
      mocks.messagesSource = messages
      let view = render(() => <ConnectorChatSurface session={active} />)
      const original = png("original.png")
      pasteFiles([original])
      type("Restored upload caption")
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
      const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
      mocks.threadOnSendError?.(
        "Restored upload caption",
        active.id,
        actionId,
        [original]
      )
      flush()
      view.unmount()
      view = render(() => <ConnectorChatSurface session={active} />)
      expect(screen.getByTestId("composer-restored-attachments")).toBeVisible()
      const newlyStaged = png(matching ? "original.png" : "newer.png")
      pasteFiles([newlyStaged])
      setMessages([
        ...messages(),
        {
          ...platformMessage,
          id: "restored-upload-receipt",
          messageId: "restored-upload-provider",
          clientActionId: actionId,
          isFromSelf: true,
        },
      ])
      flush()
      await Promise.resolve()
      flush()
      expect(field()).toHaveValue("Restored upload caption")
      expect(screen.getByTestId("composer-attachments")).toHaveTextContent(
        newlyStaged.name
      )
      expect(screen.queryByTestId("composer-restored-attachments")).toBeNull()
      expect(mocks.threadSend).toHaveBeenCalledOnce()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Send message" })
        ).not.toBeDisabled()
      )
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(2))
      expect(mocks.threadSend.mock.calls[1][1].files).toEqual([newlyStaged])
      expect(mocks.threadSend.mock.calls[1][1].retryActionId).not.toBe(actionId)
    }
  )

  it("consumes delivered files when the caption changed before timeout and the receipt arrives late", async () => {
    const active = session()
    const [messages, setMessages] = createSignal([platformMessage])
    mocks.messagesSource = messages
    render(() => <ConnectorChatSurface session={active} />)
    const file = png("late-upload.png")
    pasteFiles([file])
    type("Original caption")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
    type("Keep the newer caption")
    mocks.threadOnSendError?.("Original caption", active.id, actionId, [file])
    flush()
    expect(screen.queryByTestId("connector-send-recovery")).toBeNull()
    setMessages([
      ...messages(),
      {
        ...platformMessage,
        id: "late-upload-row",
        messageId: "late-upload-message",
        clientActionId: actionId,
        isFromSelf: true,
      },
    ])
    flush()
    await Promise.resolve()
    flush()
    expect(screen.queryByTestId("composer-attachments")).toBeNull()
    expect(field()).toHaveValue("Keep the newer caption")
    expect(mocks.threadSend).toHaveBeenCalledOnce()
  })

  it("does not dispatch a provider send when private mode takes ownership during attachment hashing", async () => {
    let finishHash!: (value: ArrayBuffer) => void
    const digest = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishHash = resolve
        })
    )
    onTestFinished(() => digest.mockRestore())
    const open = session()
    const [privateMode, setPrivateMode] = createSignal(false)
    render(() => (
      <ConnectorChatSurface session={open} privateMode={privateMode()} />
    ))
    pasteFiles([png("owned.png")])
    type("provider caption")
    submitViaEnter()
    await waitFor(() => expect(digest).toHaveBeenCalledOnce())
    setPrivateMode(true)
    flush()
    const store = await import("@/lib/composerDrafts")
    const scope = {
      accountVersion: 0,
      uid: draftMocks.uid,
      agentID: open.id,
      kgID: null,
    }
    store.saveDraft(scope, {
      prompt: "new private question",
      updatedAt: 9000,
      meta: { composerMode: "ditto" },
    })
    finishHash(new ArrayBuffer(32))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.threadSend).not.toHaveBeenCalled()
    expect(store.readLocalDraft(scope)?.prompt).toBe("new private question")
  })

  it("cancels a reply send when Escape dismisses its target during attachment hashing", async () => {
    let finishHash!: (value: ArrayBuffer) => void
    const digest = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishHash = resolve
        })
    )
    onTestFinished(() => digest.mockRestore())
    const open = session()
    render(() => <ConnectorChatSurface session={open} />)
    fireEvent.click(screen.getAllByTestId("action-reply")[0])
    flush()
    pasteFiles([png("reply.png")])
    type("saved caption")
    submitViaEnter()
    await waitFor(() => expect(digest).toHaveBeenCalledOnce())
    fireEvent.keyDown(field(), { key: "Escape" })
    flush()
    expect(screen.queryByTestId("composer-context")).toBeNull()
    finishHash(new ArrayBuffer(32))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.threadSend).not.toHaveBeenCalled()
    expect(field().value).toBe("saved caption")
    expect(screen.getByTestId("composer-attachments")).toHaveTextContent(
      "reply.png"
    )
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    expect(mocks.threadSend.mock.calls[0][1].replyToMessageId).toBe("")
  })

  it("cancels an attachment send when the user starts editing during hashing", async () => {
    let finishHash!: (value: ArrayBuffer) => void
    const digest = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishHash = resolve
        })
    )
    onTestFinished(() => digest.mockRestore())
    const open = session()
    mocks.messages = [
      { ...platformMessage, isFromSelf: true, text: "Existing owned message" },
    ]
    render(() => <ConnectorChatSurface session={open} />)
    pasteFiles([png("unsent.png")])
    type("unsent caption")
    submitViaEnter()
    await waitFor(() => expect(digest).toHaveBeenCalledOnce())
    fireEvent.click(screen.getAllByTestId("action-more")[0])
    flush()
    fireEvent.click(screen.getByTestId("action-edit"))
    flush()
    finishHash(new ArrayBuffer(32))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.threadSend).not.toHaveBeenCalled()
    expect(field().value).toBe("Existing owned message")
    expect(screen.getByTestId("composer-context")).toHaveTextContent(
      "Editing your message"
    )
  })

  it.each([false, true])(
    "keeps Discord recovery scoped to the exact principal after an account version change, renewed=%s",
    (renewed) => {
      mocks.connection.provider = "discord"
      mocks.connection.capabilities = {
        canSend: true,
        sendHint: "Posts via a bot webhook",
        sendMode: "webhook",
      }
      const [version, setVersion] = createSignal(0)
      authMocks.version = version
      const active = session({
        metadata: { provider: "discord", connectorThreadKind: "group" },
      })
      render(() => <ConnectorChatSurface session={active} />)
      type("original intent")
      submitViaEnter()
      const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
      if (renewed) authMocks.principal = { uid: draftMocks.uid }
      setVersion(1)
      flush()
      type("newer current draft")
      const saves = draftMocks.save.mock.calls.length
      const action = mocks.threadOnSendError?.(
        "original intent",
        active.id,
        actionId,
        [],
        new Error(
          "discord: the Ditto bot can't manage webhooks in this channel"
        )
      )
      flush()
      expect(field().value).toBe("newer current draft")
      expect(draftMocks.save.mock.calls).toHaveLength(saves)
      if (renewed) {
        expect(action).toBeUndefined()
        expect(
          screen.getByTestId("thread-send-disclosure")
        ).not.toHaveTextContent("Ditto needs Manage Webhooks permission")
      } else {
        flush()
        expect(action).toMatchObject({ label: "Copy invite link" })
        expect(screen.getByTestId("thread-send-disclosure")).toHaveTextContent(
          "Ditto needs Manage Webhooks permission"
        )
      }
    }
  )

  it.each([false, true])(
    "ignores an older error after a newer identical send, renewed=%s",
    (renewed) => {
      mocks.connection.provider = "discord"
      mocks.connection.capabilities = {
        canSend: true,
        sendHint: "Posts via a bot webhook",
        sendMode: "webhook",
      }
      const [version, setVersion] = createSignal(0)
      authMocks.version = version
      const active = session({
        metadata: { provider: "discord", connectorThreadKind: "group" },
      })
      const view = render(() => <ConnectorChatSurface session={active} />)
      type("same words")
      submitViaEnter()
      const older = mocks.threadSend.mock.calls[0][1].retryActionId
      if (renewed) {
        authMocks.principal = { uid: draftMocks.uid }
        setVersion(1)
        flush()
      }
      type("same words next")
      submitViaEnter()
      const newer = mocks.threadSend.mock.calls[1][1].retryActionId
      expect(newer).not.toBe(older)
      const action = mocks.threadOnSendError?.(
        "same words",
        active.id,
        older,
        [],
        new Error(
          "discord: the Ditto bot can't manage webhooks in this channel"
        )
      )
      expect(action).toBeUndefined()
      expect(
        screen.getByTestId("thread-send-disclosure")
      ).not.toHaveTextContent("Ditto needs Manage Webhooks permission")
      view.unmount()
      render(() => <ConnectorChatSurface session={active} />)
      expect(field().value).toBe("same words next")
      submitViaEnter()
      expect(mocks.threadSend.mock.calls[2][1].retryActionId).toBe(newer)
    }
  )

  it.each([false, true])(
    "compares re-attached bytes before retrying a restored send, changed=%s",
    async (changed) => {
      const open = session()
      const first = render(() => <ConnectorChatSurface session={open} />)
      pasteFiles([png("owned-diagram.png")])
      type("same caption")
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
      const original = mocks.threadSend.mock.calls[0][1].retryActionId
      first.unmount()
      render(() => <ConnectorChatSurface session={open} />)
      await waitFor(() => expect(field().value).toBe("same caption"))
      expect(
        screen.getByRole("button", { name: "Send message" })
      ).toBeDisabled()
      pasteFiles([
        changed
          ? new File([new Uint8Array([3, 2, 1])], "owned-diagram.png", {
              type: "image/png",
            })
          : png("owned-diagram.png"),
      ])
      if (changed) {
        // Different bytes are a replacement, not proof the missing original
        // was reattached. Explicitly dismiss that original requirement.
        fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
        flush()
      }
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Send message" })
        ).not.toBeDisabled()
      )
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(2))
      const retried = mocks.threadSend.mock.calls[1][1].retryActionId
      if (changed) expect(retried).not.toBe(original)
      else expect(retried).toBe(original)
    }
  )

  it.each(["telegram", "groupme"])(
    "stages a pasted screenshot and sends it with the typed caption on %s",
    async (provider) => {
      mocks.connection.provider = provider
      const active = session({ metadata: { provider } })
      render(() => <ConnectorChatSurface session={active} />)

      pasteFiles([png()])
      const tray = screen.getByTestId("composer-attachments")
      expect(tray.textContent).toContain("pasted-")

      type("look at this")
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))

      expect(mocks.threadSend).toHaveBeenCalledTimes(1)
      const [text, options] = mocks.threadSend.mock.calls[0]
      expect(text).toBe("look at this")
      expect(options.files).toHaveLength(1)
      expect((options.files[0] as File).type).toBe("image/png")
      // The composer empties on dispatch, before any receipt: the optimistic
      // bubble now carries the message.
      expect(screen.queryByTestId("composer-attachments")).toBeNull()
      expect(field().value).toBe("")
      mocks.threadOnSendSuccess?.({
        ...options,
        text,
        sessionID: active.id,
        actionId: options.retryActionId,
      })
      flush()
      expect(screen.queryByTestId("composer-attachments")).toBeNull()
      expect(field().value).toBe("")
    }
  )

  it("sends an attachment with no text at all", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)

    pasteFiles([png("diagram.png")])
    const send = screen.getByRole("button", { name: "Send message" })
    expect(send.hasAttribute("disabled")).toBe(false)

    fireEvent.click(send)
    flush()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
    const [text, options] = mocks.threadSend.mock.calls[0]
    expect(text).toBe("")
    expect(options.files).toHaveLength(1)
  })

  it("keeps the send button disabled while the composer is wholly empty", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    expect(
      screen
        .getByRole("button", { name: "Send message" })
        .hasAttribute("disabled")
    ).toBe(true)
  })

  it("removes a staged file without sending it", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)

    pasteFiles([png("one.png"), png("two.png")])
    expect(screen.getByTestId("composer-attachments").children).toHaveLength(2)

    fireEvent.click(screen.getAllByRole("button", { name: /^Remove/ })[0])
    flush()
    expect(screen.getByTestId("composer-attachments").children).toHaveLength(1)

    type("just this one")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
    expect(mocks.threadSend.mock.calls[0][1].files).toHaveLength(1)
  })

  it.each(["matching", "different", "legacy"])(
    "only removes a content-verified restored reference when removing a %s file",
    async (kind) => {
      const active = session()
      const store = await import("@/lib/composerDrafts")
      const scope = {
        accountVersion: 0,
        uid: draftMocks.uid,
        agentID: active.id,
        kgID: null,
      }
      const originalHash =
        "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81"
      store.saveDraft(scope, {
        prompt: "Keep the original requirement",
        updatedAt: 100,
        meta: {
          composerMode: "thread",
          attachments: [
            {
              name: "owned-diagram.png",
              size: 3,
              type: "image/png",
              ...(kind === "legacy" ? {} : { sha256: originalHash }),
            },
          ],
        },
      })
      render(() => <ConnectorChatSurface session={active} />)
      pasteFiles([
        kind === "different"
          ? new File([new Uint8Array([3, 2, 1])], "owned-diagram.png", {
              type: "image/png",
            })
          : png("owned-diagram.png"),
      ])
      fireEvent.click(
        screen.getByRole("button", { name: "Remove owned-diagram.png" })
      )
      flush()
      await waitFor(() =>
        expect(screen.queryByTestId("composer-attachments")).toBeNull()
      )
      if (kind === "matching") {
        await waitFor(() =>
          expect(
            screen.queryByTestId("composer-restored-attachments")
          ).toBeNull()
        )
        expect(
          screen.getByRole("button", { name: "Send message" })
        ).not.toBeDisabled()
      } else {
        expect(
          screen.getByTestId("composer-restored-attachments")
        ).toHaveTextContent("owned-diagram.png")
        expect(
          screen.getByRole("button", { name: "Send message" })
        ).toBeDisabled()
        expect(store.readLocalDraft(scope)?.meta?.attachments).toHaveLength(1)
      }
      expect(field().value).toBe("Keep the original requirement")
      expect(mocks.threadSend).not.toHaveBeenCalled()
    }
  )

  it("does not reuse a failed file-only receipt for a changed attachment batch", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    pasteFiles([png("first.png")])
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
    const sentFiles = mocks.threadSend.mock.calls[0][1].files as File[]
    const original = mocks.threadSend.mock.calls[0][1].retryActionId
    mocks.threadOnSendError?.("", active.id, original, sentFiles)
    flush()
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(2))
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).toBe(original)
    // The retry fails too, which puts first.png back in the tray.
    mocks.threadOnSendError?.("", active.id, original, sentFiles)
    flush()
    pasteFiles([png("second.png")])
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(3))
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].retryActionId).not.toBe(
      original
    )
    expect(mocks.threadSend.mock.calls.at(-1)?.[1].files).toHaveLength(2)
  })

  it("empties the composer on Enter, so text typed before the receipt is only the new text", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    type("o? a new 1?")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    // No receipt yet: the box is already empty.
    expect(field().value).toBe("")
    type("what it do")
    expect(field().value).toBe("what it do")
    const [text, options] = mocks.threadSend.mock.calls[0]
    mocks.threadOnSendSuccess?.({
      ...options,
      text,
      sessionID: active.id,
      actionId: options.retryActionId,
    })
    flush()
    expect(field().value).toBe("what it do")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(2))
    expect(mocks.threadSend.mock.calls[1][0]).toBe("what it do")
    expect(field().value).toBe("")
  })

  it("puts a failed send back above newer text, and takes it out again when a late receipt proves delivery", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    type("first")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    const [text, options] = mocks.threadSend.mock.calls[0]
    type("second")
    mocks.threadOnSendError?.(text, active.id, options.retryActionId, [])
    flush()
    expect(field().value).toBe("first\n\nsecond")
    mocks.threadOnSendSuccess?.({
      ...options,
      text,
      sessionID: active.id,
      actionId: options.retryActionId,
    })
    flush()
    expect(field().value).toBe("second")
  })

  it("brings back a failed send's files when the same text was retyped meanwhile", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    pasteFiles([png("keep-me.png")])
    type("same words")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    expect(screen.queryByTestId("composer-attachments")).toBeNull()
    type("same words")
    const [text, options] = mocks.threadSend.mock.calls[0]
    mocks.threadOnSendError?.(
      text,
      active.id,
      options.retryActionId,
      options.files
    )
    flush()
    expect(field().value).toBe("same words")
    expect(screen.getByTestId("composer-attachments").textContent).toContain(
      "keep-me.png"
    )
  })

  it("takes a restored reply chip back out when a late receipt proves the merged send was delivered", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    fireEvent.click(screen.getAllByTestId("action-reply")[0])
    flush()
    type("answer")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    const [text, options] = mocks.threadSend.mock.calls[0]
    type("later")
    mocks.threadOnSendError?.(text, active.id, options.retryActionId, [])
    flush()
    expect(screen.getByTestId("composer-context")).toBeTruthy()
    mocks.threadOnSendSuccess?.({
      ...options,
      text,
      sessionID: active.id,
      actionId: options.retryActionId,
    })
    flush()
    expect(field().value).toBe("later")
    expect(screen.queryByTestId("composer-context")).toBeNull()
  })

  const reactiveSending = () => {
    const [sending, setSending] = createSignal(false)
    Object.defineProperty(mocks, "threadSending", {
      get: sending,
      configurable: true,
      enumerable: true,
    })
    onTestFinished(() => {
      Object.defineProperty(mocks, "threadSending", {
        value: false,
        writable: true,
        configurable: true,
        enumerable: true,
      })
    })
    return setSending
  }

  it.each(["success", "failure"])(
    "queues Enter pressed while the previous send is in flight, then %s",
    async (outcome) => {
      const setSending = reactiveSending()
      const active = session()
      render(() => <ConnectorChatSurface session={active} />)
      type("first")
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
      setSending(true)
      flush()
      type("second")
      submitViaEnter()
      expect(mocks.threadSend).toHaveBeenCalledOnce()
      expect(field().value).toBe("second")
      const [text, options] = mocks.threadSend.mock.calls[0]
      if (outcome === "success")
        mocks.threadOnSendSuccess?.({
          ...options,
          text,
          sessionID: active.id,
          actionId: options.retryActionId,
        })
      else mocks.threadOnSendError?.(text, active.id, options.retryActionId, [])
      setSending(false)
      flush()
      if (outcome === "success") {
        // Sent in order, once the first settled.
        await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(2))
        expect(mocks.threadSend.mock.calls[1][0]).toBe("second")
        expect(field().value).toBe("")
      } else {
        // The failed message is back above the queued one; nothing goes out
        // on its own.
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(mocks.threadSend).toHaveBeenCalledOnce()
        expect(field().value).toBe("first\n\nsecond")
      }
    }
  )

  it.each(["more text", "edit mode"])(
    "does not auto-send a queued message once the composer changed (%s)",
    async (change) => {
      const setSending = reactiveSending()
      const active = session()
      mocks.messages = [{ ...platformMessage, isFromSelf: true }]
      render(() => <ConnectorChatSurface session={active} />)
      type("first")
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
      setSending(true)
      flush()
      type("second")
      submitViaEnter()
      if (change === "more text") type("second, and more")
      else {
        fireEvent.click(screen.getAllByTestId("action-more")[0])
        flush()
        fireEvent.click(screen.getByTestId("action-edit"))
        flush()
      }
      const [text, options] = mocks.threadSend.mock.calls[0]
      mocks.threadOnSendSuccess?.({
        ...options,
        text,
        sessionID: active.id,
        actionId: options.retryActionId,
      })
      setSending(false)
      flush()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(mocks.threadSend).toHaveBeenCalledOnce()
      expect(mocks.threadEdit).not.toHaveBeenCalled()
      if (change === "more text") expect(field().value).toBe("second, and more")
    }
  )

  it("keeps the box empty when switching back to a thread whose send is still in flight", async () => {
    const first = session()
    const other = session()
    const [current, setCurrent] = createSignal(first)
    render(() => <ConnectorChatSurface session={current()} />)
    type("still sending")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    const [text, options] = mocks.threadSend.mock.calls[0]
    setCurrent(other)
    flush()
    setCurrent(first)
    flush()
    await Promise.resolve()
    flush()
    expect(field().value).toBe("")
    // A failure still comes back into this box.
    mocks.threadOnSendError?.(text, first.id, options.retryActionId, [])
    flush()
    expect(field().value).toBe("still sending")
  })

  it("restores an untouched failed send exactly and retries it under the same action id", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    type("try me")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    expect(field().value).toBe("")
    const [text, options] = mocks.threadSend.mock.calls[0]
    mocks.threadOnSendError?.(text, active.id, options.retryActionId, [])
    flush()
    expect(field().value).toBe("try me")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(2))
    expect(mocks.threadSend.mock.calls[1][1].retryActionId).toBe(
      options.retryActionId
    )
  })

  it("preserves new content when an older send succeeds", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    pasteFiles([png("first.png")])
    type("first caption")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
    const [text, options] = mocks.threadSend.mock.calls[0]
    type("next caption")
    pasteFiles([png("next.png")])
    mocks.threadOnSendSuccess?.({
      ...options,
      text,
      sessionID: active.id,
      actionId: options.retryActionId,
    })
    flush()
    expect(field().value).toBe("next caption")
    expect(screen.getByTestId("composer-attachments").textContent).toContain(
      "next.png"
    )
    expect(
      screen.getByTestId("composer-attachments").textContent
    ).not.toContain("first.png")
  })

  it("gives the files back when the platform send fails", async () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)

    pasteFiles([png("retry-me.png")])
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
    const sentFiles = mocks.threadSend.mock.calls[0][1].files as File[]

    mocks.threadOnSendError?.(
      "",
      active.id,
      mocks.threadSend.mock.calls[0][1].retryActionId,
      sentFiles
    )
    flush()
    expect(screen.getByTestId("composer-attachments").textContent).toContain(
      "retry-me.png"
    )
  })

  it("drops staged files when the surface switches to another thread", () => {
    const [current, setCurrent] = createSignal(session())
    render(() => <ConnectorChatSurface session={current()} />)

    pasteFiles([png()])
    expect(screen.getByTestId("composer-attachments")).toBeTruthy()

    setCurrent(session())
    flush()
    expect(screen.queryByTestId("composer-attachments")).toBeNull()
  })

  it("turns the Discord permission failure into inline recovery", () => {
    mocks.connection.provider = "discord"
    mocks.connection.capabilities = {
      canSend: true,
      sendHint: "Posts via a bot webhook",
      sendMode: "webhook",
    }
    const discordSession = session({
      metadata: {
        source: "discord",
        provider: "discord",
        logoKey: "discord",
        connector: "Discord",
        chat: "#general",
      },
    })
    const [privateMode, setPrivateMode] = createSignal(false)
    render(() => (
      <ConnectorChatSurface
        session={discordSession}
        privateMode={privateMode()}
      />
    ))

    const action = mocks.threadOnSendError?.(
      "hello",
      discordSession.id,
      "action-1",
      [],
      new Error("discord: the Ditto bot can't manage webhooks in this channel")
    )

    flush()
    expect(action).toMatchObject({ label: "Copy invite link" })
    expect(screen.getByTestId("thread-send-disclosure")).toHaveTextContent(
      "Ditto needs Manage Webhooks permission to send here."
    )
    const invite = screen.getByRole("link", { name: /Invite or update bot/ })
    expect(invite.getAttribute("href")).toContain(
      "client_id=1533995187397722212"
    )
    expect(invite.getAttribute("href")).toContain("permissions=536939520")
    expect(invite.getAttribute("href")).not.toContain("redirect_uri")
    expect(
      screen.getByRole("button", { name: "Copy Discord invite link" })
    ).toBeTruthy()
    const disclosure = screen.getByTestId("thread-send-disclosure")
    expect(disclosure).toHaveClass("is-action-needed")
    setPrivateMode(true)
    flush()
    expect(disclosure).not.toBeVisible()
    expect(disclosure).not.toHaveClass("is-action-needed")
    setPrivateMode(false)
    flush()
    expect(disclosure).toBeVisible()
    expect(disclosure).toHaveClass("is-action-needed")
  })
})

/**
 * Parity affordances: reply, react, edit, delete, and @mentions.
 *
 * These are the verbs that make a thread a conversation rather than a
 * transcript, so each one is pinned at the surface where the user meets it.
 */
describe("ConnectorChatSurface message actions", () => {
  const theirMessage = {
    ...platformMessage,
    id: "m-theirs",
    messageId: "500",
    text: "who owns the status page?",
    isFromSelf: false,
    editedAt: "",
    replyToMessageId: "",
    reactions: [],
  }
  const myMessage = {
    ...theirMessage,
    id: "m-mine",
    messageId: "501",
    senderName: "Me",
    text: "I do",
    isFromSelf: true,
  }

  it("puts a Copy button in the action bar below the message", async () => {
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      "clipboard"
    )
    onTestFinished(() => {
      if (clipboardDescriptor) {
        Object.defineProperty(navigator, "clipboard", clipboardDescriptor)
      } else {
        Reflect.deleteProperty(navigator, "clipboard")
      }
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = document.querySelector<HTMLElement>('[data-message-id="500"]')!
    const bar = row.querySelector<HTMLElement>(
      '[data-testid="message-actions"]'
    )!
    // Below the message: last child of the bubble column, after the bubble.
    expect(bar.parentElement).toHaveClass("connector-bubble-column")
    expect(bar.parentElement?.lastElementChild).toBe(bar)
    const copy = bar.querySelector<HTMLElement>(
      '[data-testid="action-copy-inline"]'
    )!
    expect(copy).toHaveAttribute("aria-label", "Copy message")
    fireEvent.click(copy)
    flush()
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("who owns the status page?")
    )
    await waitFor(() => expect(copy).toHaveAttribute("aria-label", "Copied!"))
  })

  it("confirms a pending copy after an equivalent message refresh", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    onTestFinished(() => {
      if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor)
      else Reflect.deleteProperty(navigator, "clipboard")
    })
    let finish!: () => void
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
      theirMessage,
    ])
    mocks.messagesSource = messages
    const currentSession = session()
    render(() => <ConnectorChatSurface session={currentSession} />)
    const copy = screen.getByTestId("action-copy-inline")
    fireEvent.click(copy)
    flush()
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    setMessages([{ ...theirMessage }])
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("action-copy-inline")).toBe(copy)
    )
    expect(screen.getByTestId("action-copy-inline")).toBe(copy)
    finish()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(copy).toHaveAttribute("aria-label", "Copied!")
  })

  it("ignores a pending copy after the retained row changes its message", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    onTestFinished(() => {
      if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor)
      else Reflect.deleteProperty(navigator, "clipboard")
    })
    let finish!: () => void
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
      theirMessage,
    ])
    mocks.messagesSource = messages
    const currentSession = session()
    render(() => <ConnectorChatSurface session={currentSession} />)
    const copy = screen.getByTestId("action-copy-inline")
    fireEvent.click(copy)
    flush()
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    setMessages([{ ...theirMessage, text: "different message contents" }])
    flush()
    await waitFor(() =>
      expect(screen.getByText("different message contents")).toBeInTheDocument()
    )
    expect(screen.getByTestId("action-copy-inline")).toBe(copy)
    finish()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(copy).toHaveAttribute("aria-label", "Copy message")
  })

  it("keeps the newest copy confirmation when an older same-message write fails", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    const previousExecCommand = document.execCommand
    onTestFinished(() => {
      if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor)
      else Reflect.deleteProperty(navigator, "clipboard")
      document.execCommand = previousExecCommand
    })
    let rejectFirst!: (error: Error) => void
    const writeText = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirst = reject
          })
      )
      .mockResolvedValueOnce(undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    document.execCommand = vi.fn().mockReturnValue(false)
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    const copy = screen.getByTestId("action-copy-inline")
    fireEvent.click(copy)
    flush()
    fireEvent.click(copy)
    flush()
    await waitFor(() => expect(copy).toHaveAttribute("aria-label", "Copied!"))
    rejectFirst(new Error("older write failed"))
    await waitFor(() => expect(document.execCommand).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(copy).toHaveAttribute("aria-label", "Copied!")
  })

  it("does not confirm a copy the clipboard rejected", async () => {
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      "clipboard"
    )
    onTestFinished(() => {
      if (clipboardDescriptor) {
        Object.defineProperty(navigator, "clipboard", clipboardDescriptor)
      } else {
        Reflect.deleteProperty(navigator, "clipboard")
      }
    })
    const writeText = vi.fn().mockRejectedValue(new Error("denied"))
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    const execCommand = document.execCommand
    document.execCommand = vi.fn().mockReturnValue(false)
    onTestFinished(() => {
      document.execCommand = execCommand
    })
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    const copy = document.querySelector<HTMLElement>(
      '[data-message-id="500"] [data-testid="action-copy-inline"]'
    )!
    fireEvent.click(copy)
    flush()
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(copy).toHaveAttribute("aria-label", "Copy message")
  })

  it.each([
    [
      "slack",
      "<https://example.com|the plan>",
      "[the plan](<https://example.com>)",
    ],
    ["discord", "<@123> <:wave:456>", "@123 :wave:"],
    [
      "telegram",
      "[the plan](https://example.com)",
      "[the plan](https://example.com)",
    ],
    ["custom", "Keep <@123> literal", "Keep <@123> literal"],
  ])(
    "formats %s messages for display without changing stored text",
    (provider, text, rendered) => {
      const message = { ...theirMessage, text }
      mocks.messages = [message]
      render(() => (
        <ConnectorChatSurface session={session({ metadata: { provider } })} />
      ))
      expect(
        document.querySelector(".connector-bubble")?.textContent
      ).toContain(rendered)
      expect(message.text).toBe(text)
    }
  )

  it.each([
    ["slack", "channel", undefined, "channel"],
    ["telegram", "group", undefined, "channel"],
    ["telegram", "supergroup", undefined, "channel"],
    ["discord", "group-dm", undefined, "channel"],
    ["custom", " CHANNEL ", undefined, "channel"],
    ["slack", "dm", "channel", "bubble"],
    ["telegram", undefined, "group", "channel"],
    ["slack", undefined, undefined, "bubble"],
    ["custom", "unknown", undefined, "bubble"],
  ])(
    "uses declared conversation kind for %s (%s / %s)",
    (provider, connectorThreadKind, threadKind, layout) => {
      mocks.messages = [theirMessage]
      render(() => (
        <ConnectorChatSurface
          session={session({
            metadata: { provider, connectorThreadKind, threadKind },
          })}
        />
      ))
      expect(screen.getByTestId("connector-chat")).toHaveAttribute(
        "data-conversation-layout",
        layout
      )
      expect(
        document.querySelector(".connector-author-line time") !== null
      ).toBe(layout === "channel")
    }
  )

  it("groups channel authors and times without replacing rows or losing reply actions", () => {
    mocks.connection = { ...mocks.connection, provider: "discord" }
    mocks.messages = [
      theirMessage,
      {
        ...theirMessage,
        id: "m-continuation",
        messageId: "502",
        text: "Anyone?",
      },
      myMessage,
    ]
    const initial = session({
      metadata: { provider: "discord", threadKind: "channel" },
    })
    const [current, setCurrent] = createSignal(initial)
    const { container } = render(() => (
      <ConnectorChatSurface session={current()} />
    ))
    const rows = [...container.querySelectorAll(".connector-message")]
    expect(rows).toHaveLength(3)
    expect(
      rows[0].querySelector(".connector-author-line")?.textContent
    ).toContain("Maya Chen")
    expect(
      rows[0].querySelector(".connector-author-line time")
    ).toHaveAttribute("datetime", theirMessage.sentAt)
    expect(rows[1].querySelector(".connector-author-line")).toBeNull()
    expect(rows[1].querySelector("time")).toBeNull()
    expect(
      rows[2].querySelector(".connector-author-line")?.textContent
    ).toContain("You")
    expect(rows[2].querySelector(".connector-avatar")).not.toBeNull()
    fireEvent.click(rows[1].querySelector('[data-testid="action-reply"]')!)
    flush()
    type("My reply")
    expect(field()).toHaveFocus()

    setCurrent({
      ...initial,
      metadata: { provider: "discord", threadKind: "dm" },
    })
    flush()
    container.querySelectorAll(".connector-message").forEach((row, index) => {
      expect(row).toBe(rows[index])
    })
    expect(rows[0].querySelector("time")).toBeNull()
    expect(rows[1].querySelector("time")).not.toBeNull()
    expect(rows[2].querySelector(".connector-avatar")).toBeNull()
    expect(field()).toHaveFocus()
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith(
      "My reply",
      expect.objectContaining({ replyToMessageId: "502" })
    )
  })

  it("opens message actions at a right-click and replies to the selected provider message", async () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = document.querySelector<HTMLElement>('[data-message-id="500"]')!
    expect(fireEvent.contextMenu(row, { clientX: 120, clientY: 140 })).toBe(
      false
    )
    await Promise.resolve()
    flush()
    await Promise.resolve()
    const menu = screen.getByTestId("message-menu")
    expect(menu.style.position).toBe("fixed")
    expect(menu.style.left).toBe("120px")
    expect(menu.style.top).toBe("140px")
    expect(menu.querySelector('[data-testid="action-edit"]')).toBeNull()
    const reply = [...menu.querySelectorAll("button")].find(
      (button) => button.textContent === "Reply"
    )!
    fireEvent.click(reply)
    flush()
    type("native reply")
    submitViaEnter()
    expect(mocks.threadSend.mock.calls[0][1].replyToMessageId).toBe("500")
    expect(screen.queryByTestId("message-menu")).toBeNull()
  })

  it("supports keyboard opening, arrow navigation, escape focus restoration and outside dismissal", async () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = document.querySelector<HTMLElement>('[data-message-id="500"]')!
    row.focus()
    fireEvent.keyDown(row, { key: "F10", shiftKey: true })
    flush()
    await Promise.resolve()
    let menu = screen.getByTestId("message-menu")
    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    // Focus lands on the first ACTION, not the first item in DOM order. The
    // reaction bar now sits above the actions, so `buttons[0]` is "React with
    // 👍" — and Enter straight after ContextMenu/Shift+F10 would have sent a
    // reaction to a live chat instead of opening Reply. Named explicitly here
    // rather than left as a DOM-order coincidence.
    const firstAction = menu.querySelector<HTMLElement>(
      ':scope > [role="menuitem"]'
    )!
    expect(document.activeElement).toBe(firstAction)
    expect(firstAction.textContent).toBe("Reply")
    // Roving focus still walks the whole flat menuitem list, so the next stop
    // is derived rather than hardcoded.
    const startIndex = items.indexOf(firstAction)
    expect(startIndex).toBeGreaterThan(-1)
    fireEvent.keyDown(firstAction, { key: "ArrowDown" })
    flush()
    const nextItem = items[startIndex + 1]
    expect(document.activeElement).toBe(nextItem)
    fireEvent.keyDown(nextItem, { key: "Escape" })
    flush()
    expect(screen.queryByTestId("message-menu")).toBeNull()
    expect(document.activeElement).toBe(row)
    fireEvent.keyDown(row, { key: "ContextMenu" })
    flush()
    await Promise.resolve()
    menu = screen.getByTestId("message-menu")
    fireEvent.click(menu.querySelector(".connector-menu-reactions button")!)
    flush()
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "👍", "replace")
    fireEvent.contextMenu(row, { clientX: 80, clientY: 90 })
    flush()
    fireEvent.pointerDown(document.body)
    flush()
    expect(screen.queryByTestId("message-menu")).toBeNull()
  })

  it("repositions an open context menu and toggles the ellipsis closed", async () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = document.querySelector<HTMLElement>('[data-message-id="500"]')!
    fireEvent.contextMenu(row, { clientX: 120, clientY: 140 })
    flush()
    await Promise.resolve()
    fireEvent.contextMenu(row, { clientX: 220, clientY: 240 })
    flush()
    await Promise.resolve()
    expect(screen.getByTestId("message-menu").style.left).toBe("220px")
    expect(screen.getByTestId("message-menu").style.top).toBe("240px")
    fireEvent.pointerDown(document.body)
    flush()
    const more = screen.getByTestId("action-more")
    fireEvent.click(more)
    flush()
    await Promise.resolve()
    fireEvent.pointerDown(more)
    flush()
    fireEvent.click(more)
    flush()
    expect(screen.queryByTestId("message-menu")).toBeNull()
  })

  it("retains the open menu and focus across message polling while updating edited text", async () => {
    const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
      theirMessage,
    ])
    mocks.messagesSource = messages
    const currentSession = session()
    render(() => <ConnectorChatSurface session={currentSession} />)
    const row = document.querySelector<HTMLElement>('[data-message-id="500"]')!
    fireEvent.contextMenu(row, { clientX: 120, clientY: 140 })
    flush()
    await Promise.resolve()
    flush()
    await Promise.resolve()
    const menu = screen.getByTestId("message-menu")
    const focused = document.activeElement
    setMessages([{ ...theirMessage }])
    flush()
    await Promise.resolve()
    expect(document.querySelector('[data-message-id="500"]')).toBe(row)
    expect(screen.getByTestId("message-menu")).toBe(menu)
    expect(document.activeElement).toBe(focused)
    setMessages([{ ...theirMessage, text: "updated from Telegram" }])
    flush()
    await Promise.resolve()
    expect(row.textContent).toContain("updated from Telegram")
    expect(theirMessage.text).toBe("who owns the status page?")
    expect(screen.getByTestId("message-menu")).toBe(menu)
    expect(document.activeElement).toBe(focused)
    setMessages([])
    flush()
    expect(screen.queryByTestId("message-menu")).toBeNull()
  })

  it("preserves the browser context menu for links", () => {
    mocks.messages = [
      { ...theirMessage, text: "[Website](https://example.com)" },
    ]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = document.querySelector<HTMLElement>('[data-message-id="500"]')!
    const link = document.createElement("a")
    link.href = "https://example.com"
    row.append(link)
    expect(fireEvent.contextMenu(link)).toBe(true)
    expect(screen.queryByTestId("message-menu")).toBeNull()
  })

  it("replies to a message, quoting it in the composer and on send", () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)

    fireEvent.click(screen.getAllByTestId("action-reply")[0])
    flush()
    const context = screen.getByTestId("composer-context")
    expect(context.textContent).toContain("Maya Chen")
    expect(context.textContent).toContain("who owns the status page?")

    type("on it")
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith("on it", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "500",
      mentions: [],
    })
    // The reply target leaves with the message, on dispatch.
    expect(screen.queryByTestId("composer-context")).toBeNull()
    expect(field().value).toBe("")
  })

  it("cancels a reply without sending it", () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)

    fireEvent.click(screen.getAllByTestId("action-reply")[0])
    flush()
    fireEvent.click(screen.getByTestId("composer-context-cancel"))
    flush()
    expect(screen.queryByTestId("composer-context")).toBeNull()

    type("unrelated")
    submitViaEnter()
    expect(mocks.threadSend.mock.calls[0][1].replyToMessageId).toBe("")
  })

  it("renders the quoted parent on a reply that is in the thread", () => {
    mocks.messages = [theirMessage, { ...myMessage, replyToMessageId: "500" }]
    render(() => <ConnectorChatSurface session={session()} />)
    const quote = screen.getByTestId("reply-quote")
    expect(quote.textContent).toContain("who owns the status page?")
  })

  it("adds a reaction from the quick picker and toggles an existing one", () => {
    mocks.messages = [
      {
        ...theirMessage,
        reactions: [{ emoji: "👍", customEmojiId: "", count: 2, byMe: true }],
      },
    ]
    render(() => <ConnectorChatSurface session={session()} />)

    // The pill is pressed because it includes me, and tapping it removes mine.
    const pill = screen.getByTestId("message-reactions").querySelector("button")
    expect(pill?.getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(pill!)
    flush()
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "", "replace")

    fireEvent.click(screen.getAllByTestId("action-react")[0])
    flush()
    const choice = screen
      .getByTestId("reaction-picker")
      .querySelectorAll("button")[0]
    fireEvent.click(choice)
    flush()
    expect(mocks.threadReact).toHaveBeenLastCalledWith("500", "👍", "replace")
  })

  it("renders distinct GroupMe custom reactions and adds their typed key without unliking", () => {
    const prior = mocks.reactionOptions
    onTestFinished(() => {
      mocks.reactionOptions = prior
    })
    mocks.reactionOptions = {
      ...prior,
      reactions: [
        ...prior.reactions,
        { emoji: "groupme:emoji:1:53", title: "Lighter" },
      ],
    }
    mocks.messages = [
      {
        ...theirMessage,
        reactions: [
          {
            emoji: "",
            customEmojiId: "groupme:emoji:1:52",
            count: 2,
            byMe: false,
          },
          {
            emoji: "",
            customEmojiId: "groupme:emoji:1:53",
            count: 3,
            byMe: false,
          },
          { emoji: "", customEmojiId: "opaque-id", count: 4, byMe: false },
        ],
      },
    ]
    render(() => <ConnectorChatSurface session={session()} />)
    const beer = screen.getByRole("button", { name: "React with Beer (2)" })
    const other = screen.getByRole("button", {
      name: "React with Lighter (3)",
    })
    const sprites = screen.getAllByTestId("groupme-reaction-sprite")
    expect(sprites).toHaveLength(2)
    expect(sprites[0].style.backgroundPosition).toBe("0px -848px")
    expect(sprites[1].style.backgroundPosition).toBe("0px -832px")
    expect(sprites[1].style.backgroundImage).toContain(
      "https://powerups.s3.amazonaws.com/emoji/1/inline.xhdpi.40x40.png"
    )
    fireEvent.click(beer)
    flush()
    expect(mocks.threadReact).toHaveBeenLastCalledWith(
      "500",
      "groupme:emoji:1:52",
      "replace"
    )
    fireEvent.click(other)
    flush()
    expect(mocks.threadReact).toHaveBeenLastCalledWith(
      "500",
      "groupme:emoji:1:53",
      "replace"
    )
    const unsupported = screen.getByRole("button", {
      name: "React with ⭐ (4)",
    })
    expect(unsupported).not.toBeDisabled()
    expect(unsupported).toHaveAttribute("aria-disabled", "true")
    unsupported.focus()
    expect(unsupported).toHaveFocus()
    fireEvent.keyDown(unsupported, { key: "Enter" })
    flush()
    fireEvent.click(unsupported)
    flush()
    expect(mocks.threadReact).toHaveBeenCalledTimes(2)
  })

  it("can remove an owned custom reaction even without renderable artwork", () => {
    mocks.messages = [
      {
        ...theirMessage,
        reactions: [
          { emoji: "", customEmojiId: "opaque-id", count: 1, byMe: true },
        ],
      },
    ]
    render(() => <ConnectorChatSurface session={session()} />)
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove your ⭐ reaction (1)",
      })
    )
    flush()
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "", "replace")
  })

  it("keeps the quick reaction picker selectable through transcript scroll", () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    fireEvent.click(screen.getAllByTestId("action-react")[0])
    flush()
    const picker = screen.getByTestId("reaction-picker")
    // Scroll events are captured from the transcript, not bubbled from a row.
    document
      .querySelector(".connector-chat-scroll")!
      .dispatchEvent(new Event("scroll"))
    expect(screen.getByTestId("reaction-picker")).toBe(picker)
    expect(mocks.threadReact).not.toHaveBeenCalled()
    fireEvent.click(picker.querySelector('[title="Thumbs up"]')!)
    flush()
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "👍", "replace")
  })

  it("still dismisses the quick reaction picker for outside scrolling", () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    fireEvent.click(screen.getAllByTestId("action-react")[0])
    flush()
    expect(screen.getByTestId("reaction-picker")).toBeTruthy()
    document.dispatchEvent(new Event("scroll"))
    flush()
    expect(screen.queryByTestId("reaction-picker")).toBeNull()
    expect(mocks.threadReact).not.toHaveBeenCalled()
  })

  it("hands off from the context menu to a searchable full reaction picker", async () => {
    mocks.messages = [theirMessage]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = document.querySelector<HTMLElement>('[data-message-id="500"]')!
    fireEvent.contextMenu(row, { clientX: 120, clientY: 140 })
    flush()
    await Promise.resolve()
    flush()
    await Promise.resolve()
    const menu = screen.getByTestId("message-menu")
    const more = [...menu.querySelectorAll("button")].find(
      (button) => button.textContent === "More"
    )!
    fireEvent.click(more)
    flush()
    await Promise.resolve()
    const search = screen.getByTestId("reaction-search") as HTMLInputElement
    expect(document.activeElement).toBe(search)
    search.value = "hand"
    fireEvent.input(search)
    flush()
    expect(search.value).toBe("hand")
    await waitFor(() =>
      expect(
        screen
          .getByTestId("reaction-picker")
          .querySelector('[title="Handshake"]')
      ).toBeTruthy()
    )
    const picker = screen.getByTestId("reaction-picker")
    expect(picker.querySelector('[title="Thumbs up"]')).toBeNull()
    fireEvent.click(picker.querySelector('[title="Handshake"]')!)
    flush()
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "🤝", "replace")
    expect(screen.queryByTestId("reaction-picker")).toBeNull()
  })

  it("offers edit and delete only where the platform allows them", () => {
    mocks.messages = [theirMessage, myMessage]
    render(() => <ConnectorChatSurface session={session()} />)

    // Someone else's message: no edit, no delete-for-everyone.
    fireEvent.click(screen.getAllByTestId("action-more")[0])
    flush()
    const theirMenu = screen.getByTestId("message-menu")
    expect(theirMenu.querySelector("[data-testid=action-edit]")).toBeNull()
    expect(
      theirMenu.querySelector("[data-testid=action-delete-everyone]")
    ).toBeNull()
    expect(theirMenu.querySelector("[data-testid=action-delete]")).toBeTruthy()
  })

  it("edits my own message in place instead of sending a new one", async () => {
    mocks.messages = [myMessage]
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)

    fireEvent.click(screen.getAllByTestId("action-more")[0])
    flush()
    fireEvent.click(screen.getByTestId("action-edit"))
    flush()
    expect(screen.getByTestId("composer-context").textContent).toContain(
      "Editing"
    )
    // The draft is preloaded with what the message says today.
    expect(field().value).toBe("I do")

    type("I do — assigned to me")
    submitViaEnter()
    expect(mocks.threadEdit).toHaveBeenCalledWith(
      "501",
      "I do — assigned to me",
      expect.any(String)
    )
    expect(mocks.threadSend).not.toHaveBeenCalled()
    await waitFor(() => expect(field().value).toBe(""))
  })

  it("deletes for everyone only on my own message", () => {
    mocks.messages = [myMessage]
    render(() => <ConnectorChatSurface session={session()} />)

    fireEvent.click(screen.getAllByTestId("action-more")[0])
    flush()
    fireEvent.click(screen.getByTestId("action-delete-everyone"))
    flush()
    expect(mocks.threadRemove).toHaveBeenCalledWith("501", true)
  })

  it("marks an edited message", () => {
    mocks.messages = [{ ...theirMessage, editedAt: "2026-09-03T10:00:00Z" }]
    render(() => <ConnectorChatSurface session={session()} />)
    expect(screen.getByTestId("edited-marker")).toBeTruthy()
  })

  it("keeps one timestamp at each sender run end and preserves edited markers", () => {
    const continuation = {
      ...theirMessage,
      id: "m-continuation",
      messageId: "502",
      text: "Can someone confirm?",
    }
    mocks.messages = [
      { ...theirMessage, editedAt: "2026-09-03T10:00:00Z" },
      continuation,
      myMessage,
    ]
    const { container } = render(() => (
      <ConnectorChatSurface session={session()} />
    ))
    const rows = container.querySelectorAll(".connector-message")
    expect(rows).toHaveLength(3)
    expect(rows[0].querySelector("time")).toBeNull()
    expect(rows[1]).toHaveClass("is-continuation", "is-run-end")
    expect(rows[2]).toHaveClass("is-run-end", "is-own")
    expect(container.querySelectorAll(".connector-bubble time")).toHaveLength(0)
    const times = container.querySelectorAll(".connector-time")
    expect(times).toHaveLength(2)
    expect(times[0].closest("[data-message-id]")).toBe(rows[1])
    expect(times[0]).toHaveAttribute("datetime", continuation.sentAt)
    expect(times[0].textContent?.trim()).not.toBe("")
    expect(times[1].closest("[data-message-id]")).toBe(rows[2])
    expect(
      screen.getByTestId("edited-marker").closest(".connector-bubble")
    ).toBe(rows[0].querySelector(".connector-bubble"))
  })
})

describe("ConnectorChatSurface @mentions", () => {
  const typeWithCaret = (value: string) => {
    const element = field()
    element.value = value
    element.selectionStart = value.length
    element.selectionEnd = value.length
    fireEvent.input(element, { target: { value } })
    flush()
  }

  it.each(["telegram", "groupme"])(
    "opens the picker on @ and sends an owned %s group mention",
    (provider) => {
      mocks.connection.provider = provider
      render(() => (
        <ConnectorChatSurface
          session={session({
            metadata: { provider, connectorThreadKind: "group" },
          })}
        />
      ))
      expect(mocks.participantsEnabled?.()).toBe(false)

      typeWithCaret("hey @ma")
      expect(mocks.participantsEnabled?.()).toBe(true)
      const picker = screen.getByTestId("mention-picker")
      expect(picker.textContent).toContain("Maya Chen")

      fireEvent.mouseDown(picker.querySelectorAll("button")[0])
      flush()
      expect(field().value).toBe("hey @maya ")

      typeWithCaret("hey @maya can you look")
      submitViaEnter()
      expect(mocks.threadSend).toHaveBeenCalledWith("hey @maya can you look", {
        files: [],
        retryActionId: expect.any(String),
        replyToMessageId: "",
        mentions: [{ userId: "1", label: "@maya" }],
      })
    }
  )
  it("does not request a GroupMe DM roster when typing @", () => {
    mocks.connection.provider = "groupme"
    render(() => (
      <ConnectorChatSurface
        session={session({
          metadata: { provider: "groupme", connectorThreadKind: "dm" },
        })}
      />
    ))
    typeWithCaret("hey @ma")
    expect(mocks.participantsEnabled?.()).toBe(false)
    expect(screen.queryByTestId("mention-picker")).toBeNull()
  })

  it("mentions someone with no username by name, linked by id", () => {
    render(() => <ConnectorChatSurface session={session()} />)

    typeWithCaret("thanks @bri")
    fireEvent.mouseDown(
      screen.getByTestId("mention-picker").querySelectorAll("button")[0]
    )
    flush()
    expect(field().value).toBe("thanks Brian White ")

    submitViaEnter()
    expect(mocks.threadSend.mock.calls[0][1].mentions).toEqual([
      { userId: "2", label: "Brian White" },
    ])
  })

  it("drops a mention the user deleted before sending", () => {
    render(() => <ConnectorChatSurface session={session()} />)

    typeWithCaret("hey @ma")
    fireEvent.mouseDown(
      screen.getByTestId("mention-picker").querySelectorAll("button")[0]
    )
    flush()
    typeWithCaret("never mind")
    submitViaEnter()
    expect(mocks.threadSend.mock.calls[0][1].mentions).toEqual([])
  })

  it("Enter completes the highlighted name instead of sending", () => {
    render(() => <ConnectorChatSurface session={session()} />)

    typeWithCaret("hey @ma")
    submitViaEnter()
    expect(mocks.threadSend).not.toHaveBeenCalled()
    expect(field().value).toBe("hey @maya ")
  })

  it("does not treat an email address as a mention", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    typeWithCaret("mail me@example.com")
    expect(screen.queryByTestId("mention-picker")).toBeNull()
  })

  it("pre-warms participants on composer focus without fetching for read-only opens or GroupMe DMs", () => {
    const [active, setActive] = createSignal(
      session({
        id: "external:telegram-group-1",
        metadata: { provider: "telegram", connectorThreadKind: "group" },
      })
    )
    render(() => <ConnectorChatSurface session={active()} />)
    expect(mocks.participantsEnabled?.()).toBe(false)

    fireEvent.focus(field())
    flush()
    expect(mocks.participantsEnabled?.()).toBe(true)

    // Switching to another thread resets participantsEnabled until the user
    // focuses or types "@" in the new conversation.
    setActive(
      session({
        id: "external:telegram-group-2",
        metadata: { provider: "telegram", connectorThreadKind: "group" },
      })
    )
    flush()
    expect(mocks.participantsEnabled?.()).toBe(false)

    // GroupMe DMs never fetch a roster even on focus.
    mocks.connection.provider = "groupme"
    setActive(
      session({
        id: "external:groupme-dm-1",
        metadata: { provider: "groupme", connectorThreadKind: "dm" },
      })
    )
    flush()
    fireEvent.focus(field())
    flush()
    expect(mocks.participantsEnabled?.()).toBe(false)

    // Read-only / disabled composers never warm the roster either.
    mocks.connection.provider = "telegram"
    mocks.connection.capabilities = {
      canSend: false,
      canSendTyping: true,
      sendHint: "",
      sendMode: "user",
    }
    setActive(
      session({
        id: "external:telegram-readonly-1",
        metadata: { provider: "telegram", connectorThreadKind: "group" },
      })
    )
    flush()
    expect(mocks.participantsEnabled?.()).toBe(false)
  })

  it("closes the mention picker synchronously and supports consecutive mentions", () => {
    render(() => <ConnectorChatSurface session={session()} />)

    typeWithCaret("hey @ma")
    const picker = screen.getByTestId("mention-picker")
    fireEvent.mouseDown(picker.querySelectorAll("button")[0])
    flush()
    expect(field().value).toBe("hey @maya ")
    // Synchronously closed before any animation frame so double-clicks cannot re-enter.
    expect(screen.queryByTestId("mention-picker")).toBeNull()

    typeWithCaret("hey @maya and @bri")
    const secondPicker = screen.getByTestId("mention-picker")
    fireEvent.mouseDown(secondPicker.querySelectorAll("button")[0])
    flush()
    expect(field().value).toBe("hey @maya and Brian White ")
    expect(screen.queryByTestId("mention-picker")).toBeNull()

    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith("hey @maya and Brian White", {
      files: [],
      retryActionId: expect.any(String),
      replyToMessageId: "",
      mentions: [
        { userId: "1", label: "@maya" },
        { userId: "2", label: "Brian White" },
      ],
    })
  })

  it("shows a loading row while participants are still fetching for an active @ query", () => {
    mocks.participantsPending = true
    mocks.participantsFetching = true
    render(() => <ConnectorChatSurface session={session()} />)

    typeWithCaret("@ma")
    expect(screen.queryByTestId("mention-picker")).toBeNull()
    expect(screen.getByTestId("mention-picker-loading").textContent).toContain(
      "Loading"
    )
  })

  it("shows the loading row during cached refetches when no cached match exists", () => {
    mocks.participantsPending = false
    mocks.participantsFetching = true
    render(() => <ConnectorChatSurface session={session()} />)

    typeWithCaret("@zzz")
    expect(screen.queryByTestId("mention-picker")).toBeNull()
    expect(screen.getByTestId("mention-picker-loading").textContent).toContain(
      "Loading"
    )
  })
})

/**
 * Typing indicators. The rules that matter are about restraint: tell the
 * platform only while the user is really typing in the thread, never while
 * they are talking privately to Ditto, and always stop when they send or leave.
 */
describe("ConnectorChatSurface typing", () => {
  it.each([false, undefined])(
    "does not announce GroupMe typing without advertised support (%s)",
    (canSendTyping) => {
      mocks.connection.provider = "groupme"
      mocks.connection.capabilities = {
        canSend: true,
        sendHint: "",
        sendMode: "user",
        ...(canSendTyping === undefined ? {} : { canSendTyping }),
      }
      const active = session({
        id: `external:groupme-typing-${++sessionSeq}`,
        metadata: {
          provider: "groupme",
          source: "groupme",
          connectorThreadKind: "group",
        },
      })
      const view = render(() => <ConnectorChatSurface session={active} />)
      expect(composer()).toHaveAttribute("data-mode", "thread")
      type("A real message can still be composed")
      expect(field().value).toBe("A real message can still be composed")
      type("")
      view.unmount()
      expect(mocks.setTyping).not.toHaveBeenCalled()
    }
  )

  it("does not infer legacy Telegram typing support from send permission", () => {
    mocks.connection.capabilities = {
      canSend: true,
      sendHint: "",
      sendMode: "user",
    }
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    type("hello")
    expect(mocks.setTyping).not.toHaveBeenCalled()
  })

  it("shows who is typing on the other end", () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    expect(screen.queryByTestId("connector-typing")).toBeNull()

    recordConnectorTyping([
      {
        sessionId: active.id,
        senderId: "11",
        senderName: "Maya Chen",
        action: "typing",
        expiresInMs: 6000,
      },
    ])
    flush()
    expect(screen.getByTestId("connector-typing").textContent).toContain(
      "Maya Chen is typing…"
    )
  })

  // FB-116: the main feed's pending row never reached this view, so a reply
  // being worked on showed nothing until it landed.
  it("shows Ditto replying while a Ditto turn is in flight in the thread", () => {
    const active = session()
    const [replying, setReplying] = createSignal(true)
    const [pendingId, setPendingId] = createSignal<string | null>(null)
    render(() => (
      <ConnectorChatSurface
        session={active}
        dittoReplying={replying()}
        privatePendingMessageId={pendingId()}
      />
    ))
    expect(screen.getByTestId("connector-typing")).toHaveAttribute(
      "data-progress-kind",
      "ditto"
    )
    expect(screen.getByTestId("connector-typing").textContent).toContain(
      "Ditto is replying…"
    )
    // Once the private turn draws its own pending row, do not add a second.
    setPendingId("pending-1")
    flush()
    expect(screen.queryByTestId("connector-typing")).toBeNull()
    setPendingId(null)
    setReplying(false)
    flush()
    expect(screen.queryByTestId("connector-typing")).toBeNull()
  })

  it("waits on a bot the user just wrote to, and only on a bot", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    vi.setSystemTime(new Date("2026-08-29T09:01:00Z"))
    mocks.participants = [{ id: "U1", name: "OpenClaw", isBot: true }]
    mocks.messages = [
      { ...platformMessage, senderName: "OpenClaw" },
      {
        ...platformMessage,
        id: "m2",
        messageId: "p2",
        senderId: "me",
        senderName: "Me",
        text: "summarise my inbox",
        sentAt: "2026-08-29T09:00:30Z",
        isFromSelf: true,
      },
    ]
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    expect(mocks.participantsEnabled?.()).toBe(true)
    expect(screen.getByTestId("connector-typing")).toHaveAttribute(
      "data-progress-kind",
      "bot"
    )
    expect(screen.getByTestId("connector-typing").textContent).toContain(
      "Waiting for OpenClaw to reply…"
    )
    // A bot that never answers does not keep the line up forever.
    vi.advanceTimersByTime(3 * 60 * 1000)
    flush()
    expect(screen.queryByTestId("connector-typing")).toBeNull()
  })

  it("does not claim a person is working on a reply", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    vi.setSystemTime(new Date("2026-08-29T09:01:00Z"))
    mocks.participants = [{ id: "U1", name: "Maya Chen", isBot: false }]
    mocks.messages = [
      platformMessage,
      {
        ...platformMessage,
        id: "m2",
        messageId: "p2",
        senderId: "me",
        senderName: "Me",
        sentAt: "2026-08-29T09:00:30Z",
        isFromSelf: true,
      },
    ]
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    expect(screen.queryByTestId("connector-typing")).toBeNull()
  })

  it("says what they are actually doing", () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    recordConnectorTyping([
      {
        sessionId: active.id,
        senderId: "11",
        senderName: "Maya Chen",
        action: "voice",
        expiresInMs: 6000,
      },
    ])
    flush()
    expect(screen.getByTestId("connector-typing").textContent).toContain(
      "recording a voice message"
    )
  })

  it("ignores typing in a different thread", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    recordConnectorTyping([
      {
        sessionId: "external:telegram-somewhere-else",
        senderId: "11",
        senderName: "Maya Chen",
        action: "typing",
        expiresInMs: 6000,
      },
    ])
    flush()
    expect(screen.queryByTestId("connector-typing")).toBeNull()
  })

  it("tells the platform while the user types, and stops on send", () => {
    // Held: `session={session()}` would mint a new session per prop read, and
    // this test is about what happens across keystrokes in ONE thread.
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)

    type("hey")
    expect(mocks.setTyping).toHaveBeenCalledTimes(1)
    expect(mocks.setTyping).toHaveBeenCalledWith(expect.any(String), "typing")

    // A burst of keystrokes is one ping: the platform status lasts seconds.
    type("hey the")
    type("hey there")
    expect(mocks.setTyping).toHaveBeenCalledTimes(1)

    submitViaEnter()
    // Sending must clear the status, or the recipient sees "typing…" hanging
    // under a message that already arrived.
    expect(mocks.setTyping).toHaveBeenLastCalledWith(
      expect.any(String),
      "cancel"
    )
  })

  it("stops when the user empties the composer", () => {
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    type("hey")
    mocks.setTyping.mockClear()
    type("")
    expect(mocks.setTyping).toHaveBeenCalledWith(expect.any(String), "cancel")
  })

  it("does not report typing on a read-only connection", () => {
    mocks.connection.capabilities = {
      canSend: false,
      canSendTyping: true,
      sendHint: "Reconnect Telegram to send",
      sendMode: "read_only",
    }
    const active = session()
    render(() => <ConnectorChatSurface session={active} />)
    // The composer falls back to Ditto mode here, and nothing may reach the
    // platform from a connection that cannot write to it.
    type("hello")
    expect(mocks.setTyping).not.toHaveBeenCalled()
  })

  it("stops typing in the thread it is leaving, not the one it enters", () => {
    const first = session()
    const [current, setCurrent] = createSignal(first)
    render(() => <ConnectorChatSurface session={current()} />)
    type("half a thought")
    mocks.setTyping.mockClear()

    mocks.connection.capabilities = {
      canSend: true,
      canSendTyping: false,
      sendHint: "",
      sendMode: "user",
    }
    setCurrent(session())
    flush()
    // The cancel must name the thread that is showing the indicator. Sending
    // it to the thread just opened would leave the first person watching a
    // "typing…" that never becomes a message.
    expect(mocks.setTyping).toHaveBeenCalledWith(first.id, "cancel")
    type("The next thread does not advertise typing")
    expect(mocks.setTyping).toHaveBeenCalledTimes(1)
  })
})

/**
 * Draft durability for the connected-chat composer.
 *
 * This composer used to hold its text in a bare `createSignal("")`, so every
 * remount, navigation and page reload threw away whatever the user had typed
 * into a Telegram conversation. These are the cases that were losing text.
 */
describe("ConnectorChatSurface draft durability", () => {
  it("does not restore a private Ditto draft into the provider composer", () => {
    const open = session()
    draftMocks.server[open.id] = {
      prompt: "ask Ditto privately",
      updatedAt: 2_000,
      meta: { composerMode: "ditto" },
    }

    render(() => <ConnectorChatSurface session={open} />)
    expect(field().value).toBe("")
  })

  it("restores unsent text after a remount", async () => {
    const open = session()
    const first = render(() => <ConnectorChatSurface session={open} />)
    type("half-written message to the group")
    await waitFor(() =>
      expect(field().value).toBe("half-written message to the group")
    )
    // A remount is what a navigation away and back, a layout swap, or a
    // Suspense fallback does to this surface.
    first.unmount()

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() =>
      expect(field().value).toBe("half-written message to the group")
    )
  })

  it("restores unsent text when the whole app reloads", async () => {
    const open = session()
    const first = render(() => <ConnectorChatSurface session={open} />)
    type("typed just before the app refreshed")
    first.unmount()
    // A reload keeps nothing in memory: only what reached storage survives,
    // which is why the mirror is written on the keystroke and not after a
    // debounce.
    resetConnectorTyping()

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() =>
      expect(field().value).toBe("typed just before the app refreshed")
    )
  })

  it("keeps each conversation's draft to itself", async () => {
    const alpha = session({ title: "Alpha" })
    const beta = session({ title: "Beta" })
    const [current, setCurrent] = createSignal(alpha)
    render(() => <ConnectorChatSurface session={current()} />)

    type("for alpha only")
    await waitFor(() => expect(field().value).toBe("for alpha only"))

    setCurrent(beta)
    flush()
    // Switching threads must not carry alpha's text into beta...
    await waitFor(() => expect(field().value).toBe(""))
    type("for beta only")
    await waitFor(() => expect(field().value).toBe("for beta only"))

    // ...and coming back restores alpha's own draft, not beta's.
    setCurrent(alpha)
    flush()
    await waitFor(() => expect(field().value).toBe("for alpha only"))
    setCurrent(beta)
    flush()
    await waitFor(() => expect(field().value).toBe("for beta only"))
  })

  it("never shows one account another account's draft", async () => {
    const open = session()
    const first = render(() => <ConnectorChatSurface session={open} />)
    type("account A's private message")
    first.unmount()

    draftMocks.uid = "user-b"
    authMocks.principal = { uid: "user-b" }
    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() => expect(field().value).toBe(""))
    expect(field().value).not.toContain("account A")
  })

  it("does not let a stale server draft overwrite newer local text", async () => {
    const open = session()
    const first = render(() => <ConnectorChatSurface session={open} />)
    type("the newest thing I typed")
    first.unmount()
    // The server's copy predates the local edit (the PATCH never landed).
    draftMocks.server[open.id] = {
      prompt: "an older draft the server still has",
      updatedAt: 1,
    }

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() => expect(field().value).toBe("the newest thing I typed"))
  })

  it("persists a reply target picked while a send is still in flight", async () => {
    const active = session()
    const store = await import("@/lib/composerDrafts")
    render(() => <ConnectorChatSurface session={active} />)
    type("in flight")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    expect(field().value).toBe("")
    fireEvent.click(screen.getAllByTestId("action-reply")[0])
    flush()
    await Promise.resolve()
    flush()
    const scope = {
      accountVersion: 0,
      uid: draftMocks.uid,
      agentID: active.id,
      kgID: null,
    }
    expect(store.readLocalDraft(scope)?.meta?.replyTo?.messageId).toBe(
      platformMessage.messageId
    )
    expect(store.readLocalDraft(scope)?.prompt ?? "").toBe("")
  })

  it("preserves composer state on a cross-principal success before the draft scope advances", async () => {
    const active = session()
    const store = await import("@/lib/composerDrafts")
    render(() => <ConnectorChatSurface session={active} />)
    type("Owner A pending send")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    const sent = mocks.threadSend.mock.calls[0]
    const scope = {
      accountVersion: 0,
      uid: draftMocks.uid,
      agentID: active.id,
      kgID: null,
    }
    const before = store.readLocalDraft(scope)
    const writes = draftMocks.mirrorWrites.length
    // Authentication and draft-scope advancement are independent events.
    authMocks.principal = { uid: "user-b" }
    const { useAuth } = await import("@/hooks/useAuth")
    expect(useAuth().user()?.uid).toBe("user-b")
    expect(draftMocks.uid).toBe("user-a")
    mocks.threadOnSendSuccess?.({
      sessionID: active.id,
      actionId: sent[1].retryActionId,
      text: sent[0],
      files: [],
      replyToMessageId: "",
      mentions: [],
    })
    flush()
    // Emptied on dispatch; the stored record is what must survive untouched.
    expect(field().value).toBe("")
    expect(draftMocks.mirrorWrites).toHaveLength(writes)
    expect(store.readLocalDraft(scope)).toEqual(before)
  })

  it("clears the draft only after the send is confirmed", async () => {
    const open = session()
    render(() => <ConnectorChatSurface session={open} />)
    type("going to Telegram")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalled())
    // Optimistically blanked, but nothing is confirmed yet.
    draftMocks.mirrorWrites = []
    mocks.threadOnSendSuccess?.({
      sessionID: open.id,
      actionId: mocks.threadSend.mock.calls.at(-1)![1].retryActionId,
      text: "going to Telegram",
      files: [],
      replyToMessageId: "",
      mentions: [],
    })
    flush()
    await waitFor(() => expect(field().value).toBe(""))
    // No intermediate save may carry the acknowledged operation back into
    // durable state, even when its receipt tombstone eventually expires.
    expect(
      draftMocks.mirrorWrites.every(
        (record) => !record.meta?.connectorSend && !record.meta?.connectorRetry
      )
    ).toBe(true)

    // A remount after a confirmed send must NOT bring the sent text back.
    screen.getByTestId("connector-composer")
    const again = render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() => expect(again.container).toBeTruthy())
    expect(
      (again.container.querySelector("textarea") as HTMLTextAreaElement).value
    ).toBe("")
  })

  it("keeps the text for a retry when the send fails", async () => {
    const open = session()
    const first = render(() => <ConnectorChatSurface session={open} />)
    type("this send is going to fail")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalled())
    mocks.threadOnSendError?.(
      "this send is going to fail",
      open.id,
      mocks.threadSend.mock.calls[0][1].retryActionId,
      []
    )
    flush()
    // A failed send leaves the text in the composer, and it is still durable:
    // a reload while the retry banner is up must not lose it.
    first.unmount()
    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() =>
      expect(field().value).toBe("this send is going to fail")
    )
  })

  it("retains the exact operation identity of an uncertain legacy send-only draft", async () => {
    const active = session()
    const store = await import("@/lib/composerDrafts")
    store.saveDraft(
      {
        accountVersion: 0,
        uid: draftMocks.uid,
        agentID: active.id,
        kgID: null,
      },
      {
        prompt: "Legacy uncertain text",
        updatedAt: 100,
        meta: {
          composerMode: "thread",
          connectorSend: {
            actionId: "legacy-uncertain-operation",
            payload: JSON.stringify(["Legacy uncertain text", "", [], []]),
          },
        },
      }
    )
    render(() => <ConnectorChatSurface session={active} />)
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith(
      "Legacy uncertain text",
      expect.objectContaining({ retryActionId: "legacy-uncertain-operation" })
    )
  })

  it("restores the reply target so the reply does not become a loose message", async () => {
    const open = session()
    mocks.messages = [platformMessage]
    const first = render(() => <ConnectorChatSurface session={open} />)
    const row = document.querySelector<HTMLElement>(
      `[data-message-id="${platformMessage.messageId}"]`
    )!
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 })
    flush()
    await Promise.resolve()
    const reply = [
      ...screen.getByTestId("message-menu").querySelectorAll("button"),
    ].find((button) => button.textContent === "Reply")!
    fireEvent.click(reply)
    flush()
    type("answering that question")
    await waitFor(() =>
      expect(screen.getByTestId("composer-context")).toBeTruthy()
    )
    first.unmount()

    // The provider parent may no longer be in the first loaded page.
    mocks.messages = []
    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() => expect(field().value).toBe("answering that question"))
    // The reply chip comes back too: restoring only the text would turn a
    // reply into a loose message in the conversation.
    await waitFor(() =>
      expect(screen.getByTestId("composer-context").textContent).toContain(
        platformMessage.text
      )
    )
    submitViaEnter()
    await waitFor(() =>
      expect(mocks.threadSend.mock.calls[0][1].replyToMessageId).toBe(
        platformMessage.messageId
      )
    )
  })

  it("names the attachments a restored draft could not bring back", async () => {
    const open = session()
    const first = render(() => <ConnectorChatSurface session={open} />)
    type("look at this")
    const input = first.container.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement | null
    if (input) {
      const file = new File(["x"], "screenshot.png", { type: "image/png" })
      Object.defineProperty(input, "files", { value: [file] })
      fireEvent.change(input)
      flush()
      await waitFor(() =>
        expect(screen.queryByTestId("composer-attachments")).toBeTruthy()
      )
    }
    first.unmount()

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() => expect(field().value).toBe("look at this"))
    if (input) {
      // The bytes cannot survive a reload; say so rather than dropping them.
      await waitFor(() =>
        expect(
          screen.getByTestId("composer-restored-attachments").textContent
        ).toContain("screenshot.png")
      )
    }
  })

  it("never banners the attachment the user just staged (2026-09-15 report)", async () => {
    // The draft store mirrors the live composer, so staging a file echoes
    // back through hydration with an updatedAt-bumped record. Re-listing that
    // echo claimed "your unsent message was restored" about a file sitting in
    // the tray — the live report this test pins.
    const open = session()
    render(() => <ConnectorChatSurface session={open} />)
    type("miners showing love")
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]')!
    const file = new File(["x"], "pasted-20260915T193455.png", {
      type: "image/png",
    })
    Object.defineProperty(input, "files", { value: [file] })
    fireEvent.change(input)
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("composer-attachments")).toBeTruthy()
    )
    // The echo of the save lands in the same flush; assert after it.
    await Promise.resolve()
    expect(screen.queryByTestId("composer-restored-attachments")).toBeNull()
    // Dismissing has nothing to dismiss, and sending proceeds normally.
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
    expect(mocks.threadSend).toHaveBeenCalledTimes(1)
  })

  it("clears the re-attach banner when the send confirms (2026-09-15 report)", async () => {
    // A restored draft's banner outlived a successful send: onSendSuccess
    // cleared the text and the tray but not the note, so a delivered message
    // still read as an unsent one.
    const open = session()
    const first = render(() => <ConnectorChatSurface session={open} />)
    type("miners showing love")
    const input =
      first.container.querySelector<HTMLInputElement>('input[type="file"]')!
    const file = new File(["x"], "pasted-20260915T193629.png", {
      type: "image/png",
    })
    Object.defineProperty(input, "files", { value: [file] })
    fireEvent.change(input)
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("composer-attachments")).toBeTruthy()
    )
    first.unmount()

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() => expect(field().value).toBe("miners showing love"))
    // Reload: the bytes are genuinely gone, so the banner is correct here.
    await waitFor(() =>
      expect(
        screen.getByTestId("composer-restored-attachments").textContent
      ).toContain("pasted-20260915T193629.png")
    )
    // Re-attach and send: the banner must go when the send confirms, not
    // linger until someone dismisses it by hand.
    const reattached =
      document.querySelector<HTMLInputElement>('input[type="file"]')!
    const copy = new File(["x"], "pasted-20260915T193629.png", {
      type: "image/png",
    })
    Object.defineProperty(reattached, "files", { value: [copy] })
    fireEvent.change(reattached)
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("composer-restored-attachments")).toBeNull()
    )
    type("miners showing love")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledTimes(1))
    const [text, options] = mocks.threadSend.mock.calls[0]
    mocks.threadOnSendSuccess?.({
      ...options,
      text,
      sessionID: open.id,
      actionId: options.retryActionId,
    })
    flush()
    expect(screen.queryByTestId("composer-restored-attachments")).toBeNull()
    expect(field().value).toBe("")
  })
})

/**
 * The reply BANNER, on its own.
 *
 * Live report, 2026-09-12: the "Replying to JaredL — Beyond Finance" banner
 * disappeared together with the input, in the same conversation, still in
 * Thread mode, with no navigation. Picking a message to answer is content the
 * user selected, so it has to survive a remount BY ITSELF — the first version
 * of this fix only persisted a reply target alongside non-empty text, which
 * left exactly this case unprotected.
 */
describe("ConnectorChatSurface reply-target durability", () => {
  it("restores a reply target chosen before any text was typed", async () => {
    const open = session()
    mocks.messages = [platformMessage]
    const first = render(() => <ConnectorChatSurface session={open} />)
    const row = document.querySelector<HTMLElement>(
      `[data-message-id="${platformMessage.messageId}"]`
    )!
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 })
    flush()
    await Promise.resolve()
    const reply = [
      ...screen.getByTestId("message-menu").querySelectorAll("button"),
    ].find((button) => button.textContent === "Reply")!
    fireEvent.click(reply)
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("composer-context")).toBeTruthy()
    )
    // The whole point of this case: nothing was ever typed.
    expect(field().value).toBe("")
    first.unmount()

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() =>
      expect(screen.getByTestId("composer-context").textContent).toContain(
        platformMessage.text
      )
    )
    expect(field().value).toBe("")
  })

  it("restores the reply target and the text together", async () => {
    const open = session()
    mocks.messages = [platformMessage]
    const first = render(() => <ConnectorChatSurface session={open} />)
    const row = document.querySelector<HTMLElement>(
      `[data-message-id="${platformMessage.messageId}"]`
    )!
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 })
    flush()
    await Promise.resolve()
    const reply = [
      ...screen.getByTestId("message-menu").querySelectorAll("button"),
    ].find((button) => button.textContent === "Reply")!
    fireEvent.click(reply)
    flush()
    type("answering that, with the banner up")
    await waitFor(() =>
      expect(field().value).toBe("answering that, with the banner up")
    )
    first.unmount()

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() =>
      expect(field().value).toBe("answering that, with the banner up")
    )
    await waitFor(() =>
      expect(screen.getByTestId("composer-context").textContent).toContain(
        platformMessage.text
      )
    )
  })

  it("forgets the reply target once the user dismisses it", async () => {
    const open = session()
    mocks.messages = [platformMessage]
    const first = render(() => <ConnectorChatSurface session={open} />)
    const row = document.querySelector<HTMLElement>(
      `[data-message-id="${platformMessage.messageId}"]`
    )!
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 })
    flush()
    await Promise.resolve()
    const reply = [
      ...screen.getByTestId("message-menu").querySelectorAll("button"),
    ].find((button) => button.textContent === "Reply")!
    fireEvent.click(reply)
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("composer-context")).toBeTruthy()
    )
    // Explicit dismissal is a decision, not a loss: it must not come back.
    fireEvent.click(screen.getByTestId("composer-context-cancel"))
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("composer-context")).toBeNull()
    )
    first.unmount()

    render(() => <ConnectorChatSurface session={open} />)
    await waitFor(() => expect(field().value).toBe(""))
    expect(screen.queryByTestId("composer-context")).toBeNull()
  })
})

/**
 * Send-completion ownership.
 *
 * A send's completion may clear only what that send owned. Value equality is
 * not ownership, and a snapshot of the composer's contents cannot supply it
 * either: retyping the identical string produces identical contents. Only a
 * monotonic revision of USER intent can tell "nothing changed" apart from
 * "the user typed that again".
 *
 * The files a send consumed are the exception and are always removed — they
 * were delivered, and leaving them has the user send them twice.
 */
describe("ConnectorChatSurface send-completion ownership", () => {
  it("preserves a newer private question when a provider send confirms", async () => {
    const open = session()
    const [privateMode, setPrivateMode] = createSignal(false)
    render(() => (
      <ConnectorChatSurface session={open} privateMode={privateMode()} />
    ))
    type("outbound to the group")
    submitViaEnter()
    const options = mocks.threadSend.mock.calls.at(-1)![1]
    setPrivateMode(true)
    flush()
    const store = await import("@/lib/composerDrafts")
    const scope = {
      accountVersion: 0,
      uid: draftMocks.uid,
      agentID: open.id,
      kgID: null,
    }
    store.saveDraft(scope, {
      prompt: "private question for Ditto",
      updatedAt: 9000,
      meta: { composerMode: "ditto" },
    })
    mocks.threadOnSendSuccess?.({
      ...options,
      actionId: options.retryActionId,
      text: "outbound to the group",
      sessionID: open.id,
    })
    flush()
    expect(store.readLocalDraft(scope)?.prompt).toBe(
      "private question for Ditto"
    )
    setPrivateMode(false)
    flush()
    await waitFor(() => expect(field().value).toBe(""))
    expect(store.readLocalDraft(scope)?.meta?.composerMode).toBe("ditto")
  })

  it("clears a confirmed originating draft after switching chats and preserves the destination draft", async () => {
    const alpha = session({ title: "Alpha" })
    const beta = session({ title: "Beta" })
    const [current, setCurrent] = createSignal(alpha)
    render(() => <ConnectorChatSurface session={current()} />)
    type("delivered to Alpha")
    submitViaEnter()
    const options = mocks.threadSend.mock.calls.at(-1)![1]
    setCurrent(beta)
    flush()
    type("still composing in Beta")
    mocks.threadOnSendSuccess?.({
      ...options,
      actionId: options.retryActionId,
      sessionID: alpha.id,
      text: "delivered to Alpha",
    })
    flush()
    expect(field().value).toBe("still composing in Beta")
    setCurrent(alpha)
    flush()
    await waitFor(() => expect(field().value).toBe(""))
    setCurrent(beta)
    flush()
    expect(field().value).toBe("still composing in Beta")
  })

  it.each(["uncertain", "failed"])(
    "reuses the original logical send after a %s remount",
    async (outcome) => {
      const providerOperations = new Set<string>()
      mocks.threadSend.mockImplementation((_text, options) => {
        providerOperations.add(options.retryActionId ?? crypto.randomUUID())
      })
      const open = session()
      const first = render(() => <ConnectorChatSurface session={open} />)
      type("possibly delivered once")
      submitViaEnter()
      const original = [...providerOperations][0]
      if (outcome === "failed") {
        mocks.threadOnSendError?.(
          "possibly delivered once",
          open.id,
          original,
          []
        )
        flush()
      }
      first.unmount()
      render(() => <ConnectorChatSurface session={open} />)
      await waitFor(() => expect(field().value).toBe("possibly delivered once"))
      submitViaEnter()
      expect(providerOperations.size).toBe(1)
    }
  )

  it("preserves a newer identical draft when the original chat is revisited before confirmation", async () => {
    const alpha = session({ title: "Alpha" })
    const beta = session({ title: "Beta" })
    const [current, setCurrent] = createSignal(alpha)
    render(() => <ConnectorChatSurface session={current()} />)
    type("same words, new intent")
    submitViaEnter()
    const options = mocks.threadSend.mock.calls.at(-1)![1]
    setCurrent(beta)
    flush()
    setCurrent(alpha)
    flush()
    type("same words, new intent")
    setCurrent(beta)
    flush()
    mocks.threadOnSendSuccess?.({
      ...options,
      actionId: options.retryActionId,
      sessionID: alpha.id,
      text: "same words, new intent",
    })
    flush()
    setCurrent(alpha)
    flush()
    await waitFor(() => expect(field().value).toBe("same words, new intent"))
  })

  it("keeps a reply target re-chosen while an older send was in flight", async () => {
    const open = session()
    mocks.messages = [platformMessage]
    render(() => <ConnectorChatSurface session={open} />)

    const target = document.querySelector<HTMLElement>(
      `[data-message-id="${platformMessage.messageId}"]`
    )!
    const chooseReply = async () => {
      fireEvent.contextMenu(target, { clientX: 10, clientY: 10 })
      flush()
      await Promise.resolve()
      const reply = [
        ...screen.getByTestId("message-menu").querySelectorAll("button"),
      ].find((button) => button.textContent === "Reply")!
      fireEvent.click(reply)
      flush()
    }

    await chooseReply()
    type("answering that")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalled())
    const [sentText, options] = mocks.threadSend.mock.calls[0]

    // While that send is in flight the user lines up ANOTHER reply to the same
    // message. The target is identical, so the id cannot distinguish this new
    // intent from the one the send consumed -- only the revision can.
    await chooseReply()
    await waitFor(() =>
      expect(screen.getByTestId("composer-context").textContent).toContain(
        platformMessage.text
      )
    )

    mocks.threadOnSendSuccess?.({
      ...options,
      text: sentText,
      sessionID: open.id,
      actionId: options.retryActionId,
    })
    flush()

    await waitFor(() =>
      expect(screen.getByTestId("composer-context").textContent).toContain(
        platformMessage.text
      )
    )
  })

  it("clears the reply target once its send is confirmed", async () => {
    const open = session()
    mocks.messages = [platformMessage]
    render(() => <ConnectorChatSurface session={open} />)
    const row = document.querySelector<HTMLElement>(
      `[data-message-id="${platformMessage.messageId}"]`
    )!
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 })
    flush()
    await Promise.resolve()
    const reply = [
      ...screen.getByTestId("message-menu").querySelectorAll("button"),
    ].find((button) => button.textContent === "Reply")!
    fireEvent.click(reply)
    flush()
    type("all good")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalled())
    const [sentText, options] = mocks.threadSend.mock.calls[0]

    mocks.threadOnSendSuccess?.({
      ...options,
      text: sentText,
      sessionID: open.id,
      actionId: options.retryActionId,
    })
    flush()
    // Let the draft save's own hydration land: it must not bring the sent
    // message's reply chip back.
    await new Promise((resolve) => setTimeout(resolve, 50))
    flush()

    await waitFor(() =>
      expect(screen.queryByTestId("composer-context")).toBeNull()
    )
    expect(field().value).toBe("")
  })

  it("keeps identical text retyped while an older send was in flight", async () => {
    const open = session()
    mocks.messages = [platformMessage]
    render(() => <ConnectorChatSurface session={open} />)

    type("ok")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalled())
    const [sentText, options] = mocks.threadSend.mock.calls[0]
    expect(sentText).toBe("ok")

    // The user types the SAME word again while the first is still in flight.
    type("ok")
    await waitFor(() => expect(field().value).toBe("ok"))

    mocks.threadOnSendSuccess?.({
      ...options,
      text: sentText,
      sessionID: open.id,
      actionId: options.retryActionId,
    })
    flush()

    // String equality would clear this; the revision knows it is a new "ok".
    await waitFor(() => expect(field().value).toBe("ok"))
  })
})

/**
 * Telegram's touch grammar on a message bubble.
 *
 * tap → the action menu, double tap → the quick reaction, and neither may
 * interfere with the other, with scrolling, or with the things inside a bubble
 * that own their own tap. The ordering rules themselves are proven without a
 * DOM in connectorMessageGestures.test.ts; these are the wiring: that the
 * surface classifies a real pointer sequence and calls the real reaction path.
 */
describe("ConnectorChatSurface touch gestures", () => {
  const touchable = {
    ...platformMessage,
    id: "m-touch",
    messageId: "500",
    text: "who owns the status page?",
    isFromSelf: false,
    editedAt: "",
    replyToMessageId: "",
    reactions: [] as Array<Record<string, unknown>>,
  }

  /**
   * A pointer event with a real `pointerType`. Constructed rather than sent
   * through fireEvent because the branch under test is precisely the
   * touch-vs-mouse one, and a synthesized event without `pointerType` would
   * take the mouse path and pass for the wrong reason.
   */
  const pointer = (
    target: Element,
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    init: { x?: number; y?: number; pointerType?: string } = {}
  ) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, {
      pointerType: init.pointerType ?? "touch",
      clientX: init.x ?? 40,
      clientY: init.y ?? 60,
    })
    target.dispatchEvent(event)
  }

  const tap = (target: Element, x = 40, y = 60, pointerType = "touch") => {
    pointer(target, "pointerdown", { x, y, pointerType })
    pointer(target, "pointerup", { x, y, pointerType })
  }

  const rowFor = (messageId: string) =>
    document.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`)!

  /** Longer than the double-tap window, so a single tap has settled. */
  const afterDoubleTapWindow = () =>
    new Promise((resolve) => setTimeout(resolve, 340))

  it("opens the message menu on a tap of the bubble", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    tap(row, 120, 140)
    // Deliberately not yet: a menu that opened on the first tap would sit
    // under the second tap of a double tap.
    expect(screen.queryByTestId("message-menu")).toBeNull()

    await afterDoubleTapWindow()
    const menu = await screen.findByTestId("message-menu")
    expect(menu.style.position).toBe("fixed")
    expect(menu.style.left).toBe("120px")
    expect(menu.style.top).toBe("140px")
  })

  it("sends the quick reaction on a double tap, and opens no menu", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    tap(row, 120, 140)
    tap(row, 122, 141)

    // One request, not two, and the emoji the chat actually allows.
    expect(mocks.threadReact).toHaveBeenCalledTimes(1)
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "👍", "replace")

    // The spurious first-tap menu is the regression this guards: wait past the
    // window in which it would have appeared.
    await afterDoubleTapWindow()
    expect(screen.queryByTestId("message-menu")).toBeNull()
    expect(mocks.threadReact).toHaveBeenCalledTimes(1)
  })

  it("takes back an owned custom GroupMe reaction on double tap without adding Unicode", () => {
    mocks.connection.provider = "groupme"
    mocks.messages = [
      {
        ...touchable,
        reactions: [
          {
            emoji: "",
            customEmojiId: "groupme:emoji:1:52",
            count: 1,
            byMe: true,
          },
        ],
      },
    ]
    render(() => (
      <ConnectorChatSurface
        session={session({
          metadata: { provider: "groupme", connectorThreadKind: "group" },
        })}
      />
    ))
    const row = rowFor("500")
    tap(row)
    tap(row)
    expect(mocks.threadReact).toHaveBeenCalledExactlyOnceWith(
      "500",
      "",
      "replace"
    )
  })

  it("takes back a reaction this account already made", async () => {
    mocks.messages = [
      {
        ...touchable,
        reactions: [{ emoji: "🎉", customEmojiId: "", count: 1, byMe: true }],
      },
    ]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    tap(row, 120, 140)
    tap(row, 121, 140)

    // "" is the remove direction of the same one-reaction-per-message route.
    expect(mocks.threadReact).toHaveBeenCalledTimes(1)
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "", "replace")
    await afterDoubleTapWindow()
    expect(screen.queryByTestId("message-menu")).toBeNull()
  })

  it("leaves a tapped link to the link", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")
    const link = document.createElement("a")
    link.href = "https://example.com"
    link.textContent = "Website"
    row.querySelector(".connector-bubble")!.append(link)

    tap(link, 120, 140)

    await afterDoubleTapWindow()
    expect(screen.queryByTestId("message-menu")).toBeNull()
    expect(mocks.threadReact).not.toHaveBeenCalled()
  })

  it("does not open a menu when the finger is scrolling", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    pointer(row, "pointerdown", { x: 120, y: 300 })
    pointer(row, "pointermove", { x: 122, y: 210 })
    pointer(row, "pointerup", { x: 122, y: 210 })

    await afterDoubleTapWindow()
    expect(screen.queryByTestId("message-menu")).toBeNull()
    expect(mocks.threadReact).not.toHaveBeenCalled()
  })

  it("ignores a mouse pointer, so desktop keeps hover and right-click", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    tap(row, 120, 140, "mouse")
    tap(row, 121, 141, "mouse")

    await afterDoubleTapWindow()
    expect(screen.queryByTestId("message-menu")).toBeNull()
    expect(mocks.threadReact).not.toHaveBeenCalled()

    // The mouse path is unchanged: right-click still opens the menu.
    fireEvent.contextMenu(row, { clientX: 120, clientY: 140 })
    flush()
    await Promise.resolve()
    expect(screen.getByTestId("message-menu")).toBeTruthy()
  })

  it("offers Copy in the menu a tap opened", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    tap(rowFor("500"), 120, 140)
    await afterDoubleTapWindow()

    const menu = await screen.findByTestId("message-menu")
    // Telegram's order: the reaction bar first, then the actions.
    expect(menu.querySelector(".connector-menu-reactions")).toBeTruthy()
    expect(menu.querySelector("[data-testid=action-copy]")).toBeTruthy()
    const buttons = [...menu.querySelectorAll("button")]
    const firstAction = buttons.findIndex(
      (button) => button.textContent === "Reply"
    )
    const reactionCount = menu.querySelectorAll(
      ".connector-menu-reactions button"
    ).length
    expect(firstAction).toBe(reactionCount)
  })

  // FB-132 / DITTO-3784: only the emoji scroll. A "More" inside the
  // hidden-scrollbar list sat past its clipped edge on every phone (eight 44px
  // quick reactions overflow the menu), so it could not be seen or tapped. The
  // geometry itself is asserted in scripts/tests/simulator-mobile-menus-layout.ts.
  it("keeps More outside the scrolling emoji list in the tap menu", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    tap(rowFor("500"), 120, 140)
    await afterDoubleTapWindow()

    const menu = await screen.findByTestId("message-menu")
    const bar = menu.querySelector(".connector-menu-reactions")!
    const list = bar.querySelector(".connector-menu-reactions-list")
    const more = bar.querySelector(".connector-menu-reactions-more")
    expect(list).toBeTruthy()
    expect(more).toBeTruthy()
    expect(list!.contains(more)).toBe(false)
    expect(more!.parentElement).toBe(bar)
    const emoji = bar.querySelectorAll('button[aria-label^="React with"]')
    expect(emoji.length).toBeGreaterThan(0)
    for (const button of emoji) expect(list!.contains(button)).toBe(true)
  })

  /**
   * The menu is deferred by the double-tap window, and the transcript moves
   * inside that gap on every inbound message while the reader is pinned —
   * `scrollToBottom()` assigns `scrollTop`, which is the normal state of an
   * active chat. Cancelling the tap there made the primary gesture silently do
   * nothing, with no feedback and nothing to retry against, so the menu now
   * FOLLOWS its row instead of being abandoned.
   *
   * The scroll event is dispatched on the scroll CONTAINER and does not
   * bubble, which is the realistic shape.
   */
  it("keeps a pending menu when the transcript scrolls", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)

    tap(rowFor("500"), 120, 140)
    const scroller = document.querySelector(".connector-chat-scroll")!
    scroller.dispatchEvent(new Event("scroll"))

    await afterDoubleTapWindow()
    expect(screen.getByTestId("message-menu")).toBeTruthy()
    expect(mocks.threadReact).not.toHaveBeenCalled()
  })

  /**
   * Tapping a bubble whose menu is open must DISMISS it. The same pointerdown
   * reaches the menu's own dismiss handler, so starting a fresh tap here
   * reopened the menu 260ms later — and the user's natural second tap then
   * landed inside the double-tap window and sent a reaction to a real chat as
   * a side effect of trying to close a menu.
   */
  it("dismisses an open menu on the next tap, without reacting", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    tap(row, 120, 140)
    await afterDoubleTapWindow()
    expect(screen.getByTestId("message-menu")).toBeTruthy()

    tap(row, 120, 140)
    await afterDoubleTapWindow()
    expect(screen.queryByTestId("message-menu")).toBeNull()
    expect(mocks.threadReact).not.toHaveBeenCalled()
  })

  /**
   * Two fingers are not a double tap. Without a pointer-id guard the machine
   * takes down/down/up/up from a single two-finger touch — a thumb resting
   * plus an index finger — and fires the quick reaction on the second release.
   */
  it("ignores a second finger instead of reading it as a double tap", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    const send = (type: string, pointerId: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, {
        pointerType: "touch",
        clientX: 120,
        clientY: 140,
        pointerId,
      })
      row.dispatchEvent(event)
    }
    send("pointerdown", 1)
    send("pointerdown", 2)
    send("pointerup", 1)
    send("pointerup", 2)

    expect(mocks.threadReact).not.toHaveBeenCalled()
    await afterDoubleTapWindow()
    // The first finger is still a legitimate single tap.
    expect(screen.getByTestId("message-menu")).toBeTruthy()
    expect(mocks.threadReact).not.toHaveBeenCalled()
  })

  /**
   * Taking a reaction BACK must shield the compatibility click too.
   *
   * Removing collapses the pill row synchronously under the finger, so
   * everything above shifts and the touch's own click lands on whatever moved
   * into that spot — a neighbouring reaction toggled on, or a link followed.
   * The shield was originally armed only on the add path, which left this
   * direction wide open; the simulator fixture could not see it because its
   * row carries a single reaction, so nothing lands under the finger.
   */
  it("arms the click shield when a double tap takes a reaction back", async () => {
    mocks.messages = [
      {
        ...touchable,
        reactions: [{ emoji: "🎉", customEmojiId: "", count: 1, byMe: true }],
      },
    ]
    render(() => <ConnectorChatSurface session={session()} />)
    const row = rowFor("500")

    tap(row, 120, 140)
    tap(row, 121, 140)
    expect(mocks.threadReact).toHaveBeenCalledWith("500", "", "replace")

    const compatibilityClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: 120,
      clientY: 140,
    })
    row.querySelector(".connector-bubble")!.dispatchEvent(compatibilityClick)
    expect(compatibilityClick.defaultPrevented).toBe(true)
  })

  describe("retargeted compatibility clicks", () => {
    const clickAt = (target: Element, x = 87, y = 625, detail = 1) => {
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail,
        clientX: x,
        clientY: y,
      })
      target.dispatchEvent(event)
      return event
    }

    const renderNeighbors = async () => {
      const photo = {
        ...platformMessage,
        id: "m-photo",
        messageId: "499",
        text: "",
        attachments: [
          { type: "image", name: "Neighbor", url: "blob:neighbor" },
        ],
      }
      const reacted = {
        ...touchable,
        reactions: [{ emoji: "🎉", customEmojiId: "", count: 1, byMe: true }],
      }
      const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
        photo,
        reacted,
      ])
      mocks.messagesSource = messages
      mocks.threadReact.mockImplementationOnce(() => {
        setMessages([photo, { ...reacted, reactions: [] }])
        flush()
      })
      mocks.openModal.mockClear()
      mocks.setMediaUrl.mockClear()
      const outsideClick = vi.fn()
      const open = session()
      const view = render(() => (
        <>
          <button onClick={outsideClick}>Outside transcript</button>
          <ConnectorChatSurface session={open} />
        </>
      ))
      const image = await screen.findByRole("img", { name: "Neighbor" })
      const row = rowFor("500")
      const scroller = row.closest(".connector-chat-scroll")!
      const react = () => {
        tap(row, 87, 625)
        tap(row, 88, 625)
        expect(mocks.threadReact).toHaveBeenCalledExactlyOnceWith(
          "500",
          "",
          "replace"
        )
        expect(rowFor("500")).toBe(row)
        expect(row.querySelector(".connector-reactions")).toBeNull()
      }
      return { ...view, image, row, scroller, react, outsideClick }
    }

    it("blocks the remove tap's click retargeted onto the neighboring image", async () => {
      const view = await renderNeighbors()
      view.react()
      // Replay the real browser's hit test AFTER pill removal and scrolling:
      // the click targets the adjacent photo, not the pointerup's text row.
      view.scroller.dispatchEvent(new Event("scroll"))
      expect(clickAt(view.image).defaultPrevented).toBe(true)
      expect(mocks.openModal).not.toHaveBeenCalled()
      expect(mocks.setMediaUrl).not.toHaveBeenCalled()
      expect(screen.queryByTestId("message-menu")).toBeNull()

      // One-shot: a later click still reaches the actual attachment handler.
      expect(clickAt(view.image).defaultPrevented).toBe(false)
      expect(mocks.setMediaUrl).toHaveBeenCalledExactlyOnceWith("blob:neighbor")
      expect(mocks.openModal).toHaveBeenCalledExactlyOnceWith("imageViewer")
    })

    it.each(["touch", "pen", "mouse"])(
      "allows a fresh %s tap at the same coordinates when no compatibility click arrived",
      async (pointerType) => {
        const view = await renderNeighbors()
        view.react()
        // Use the reacting row's pill for this check too: the old row-local
        // shield incorrectly consumed this genuinely new input.
        const bubble = view.row.querySelector(".connector-bubble")!
        pointer(bubble, "pointerdown", { x: 87, y: 625, pointerType })
        expect(clickAt(bubble).defaultPrevented).toBe(false)
        tap(view.image, 87, 625, pointerType)
        expect(clickAt(view.image).defaultPrevented).toBe(false)
        expect(mocks.openModal).toHaveBeenCalledExactlyOnceWith("imageViewer")
      }
    )

    it("leaves distant, outside-transcript and keyboard clicks alone", async () => {
      const view = await renderNeighbors()
      view.react()
      expect(clickAt(view.image, 200, 625).defaultPrevented).toBe(false)
      expect(mocks.openModal).toHaveBeenCalledTimes(1)
      expect(
        clickAt(screen.getByRole("button", { name: "Outside transcript" }))
          .defaultPrevented
      ).toBe(false)
      expect(view.outsideClick).toHaveBeenCalledTimes(1)
      // Assistive technology / keyboard activation need not have pointerdown.
      const bubble = view.row.querySelector(".connector-bubble")!
      expect(clickAt(bubble, 87, 625, 0).defaultPrevented).toBe(false)
      expect(clickAt(view.image, 87, 625, 0).defaultPrevented).toBe(false)
      expect(mocks.openModal).toHaveBeenCalledTimes(2)
    })

    it.each(["consume", "pointerdown", "keydown", "expire", "unmount"])(
      "removes its temporary listeners and timer on %s",
      async (end) => {
        const view = await renderNeighbors()
        const add = vi.spyOn(view.scroller, "addEventListener")
        const remove = vi.spyOn(view.scroller, "removeEventListener")
        const documentAdd = vi.spyOn(document, "addEventListener")
        const documentRemove = vi.spyOn(document, "removeEventListener")
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
        const clear = vi.spyOn(window, "clearTimeout")
        const schedule = vi.spyOn(window, "setTimeout")
        try {
          view.react()
          const clickListener = add.mock.calls.find(
            ([type]) => type === "click"
          )
          const timerIndex = schedule.mock.calls.findIndex(
            ([, ms]) => ms === 500
          )
          expect(clickListener).toBeDefined()
          expect(timerIndex).toBeGreaterThanOrEqual(0)
          const inputListeners = documentAdd.mock.calls.filter(
            ([type, , capture]) =>
              capture === true && (type === "pointerdown" || type === "keydown")
          )
          expect(inputListeners.map(([type]) => type).sort()).toEqual([
            "keydown",
            "pointerdown",
          ])
          if (end === "consume") clickAt(view.image)
          if (end === "pointerdown") pointer(view.image, "pointerdown")
          if (end === "keydown") fireEvent.keyDown(view.image, { key: "Enter" })
          flush()
          if (end === "expire") vi.advanceTimersByTime(501)
          if (end === "unmount") view.unmount()
          expect(remove).toHaveBeenCalledWith(...clickListener!)
          for (const args of inputListeners) {
            expect(documentRemove).toHaveBeenCalledWith(...args)
          }
          expect(clear).toHaveBeenCalledWith(
            schedule.mock.results[timerIndex].value
          )
          expect(clickAt(view.row).defaultPrevented).toBe(false)
          expect(clickAt(view.image).defaultPrevented).toBe(false)
        } finally {
          view.unmount()
          vi.restoreAllMocks()
          vi.useRealTimers()
        }
      }
    )
  })

  /**
   * The allow-list is empty while the reaction-options query is pending and
   * after it errors. Bailing there gave the user nothing at all — no
   * reaction, no menu, no message — because the first tap's deferred menu had
   * already been cancelled by the second tap.
   */
  it("opens the menu when no reaction is allowed, rather than nothing", async () => {
    const saved = mocks.reactionOptions
    // Shared hoisted mock: restore it, or every later test inherits an empty
    // allow-list and fails somewhere unrelated.
    mocks.reactionOptions = { reactions: [], customAllowed: false }
    try {
      mocks.messages = [touchable]
      render(() => <ConnectorChatSurface session={session()} />)
      const row = rowFor("500")

      tap(row, 120, 140)
      tap(row, 121, 141)

      expect(mocks.threadReact).not.toHaveBeenCalled()
      const menu = await screen.findByTestId("message-menu")
      expect(menu).toBeTruthy()
    } finally {
      mocks.reactionOptions = saved
    }
  })

  /**
   * Telegram's order puts the reaction bar above the actions, which moved the
   * first `[role="menuitem"]` in DOM order onto "React with 👍". A keyboard
   * user pressing ContextMenu/Shift+F10 and then Enter would have sent a
   * reaction to a live chat instead of opening Reply.
   */
  it("focuses the first action, not the first reaction", async () => {
    mocks.messages = [touchable]
    render(() => <ConnectorChatSurface session={session()} />)

    tap(rowFor("500"), 120, 140)
    await afterDoubleTapWindow()
    await screen.findByTestId("message-menu")

    const focused = document.activeElement as HTMLElement | null
    expect(focused?.getAttribute("aria-label") ?? "").not.toMatch(/^React with/)
    expect(focused?.textContent).toBe("Reply")
  })
})

describe("GroupMe long messages", () => {
  it.each(["groupme", "GroupMe"])(
    "sends a restored long %s draft with a contextual message count",
    async (provider) => {
      mocks.connection.provider = provider
      const open = session({
        metadata: {
          source: provider,
          provider,
          connector: "GroupMe",
          chat: "Synthetic GroupMe group",
        },
      })
      draftMocks.server[open.id] = {
        prompt: "x".repeat(4001),
        updatedAt: 2000,
        meta: { composerMode: "thread" },
      }
      render(() => <ConnectorChatSurface session={open} />)
      await waitFor(() => expect(field().value).toHaveLength(4001))
      expect(field().maxLength).toBe(-1)
      expect(screen.getByText("Sends as 2 GroupMe messages")).toBeVisible()
      submitViaEnter()
      expect(mocks.threadSend).toHaveBeenCalledWith(
        "x".repeat(4001),
        expect.anything()
      )
      expect(field().value).toBe("")
    }
  )
})

it("accepts long GroupMe emoji without truncation and only shows a count when needed", () => {
  mocks.connection.provider = "groupme"
  render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: {
          provider: "groupme",
          connector: "",
          chat: "Synthetic GroupMe group",
        },
      })}
    />
  ))
  expect(field().maxLength).toBe(-1)
  type("🙂".repeat(4000))
  expect(screen.queryByText(/Sends as .* GroupMe messages/)).toBeNull()
  submitViaEnter()
  expect(mocks.threadSend).toHaveBeenCalledWith(
    "🙂".repeat(4000),
    expect.anything()
  )
  type("🙂".repeat(4001))
  expect(screen.getByText("Sends as 2 GroupMe messages")).toBeVisible()
  submitViaEnter()
  expect(mocks.threadSend).toHaveBeenCalledTimes(2)
  expect(mocks.threadSend.mock.calls[1][0]).toBe("🙂".repeat(4001))
  expect(field().value).toBe("")
  type("Short message")
  expect(screen.queryByText(/Sends as .* GroupMe messages/)).toBeNull()
})

it("counts the separate upload message with long GroupMe text and forwards one original intent", async () => {
  mocks.connection.provider = "groupme"
  const open = session({ metadata: { provider: "groupme" } })
  render(() => <ConnectorChatSurface session={open} />)
  const photo = new File(["image bytes"], "photo.png", { type: "image/png" })
  fireEvent.paste(field(), { clipboardData: { files: [photo] } })
  flush()
  const text = "x".repeat(4001)
  type(text)
  expect(screen.getByText("Sends as 3 GroupMe messages")).toBeVisible()
  submitViaEnter()
  await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
  expect(mocks.threadSend.mock.calls[0][0]).toBe(text)
  expect(mocks.threadSend.mock.calls[0][1].files).toEqual([photo])
  expect(mocks.threadSend.mock.calls[0][1].retryActionId).toEqual(
    expect.any(String)
  )
})

it("reuses a long GroupMe send identity after an uncertain response and remount", () => {
  mocks.connection.provider = "groupme"
  const open = session({ metadata: { provider: "groupme" } })
  const text = "x".repeat(8001)
  const first = render(() => <ConnectorChatSurface session={open} />)
  type(text)
  submitViaEnter()
  const actionId = mocks.threadSend.mock.calls[0][1].retryActionId
  mocks.threadOnSendError?.(text, open.id, actionId, [], new Error("uncertain"))
  first.unmount()
  render(() => <ConnectorChatSurface session={open} />)
  expect(field()).toHaveValue(text)
  expect(screen.getByText("Sends as 3 GroupMe messages")).toBeVisible()
  submitViaEnter()
  expect(mocks.threadSend.mock.calls[1][1].retryActionId).toBe(actionId)
})

it("removes passive GroupMe implementation hints", () => {
  mocks.connection.provider = "groupme"
  mocks.connection.capabilities = {
    canSend: true,
    sendMode: "user",
    sendHint:
      "Sends as your personal GroupMe account. Up to 4,000 characters per message.",
  }
  render(() => (
    <ConnectorChatSurface
      session={session({ metadata: { provider: "groupme" } })}
    />
  ))
  expect(screen.queryByTestId("thread-send-disclosure")).toBeNull()
  expect(screen.queryByText(/4,000 characters/)).toBeNull()
})

it("keeps GroupMe connection recovery feedback when sending is disabled", () => {
  mocks.connection.provider = "groupme"
  mocks.connection.capabilities = {
    canSend: false,
    sendMode: "read_only",
    sendHint: "Reconnect GroupMe to enable sending",
  }
  render(() => (
    <ConnectorChatSurface
      session={session({ metadata: { provider: "groupme" } })}
    />
  ))
  expect(screen.getByText("Reconnect GroupMe to enable sending")).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "Manage connection" }))
  flush()
  expect(screen.getByRole("dialog", { name: "Manage groupme" })).toBeVisible()
})

it("retains an overlong GroupMe draft and shows an accessible contextual error", () => {
  mocks.connection.provider = "groupme"
  render(() => (
    <ConnectorChatSurface
      session={session({ metadata: { provider: "groupme" } })}
    />
  ))
  const text = "x".repeat(40001)
  type(text)
  expect(field()).toHaveAttribute("aria-invalid", "true")
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled()
  expect(
    screen.getByText(
      "This message is too long to send at once. Send a shorter selection."
    )
  ).toBeVisible()
  submitViaEnter()
  expect(mocks.threadSend).not.toHaveBeenCalled()
  expect(field()).toHaveValue(text)
})

it("preserves a newer identical long GroupMe draft after the original send confirms", async () => {
  mocks.connection.provider = "groupme"
  const open = session({ metadata: { provider: "groupme" } })
  render(() => <ConnectorChatSurface session={open} />)
  const text = "🙂".repeat(4001)
  type(text)
  submitViaEnter()
  const options = mocks.threadSend.mock.calls[0][1]
  type("")
  type(text)
  mocks.threadOnSendSuccess?.({
    ...options,
    actionId: options.retryActionId,
    sessionID: open.id,
    text,
  })
  expect(field()).toHaveValue(text)
  const store = await import("@/lib/composerDrafts")
  expect(
    store.readLocalDraft({
      accountVersion: 0,
      uid: draftMocks.uid,
      agentID: open.id,
      kgID: null,
    })?.prompt
  ).toBe(text)
})

it("labels GroupMe transcripts and recovery when connector metadata is empty", async () => {
  render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: {
          provider: "groupme",
          connector: "",
          chat: "Synthetic GroupMe group",
        },
      })}
    />
  ))
  expect(
    screen.getByRole("log", {
      name: "GroupMe conversation in Synthetic GroupMe group",
    })
  ).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Manage connection" }))
  flush()
  await waitFor(() =>
    expect(screen.getByRole("dialog").getAttribute("data-provider-label")).toBe(
      "GroupMe"
    )
  )
})

it("shows a retry state when empty GroupMe history failed to load", () => {
  mocks.messages = []
  mocks.messagesError = true
  render(() => (
    <ConnectorChatSurface
      session={session({ metadata: { provider: "groupme" } })}
    />
  ))
  expect(screen.getByText("Couldn't load messages. Try again.")).toBeTruthy()
  expect(
    screen.queryByText("This conversation has no saved messages yet.")
  ).toBeNull()
  expect(screen.getByRole("button", { name: "Load messages" })).toBeTruthy()
})

describe("GroupMe custom reaction picker", () => {
  const choices = [
    { emoji: "👍", title: "Thumbs up" },
    { emoji: "groupme:emoji:1:0", title: "smiley face" },
    { emoji: "groupme:emoji:1:52", title: "brown bottle" },
    { emoji: "groupme:emoji:20:44", title: "toilet paper" },
    { emoji: "groupme:emoji:99:0", title: "Unlisted sticker" },
  ]
  const open = (provider = "groupme", detail = 0) => {
    const previous = mocks.reactionOptions
    onTestFinished(() => {
      mocks.reactionOptions = previous
    })
    mocks.reactionOptions = { reactions: choices, customAllowed: true }
    mocks.connection.provider = "groupme"
    mocks.messages = [{ ...platformMessage, reactions: [] }]
    render(() => (
      <ConnectorChatSurface
        session={session({
          metadata: { provider, connectorThreadKind: "group" },
        })}
      />
    ))
    fireEvent.click(screen.getByTestId("action-react"))
    flush()
    expect(
      screen.getByRole("menuitem", { name: "React with 👍" })
    ).toBeVisible()
    fireEvent.click(screen.getByRole("menuitem", { name: "More" }), { detail })
    flush()
  }
  const touchViewport = () => {
    const media = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === "(pointer: coarse)",
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList
    )
    const viewport = Object.assign(new EventTarget(), {
      width: 390,
      height: 844,
      offsetLeft: 0,
      offsetTop: 0,
    })
    const previous = Object.getOwnPropertyDescriptor(window, "visualViewport")
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    })
    onTestFinished(() => {
      media.mockRestore()
      if (previous) Object.defineProperty(window, "visualViewport", previous)
      else Reflect.deleteProperty(window, "visualViewport")
    })
    return viewport
  }
  it("opens touch More without summoning the software keyboard", async () => {
    touchViewport()
    open("groupme", 1)
    await Promise.resolve()
    expect(screen.getByTestId("reaction-picker")).toHaveFocus()
    expect(screen.getByTestId("reaction-search")).not.toHaveFocus()
    fireEvent.click(screen.getByRole("menuitem", { name: "React with 👍" }))
    expect(mocks.threadReact).toHaveBeenCalledExactlyOnceWith(
      platformMessage.messageId,
      "👍",
      "replace"
    )
  })
  it("focuses search for a mouse on a hybrid touchscreen device", async () => {
    const media = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === "(any-pointer: coarse)",
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList
    )
    onTestFinished(() => media.mockRestore())
    open("groupme", 1)
    await Promise.resolve()
    expect(screen.getByTestId("reaction-search")).toHaveFocus()
  })
  it("keeps keyboard-opened search and the draft through viewport resizing", async () => {
    touchViewport()
    open()
    await Promise.resolve()
    const search = screen.getByTestId("reaction-search")
    expect(search).toHaveFocus()
    fireEvent.input(search, { target: { value: "brown bottle" } })
    const composer = screen.getByRole("textbox", { name: /Message / })
    fireEvent.input(composer, { target: { value: "Keep this unsent draft" } })
    fireEvent(window, new Event("resize"))
    expect(screen.getByTestId("reaction-search")).toBe(search)
    expect(search).toHaveFocus()
    expect(search).toHaveValue("brown bottle")
    expect(composer).toHaveValue("Keep this unsent draft")
    expect(mocks.threadReact).not.toHaveBeenCalled()
    expect(mocks.threadSend).not.toHaveBeenCalled()
  })
  it("tracks the keyboard's visual viewport without discarding search", async () => {
    const viewport = touchViewport()
    const previousHeight = Object.getOwnPropertyDescriptor(
      window,
      "innerHeight"
    )
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 844,
    })
    onTestFinished(() => {
      if (previousHeight)
        Object.defineProperty(window, "innerHeight", previousHeight)
    })
    open()
    await Promise.resolve()
    const search = screen.getByTestId("reaction-search")
    fireEvent.input(search, { target: { value: "brown bottle" } })
    Object.assign(viewport, { height: 380, offsetTop: 50 })
    viewport.dispatchEvent(new Event("resize"))
    const picker = screen.getByTestId("reaction-picker")
    expect(picker.style.getPropertyValue("--app-connector-picker-bottom")).toBe(
      "426px"
    )
    expect(
      picker.style.getPropertyValue("--app-connector-picker-max-height")
    ).toBe("182px")
    Object.assign(viewport, { width: 320, offsetLeft: 20, offsetTop: 70 })
    viewport.dispatchEvent(new Event("scroll"))
    expect(picker.style.getPropertyValue("--app-connector-picker-left")).toBe(
      "180px"
    )
    expect(picker.style.getPropertyValue("--app-connector-picker-width")).toBe(
      "296px"
    )
    expect(search).toHaveValue("brown bottle")
    expect(search).toHaveFocus()
  })
  it("keeps full search through keyboard-induced document scrolling", async () => {
    touchViewport()
    open()
    await Promise.resolve()
    const picker = screen.getByTestId("reaction-picker")
    const search = screen.getByTestId("reaction-search")
    fireEvent.input(search, { target: { value: "brown bottle" } })
    document.dispatchEvent(new Event("scroll"))
    expect(screen.getByTestId("reaction-picker")).toBe(picker)
    expect(search).toHaveValue("brown bottle")
    fireEvent.pointerDown(document.body)
    flush()
    expect(screen.queryByTestId("reaction-picker")).toBeNull()
  })
  it.each(["GroupMe", "  gRoUpMe  "])(
    "normalizes %s for custom picker art, names and availability notes",
    (provider) => {
      open(provider)
      fireEvent.input(screen.getByTestId("reaction-search"), {
        target: { value: "brown bottle" },
      })
      flush()
      const choice = screen.getByRole("menuitem", {
        name: "React with brown bottle",
      })
      expect(
        choice.querySelector<HTMLElement>("span")?.style.backgroundImage
      ).toContain("/emoji/1/")
      expect(choice).not.toHaveTextContent("groupme:emoji:1:52")
      expect(
        screen.queryByText(
          "Custom emoji are available in Telegram but are not supported here yet."
        )
      ).toBeNull()
      fireEvent.click(choice)
      flush()
      expect(mocks.threadReact).toHaveBeenCalledExactlyOnceWith(
        platformMessage.messageId,
        "groupme:emoji:1:52",
        "replace"
      )
    }
  )
  it("keeps More's focus handoff open until search receives focus", async () => {
    open()
    fireEvent.focusOut(screen.getByTestId("message-actions"), {
      relatedTarget: null,
    })
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("reaction-search")).toHaveFocus()
    )
    expect(screen.getByTestId("reaction-picker")).toBeVisible()
  })
  it.each([
    ["groupme:emoji:1:0", "smiley face", 0],
    ["groupme:emoji:1:52", "brown bottle", -832],
    ["groupme:emoji:20:44", "toilet paper", -704],
  ])(
    "adds %s to a message with no existing reactions by searching its human title",
    (key, title, offset) => {
      open()
      fireEvent.input(screen.getByTestId("reaction-search"), {
        target: { value: title },
      })
      flush()
      const option = screen.getByRole("menuitem", {
        name: `React with ${title}`,
      })
      const glyph = option.querySelector<HTMLElement>("span")!
      expect(glyph.style.backgroundImage).toContain(
        "https://powerups.s3.amazonaws.com/emoji/"
      )
      expect(glyph.style.backgroundPosition).toBe(`0px ${offset}px`)
      expect(option).not.toHaveTextContent(key as string)
      fireEvent.click(option)
      flush()
      expect(mocks.threadReact).toHaveBeenCalledExactlyOnceWith(
        platformMessage.messageId,
        key,
        "replace"
      )
      expect(screen.queryByTestId("reaction-picker")).toBeNull()
    }
  )
  it("keeps an unknown sprite readable without printing the encoded key as a glyph", () => {
    open()
    expect(
      screen.queryByText(
        "Custom emoji are available in Telegram but are not supported here yet."
      )
    ).toBeNull()
    fireEvent.input(screen.getByTestId("reaction-search"), {
      target: { value: "unlisted" },
    })
    flush()
    const option = screen.getByRole("menuitem", {
      name: "React with Unlisted sticker",
    })
    expect(option).toHaveTextContent("Unlisted sticker")
    expect(option).not.toHaveTextContent("groupme:emoji:99:0")
    expect(
      option.querySelector<HTMLElement>("span")?.style.backgroundImage
    ).toBe("")
  })
})

it.each(["groupme", "GroupMe"])(
  "sends to %s DMs without exposing group-only conversation tools",
  (provider) => {
    mocks.connection.provider = "groupme"
    render(() => (
      <ConnectorChatSurface
        session={session({ metadata: { provider, connectorThreadKind: "dm" } })}
      />
    ))
    expect(
      screen.queryByText("GroupMe direct messages are read-only")
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Conversation tools" })
    ).toBeNull()
    type("Synthetic DM")
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith(
      "Synthetic DM",
      expect.anything()
    )
  }
)

it("expires an owned GroupMe message's edit action while its menu stays open", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"))
  mocks.connection.provider = "groupme"
  mocks.messages = [
    {
      ...platformMessage,
      isFromSelf: true,
      sentAt: new Date(Date.now() - 15 * 60 * 1000 + 1_000).toISOString(),
    },
  ]
  const view = render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })}
    />
  ))
  try {
    fireEvent.click(screen.getByTestId("action-more"))
    flush()
    expect(screen.getByTestId("action-edit")).toBeVisible()
    vi.advanceTimersByTime(1_001)
    flush()
    expect(screen.getByTestId("message-menu")).toBeVisible()
    expect(screen.queryByTestId("action-edit")).toBeNull()
  } finally {
    view.unmount()
    vi.useRealTimers()
  }
})

it("does not schedule edit deadlines for historical GroupMe rows and cancels a recent deadline on unmount", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"))
  const schedule = vi.spyOn(window, "setTimeout")
  const clear = vi.spyOn(window, "clearTimeout")
  mocks.connection.provider = "groupme"
  mocks.messages = [
    {
      ...platformMessage,
      isFromSelf: true,
      sentAt: new Date(Date.now() - 15 * 60 * 1000 + 1_000).toISOString(),
    },
    ...Array.from({ length: 20 }, (_, index) => ({
      ...platformMessage,
      id: `old-${index}`,
      messageId: `old-${index}`,
      isFromSelf: true,
    })),
  ]
  const view = render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })}
    />
  ))
  try {
    const deadlines = schedule.mock.calls
      .map((args, index) => ({
        args,
        result: schedule.mock.results[index].value,
      }))
      .filter(({ args }) => args[1] === 1_000)
    expect(deadlines).toHaveLength(1)
    view.unmount()
    expect(clear).toHaveBeenCalledWith(deadlines[0].result)
  } finally {
    view.unmount()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it("does not expose unverified GroupMe DM editing for recent owned messages", () => {
  mocks.connection.provider = "groupme"
  mocks.messages = [
    {
      ...platformMessage,
      messageId: "owned-dm",
      isFromSelf: true,
      text: "Synthetic owned DM",
      sentAt: new Date().toISOString(),
    },
  ]
  render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: { provider: "groupme", connectorThreadKind: "dm" },
      })}
    />
  ))
  fireEvent.click(screen.getAllByTestId("action-more")[0])
  flush()
  expect(
    screen
      .getByTestId("message-menu")
      .querySelector('[data-testid="action-edit"]')
  ).toBeNull()
  expect(mocks.threadEdit).not.toHaveBeenCalled()
})

it("does not offer pin actions for a pending GroupMe message without a provider id", () => {
  mocks.connection.provider = "groupme"
  mocks.messages = [
    {
      ...platformMessage,
      messageId: "",
      isFromSelf: true,
      text: "Synthetic pending message",
    },
  ]
  render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })}
    />
  ))
  expect(screen.queryByTestId("action-more")).toBeNull()
  expect(screen.queryByRole("menuitem", { name: "Pin message" })).toBeNull()
})

it("renders GroupMe legacy emoji in text without a duplicate attachment card", async () => {
  mocks.connection.provider = "groupme"
  mocks.messages = [
    {
      ...platformMessage,
      text: "Synthetic\uFFFDinline",
      attachments: [
        {
          type: "emoji",
          sourceId: "groupme:emoji:1:52",
          name: "GroupMe emoji",
          url: "",
        },
      ],
    },
  ]
  const { container } = render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })}
    />
  ))
  await waitFor(() =>
    expect(
      container.querySelectorAll("[data-groupme-inline-emoji]")
    ).toHaveLength(1)
  )
  expect(screen.getByRole("img", { name: "GroupMe emoji" })).toBeVisible()
  expect(container.querySelector(".connector-attachment-chip")).toBeNull()
  expect(screen.queryByText("GroupMe emoji (groupme:emoji:1:52)")).toBeNull()
})

it("keeps an emoji attachment readable when its message has no placeholder text", () => {
  mocks.connection.provider = "groupme"
  mocks.messages = [
    {
      ...platformMessage,
      text: "",
      attachments: [
        {
          type: "emoji",
          sourceId: "groupme:emoji:99:52",
          name: "GroupMe emoji",
          url: "",
        },
      ],
    },
  ]
  const { container } = render(() => (
    <ConnectorChatSurface
      session={session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })}
    />
  ))
  expect(screen.getByText("GroupMe emoji · Preview unavailable")).toBeVisible()
  expect(screen.queryByText(/groupme:emoji:99:52/)).toBeNull()
  expect(container.querySelector(".connector-attachment-chip")).toBeNull()
})

describe("ConnectorChatSurface reversible edits", () => {
  const owned = {
    ...platformMessage,
    id: "owned-row",
    messageId: "owned-message",
    text: "Existing owned text",
    isFromSelf: true,
    sentAt: "2026-10-23T12:00:00Z",
  }
  const startEdit = () => {
    fireEvent.click(screen.getAllByTestId("action-more").at(-1)!)
    flush()
    fireEvent.click(screen.getByTestId("action-edit"))
    flush()
  }
  const stored = async () => await import("@/lib/composerDrafts")
  const originalScope = (active: Session) => ({
    accountVersion: authMocks.version(),
    uid: draftMocks.uid,
    agentID: active.id,
    kgID: null,
  })
  const editorScope = (active: Session) => ({
    ...originalScope(active),
    agentID: `connector-edit:${active.id}`,
    localOnly: true,
  })

  it("retains an oversized GroupMe edit and explains how to send it without a permanent limit disclaimer", async () => {
    const active = session({
      metadata: { provider: "groupme", connectorThreadKind: "group" },
    })
    mocks.connection.provider = "groupme"
    mocks.messages = [{ ...owned, sentAt: new Date().toISOString() }]
    render(() => <ConnectorChatSurface session={active} />)
    type("Original unsent draft")
    startEdit()
    const oversized = "🙂".repeat(4001)
    type(oversized)
    expect(field()).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled()
    expect(
      screen.getByText(
        "This edit is too long. Send it as a new message instead."
      )
    ).toBeVisible()
    expect(screen.queryByText(/4,000 characters/)).toBeNull()
    expect(screen.queryByText(/Sends as .* GroupMe messages/)).toBeNull()
    submitViaEnter()
    expect(mocks.threadEdit).not.toHaveBeenCalled()
    expect(field()).toHaveValue(oversized)
    const store = await stored()
    expect(store.readLocalDraft(editorScope(active))?.prompt).toBe(oversized)
    expect(store.readLocalDraft(originalScope(active))?.prompt).toBe(
      "Original unsent draft"
    )
    type("🙂".repeat(4000))
    expect(field()).not.toHaveAttribute("aria-invalid")
    expect(screen.getByRole("button", { name: "Save edit" })).not.toBeDisabled()
    expect(
      screen.queryByText(
        "This edit is too long. Send it as a new message instead."
      )
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
    flush()
    expect(field()).toHaveValue("Original unsent draft")
  })

  it.each(["cancel", "confirmation"])(
    "restores the complete original composer after edit %s",
    async (outcome) => {
      const active = session()
      const store = await stored()
      const photo = new File(["original bytes"], "kept.png", {
        type: "image/png",
      })
      store.saveDraft(originalScope(active), {
        prompt: "Original @Maya",
        updatedAt: 100,
        meta: {
          composerMode: "thread",
          replyTo: {
            messageId: platformMessage.messageId,
            preview: platformMessage.text,
            author: platformMessage.senderName,
          },
          mentions: [{ userId: "1", label: "@Maya" }],
          attachments: [
            { name: photo.name, size: photo.size, type: photo.type },
          ],
        },
      })
      mocks.messages = [platformMessage, owned]
      render(() => <ConnectorChatSurface session={active} />)
      fireEvent.paste(field(), { clipboardData: { files: [photo] } })
      flush()
      const before = store.readLocalDraft(originalScope(active))
      startEdit()
      type("Rewritten owned text")
      expect(store.readLocalDraft(originalScope(active))).toEqual(before)
      expect(screen.queryByTestId("composer-attachments")).toBeNull()
      if (outcome === "cancel") {
        fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
        flush()
      } else submitViaEnter()
      await waitFor(() => expect(field().value).toBe("Original @Maya"))
      expect(screen.getByTestId("composer-context")).toHaveTextContent(
        platformMessage.text
      )
      expect(screen.getByTestId("composer-attachments")).toHaveTextContent(
        "kept.png"
      )
      expect(draftMocks.remove).not.toHaveBeenCalled()
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
      expect(mocks.threadSend.mock.calls[0][1]).toMatchObject({
        replyToMessageId: platformMessage.messageId,
        mentions: [{ userId: "1", label: "@Maya" }],
      })
      expect(mocks.threadSend.mock.calls[0][1].files[0]).toBe(photo)
    }
  )

  it("waits for a legacy edit target to hydrate, then restores canonical context without changing saved text", async () => {
    const active = session()
    const store = await stored()
    store.saveDraft(editorScope(active), {
      prompt: "Saved legacy edit",
      updatedAt: 100,
      meta: { editingMessageId: owned.messageId, composerMode: "thread" },
    })
    const [messages, setMessages] = createSignal<Record<string, unknown>[]>([])
    mocks.messagesSource = messages
    render(() => <ConnectorChatSurface session={active} />)
    expect(screen.queryByRole("button", { name: "Save edit" })).toBeNull()
    expect(screen.getByTestId("pending-edit-draft")).toHaveTextContent(
      "Saved legacy edit"
    )
    expect(mocks.threadEdit).not.toHaveBeenCalled()
    setMessages([{ ...owned, senderName: "Canonical owner" }])
    flush()
    await waitFor(() => expect(field().value).toBe("Saved legacy edit"))
    expect(screen.getByTestId("composer-context")).toHaveTextContent(owned.text)
    expect(screen.queryByTestId("pending-edit-draft")).toBeNull()
    submitViaEnter()
    await waitFor(() =>
      expect(mocks.threadEdit).toHaveBeenCalledWith(
        owned.messageId,
        "Saved legacy edit",
        expect.any(String)
      )
    )
  })

  it.each(["cancel", "confirmation"])(
    "does not resurrect a superseded waiting edit draft after the active edit's %s",
    async (outcome) => {
      const active = session()
      const store = await stored()
      const older = {
        ...owned,
        id: "older-row",
        messageId: "older-edit",
        text: "Older target",
      }
      store.saveDraft(editorScope(active), {
        prompt: "Superseded waiting edit",
        updatedAt: 100,
        meta: { editingMessageId: older.messageId, composerMode: "thread" },
      })
      const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
        owned,
      ])
      mocks.messagesSource = messages
      let view = render(() => <ConnectorChatSurface session={active} />)
      expect(screen.getByTestId("pending-edit-draft")).toHaveTextContent(
        "Superseded waiting edit"
      )
      // A deliberate new edit synchronously replaces the local-only editor
      // draft. Later target hydration cannot take ownership back.
      startEdit()
      type("Newer deliberate edit")
      setMessages([older, owned])
      flush()
      await waitFor(() => expect(field().value).toBe("Newer deliberate edit"))
      expect(store.readLocalDraft(editorScope(active))?.prompt).toBe(
        "Newer deliberate edit"
      )
      expect(
        store.readLocalDraft(editorScope(active))?.meta?.editingMessageId
      ).toBe(owned.messageId)
      if (outcome === "cancel") {
        fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
        flush()
      } else {
        submitViaEnter()
        await waitFor(() =>
          expect(mocks.threadEdit).toHaveBeenCalledWith(
            owned.messageId,
            "Newer deliberate edit",
            expect.any(String)
          )
        )
      }
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Save edit" })).toBeNull()
      )
      view.unmount()
      view = render(() => <ConnectorChatSurface session={active} />)
      expect(screen.queryByRole("button", { name: "Save edit" })).toBeNull()
      expect(screen.queryByTestId("pending-edit-draft")).toBeNull()
      expect(field().value).toBe("")
      expect(
        store.readLocalDraft(editorScope(active))?.meta?.editingMessageId
      ).toBeUndefined()
    }
  )

  it("restores a retained owned edit outside the loaded page without crawling history", async () => {
    const active = session()
    mocks.messages = [owned]
    let view = render(() => <ConnectorChatSurface session={active} />)
    startEdit()
    type("Paged target edit")
    view.unmount()
    mocks.messages = []
    view = render(() => <ConnectorChatSurface session={active} />)
    expect(field().value).toBe("Paged target edit")
    expect(screen.getByRole("button", { name: "Save edit" })).not.toBeDisabled()
    expect(mocks.threadRefresh).not.toHaveBeenCalled()
    submitViaEnter()
    await waitFor(() =>
      expect(mocks.threadEdit).toHaveBeenCalledWith(
        owned.messageId,
        "Paged target edit",
        expect.any(String)
      )
    )
  })

  it.each(["non-owner", "expired"])(
    "honors a canonical %s edit target over its retained owned GroupMe snapshot",
    async (change) => {
      const active = session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })
      mocks.connection.provider = "groupme"
      const recent = { ...owned, sentAt: new Date().toISOString() }
      const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
        recent,
      ])
      mocks.messagesSource = messages
      let view = render(() => <ConnectorChatSurface session={active} />)
      startEdit()
      type("Protected edit text")
      view.unmount()
      setMessages([])
      flush()
      view = render(() => <ConnectorChatSurface session={active} />)
      expect(field().value).toBe("Protected edit text")
      expect(
        screen.getByRole("button", { name: "Save edit" })
      ).not.toBeDisabled()
      setMessages([
        {
          ...recent,
          isFromSelf: change !== "non-owner",
          sentAt: change === "expired" ? "2020-01-01T00:00:00Z" : recent.sentAt,
        },
      ])
      flush()
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled()
      )
      submitViaEnter()
      expect(mocks.threadEdit).not.toHaveBeenCalled()
      expect(field().value).toBe("Protected edit text")
    }
  )

  it("retains an expired out-of-page GroupMe edit for recovery without allowing submission", async () => {
    const active = session({
      metadata: { provider: "groupme", connectorThreadKind: "group" },
    })
    mocks.connection.provider = "groupme"
    const store = await stored()
    store.saveDraft(editorScope(active), {
      prompt: "Expired saved edit",
      updatedAt: 100,
      meta: {
        editingMessageId: owned.messageId,
        editingMessage: {
          id: owned.id,
          messageId: owned.messageId,
          isFromSelf: true,
          sentAt: "2020-01-01T00:00:00Z",
          senderId: owned.senderId,
          senderName: owned.senderName,
          editedAt: "",
        },
      },
    })
    mocks.messages = []
    render(() => <ConnectorChatSurface session={active} />)
    expect(field().value).toBe("Expired saved edit")
    expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled()
    submitViaEnter()
    expect(mocks.threadEdit).not.toHaveBeenCalled()
    expect(store.readLocalDraft(editorScope(active))?.prompt).toBe(
      "Expired saved edit"
    )
  })

  it.each(["wrong-id", "non-owner"])(
    "does not synthesize an editor from a %s retained snapshot",
    async (invalid) => {
      const active = session()
      const store = await stored()
      store.saveDraft(editorScope(active), {
        prompt: "Retained text",
        updatedAt: 100,
        meta: {
          editingMessageId: owned.messageId,
          editingMessage: {
            id: owned.id,
            messageId:
              invalid === "wrong-id" ? "other-message" : owned.messageId,
            isFromSelf: (invalid !== "non-owner") as true,
            sentAt: owned.sentAt,
            senderId: owned.senderId,
            senderName: owned.senderName,
            editedAt: "",
          },
        },
      })
      mocks.messages = []
      render(() => <ConnectorChatSurface session={active} />)
      expect(screen.queryByRole("button", { name: "Save edit" })).toBeNull()
      expect(screen.getByTestId("pending-edit-draft")).toHaveTextContent(
        "Retained text"
      )
      fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
      flush()
      expect(screen.queryByTestId("pending-edit-draft")).toBeNull()
      expect(mocks.threadEdit).not.toHaveBeenCalled()
    }
  )

  it("explains a consumed clipboard image during editing while preserving edit and original draft", async () => {
    const { toast } = await import("@/lib/toast")
    const error = vi.spyOn(toast, "error").mockReturnValue("fixture-feedback")
    const active = session()
    mocks.messages = [owned]
    render(() => <ConnectorChatSurface session={active} />)
    type("Original send draft")
    startEdit()
    type("Current edited text")
    expect(screen.getByRole("button", { name: "Save edit" })).toBeVisible()
    try {
      fireEvent.paste(field(), {
        clipboardData: {
          files: [new File(["image"], "clip.png", { type: "image/png" })],
        },
      })
      flush()
      expect(error).toHaveBeenCalledWith(
        "Finish editing before attaching files."
      )
      expect(field().value).toBe("Current edited text")
      expect(screen.queryByTestId("composer-attachments")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
      flush()
      expect(field().value).toBe("Original send draft")
      expect(screen.queryByTestId("composer-attachments")).toBeNull()
    } finally {
      error.mockRestore()
    }
  })

  it("keeps a failed edit through remount, retries it, then reveals the original draft on confirmation", async () => {
    const active = session()
    mocks.messages = [owned]
    let view = render(() => <ConnectorChatSurface session={active} />)
    type("Original unsent draft")
    startEdit()
    type("Edited text to retry")
    mocks.threadEdit.mockRejectedValueOnce(new Error("Synthetic edit failure"))
    submitViaEnter()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save edit" })
      ).not.toBeDisabled()
    )
    expect(field().value).toBe("Edited text to retry")
    const store = await stored()
    const firstAction = store.readLocalDraft(editorScope(active))?.meta
      ?.connectorSend?.actionId
    expect(firstAction).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
    )
    expect(mocks.threadEdit).toHaveBeenCalledWith(
      owned.messageId,
      "Edited text to retry",
      firstAction
    )
    expect(store.readLocalDraft(originalScope(active))?.prompt).toBe(
      "Original unsent draft"
    )
    expect(store.readLocalDraft(editorScope(active))?.prompt).toBe(
      "Edited text to retry"
    )
    view.unmount()
    view = render(() => <ConnectorChatSurface session={active} />)
    await waitFor(() => expect(field().value).toBe("Edited text to retry"))
    expect(screen.getByTestId("composer-context")).toHaveTextContent(
      "Editing your message"
    )
    submitViaEnter()
    await waitFor(() => expect(field().value).toBe("Original unsent draft"))
    expect(mocks.threadEdit).toHaveBeenCalledTimes(2)
    expect(mocks.threadEdit).toHaveBeenLastCalledWith(
      owned.messageId,
      "Edited text to retry",
      firstAction
    )
    expect(screen.queryByTestId("composer-context")).toBeNull()
    view.unmount()
    render(() => <ConnectorChatSurface session={active} />)
    expect(field().value).toBe("Original unsent draft")
    expect(screen.queryByTestId("composer-context")).toBeNull()
    startEdit()
    type("Edited text to retry")
    submitViaEnter()
    await waitFor(() => expect(mocks.threadEdit).toHaveBeenCalledTimes(3))
    const nextAction = mocks.threadEdit.mock.calls[2][2]
    expect(nextAction).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
    )
    expect(nextAction).not.toBe(firstAction)
  })

  it("does not retire newer edit text when an earlier edit succeeds", async () => {
    let finish!: (message: unknown) => void
    mocks.threadEdit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const active = session()
    mocks.messages = [owned]
    const view = render(() => <ConnectorChatSurface session={active} />)
    type("Original draft")
    startEdit()
    type("First edit")
    submitViaEnter()
    expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled()
    type("Newer edit")
    finish({ ...owned, text: "First edit" })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save edit" })
      ).not.toBeDisabled()
    )
    expect(field().value).toBe("Newer edit")
    view.unmount()
    render(() => <ConnectorChatSurface session={active} />)
    expect(field().value).toBe("Newer edit")
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
    flush()
    expect(field().value).toBe("Original draft")
  })

  it("retires a confirmed edit after its principal object changes within the same UID and account version", async () => {
    let finish!: (message: unknown) => void
    mocks.threadEdit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const active = session()
    const store = await stored()
    mocks.messages = [owned]
    let view = render(() => <ConnectorChatSurface session={active} />)
    type("Original unsent draft")
    startEdit()
    type("Confirmed edited text")
    submitViaEnter()
    const actionId = store.readLocalDraft(editorScope(active))?.meta
      ?.connectorSend?.actionId
    expect(actionId).toBeTruthy()
    const originalPrincipal = authMocks.principal
    authMocks.principal = { uid: originalPrincipal.uid }
    expect(authMocks.principal).not.toBe(originalPrincipal)
    finish({ ...owned, text: "Confirmed edited text" })
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save edit" })).toBeNull()
    )
    expect(field().value).toBe("Original unsent draft")
    expect(
      store.readLocalDraft(editorScope(active))?.meta?.connectorSend
    ).toBeUndefined()
    expect(
      store.readLocalDraft(editorScope(active))?.meta?.editingMessageId
    ).toBeUndefined()
    view.unmount()
    view = render(() => <ConnectorChatSurface session={active} />)
    expect(screen.queryByRole("button", { name: "Save edit" })).toBeNull()
    expect(field().value).toBe("Original unsent draft")
  })

  it.each(
    ["uid", "version"].flatMap((change) =>
      [true, false].map((matching) => [change, matching] as const)
    )
  )(
    "records only matching captured edit receipts across %s changes (matching=%s)",
    async (change, matching) => {
      let finish!: (message: unknown) => void
      mocks.threadEdit.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      const active = session()
      const store = await stored()
      mocks.messages = [owned]
      let view = render(() => <ConnectorChatSurface session={active} />)
      startEdit()
      type("Captured edited text")
      submitViaEnter()
      const captured = editorScope(active)
      const original = store.readLocalDraft(captured)!
      expect(original.meta?.connectorSend?.actionId).toBeTruthy()
      view.unmount()
      if (change === "uid") {
        draftMocks.uid = "user-b"
        authMocks.principal = { uid: "user-b" }
      }
      authMocks.version = () => 1
      // Exercise the actual account-pruning helper used by the draft hook's
      // scope effect, rather than preserving an impossible old local editor.
      store.pruneDraftsOutsideAccount({
        uid: draftMocks.uid,
        accountVersion: 1,
      })
      expect(store.readLocalDraft(captured)).toBeNull()
      view = render(() => <ConnectorChatSurface session={active} />)
      type("Current account draft")
      const current = originalScope(active)
      const currentBefore = store.readLocalDraft(current)
      const writesBefore = draftMocks.mirrorWrites.length
      const reconciled = () =>
        store.reconcileConfirmedConnectorDraft(captured, original)
      finish({
        ...owned,
        messageId: matching ? owned.messageId : "unrelated-message",
        text: "Captured edited text",
      })
      if (matching)
        await waitFor(() =>
          expect(reconciled().meta?.connectorSend).toBeUndefined()
        )
      else {
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(reconciled()).toBe(original)
      }
      expect(store.readLocalDraft(captured)).toBeNull()
      expect(store.readLocalDraft(current)).toEqual(currentBefore)
      expect(field().value).toBe("Current account draft")
      expect(draftMocks.mirrorWrites).toHaveLength(writesBefore)
      expect(draftMocks.remove).not.toHaveBeenCalled()
      view.unmount()
    }
  )

  it("edits GroupMe emoji text through the authoritative attachment-preserving backend contract", async () => {
    const active = session({
      metadata: { provider: "groupme", connectorThreadKind: "group" },
    })
    mocks.connection.provider = "groupme"
    const emoji = {
      type: "emoji",
      name: "brown bottle",
      sourceId: "groupme:emoji:1:52",
      url: "",
    }
    const rich = {
      ...owned,
      sentAt: new Date().toISOString(),
      text: "Existing \uFFFD message",
      attachments: [emoji],
    }
    const [messages, setMessages] = createSignal<Record<string, unknown>[]>([
      rich,
    ])
    mocks.messagesSource = messages
    mocks.threadEdit.mockImplementationOnce((messageId, text) => {
      const canonical = { ...rich, messageId, text }
      setMessages([canonical])
      flush()
      return Promise.resolve(canonical)
    })
    const store = await stored()
    const view = render(() => <ConnectorChatSurface session={active} />)
    await waitFor(() =>
      expect(
        view.container.querySelectorAll("[data-groupme-inline-emoji]")
      ).toHaveLength(1)
    )
    startEdit()
    expect(field().value).toBe(rich.text)
    type("Revised \uFFFD message")
    submitViaEnter()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save edit" })).toBeNull()
    )
    // The edit API deliberately accepts text only. The backend derives retained
    // metadata from its authoritative provider message instead of trusting it
    // from the browser, then returns the canonical row through this hook.
    expect(mocks.threadEdit).toHaveBeenCalledExactlyOnceWith(
      rich.messageId,
      "Revised \uFFFD message",
      expect.any(String)
    )
    await waitFor(() =>
      expect(
        view.container.querySelectorAll("[data-groupme-inline-emoji]")
      ).toHaveLength(1)
    )
    expect(screen.getByRole("img", { name: "brown bottle" })).toBeVisible()
    expect(messages()[0].attachments).toEqual([emoji])
    expect(store.readLocalDraft(editorScope(active))?.meta).toBeUndefined()
    expect(mocks.threadSend).not.toHaveBeenCalled()
  })

  it.each(["chat", "account", "renewed-principal"])(
    "ignores a late editor receipt after changing %s",
    async (change) => {
      let finish!: (message: unknown) => void
      mocks.threadEdit.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      const active = session()
      const [current, setCurrent] = createSignal(active)
      const [version, setVersion] = createSignal(0)
      authMocks.version = version
      mocks.messages = [owned]
      render(() => <ConnectorChatSurface session={current()} />)
      type("A original draft")
      startEdit()
      type("A edited text")
      submitViaEnter()
      if (change === "chat") {
        setCurrent(session())
        flush()
      } else {
        if (change === "account") draftMocks.uid = "user-b"
        authMocks.principal = { uid: draftMocks.uid }
        setVersion(1)
        flush()
      }
      type("New scope unsent draft")
      finish({ ...owned, text: "A edited text" })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(field().value).toBe("New scope unsent draft")
      expect(screen.queryByTestId("composer-context")).toBeNull()
    }
  )

  it("does not resurrect an original send confirmed while editing", async () => {
    const active = session()
    mocks.messages = [owned]
    render(() => <ConnectorChatSurface session={active} />)
    type("Original pending send")
    submitViaEnter()
    const sent = mocks.threadSend.mock.calls[0]
    startEdit()
    type("Independent edit text")
    mocks.threadOnSendSuccess?.({
      sessionID: active.id,
      actionId: sent[1].retryActionId,
      text: sent[0],
      files: [],
      replyToMessageId: "",
      mentions: [],
    })
    expect(field().value).toBe("Independent edit text")
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
    flush()
    expect(field().value).toBe("")
  })
})

it.each(["too-many", "too-large"])(
  "translates the composer's %s file feedback using the active locale",
  async (reason) => {
    const { toast } = await import("@/lib/toast")
    const error = vi.spyOn(toast, "error").mockReturnValue("fixture-feedback")
    onTestFinished(() => error.mockRestore())
    const countKey = "You can attach up to {{count}} files per message."
    const sizeKey = "Files are too large to upload."
    const maxKey = "max {{value}}"
    const active = session()
    const view = render(() => (
      <TranslationProvider
        locale="de"
        translations={{
          de: {
            [countKey]: german[countKey],
            [sizeKey]: german[sizeKey],
            [maxKey]: german[maxKey],
          },
        }}
      >
        <ConnectorChatSurface session={active} />
      </TranslationProvider>
    ))
    const files = Array.from(
      { length: reason === "too-many" ? 11 : 1 },
      (_, i) => new File(["fixture"], `photo-${i}.png`, { type: "image/png" })
    )
    if (reason === "too-large")
      Object.defineProperty(files[0], "size", { value: 91 * 1024 * 1024 })
    const input =
      view.container.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(input).not.toBeNull()
    Object.defineProperty(input, "files", { value: files })
    fireEvent.change(input)
    flush()
    expect(error).toHaveBeenCalledWith(
      reason === "too-many"
        ? german[countKey].replace("{{count}}", "10")
        : `${german[sizeKey]} (${german[maxKey].replace("{{value}}", "90 MB")})`
    )
    expect(mocks.threadSend).not.toHaveBeenCalled()
  }
)

it("uses human catalog names and a translated fallback for unsupported GroupMe reaction keys", () => {
  const prior = mocks.reactionOptions
  onTestFinished(() => {
    mocks.reactionOptions = prior
  })
  mocks.reactionOptions = {
    ...prior,
    reactions: [
      ...prior.reactions,
      { emoji: "groupme:emoji:1:52", title: "brown bottle" },
    ],
  }
  mocks.messages = [
    {
      ...platformMessage,
      messageId: "500",
      reactions: [
        { emoji: "", customEmojiId: "groupme:emoji:6:0", count: 5, byMe: true },
        {
          emoji: "",
          customEmojiId: "groupme:emoji:1:52",
          count: 2,
          byMe: false,
        },
        { emoji: "🎉", customEmojiId: "", count: 1, byMe: false },
      ],
    },
  ]
  const active = session()
  const view = render(() => (
    <TranslationProvider
      locale="de"
      translations={{ de: { "GroupMe emoji": german["GroupMe emoji"] } }}
    >
      <ConnectorChatSurface session={active} />
    </TranslationProvider>
  ))
  const unknown = screen.getByRole("button", {
    name: `Remove your ${german["GroupMe emoji"]} reaction (5)`,
  })
  expect(unknown).toHaveTextContent(german["GroupMe emoji"])
  expect(view.container.textContent).not.toContain("6:0")
  expect(view.container.textContent).not.toContain("1:52")
  expect(
    screen.getByRole("button", { name: "React with brown bottle (2)" })
  ).toBeVisible()
  expect(
    screen.getByRole("button", { name: "React with 🎉 (1)" })
  ).toBeVisible()
  fireEvent.click(unknown)
  flush()
  expect(mocks.threadReact).toHaveBeenCalledWith("500", "", "replace")
  fireEvent.click(
    screen.getByRole("button", { name: "React with brown bottle (2)" })
  )
  flush()
  expect(mocks.threadReact).toHaveBeenLastCalledWith(
    "500",
    "groupme:emoji:1:52",
    "replace"
  )
})

describe("GroupMe durable mutation admission", () => {
  it.each([false, true])(
    "does not dispatch a send without its durable intent (retry=%s)",
    async (retry) => {
      const store = await import("@/lib/composerDrafts")
      const { toast } = await import("@/lib/toast")
      const error = vi.spyOn(toast, "error").mockReturnValue("fixture-feedback")
      onTestFinished(() => error.mockRestore())
      mocks.connection.provider = "groupme"
      const active = session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })
      const scope = {
        uid: draftMocks.uid,
        accountVersion: 0,
        agentID: active.id,
        kgID: null,
      }
      const payload = JSON.stringify(["Kept send", "", [], []])
      const original = {
        actionId: "a1111111-1111-4111-8111-111111111111",
        payload,
      }
      if (retry)
        store.writeLocalDraft(scope, {
          prompt: "Kept send",
          updatedAt: 100,
          meta: { connectorSend: original, connectorRetry: original },
        })
      render(() => <ConnectorChatSurface session={active} />)
      if (!retry) type("Kept send")
      const denied = vi
        .spyOn(localStorage, "setItem")
        .mockImplementation(() => {
          throw new DOMException("QuotaExceededError")
        })
      onTestFinished(() => denied.mockRestore())
      submitViaEnter()
      await waitFor(() =>
        expect(
          draftMocks.mirrorWrites.at(-1)?.meta?.connectorSend
        ).toBeDefined()
      )
      const attempted = draftMocks.mirrorWrites.at(-1)!.meta!.connectorSend!
      expect(denied).toHaveBeenCalled()
      expect(draftMocks.writeOutcomes.at(-1)).toBe(false)
      expect(mocks.threadSend).not.toHaveBeenCalled()
      expect(field().value).toBe("Kept send")
      expect(error).toHaveBeenCalledWith(
        "Your changes couldn't be saved on this device. Try again before submitting."
      )
      if (retry)
        expect(store.readLocalDraft(scope)?.meta?.connectorRetry).toEqual(
          original
        )
      denied.mockRestore()
      submitViaEnter()
      await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
      expect(mocks.threadSend.mock.calls[0][1].retryActionId).toBe(
        attempted.actionId
      )
      expect(store.readLocalDraft(scope)?.meta?.connectorSend).toEqual(
        attempted
      )
    }
  )

  it.each([false, true])(
    "does not dispatch an edit without its durable intent (retry=%s)",
    async (retry) => {
      const store = await import("@/lib/composerDrafts")
      const { toast } = await import("@/lib/toast")
      const error = vi.spyOn(toast, "error").mockReturnValue("fixture-feedback")
      onTestFinished(() => error.mockRestore())
      mocks.connection.provider = "groupme"
      const owned = {
        ...platformMessage,
        id: "durable-owned",
        messageId: "durable-edit",
        text: "Existing text",
        isFromSelf: true,
        sentAt: new Date().toISOString(),
      }
      mocks.messages = [owned]
      const active = session({
        metadata: { provider: "groupme", connectorThreadKind: "group" },
      })
      const scope = {
        uid: draftMocks.uid,
        accountVersion: 0,
        agentID: `connector-edit:${active.id}`,
        kgID: null,
        localOnly: true,
      }
      const original = {
        actionId: "a2222222-2222-4222-8222-222222222222",
        payload: JSON.stringify([owned.messageId, "Kept edit"]),
      }
      store.writeLocalDraft(
        { ...scope, agentID: active.id, localOnly: false },
        { prompt: "Original composer", updatedAt: 100 }
      )
      if (retry)
        store.writeLocalDraft(scope, {
          prompt: "Kept edit",
          updatedAt: 110,
          meta: { editingMessageId: owned.messageId, connectorSend: original },
        })
      render(() => <ConnectorChatSurface session={active} />)
      if (!retry) {
        fireEvent.click(screen.getAllByTestId("action-more").at(-1)!)
        flush()
        fireEvent.click(screen.getByTestId("action-edit"))
        flush()
        type("Kept edit")
      }
      const denied = vi
        .spyOn(localStorage, "setItem")
        .mockImplementation(() => {
          throw new Error("Synthetic storage unavailable")
        })
      onTestFinished(() => denied.mockRestore())
      submitViaEnter()
      await waitFor(() =>
        expect(
          draftMocks.mirrorWrites.at(-1)?.meta?.connectorSend
        ).toBeDefined()
      )
      const attempted = draftMocks.mirrorWrites.at(-1)!.meta!.connectorSend!
      expect(denied).toHaveBeenCalled()
      expect(draftMocks.writeOutcomes.at(-1)).toBe(false)
      expect(mocks.threadEdit).not.toHaveBeenCalled()
      expect(field().value).toBe("Kept edit")
      expect(error).toHaveBeenCalledWith(
        "Your changes couldn't be saved on this device. Try again before submitting."
      )
      if (retry)
        expect(store.readLocalDraft(scope)?.meta?.connectorSend).toEqual(
          original
        )
      denied.mockRestore()
      mocks.threadEdit.mockReturnValue(new Promise(() => {}))
      submitViaEnter()
      await waitFor(() => expect(mocks.threadEdit).toHaveBeenCalledOnce())
      expect(mocks.threadEdit).toHaveBeenCalledWith(
        owned.messageId,
        "Kept edit",
        attempted.actionId
      )
      expect(store.readLocalDraft(scope)?.meta?.connectorSend).toEqual(
        attempted
      )
    }
  )

  it("retains a blocked attachment send's reply, mentions, bytes and logical identity", async () => {
    const store = await import("@/lib/composerDrafts")
    const { toast } = await import("@/lib/toast")
    const error = vi.spyOn(toast, "error").mockReturnValue("fixture-feedback")
    onTestFinished(() => error.mockRestore())
    mocks.connection.provider = "groupme"
    const active = session({
      metadata: { provider: "groupme", connectorThreadKind: "group" },
    })
    const scope = {
      uid: draftMocks.uid,
      accountVersion: 0,
      agentID: active.id,
      kgID: null,
    }
    const reply = {
      messageId: platformMessage.messageId,
      preview: platformMessage.text,
      author: platformMessage.senderName,
    }
    const mentions = [{ userId: "1", label: "@Maya" }]
    store.writeLocalDraft(scope, {
      prompt: "Original @Maya",
      updatedAt: 100,
      meta: { replyTo: reply, mentions },
    })
    render(() => <ConnectorChatSurface session={active} />)
    const photo = new File([new Uint8Array([1, 2, 3])], "kept.png", {
      type: "image/png",
    })
    fireEvent.paste(field(), { clipboardData: { files: [photo] } })
    flush()
    const denied = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError")
    })
    onTestFinished(() => denied.mockRestore())
    submitViaEnter()
    await waitFor(() =>
      expect(draftMocks.mirrorWrites.at(-1)?.meta?.connectorSend).toBeDefined()
    )
    expect(denied).toHaveBeenCalled()
    expect(draftMocks.writeOutcomes.at(-1)).toBe(false)
    expect(mocks.threadSend).not.toHaveBeenCalled()
    const attempted = draftMocks.mirrorWrites.at(-1)!.meta!.connectorSend!
    expect(field().value).toBe("Original @Maya")
    expect(screen.getByTestId("composer-context")).toHaveTextContent(
      platformMessage.text
    )
    expect(screen.getByTestId("composer-attachments")).toHaveTextContent(
      "kept.png"
    )
    denied.mockRestore()
    submitViaEnter()
    await waitFor(() => expect(mocks.threadSend).toHaveBeenCalledOnce())
    expect(mocks.threadSend).toHaveBeenCalledWith("Original @Maya", {
      files: [photo],
      retryActionId: attempted.actionId,
      replyToMessageId: reply.messageId,
      mentions,
    })
    expect(store.readLocalDraft(scope)?.meta).toMatchObject({
      connectorSend: attempted,
      replyTo: reply,
      mentions,
    })
  })

  it("preserves the existing non-GroupMe send policy when storage is unavailable", () => {
    render(() => <ConnectorChatSurface session={session()} />)
    type("Legacy provider send")
    const denied = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("Synthetic storage unavailable")
    })
    onTestFinished(() => denied.mockRestore())
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledOnce()
  })
})
