import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { webcrypto } from "node:crypto"

const h = vi.hoisted(() => ({
  opts: null as any,
  sends: [] as any[],
  edits: [] as any[],
  messages: [] as any[],
  pending: false,
  toast: [] as any[],
  server: new Map<string, any>(),
  sync: [] as any[],
  storageFault: "none",
  writes: [] as string[],
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => principal,
    accountScopedStateVersion: () => 1,
  }),
}))
const principal = { uid: "storage-audit-user" }
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/hooks/useAudioInputAvailability", () => ({
  useAudioInputAvailability: () => ({ hasAudioInput: () => false }),
}))
vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({ open: () => {}, openMedia: () => {} }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: {},
  useModal: () => ({ open: () => {}, setModal: () => {} }),
}))
vi.mock("@/hooks/useConnectorAvatar", () => ({
  useConnectorAvatar: () => () => "",
}))
vi.mock("@/components/composer/useComposerCamera", () => ({
  useComposerCamera: () => ({ open: () => {}, surface: () => null }),
}))
vi.mock("@/components/composer/ComposerAttachMenu", () => ({
  ComposerAttachMenu: () => null,
}))
vi.mock("@/components/v2/ConnectorRecoveryDialog", () => ({
  default: () => null,
}))
vi.mock("@/components/v2/GroupMeConversationTools", () => ({
  default: () => null,
}))
vi.mock("@/components/v2/GroupMeRichContent", () => ({ default: () => null }))
vi.mock("@/components/v2/GroupMeMessageText", () => ({
  default: (p: any) => <span>{p.text}</span>,
}))
vi.mock("@/components/v2/ConnectorDestinationToggle", () => ({
  default: () => null,
}))
vi.mock("@/components/v2/V2ComposerFrame", () => ({
  default: (p: any) => <div>{p.children}</div>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (p: any) => <span>{p.children}</span>,
}))
vi.mock("@/components/InlineVoiceRecorder", () => ({ default: () => null }))
vi.mock("@/lib/analytics", () => ({ track: () => {} }))
vi.mock("@/lib/haptics", () => ({ triggerGestureHaptic: () => {} }))
vi.mock("@/lib/toast", () => ({
  toast: { error: (x: any) => h.toast.push(x), success: () => {} },
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...x: any[]) => h.toast.push(x),
}))
vi.mock("@/i18n", () => ({
  msg: (x: any) => x,
  useT: () => (x: any, opts: any) =>
    typeof x === "string"
      ? x.replace(/\{\{(\w+)\}\}/g, (_, k) => opts?.[k] ?? k)
      : String(x),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async (url: string, schema: any) =>
    schema.parse(
      h.server.get(url) ?? {
        agentID: "groupme:12345678",
        kgID: "",
        prompt: "",
        updatedAt: null,
      }
    ),
  fetchDittoAPI: async (url: string, schema: any, opts: any) => {
    h.sync.push({ url, opts })
    if (opts.method === "DELETE") {
      h.server.delete(url)
      return { ok: undefined }
    }
    const row = {
      ...opts.body,
      agentID: "groupme:12345678",
      kgID: "",
      updatedAt: new Date().toISOString(),
    }
    h.server.set(url, row)
    return { ok: schema.parse(row) }
  },
}))
vi.mock("@/api/connectors", () => ({
  CONNECTOR_SEND_MAX_BYTES: 90 * 1024 * 1024,
  CONNECTOR_SEND_MAX_FILES: 10,
  backfillWhatsAppThread: async () => ({ ok: { imported: 0 } }),
  fetchConnectorAttachment: async () => ({ err: new Error("not used") }),
  setConnectorTyping: async () => ({ ok: {} }),
}))
vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorMessages: (sid: any, opts: any) => {
    h.opts = opts
    return {
      messages: () => h.messages,
      isSending: () => h.pending,
      isPending: () => false,
      isError: () => false,
      decision: () => null,
      hasMore: () => false,
      isFetchingOlder: () => false,
      fetchOlder: async () => {},
      refresh: async () => {},
      react: () => {},
      remove: () => {},
      reactionOptions: () => ({ reactions: [], customAllowed: false }),
      send: (text: string, opts: any) => {
        const action = {
          sessionID: sid(),
          actionId: opts.retryActionId,
          text,
          files: [...opts.files],
          replyToMessageId: opts.replyToMessageId,
          mentions: [...opts.mentions],
          atDispatch: readLocalDraft({ ...scope, agentID: sid() }),
        }
        h.sends.push(action)
      },
      edit: async (messageId: string, text: string, actionId: string) => {
        const op: any = {
          messageId,
          text,
          actionId,
          atDispatch: readLocalDraft(editScope),
        }
        h.edits.push(op)
        return await new Promise((resolve, reject) => {
          op.resolve = resolve
          op.reject = reject
        })
      },
    }
  },
  useConnectorConnections: () => ({
    isPending: false,
    data: [
      { provider: "groupme", capabilities: { canSend: true, sendHint: "" } },
    ],
  }),
  useConnectorParticipants: () => ({
    isSuccess: true,
    data: [
      {
        id: "55555555",
        name: "Pat",
        username: "",
        isSelf: false,
        isBot: false,
      },
    ],
  }),
  useConnectorAutoSync: () => () => false,
}))
import Surface from "./V2ConnectorChatSurface"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import {
  readLocalDraft,
  clearAllLocalDrafts,
  cancelDraftWrites,
} from "@/lib/composerDrafts"
const scope = {
  accountVersion: 1,
  uid: principal.uid,
  agentID: "external:groupme-12345678",
  kgID: null,
}
const editScope = {
  ...scope,
  agentID: "connector-edit:" + scope.agentID,
  localOnly: true,
}
const nativeSet = vi.mocked(localStorage.setItem).getMockImplementation()!

