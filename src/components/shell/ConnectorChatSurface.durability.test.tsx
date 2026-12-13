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
import { createSignal, flush } from "solid-js"
import { webcrypto } from "node:crypto"

const h = vi.hoisted(() => ({
  opts: null as any,
  sends: [] as any[],
  edits: [] as any[],
  messages: [] as any[],
  messagesSource: null as null | (() => any[]),
  pending: false,
  toast: [] as any[],
  server: new Map<string, any>(),
  sync: [] as any[],
  storageFault: "none",
  writes: [] as string[],
  readGate: null as any,
  writeGate: null as any,
  principal: null as any,
  accountVersion: 1,
  labels: [] as string[],
  rejectLabel: false,
  loginRevision: (): number => 1,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => h.principal ?? principal,
    accountScopedStateVersion: () => h.accountVersion,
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
vi.mock("@/components/shell/ConnectorRecoveryDialog", () => ({
  default: () => null,
}))
vi.mock("@/components/shell/GroupMeConversationTools", () => ({
  default: () => null,
}))
vi.mock("@/components/shell/GroupMeRichContent", () => ({
  default: () => null,
}))
vi.mock("@/components/shell/GroupMeMessageText", () => ({
  default: (p: any) => <span>{p.text}</span>,
}))
vi.mock("@/components/shell/ConnectorDestinationToggle", () => ({
  default: () => null,
}))
vi.mock("@/components/shell/ComposerFrame", () => ({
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
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: (...x: any[]) => h.toast.push(x),
}))
vi.mock("@/i18n", () => ({
  msg: (x: any) => x,
  useT: () => (x: any, opts: any) =>
    typeof x === "string"
      ? x.replace(/\{\{(\w+)\}\}/g, (_, k) => opts?.[k] ?? k)
      : String(x),
}))
vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: async (
    { telegramAgentLabel }: any,
    _graph: unknown,
    owner: any
  ) => {
    expect(owner).toBe(principal)
    if (h.rejectLabel) throw new Error("offline")
    h.labels = telegramAgentLabel.enabled ? [telegramAgentLabel.key] : []
    return { preferences: { telegramAgentLabels: h.labels } }
  },
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async (url: string, schema: any) => {
    const row = h.server.get(url) ?? {
      agentID: "groupme:12345678",
      kgID: "",
      prompt: "",
      updatedAt: null,
    }
    return h.readGate
      ? h.readGate(url, schema, structuredClone(row))
      : schema.parse(row)
  },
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
    if (h.writeGate)
      return h.writeGate(url, schema, row, () => h.server.set(url, row))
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
      messages: () => h.messagesSource?.() ?? h.messages,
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
    get dataUpdatedAt() {
      return h.loginRevision()
    },
    data: [
      {
        provider: "telegram",
        id: "personal",
        get accountBinding() {
          return "binding-" + h.loginRevision()
        },
        displayName: "Work",
        status: "active",
        capabilities: { canSend: true, sendMode: "user", sendHint: "" },
      },
      { provider: "groupme", capabilities: { canSend: true, sendHint: "" } },
    ],
  }),
  useConnectorParticipants: (_id: unknown, enabled: () => boolean) => ({
    get isSuccess() {
      return enabled()
    },
    data: [
      {
        id: "55555555",
        name: "Pat",
        username: "",
        isSelf: false,
        isBot: false,
      },
      { id: "123", name: "Helper", username: "", isBot: true, isSelf: false },
    ],
  }),
  useConnectorAutoSync: () => () => false,
}))
import Surface from "./ConnectorChatSurface"
import { DittoBackendError } from "@/types/errors"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import {
  readLocalDraft,
  clearAllLocalDrafts,
  cancelDraftWrites,
  flushDraftWrites,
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
function mount(existing?: QueryClient, telegram = false) {
  client =
    existing ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
  if (telegram)
    client.setQueryData(["user", principal.uid], {
      preferences: { telegramAgentLabels: h.labels },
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
            type: "external",
            metadata: telegram
              ? { provider: "telegram", threadId: "user:123", threadKind: "dm" }
              : {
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
  flush()
}
function submit() {
  fireEvent.click(
    document.querySelector(
      'button[aria-label="Send message"],button[aria-label="Save edit"]'
    )!
  )
  flush()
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
  h.messagesSource = null
  h.pending = false
  h.toast = []
  h.server.clear()
  h.sync = []
  h.storageFault = "none"
  h.writes = []
  h.readGate = null
  h.writeGate = null
  h.principal = null
  h.labels = []
  h.rejectLabel = false
  h.loginRevision = () => 1
  h.accountVersion = 1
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
  it("keeps a newer missing attachment ref when an older receipt arrives after remount", async () => {
    const [messages, setMessages] = createSignal([ownMessage()])
    h.messagesSource = messages
    let view = mount()
    await tick()
    type("Original upload caption")
    fireEvent.paste(field(), {
      clipboardData: {
        files: [
          new File(["old bytes"], "original.txt", { type: "text/plain" }),
        ],
      },
    })
    await tick()
    submit()
    await waitFor(() => expect(h.sends).toHaveLength(1))
    const op = h.sends[0]
    h.opts.onSendError(
      op.text,
      op.sessionID,
      op.actionId,
      op.files,
      new Error("Unconfirmed upload")
    )
    flush()
    fireEvent.click(
      document.querySelector('button[aria-label="Remove original.txt"]')!
    )
    fireEvent.paste(field(), {
      clipboardData: {
        files: [new File(["new bytes"], "newer.txt", { type: "text/plain" })],
      },
    })
    await tick()
    view.unmount()
    view = mount(client)
    await tick()
    expect(
      document.querySelector('[data-testid="composer-restored-attachments"]')
    ).toHaveTextContent("newer.txt")
    setMessages([
      ...messages(),
      {
        ...ownMessage(),
        id: "old-upload-receipt",
        messageId: "old-upload-provider",
        clientActionId: op.actionId,
        text: op.text,
      },
    ])
    flush()
    await tick()
    expect(field().value).toBe(op.text)
    expect(
      document.querySelector('[data-testid="composer-restored-attachments"]')
    ).toHaveTextContent("newer.txt")
    expect(
      readLocalDraft(scope)?.meta?.attachments?.map((ref) => ref.name)
    ).toEqual(["newer.txt"])
    expect(readLocalDraft(scope)?.meta?.connectorSend).toBeUndefined()
    expect(readLocalDraft(scope)?.meta?.connectorRetry).toBeUndefined()
    expect(h.sends).toHaveLength(1)
  })

  it.each([false, true])(
    "settles a remounted text receipt with the real draft hook, newer=%s",
    async (newer) => {
      const [messages, setMessages] = createSignal([ownMessage()])
      h.messagesSource = messages
      let view = mount()
      await tick()
      type("Restored real-hook text")
      submit()
      const op = h.sends[0]
      h.opts.onSendError(
        op.text,
        op.sessionID,
        op.actionId,
        op.files,
        new Error("Unconfirmed text")
      )
      flush()
      view.unmount()
      view = mount(client)
      await tick()
      if (newer) type("Preserve newer real-hook text")
      setMessages([
        ...messages(),
        {
          ...ownMessage(),
          id: "restored-text-receipt",
          messageId: "restored-text-provider",
          clientActionId: op.actionId,
          text: op.text,
        },
      ])
      flush()
      await tick()
      expect(field().value).toBe(newer ? "Preserve newer real-hook text" : "")
      expect(
        document.querySelector('[data-testid="connector-send-recovery"]')
      ).toBeNull()
      expect(readLocalDraft(scope)?.meta?.connectorSend).toBeUndefined()
      expect(readLocalDraft(scope)?.meta?.connectorRetry).toBeUndefined()
      expect(h.sends).toHaveLength(1)
    }
  )

  it.each([false, true])(
    "retires restored upload receipts without rehydrating consumed notes, matching=%s",
    async (matching) => {
      const [messages, setMessages] = createSignal([ownMessage()])
      h.messagesSource = messages
      let view = mount()
      await tick()
      type("Restored real-hook upload")
      fireEvent.paste(field(), {
        clipboardData: {
          files: [
            new File(["original bytes"], "original.txt", {
              type: "text/plain",
            }),
          ],
        },
      })
      await tick()
      submit()
      await waitFor(() => expect(h.sends).toHaveLength(1))
      const op = h.sends[0]
      h.opts.onSendError(
        op.text,
        op.sessionID,
        op.actionId,
        op.files,
        new Error("Unconfirmed upload")
      )
      flush()
      view.unmount()
      view = mount(client)
      await tick()
      expect(
        document.querySelector('[data-testid="composer-restored-attachments"]')
      ).not.toBeNull()
      const staged = new File(
        [matching ? "original bytes" : "newer bytes"],
        matching ? "original.txt" : "newer.txt",
        { type: "text/plain" }
      )
      fireEvent.paste(field(), { clipboardData: { files: [staged] } })
      await tick()
      setMessages([
        ...messages(),
        {
          ...ownMessage(),
          id: "restored-upload-receipt",
          messageId: "restored-upload-provider",
          clientActionId: op.actionId,
          text: op.text,
        },
      ])
      flush()
      await tick()
      expect(field().value).toBe(op.text)
      expect(
        document.querySelector('[data-testid="composer-attachments"]')
      ).toHaveTextContent(staged.name)
      expect(
        document.querySelector('[data-testid="composer-restored-attachments"]')
      ).toBeNull()
      const saved = readLocalDraft(scope)!
      expect(saved.meta?.connectorSend).toBeUndefined()
      expect(saved.meta?.connectorRetry).toBeUndefined()
      expect(saved.meta?.attachments?.map((ref) => ref.name)).toEqual([
        staged.name,
      ])
      expect(h.sends).toHaveLength(1)
      submit()
      await waitFor(() => expect(h.sends).toHaveLength(2))
      expect(h.sends[1].actionId).not.toBe(op.actionId)
      expect(h.sends[1].files).toEqual([staged])
    }
  )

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
  await waitFor(() =>
    expect(
      client.getQueryCache().find({ queryKey: draftKey(), exact: true })
    ).toBeTruthy()
  )
  await tick()
  // "Physical A" is still in flight from this surface, so its stored record
  // does not refill the box (that would invite a duplicate send), and the
  // volatile text did not survive the storage fault.
  expect(field().value).toBe("")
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
    flush()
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

const rejectedSendError = (op: any, change: any = {}) =>
  new DittoBackendError({
    status: 422,
    message: "Nothing was sent. Try again.",
    code: "connector_send_rejected",
    action: "fix_input",
    params: { actionId: op.actionId, sessionId: op.sessionID },
    ...change,
  })
const rejection = (op: any, error: unknown = rejectedSendError(op)) =>
  h.opts.onSendError(op.text, op.sessionID, op.actionId, op.files, error)

it.each(["proved", "unknown", "wrong-action", "wrong-session"])(
  "retires only proved send rejection metadata: %s",
  async (proof) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now())
    onTestFinished(() => clock.mockRestore())
    mount()
    await tick()
    type("Unsent reply")
    fireEvent.click(document.querySelector('[data-testid="action-reply"]')!)
    fireEvent.paste(field(), {
      clipboardData: {
        files: [
          new File(["Synthetic bytes"], "keep.txt", { type: "text/plain" }),
        ],
      },
    })
    await tick()
    submit()
    await waitFor(() => expect(h.sends).toHaveLength(1))
    const op = h.sends[0]
    const error =
      proof === "unknown"
        ? new Error("Synthetic uncertain result")
        : rejectedSendError(
            op,
            proof === "wrong-action"
              ? { params: { actionId: "other", sessionId: op.sessionID } }
              : proof === "wrong-session"
                ? { params: { actionId: op.actionId, sessionId: "other" } }
                : {}
          )
    rejection(op, error)
    await tick()
    expect(field().value).toBe(op.text)
    expect(
      document.querySelector('[data-testid="composer-attachments"]')
    ).not.toBeNull()
    expect(readLocalDraft(scope)?.meta?.replyTo?.messageId).toBe(
      op.replyToMessageId
    )
    expect(readLocalDraft(scope)?.meta?.connectorSend?.actionId).toBe(
      proof === "proved" ? undefined : op.actionId
    )
    submit()
    await waitFor(() => expect(h.sends).toHaveLength(2))
    expect(h.sends[1].actionId === op.actionId).toBe(proof !== "proved")
    expect(h.sends[1].files[0]).toBe(op.files[0])
    expect(h.sends[1].replyToMessageId).toBe(op.replyToMessageId)
  }
)

it("does not allow a fresh identical send until rejected metadata is durably retired", async () => {
  mount()
  await tick()
  type("Unchanged input")
  submit()
  await waitFor(() => expect(h.sends).toHaveLength(1))
  const first = h.sends[0]
  await flushDraftWrites()
  const writesBeforeRejection = h.sync.length
  h.storageFault = "all"
  rejection(first)
  await tick()
  await flushDraftWrites()
  expect(h.sync).toHaveLength(writesBeforeRejection)
  expect(readLocalDraft(scope)?.meta?.connectorRetry?.actionId).toBe(
    first.actionId
  )
  expect(client.getQueryData(draftKey())).toMatchObject({
    prompt: first.text,
    metadata: {
      connectorSend: { actionId: first.actionId },
      connectorRetry: { actionId: first.actionId },
    },
  })
  submit()
  await tick()
  expect(h.sends).toHaveLength(1)
  h.storageFault = "none"
  submit()
  await waitFor(() => expect(h.sends).toHaveLength(2))
  expect(h.sends[1].actionId).toBe(first.actionId)
  rejection(h.sends[1])
  await tick()
  submit()
  await waitFor(() => expect(h.sends).toHaveLength(3))
  expect(h.sends[2].actionId).not.toBe(first.actionId)
  expect(h.sends[2].text).toBe(first.text)
})

it.each([
  "newer-input",
  "inactive-thread",
  "same-uid-principal",
  "other-uid",
  "version",
])(
  "preserves newer ownership while retiring a send rejection: %s",
  async (change) => {
    mount()
    await tick()
    type("Original input")
    submit()
    await waitFor(() => expect(h.sends).toHaveLength(1))
    const op = h.sends[0]
    if (change === "newer-input") type("Newer input")
    if (change === "inactive-thread") {
      navigate("external:groupme-room-B")
      await waitFor(() => expect(field().value).toBe(""))
      type("B input")
    }
    if (change === "same-uid-principal") h.principal = { uid: principal.uid }
    if (change === "other-uid") h.principal = { uid: "other-user" }
    if (change === "version") h.accountVersion = 2
    rejection(op)
    await tick()
    // Submit emptied the composer, so "Newer input" was typed into an empty
    // box; the refused message goes back above it rather than being lost.
    expect(readLocalDraft(scope)?.prompt).toBe(
      change === "newer-input"
        ? "Original input\n\nNewer input"
        : "Original input"
    )
    if (change === "newer-input")
      expect(field().value).toBe("Original input\n\nNewer input")
    expect(readLocalDraft(scope)?.meta?.connectorRetry?.actionId).toBe(
      change === "newer-input" || change === "inactive-thread"
        ? undefined
        : op.actionId
    )
    if (change === "inactive-thread") {
      expect(field().value).toBe("B input")
      navigate(scope.agentID)
      await waitFor(() => expect(field().value).toBe("Original input"))
      expect(readLocalDraft(scope)?.meta?.connectorSend).toBeUndefined()
    }
  }
)

it.each(["before-retirement", "before-patch", "during-patch", "after-ack"])(
  "does not resurrect rejected identity from an actual draft GET: %s",
  async (timing) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let draft!: ReturnType<typeof useComposerDraft>
    const Harness = () => {
      draft = useComposerDraft({
        agentID: () => scope.agentID,
        kgID: () => null,
      })
      return null
    }
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    await tick()
    const intent = { actionId: "stale-get-rejected", payload: "same-payload" }
    draft.save("Unchanged input", {
      composerMode: "thread",
      connectorSend: intent,
      connectorRetry: intent,
    })
    await flushDraftWrites()
    const captured = { ...draft.scope()! }
    const path = `/api/v5/agents/${encodeURIComponent(scope.agentID)}/draft`
    let releaseRead!: () => void
    h.readGate = (url: string, schema: any, snapshot: any) =>
      url === path
        ? new Promise((resolve) => {
            releaseRead = () => resolve(schema.parse(snapshot))
          })
        : schema.parse(snapshot)
    let releaseWrite!: () => void
    h.writeGate = (url: string, schema: any, row: any, apply: () => void) =>
      new Promise((resolve) => {
        releaseWrite = () => {
          apply()
          resolve({ ok: schema.parse(row) })
        }
      })
    let read: Promise<unknown> | undefined
    if (timing === "before-retirement") {
      read = client.refetchQueries({ queryKey: draftKey(), exact: true })
      await waitFor(() => expect(releaseRead).toBeTypeOf("function"))
    }
    expect(draft.retireRejected(captured, intent.actionId)).toBe(true)
    if (timing === "before-patch") {
      read = client.refetchQueries({ queryKey: draftKey(), exact: true })
      await waitFor(() => expect(releaseRead).toBeTypeOf("function"))
    }
    const syncing = flushDraftWrites()
    await waitFor(() => expect(releaseWrite).toBeTypeOf("function"))
    if (timing === "during-patch") {
      read = client.refetchQueries({ queryKey: draftKey(), exact: true })
      await waitFor(() => expect(releaseRead).toBeTypeOf("function"))
    }
    releaseWrite()
    await syncing
    if (timing === "after-ack") {
      read = client.refetchQueries({ queryKey: draftKey(), exact: true })
      await waitFor(() => expect(releaseRead).toBeTypeOf("function"))
    }
    releaseRead()
    await read
    await tick()
    expect(draft.hydration()?.prompt).toBe("Unchanged input")
    expect(draft.hydration()?.meta?.connectorSend).toBeUndefined()
    expect(draft.hydration()?.meta?.connectorRetry).toBeUndefined()
    view.unmount()
    h.readGate = null
    h.writeGate = null
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    await tick()
    expect(draft.hydration()?.meta?.connectorRetry).toBeUndefined()
  }
)

it.each([
  "newer-save",
  "failed-newer-save",
  "same-uid-principal",
  "other-uid",
  "version",
  "mirror-ack-failure",
])(
  "keeps an old draft ACK from publishing after ownership changes: %s",
  async (change) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let draft!: ReturnType<typeof useComposerDraft>
    const Harness = () => {
      draft = useComposerDraft({
        agentID: () => scope.agentID,
        kgID: () => null,
      })
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    await tick()
    const intent = { actionId: "owned-ack-rejected", payload: "payload" }
    draft.save("Original", {
      composerMode: "thread",
      connectorSend: intent,
      connectorRetry: intent,
    })
    await flushDraftWrites()
    expect(draft.retireRejected({ ...draft.scope()! }, intent.actionId)).toBe(
      true
    )
    const writes: Array<() => void> = []
    h.writeGate = (_url: string, schema: any, row: any, apply: () => void) =>
      new Promise((resolve) => {
        writes.push(() => {
          apply()
          resolve({ ok: schema.parse(row) })
        })
      })
    const syncing = flushDraftWrites()
    await waitFor(() => expect(writes).toHaveLength(1))
    const newer = { actionId: "newer-owned-action", payload: "newer" }
    if (change === "failed-newer-save") h.storageFault = "all"
    if (change === "newer-save" || change === "failed-newer-save")
      draft.save("Newer", { composerMode: "thread", connectorSend: newer })
    if (change === "same-uid-principal") h.principal = { uid: principal.uid }
    if (change === "other-uid") h.principal = { uid: "other-user" }
    if (change === "version") h.accountVersion = 2
    if (change === "mirror-ack-failure") h.storageFault = "all"
    const cacheBefore = client.getQueryData(draftKey())
    writes[0]()
    await syncing
    await tick()
    expect(client.getQueryData(draftKey())).toEqual(cacheBefore)
    if (change === "newer-save" || change === "failed-newer-save") {
      expect(draft.hydration()?.prompt).toBe("Newer")
      expect(draft.hydration()?.meta?.connectorSend?.actionId).toBe(
        newer.actionId
      )
    }
    h.storageFault = "none"
    h.writeGate = null
    await flushDraftWrites()
  }
)

it("lets a superseding save ACK fence a draft GET captured before it landed", async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let draft!: ReturnType<typeof useComposerDraft>
  const Harness = () => {
    draft = useComposerDraft({ agentID: () => scope.agentID, kgID: () => null })
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  await tick()
  const intent = { actionId: "superseded-rejected", payload: "payload" }
  draft.save("Original", {
    composerMode: "thread",
    connectorSend: intent,
    connectorRetry: intent,
  })
  await flushDraftWrites()
  expect(draft.retireRejected({ ...draft.scope()! }, intent.actionId)).toBe(
    true
  )
  // A keystroke replaces the debounced retirement write, retaining its cleared metadata.
  draft.save("Newer", { composerMode: "thread" })
  let releaseRead!: () => void
  h.readGate = (_url: string, schema: any, row: any) =>
    new Promise((resolve) => {
      releaseRead = () => resolve(schema.parse(row))
    })
  const read = client.refetchQueries({ queryKey: draftKey(), exact: true })
  await waitFor(() => expect(releaseRead).toBeTypeOf("function"))
  await flushDraftWrites()
  releaseRead()
  await read
  await tick()
  expect(draft.hydration()).toMatchObject({
    prompt: "Newer",
    meta: { composerMode: "thread" },
  })
  expect(draft.hydration()?.meta?.connectorRetry).toBeUndefined()
  expect(client.getQueryData(draftKey())).toMatchObject({
    prompt: "Newer",
    metadata: { composerMode: "thread" },
  })
})

it.each(["same-uid-principal", "version", "other-uid"])(
  "keeps retired metadata durable when ownership changes before ACK and an old GET resolves: %s",
  async (change) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let draft!: ReturnType<typeof useComposerDraft>
    const Harness = () => {
      draft = useComposerDraft({
        agentID: () => scope.agentID,
        kgID: () => null,
      })
      return null
    }
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    await tick()
    const intent = { actionId: "renewal-rejected", payload: "payload" }
    draft.save("Same input", {
      composerMode: "thread",
      connectorSend: intent,
      connectorRetry: intent,
    })
    await flushDraftWrites()
    expect(draft.retireRejected({ ...draft.scope()! }, intent.actionId)).toBe(
      true
    )
    let releaseRead!: () => void
    h.readGate = (_url: string, schema: any, row: any) =>
      new Promise((resolve) => {
        releaseRead = () => resolve(schema.parse(row))
      })
    const read = client.refetchQueries({ queryKey: draftKey(), exact: true })
    await waitFor(() => expect(releaseRead).toBeTypeOf("function"))
    let releaseWrite!: () => void
    h.writeGate = (_url: string, schema: any, row: any, apply: () => void) =>
      new Promise((resolve) => {
        releaseWrite = () => {
          apply()
          resolve({ ok: schema.parse(row) })
        }
      })
    const syncing = flushDraftWrites()
    await waitFor(() => expect(releaseWrite).toBeTypeOf("function"))
    if (change === "same-uid-principal") h.principal = { uid: principal.uid }
    if (change === "version") h.accountVersion = 2
    if (change === "other-uid") h.principal = { uid: "other-user" }
    releaseWrite()
    await syncing
    releaseRead()
    await read
    await tick()
    expect(readLocalDraft(scope)?.dirty).toBe(true)
    expect(readLocalDraft(scope)?.meta?.connectorRetry).toBeUndefined()
    if (change === "same-uid-principal") {
      expect(draft.hydration()?.meta?.connectorRetry).toBeUndefined()
      view.unmount()
      h.readGate = null
      h.writeGate = null
      render(() => (
        <QueryClientProvider client={client}>
          <Harness />
        </QueryClientProvider>
      ))
      await tick()
      expect(draft.hydration()?.prompt).toBe("Same input")
      expect(draft.hydration()?.meta?.connectorSend).toBeUndefined()
      expect(draft.hydration()?.meta?.connectorRetry).toBeUndefined()
    }
  }
)

it("settles a captured inactive thread ACK without replacing the active draft", async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let draft!: ReturnType<typeof useComposerDraft>
  const [agent, changeAgent] = createSignal(scope.agentID)
  const Harness = () => {
    draft = useComposerDraft({ agentID: agent, kgID: () => null })
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  await tick()
  const intent = { actionId: "inactive-ack-rejected", payload: "payload" }
  draft.save("A input", { composerMode: "thread", connectorRetry: intent })
  await flushDraftWrites()
  expect(draft.retireRejected({ ...draft.scope()! }, intent.actionId)).toBe(
    true
  )
  let releaseWrite!: () => void
  h.writeGate = (_url: string, schema: any, row: any, apply: () => void) =>
    new Promise((resolve) => {
      releaseWrite = () => {
        apply()
        resolve({ ok: schema.parse(row) })
      }
    })
  const syncing = flushDraftWrites()
  await waitFor(() => expect(releaseWrite).toBeTypeOf("function"))
  changeAgent("external:groupme-room-B")
  await tick()
  draft.save("B input", { composerMode: "thread" })
  releaseWrite()
  await syncing
  await tick()
  expect(draft.hydration()?.prompt).toBe("B input")
  expect(client.getQueryData(draftKey())).toMatchObject({
    prompt: "A input",
    metadata: { composerMode: "thread" },
  })
  expect(readLocalDraft(scope)?.dirty).toBeUndefined()
  h.writeGate = null
  await flushDraftWrites()
  changeAgent(scope.agentID)
  await tick()
  expect(draft.hydration()?.prompt).toBe("A input")
  expect(draft.hydration()?.meta?.connectorRetry).toBeUndefined()
})

it("completes consecutive @mentions and clears emptied drafts without a hydration loop", async () => {
  const view = mount()
  await tick()
  const box = view.container.querySelector("textarea") as HTMLTextAreaElement

  const type = (value: string) => {
    box.value = value
    box.selectionStart = value.length
    box.selectionEnd = value.length
    fireEvent.input(box, { target: { value } })
    flush()
  }

  // First mention + immediate second mousedown before rAF: picker closes synchronously.
  type("@pa")
  const firstPicker = view.getByTestId("mention-picker")
  const firstOption = firstPicker.querySelector("button")!
  fireEvent.mouseDown(firstOption)
  flush()
  expect(box.value).toBe("Pat ")
  expect(view.queryByTestId("mention-picker")).toBeNull()

  // Second mention in the same draft used to trigger an infinite Solid flush
  // loop between the metadata-save effect and the draft-hydration effect.
  type("Pat @pa")
  const secondPicker = view.getByTestId("mention-picker")
  fireEvent.mouseDown(secondPicker.querySelector("button")!)
  flush()
  await tick()
  expect(box.value).toBe("Pat Pat ")
  expect(readLocalDraft(scope)?.meta?.mentions).toEqual([
    { userId: "55555555", label: "Pat" },
    { userId: "55555555", label: "Pat" },
  ])

  // Clearing the composer drops orphaned mentions so the draft discards cleanly,
  // and typing a fresh mention afterwards completes without looping.
  type("")
  await tick()
  expect(readLocalDraft(scope)?.prompt).toBe("")
  expect(readLocalDraft(scope)?.meta?.mentions).toBeUndefined()

  type("@pa")
  fireEvent.mouseDown(
    view.getByTestId("mention-picker").querySelector("button")!
  )
  flush()
  await tick()
  expect(box.value).toBe("Pat ")
  expect(readLocalDraft(scope)?.meta?.mentions).toEqual([
    { userId: "55555555", label: "Pat" },
  ])
})

it("keeps Telegram bot status separate from an AI label and sends only on submit", async () => {
  h.messages = [
    {
      ...ownMessage(),
      senderId: "123",
      senderName: "Helper",
      isFromSelf: false,
      text: "Online",
    },
  ]
  const view = mount(undefined, true)
  await tick()
  expect(view.getByText("Telegram bot")).toBeInTheDocument()
  expect(view.getByText(/Sending as Work/)).toBeInTheDocument()
  fireEvent.click(view.getByRole("button", { name: "Label as AI agent" }))
  await view.findByRole("button", { name: "Remove AI agent label" })
  expect(
    view.getByText("Helper · AI agent", { selector: "span", exact: true })
  ).toBeInTheDocument()
  expect(h.sends).toHaveLength(0)
  type("Status only")
  submit()
  await waitFor(() => expect(h.sends).toHaveLength(1))
  expect(h.sends[0]).toMatchObject({
    sessionID: scope.agentID,
    text: "Status only",
  })
})

it("drops the Telegram AI label when a background refresh changes the login", async () => {
  const [revision, setRevision] = createSignal(1)
  h.loginRevision = revision
  const view = mount(undefined, true)
  await tick()
  fireEvent.click(view.getByRole("button", { name: "Label as AI agent" }))
  await view.findByRole("button", { name: "Remove AI agent label" })
  expect(
    view.getByRole("button", { name: "Remove AI agent label" })
  ).toBeVisible()
  setRevision(2)
  flush()
  expect(view.getByRole("button", { name: "Label as AI agent" })).toBeVisible()
  expect(h.sends).toHaveLength(0)
})

it("reads a saved label in a fresh client and keeps it after a failed removal", async () => {
  const first = mount(undefined, true)
  await tick()
  fireEvent.click(first.getByRole("button", { name: "Label as AI agent" }))
  await first.findByRole("button", { name: "Remove AI agent label" })
  expect(h.labels[0]).toMatch(/^[a-f0-9]{64}$/)
  first.unmount()
  client.clear()
  localStorage.clear()
  const second = mount(undefined, true)
  await tick()
  h.rejectLabel = true
  fireEvent.click(second.getByRole("button", { name: "Remove AI agent label" }))
  await tick()
  expect(h.labels).toHaveLength(1)
  h.rejectLabel = false
  fireEvent.click(second.getByRole("button", { name: "Remove AI agent label" }))
  await second.findByRole("button", { name: "Label as AI agent" })
  expect(h.labels).toEqual([])
  expect(h.sends).toHaveLength(0)
})

it("waits for consent and server confirmation before clearing a browser-only label", async () => {
  const key =
    "ditto:telegram-ai:" +
    JSON.stringify([
      principal.uid,
      "",
      "personal",
      "binding-1",
      "123",
      scope.agentID,
    ])
  localStorage.setItem(key, "1")
  const view = mount(undefined, true)
  await tick()
  const save = view.getByRole("button", {
    name: "Save AI agent label to account",
  })
  expect(h.labels).toEqual([])
  h.rejectLabel = true
  fireEvent.click(save)
  await tick()
  expect(localStorage.getItem(key)).toBe("1")
  h.rejectLabel = false
  fireEvent.click(save)
  await view.findByRole("button", { name: "Remove AI agent label" })
  expect(localStorage.getItem(key)).toBeNull()
  expect(h.labels).toHaveLength(1)
})

it("allows a first label on an older profile and retains another contact during save", async () => {
  const view = mount(undefined, true)
  const queryKey = ["user", principal.uid]
  client.setQueryData(queryKey, { preferences: {} })
  await tick()
  fireEvent.click(view.getByRole("button", { name: "Label as AI agent" }))
  const other = "f".repeat(64)
  client.setQueryData(queryKey, {
    preferences: { telegramAgentLabels: [other] },
  })
  await view.findByRole("button", { name: "Remove AI agent label" })
  expect(client.getQueryData(queryKey)).toMatchObject({
    preferences: { telegramAgentLabels: [other, ...h.labels] },
  })
})
