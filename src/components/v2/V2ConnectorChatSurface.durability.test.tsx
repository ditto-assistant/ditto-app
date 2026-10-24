import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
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
          atDispatch: readLocalDraft(scope),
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
function mount() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Surface
        session={
          {
            id: scope.agentID,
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