const ownMessage = () => ({
  id: "groupme-1700000000",
  messageId: "170000000012345678",
  clientActionId: "",
  senderId: "44444444",
  senderName: "You",
  senderAvatarUrl: "",
  text: "Original sent text",
  sentAt: new Date().toISOString(),
  editedAt: "",
  replyToMessageId: "",
  reactions: [],
  isFromSelf: true,
  attachments: [],
})
let client: QueryClient
let navigate: (sessionID: string) => void
function mount(existing?: QueryClient) {
  client =
    existing ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
  const [sessionID, setSessionID] = createSignal(scope.agentID)
  navigate = setSessionID
  return render(() => (
    <QueryClientProvider client={client}>
      <Surface
        session={
          {
            id: sessionID(),
            title: "Audit room",
            metadata: {
              provider: "groupme",
              connector: "GroupMe",
              connectorThreadKind: "group",
            },
          } as any
        }
      />
    </QueryClientProvider>
  ))
}

const field = () => document.querySelector("textarea") as HTMLTextAreaElement
function type(text: string) {
  fireEvent.input(field(), {
    target: { value: text, selectionStart: text.length },
  })
}
function submit() {
  fireEvent.click(
    document.querySelector(
      'button[aria-label="Send message"],button[aria-label="Save edit"]'
    )!
  )
}
const tick = () => new Promise((r) => setTimeout(r, 15))
function receipt(op: any) {
  const before = h.writes.length
  try {
    h.opts.onSendSuccess(op)
  } catch (error) {
    console.log(
      "RECEIPT_FAILURE",
      JSON.stringify({
        name: (error as Error).name,
        message: (error as Error).message,
        writesDuringReceipt: h.writes.length - before,
        field: field()?.value,
        op: op.actionId,
        scope: op.sessionID,
      })
    )
    throw error
  }
}
beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", {
    value: webcrypto,
    configurable: true,
  })
  Object.defineProperty(window, "matchMedia", {
    value: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    configurable: true,
  })
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as any
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
  URL.createObjectURL = () => "blob:storage-audit"
  URL.revokeObjectURL = () => {}
  h.opts = null
  h.sends = []
  h.edits = []
  h.messages = [ownMessage()]
  h.pending = false
  h.toast = []
  h.server.clear()
  h.sync = []
  h.storageFault = "none"
  h.writes = []
  localStorage.clear()
  clearAllLocalDrafts()
  vi.spyOn(localStorage, "setItem").mockImplementation(function (k, v) {
    h.writes.push(k)
    if (
      h.storageFault === "all" ||
      (h.storageFault === "send" && String(v).includes("connectorSend"))
    )
      throw new DOMException("quota", "QuotaExceededError")
    return nativeSet(k, v)
  })
})
afterEach(() => {
  cleanup()
  client?.clear()
  cancelDraftWrites()
  vi.restoreAllMocks()
})

describe("GroupMe receipts with the real draft hook", () => {
  it.each(["none", "same", "different"])(
    "settles a confirmed receipt during storage refusal with newer=%s",
    async (newer) => {
      mount()
      await tick()
      type("Delivered input")
      submit()
      await waitFor(() => expect(h.sends).toHaveLength(1))
      const sent = h.sends[0]
      expect(sent.atDispatch.meta.connectorSend.actionId).toBe(sent.actionId)
      h.storageFault = "all"
      if (newer !== "none") {
        type("")
        type(newer === "same" ? sent.text : "Newer unsent input")
        await tick()
      }
      const original = readLocalDraft(scope)
      const before = h.writes.length
      expect(() => receipt(sent)).not.toThrow()
      await tick()
      expect(h.writes.length - before).toBeLessThan(30)
      expect(field().value).toBe(
        newer === "none"
          ? ""
          : newer === "same"
            ? sent.text
            : "Newer unsent input"
      )
      expect(readLocalDraft(scope)).toEqual(original)
      h.storageFault = "none"
      type("New explicit draft")
      await tick()
      submit()
      await waitFor(() => expect(h.sends).toHaveLength(2))
      expect(h.sends[1].actionId).not.toBe(sent.actionId)
      expect(h.sends[1].atDispatch.prompt).toBe("New explicit draft")
    }
  )
  it("clears a receipt durably when storage remains available", async () => {
    mount()
    await tick()
    type("Delivered with storage")
    submit()
    await waitFor(() => expect(h.sends).toHaveLength(1))
    const before = h.writes.length
    receipt(h.sends[0])
    await tick()
    expect(field().value).toBe("")
    expect(h.writes.length - before).toBeLessThan(30)
    expect(readLocalDraft(scope)?.prompt).toBe("")
    expect(readLocalDraft(scope)?.meta?.connectorSend).toBeUndefined()
  })
})

const draftKey = (sessionID = scope.agentID) => [
  "agentDraft",
  1,
  principal.uid,
  sessionID,
  "__thread__",
  principal.uid,
]
it.each(
  [false, true].flatMap((receiptArrives) =>
    [false, true].map((sameText) => [receiptArrives, sameText] as const)
  )
)(
  "preserves a failed save across navigation and remount at the same clock (receipt=%s, same=%s)",
  async (receiptArrives, sameText) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now())
    onTestFinished(() => clock.mockRestore())
    let view = mount()
    await tick()
    type("Sent A")
    submit()
    await waitFor(() => expect(h.sends).toHaveLength(1))
    const sent = h.sends[0]
    const expected = sameText ? sent.text : "Newer A input"
    h.storageFault = "all"
    type("")
    type(expected)
    await tick()
    expect(field().value).toBe(expected)
    const physical = readLocalDraft(scope)
    navigate("external:groupme-room-B")
    await waitFor(() => expect(field().value).toBe(""))
    type("B input")
    await tick()
    if (receiptArrives) {
      receipt(sent)
      receipt(sent)
      await tick()
    }
    expect(field().value).toBe("B input")
    expect(readLocalDraft(scope)).toEqual(physical)
    navigate(scope.agentID)
    await waitFor(() => expect(field().value).toBe(expected))
    view.unmount()
    view = mount(client)
    await waitFor(() => expect(field().value).toBe(expected))
    submit()
    await tick()
    expect(h.sends).toHaveLength(1)
    h.storageFault = "none"
    submit()
    await waitFor(() => expect(h.sends).toHaveLength(2))
    expect(h.sends[1].text).toBe(expected)
    expect(h.sends[1].atDispatch.prompt).toBe(expected)
    if (!receiptArrives && sameText)
      expect(h.sends[1].actionId).toBe(sent.actionId)
    else expect(h.sends[1].actionId).not.toBe(sent.actionId)
    expect(readLocalDraft(scope)?.prompt).toBe(expected)
  }
)
it("preserves failed input across an actual stale draft GET and retires it after a successful save", async () => {
  const view = mount()
  await tick()
  type("Physical draft")
  h.storageFault = "all"
  type("Latest failed input")
  await tick()
  h.server.set(`/api/v5/agents/${encodeURIComponent(scope.agentID)}/draft`, {
    agentID: scope.agentID,
    kgID: "",
    prompt: "Stale server input",
    updatedAt: new Date(Date.now() + 60_000).toISOString(),
  })
  await client.refetchQueries({ queryKey: draftKey(), exact: true })
  expect(client.getQueryData(draftKey())).toMatchObject({
    prompt: "Stale server input",
  })
  view.unmount()
  mount(client)
  await waitFor(() => expect(field().value).toBe("Latest failed input"))
  expect(readLocalDraft(scope)?.prompt).toBe("Physical draft")
  h.storageFault = "none"
  type("Successful replacement")
  await tick()
  expect(readLocalDraft(scope)?.prompt).toBe("Successful replacement")
  await client.refetchQueries({ queryKey: draftKey(), exact: true })
  expect(field().value).toBe("Successful replacement")
})
it("drops failed input with its query removal without crossing another thread's fallback", async () => {
  mount()
  await tick()
  type("Physical A")
  submit()
  await waitFor(() => expect(h.sends).toHaveLength(1))
  h.storageFault = "all"
  type("Volatile A")
  await tick()
  const old = client.getQueryCache().find({ queryKey: draftKey(), exact: true })
  navigate("external:groupme-room-B")
  await waitFor(() => expect(field().value).toBe(""))
  type("Volatile B")
  await tick()
  client.removeQueries({ queryKey: draftKey(), exact: true })
  navigate(scope.agentID)
  await waitFor(() => expect(field().value).toBe("Physical A"))
  expect(
    client.getQueryCache().find({ queryKey: draftKey(), exact: true })
  ).not.toBe(old)
  navigate("external:groupme-room-B")
  await waitFor(() => expect(field().value).toBe("Volatile B"))
})

it.each(
  [false, true].flatMap((localOnly) =>
    ["save", "discard"].flatMap((operation) =>
      [false, true].map(
        (sameScope) => [localOnly, operation, sameScope] as const
      )
    )
  )
)(
  "synchronizes real-hook durability only for the same query (local=%s, operation=%s, shared=%s)",
  async (localOnly, operation, sameScope) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now())
    onTestFinished(() => clock.mockRestore())
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    let first!: ReturnType<typeof useComposerDraft>,
      second!: ReturnType<typeof useComposerDraft>
    const Harness = () => {
      first = useComposerDraft({
        agentID: () => "durability-consumer-a",
        kgID: () => null,
        localOnly,
      })
      second = useComposerDraft({
        agentID: () =>
          sameScope ? "durability-consumer-a" : "durability-consumer-b",
        kgID: () => null,
        localOnly,
      })
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    await tick()
    first.save("Physical input")
    h.storageFault = "all"
    first.save("Shared failed input")
    expect(first.isDurable()).toBe(false)
    if (sameScope)
      await waitFor(() => {
        expect(second.hydration()?.prompt).toBe("Shared failed input")
        expect(second.isDurable()).toBe(false)
      })
    h.storageFault = "none"
    if (operation === "save") second.save("Recovered input")
    else second.discard()
    await waitFor(() => {
      expect(second.isDurable()).toBe(true)
      expect(first.hydration()?.prompt).toBe(
        sameScope
          ? operation === "save"
            ? "Recovered input"
            : ""
          : "Shared failed input"
      )
      expect(first.isDurable()).toBe(sameScope)
    })
  }
)
