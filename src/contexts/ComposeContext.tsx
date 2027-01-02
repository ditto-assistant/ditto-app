import { type QueryClient, useQueryClient } from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  flush,
  Setter,
  untrack,
  useContext,
} from "solid-js"
import { createStore } from "solid-js"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD } from "@/api/features"
import { getStreamStatus } from "@/api/LLM"
import { useOptionalChatSocket } from "@/contexts/ChatSocketContext"
import { useCachedFeature } from "@/hooks/useFeatures"
import { useOptionalConversationHistory } from "@/hooks/useConversationHistory"
import { usePromptStorage } from "@/hooks/usePromptStorage"
import {
  isNewThreadDraftAgentID,
  newThreadDraftAgentID,
  pendingAgentThreadResetSeq,
} from "@/hooks/usePendingAgentThread"
import { useAuth } from "@/hooks/useAuth"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  getResolvedOptimisticSession,
  OPTIMISTIC_AGENT_ID_PREFIX,
} from "@/lib/optimisticAgentCreation"
import { activeTemporaryChatID } from "@/lib/temporaryChats"
import { isArtifactAssistantStreamActive } from "@/lib/artifactAssistantStream"
import { activeCodeThreadId, codeThreadJobId } from "@/lib/codeThreads"
import { probeCodeThreadActivity } from "@/lib/codeThreadActivity"
import {
  chatQueueKey,
  type ChatQueueState,
  eventGraphID,
  isTerminalQueueMessage,
  MAIN_SESSION_ID,
  promptStatusComposerIntent,
  promptStatusThreadWaiting,
  queueRowsMatch,
  streamSessionIDForEvent,
} from "@/lib/chatSocketBridge"
import {
  consumeAppendComposerPrefill,
  consumeComposerPrefill,
  discardBlockedComposerPrefill,
} from "@/lib/pendingComposerPrefill"
import {
  type MessageReplyDraft,
  replyDraftFromDraftMeta,
  replyDraftToDraftMeta,
  unavailableReplyDraft,
} from "@/lib/messageReply"
import { isMessagePendingDelete } from "@/lib/pendingMessageDeletes"
import { cancelPendingModalFocusRestore } from "@/lib/modal-accessibility"
import type { JSX } from "@solidjs/web"

type CallbackDisposer = () => void

export type ComposeSubmitStatus =
  | "started"
  | "queued"
  | "completed"
  | "blocked"
  | "failed"
  | "cancelled"
  | "unavailable"

export interface ComposeSubmitReceipt {
  status: ComposeSubmitStatus
  reason?: string
  turnID?: string
}

type SubmitCallback = () => ComposeSubmitReceipt | Promise<ComposeSubmitReceipt>

export interface FocusMainInputOptions {
  allowStealFromEditable?: boolean
}

type ReturnFocusCallback = (options?: FocusMainInputOptions) => void

export interface MessageEditDraft {
  pairID: string
  originalText: string
  agentID: string
  kgID?: string
}

interface ComposerSnapshot {
  message: string
  images: Array<string | File>
  documents: File[]
  audios: File[]
  replyingTo: MessageReplyDraft | null
}
type AttachmentDraft = Pick<ComposerSnapshot, "images" | "documents" | "audios">
/** What a sent edit carried. */
type SentEdit = AttachmentDraft & Pick<ComposerSnapshot, "message">
/** An unsent edit kept with its chat while another chat is open. */
interface HeldMessageEdit extends AttachmentDraft {
  edit: MessageEditDraft
  message: string
  /** The ordinary draft behind the edit. Its files are in attachmentDrafts. */
  before: Pick<ComposerSnapshot, "message" | "replyingTo">
}
interface AttachmentScope {
  key: string
  temporary: boolean
  agentID: string
  graphAlias: string
  graphReady: boolean
}
interface DocumentValidation {
  token: number
  account: string | null
  scope: AttachmentScope
  edit: MessageEditDraft | null
  epoch: number
}

interface ComposeContextType {
  message: Accessor<string>
  /** Account whose draft state has been applied by this provider. */
  appliedAccountScope: Accessor<string | null>
  setMessage: (message: string) => void
  appendToMessage: (textToAppend: string) => void
  // Pending attachments live here (not in SendMessage) so they survive a
  // composer remount — e.g. when LayoutSelector swaps Mobile/Desktop layouts on a
  // viewport change. Local signals would reset and "throw out the image"; the
  // message text already persisted here, the attachments now do too.
  images: Accessor<Array<string | File>>
  setImages: Setter<Array<string | File>>
  documents: Accessor<File[]>
  setDocuments: Setter<File[]>
  audios: Accessor<File[]>
  setAudios: Setter<File[]>
  /** Keep asynchronously validated files with the draft that selected them. */
  captureDocumentAttachmentTarget: () => (files: readonly File[]) => void
  isValidatingDocuments: Accessor<boolean>
  beginDocumentValidation: () => () => void
  editingMessage: Accessor<MessageEditDraft | null>
  beginMessageEdit: (
    pairID: string,
    originalText: string,
    kgID?: string
  ) => void
  cancelMessageEdit: () => void
  /**
   * Ends an edit whose original message is gone, wherever the person is now.
   * Returns a function that puts the draft set aside for the edit back in the
   * box, or null when there is none. Call it once the sent text is cleared.
   * Whatever was added since `sent` stays, without a second copy of `sent`.
   */
  finishMessageEdit: (
    edit: MessageEditDraft,
    sent: SentEdit
  ) => (() => void) | null
  /** Whether this edit is still open in its chat, holding exactly this text. */
  keepsMessageEdit: (edit: MessageEditDraft, text: string) => boolean
  replyingTo: Accessor<MessageReplyDraft | null>
  setReplyingTo: (target: MessageReplyDraft | null) => void
  beginMessageReply: (target: MessageReplyDraft) => void
  clearMessageReply: () => void
  handleSubmit: () => Promise<ComposeSubmitReceipt>
  /**
   * Back-compat single "is the active composer waiting" flag. Left as a global
   * boolean so existing consumers (SendMessage, ChatFeed, ComposeModal) keep
   * their exact behavior. Prefer the per-thread accessors below for anything
   * background-stream aware.
   */
  isWaitingForResponse: Accessor<boolean>
  setIsWaitingForResponse: (isWaiting: boolean) => void
  /**
   * The prompt a Home send has taken from the composer but not yet written
   * into a chat (placement and chat creation are still resolving). Home draws
   * it at once so pressing Enter never shows an empty feed.
   */
  departingPrompt: Accessor<string | null>
  setDepartingPrompt: (prompt: string | null) => void
  /**
   * Per-thread ("agent") waiting state, keyed by graph AND thread id. Thread
   * ids repeat across graphs (every Ditto has a "main" thread), so a key of the
   * thread id alone let one Ditto's stream light up another Ditto's Streaming
   * pill and Stop button (ditto-app#2243). `graphID` is the thread's kg_id
   * ("" = the user's main memory) and defaults to the ACTIVE graph, matching
   * useConversationHistory's streaming store. All readers are reactive.
   */
  /** `agentId` is the thread's chat agent when the server named it. */
  setThreadWaiting: (
    id: string,
    waiting: boolean,
    agentId?: string,
    graphID?: string
  ) => void
  isThreadWaiting: (id: string, graphID?: string) => boolean
  /** The chat agent a waiting thread belongs to, when the server named it. */
  threadAgentId: (id: string, graphID?: string) => string | undefined
  /** True when any thread of the graph (default: the active one) waits. */
  isAnyThreadWaiting: (graphID?: string) => boolean
  /** True when a thread of ANY graph waits (for graph-blind legacy state). */
  isAnyThreadWaitingInAnyGraph: () => boolean
  /** Every thread id of the graph (default: the active one) waiting on a reply. */
  waitingThreadIds: (graphID?: string) => string[]
  /**
   * Registers an active composer socket listener (SendMessage). While a
   * composer owns socket waiting updates, ComposeProvider defers to it; when
   * the composer unmounts (for example while Settings > Apps is open),
   * ComposeProvider keeps waitingByAgentId and isWaitingForResponse updated.
   */
  registerComposerSocketHandler?: () => CallbackDisposer
  registerSubmitCallback: (callback: SubmitCallback) => CallbackDisposer
  registerBeforeSubmitCallback: (
    callback: (() => string | null | undefined) | null
  ) => CallbackDisposer
  beforeSubmit: () => string | null | undefined
  isOpen: Accessor<boolean>
  setIsOpen: (isOpen: boolean) => void
  openComposeModal: () => void
  closeComposeModal: () => void
  registerReturnFocusCallback: (
    callback: ReturnFocusCallback
  ) => CallbackDisposer
  focusMainInput: (options?: FocusMainInputOptions) => void
}

// draftStorageKey JSON-encodes the agent id, so it appears quoted in the key.
const OPTIMISTIC_AGENT_KEY = new RegExp(
  `"(${OPTIMISTIC_AGENT_ID_PREFIX}[^"]+)"`
)

const ComposeContext = createContext<ComposeContextType | null>(null)

/** Mirrors useConversationHistory's sentinel for a graph still resolving. */
const UNRESOLVED_GRAPH_SCOPE = "__unresolved_graph_scope__"

function useOptionalQueryClient(): QueryClient | null {
  try {
    return useQueryClient()
  } catch {
    return null
  }
}

export function ComposeProvider(props: { children: JSX.Element }) {
  // Don't destructure promptData - access via object to maintain getter reactivity
  const promptStorage = usePromptStorage()
  const finishedStreamDraftGuardEnabled = useCachedFeature(
    FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD
  )
  const { user, accountScopedStateVersion } = useAuth()
  const chatSocket = useOptionalChatSocket()
  const conversation = useOptionalConversationHistory()
  const queryClient = useOptionalQueryClient()
  const [isOpen, setIsOpen] = createSignal(false)
  const [isWaitingForResponse, setIsWaitingForResponse] = createSignal(false)
  const [departingPrompt, setDepartingPrompt] = createSignal<string | null>(
    null
  )
  // Per-thread waiting map — see ComposeContextType.setThreadWaiting.
  const [waitingByAgentId, setWaitingByAgentId] = createStore<
    Record<string, boolean>
  >({})
  const [agentByThread, setAgentByThread] = createStore<Record<string, string>>(
    {}
  )
  const activeGraph = useActiveGraphState()
  // Same key shape and unresolved sentinel as useConversationHistory's
  // streaming store, so a thread's waiting flag and its live stream agree on
  // which graph they belong to.
  const activeGraphID = () => {
    const state = activeGraph()
    return state.ready ? state.kgID : UNRESOLVED_GRAPH_SCOPE
  }
  const threadKey = (id: string, graphID = activeGraphID()) =>
    `${graphID}\x00${id}`
  const setThreadWaiting = (
    id: string,
    waiting: boolean,
    agentId?: string,
    graphID?: string
  ) => {
    const key = threadKey(id, graphID)
    // A flag set before the graph resolves could never be cleared under its
    // resolved key; only an explicit graph may mark a thread busy then.
    if (waiting && graphID === undefined && !activeGraph().ready) return
    setWaitingByAgentId((state) => {
      state[key] = waiting
    })
    if (agentId && agentByThread[key] !== agentId)
      setAgentByThread((state) => {
        state[key] = agentId
      })
  }
  const threadAgentId = (id: string, graphID?: string) =>
    agentByThread[threadKey(id, graphID)]
  const isThreadWaiting = (id: string, graphID?: string) =>
    waitingByAgentId[threadKey(id, graphID)] === true
  const waitingThreadIds = (graphID = activeGraphID()) => {
    const prefix = `${graphID}\x00`
    return Object.keys(waitingByAgentId)
      .filter((key) => key.startsWith(prefix) && waitingByAgentId[key] === true)
      .map((key) => key.slice(prefix.length))
  }
  const isAnyThreadWaiting = (graphID?: string) =>
    waitingThreadIds(graphID).length > 0
  const isAnyThreadWaitingInAnyGraph = () =>
    Object.values(waitingByAgentId).some((waiting) => waiting === true)
  // Use local state for better typing performance
  const [localMessage, setLocalMessage] = createSignal("")
  const [appliedAccountScope, setAppliedAccountScope] = createSignal<
    string | null
  >(null)
  // Track if user has typed - prevents draft API response from overwriting user input
  const [userHasTyped, setUserHasTyped] = createSignal(false)
  const [clearedDraftPrompt, setClearedDraftPrompt] = createSignal<
    string | null
  >(null)
  // Pending attachments — hoisted from SendMessage so they survive a composer
  // remount (see ComposeContextType.images).
  const [images, setImages] = createSignal<Array<string | File>>([])
  const [documents, setDocuments] = createSignal<File[]>([])
  const [audios, setAudios] = createSignal<File[]>([])
  const [editingMessage, setEditingMessage] =
    createSignal<MessageEditDraft | null>(null)
  const [replyTarget, setReplyingToSignal] =
    createSignal<MessageReplyDraft | null>(null)
  // A message deleted here can no longer be replied to. Checked on every read,
  // so it also covers targets that were out of sight when the message went:
  // another chat's draft, or the draft waiting behind an edit.
  const replyingTo = createMemo(() => {
    const target = replyTarget()
    return target &&
      target.available !== false &&
      isMessagePendingDelete(target.pairID)
      ? unavailableReplyDraft(target)
      : target
  })
  let composerBeforeEdit: ComposerSnapshot | null = null
  // Files stay in memory, scoped like text. Never persist their bytes/URLs or
  // carry them across account lifecycles. Temporary drafts are discarded on
  // departure, while saved chat drafts survive navigation and layout remounts.
  const attachmentDrafts = new Map<string, AttachmentDraft>()
  // Unsent edits of chats that are not open, under the same keys and rules.
  const heldEdits = new Map<string, HeldMessageEdit>()
  // Files still being checked when their edit was sent join the next draft.
  const sentEdits = new WeakSet<MessageEditDraft>()
  let previousAttachmentScope: AttachmentScope | null = null
  let attachmentScopeEpoch = 0
  let nextValidationToken = 0
  const [documentValidations, setDocumentValidations] = createSignal<
    DocumentValidation[]
  >([])
  const [appliedAttachmentScope, setAppliedAttachmentScope] = createSignal("")
  const readAttachments = (): AttachmentDraft => ({
    images: images(),
    documents: documents(),
    audios: audios(),
  })
  const applyAttachments = (draft?: AttachmentDraft) => {
    setImages(draft?.images ?? [])
    setDocuments(draft?.documents ?? [])
    setAudios(draft?.audios ?? [])
  }
  const rememberAttachments = (key: string, draft: AttachmentDraft) => {
    if (draft.images.length || draft.documents.length || draft.audios.length)
      attachmentDrafts.set(key, draft)
    else attachmentDrafts.delete(key)
  }
  const attachmentScope = (): AttachmentScope => {
    const temporary = mainSurface() === "temporary"
    const { alias, ready } = activeGraph()
    const agentID = promptStorage.agentId()
    return {
      temporary,
      agentID,
      graphAlias: alias,
      graphReady: ready,
      key: temporary
        ? `temporary\u0000${activeTemporaryChatID() ?? ""}`
        : ready
          ? `saved\u0000${promptStorage.scopeKey()}`
          : `unresolved\u0000${alias}\u0000${agentID}`,
    }
  }
  const moveAttachmentDraft = (from: string, to: string) => {
    const moved = attachmentDrafts.get(from)
    if (!moved || from === to) return
    attachmentDrafts.delete(from)
    const existing = attachmentDrafts.get(to)
    rememberAttachments(to, {
      images: [...(existing?.images ?? []), ...moved.images],
      documents: [...(existing?.documents ?? []), ...moved.documents],
      audios: [...(existing?.audios ?? []), ...moved.audios],
    })
  }
  // The same chat can change its key without the person going anywhere: a new
  // agent gets its real id, or the Space it is in finishes loading. Files
  // follow the chat, as its text does (migrateOptimisticComposerDraft).
  const createdAgentKey = (key: string): string => {
    const pendingID = key.match(OPTIMISTIC_AGENT_KEY)?.[1]
    const created = pendingID && getResolvedOptimisticSession(pendingID)
    return created
      ? key.replace(JSON.stringify(pendingID), JSON.stringify(created.id))
      : key
  }
  const currentAttachmentKey = (
    scope: AttachmentScope,
    current = attachmentScope()
  ): string =>
    !scope.temporary &&
    !scope.graphReady &&
    !current.temporary &&
    current.graphReady &&
    scope.graphAlias === current.graphAlias &&
    scope.agentID === current.agentID
      ? current.key
      : createdAgentKey(scope.key)
  const followRenamedAttachmentScopes = (
    previous: AttachmentScope | null,
    current: AttachmentScope
  ) => {
    for (const key of [...attachmentDrafts.keys()])
      moveAttachmentDraft(key, createdAgentKey(key))
    if (!previous) return
    const renamed = currentAttachmentKey(previous, current)
    moveAttachmentDraft(previous.key, renamed)
    const held = heldEdits.get(previous.key)
    if (held && renamed !== previous.key) {
      heldEdits.delete(previous.key)
      heldEdits.set(renamed, held)
    }
  }

  // Scope transitions AND draft hydration live in ONE effect, deliberately.
  //
  // They were two, and the order in which Solid happened to run them decided
  // whether an account switch showed the new account's draft or a blank
  // composer: the reset effect's `setLocalMessage("")` could land after the
  // hydration effect had already applied the new draft, silently discarding
  // it. Nothing about effect ordering is part of Solid's contract, so the two
  // are sequenced explicitly here instead.
  //
  // Drafts are per-thread and per-graph (see usePromptStorage). When either
  // changes we clear the composer and the typed guard, then repopulate from
  // the new scope's own draft — each thread keeps its own in-progress text.
  let previousDraftScope: string | null = null
  let previousAccountScope: string | null = null
  let previousNewThreadResetSeq: number | null = null
  // Identity of the draft last applied, so each resolved value is applied at
  // most once and reading the composer's own text cannot feed back into a loop.
  let lastAppliedHydration: string | null = null
  createEffect(
    () => ({
      draftScope: promptStorage.scopeKey(),
      accountScope: `${accountScopedStateVersion()}:${user()?.uid ?? ""}`,
      resetSeq: pendingAgentThreadResetSeq(),
      isExplicitNewThread: newThreadDraftAgentID() !== null,
      // Track late server drafts without subscribing to the composer's own text.
      resolved: promptStorage.hydration(),
      attachments: attachmentScope(),
    }),
    ({
      draftScope,
      accountScope,
      resetSeq,
      isExplicitNewThread,
      resolved,
      attachments,
    }) => {
      const accountChanged =
        previousAccountScope !== null && previousAccountScope !== accountScope
      const scopeChanged =
        previousDraftScope !== null && previousDraftScope !== draftScope
      const newThreadRestarted =
        previousNewThreadResetSeq !== null &&
        previousNewThreadResetSeq !== resetSeq &&
        isExplicitNewThread
      previousNewThreadResetSeq = resetSeq
      if (accountChanged) {
        attachmentDrafts.clear()
        heldEdits.clear()
      }
      let returningEdit: HeldMessageEdit | undefined
      if (
        accountChanged ||
        (previousAttachmentScope &&
          previousAttachmentScope.key !== attachments.key)
      ) {
        attachmentScopeEpoch += 1
        if (
          !accountChanged &&
          previousAttachmentScope &&
          !previousAttachmentScope.temporary
        ) {
          const edit = editingMessage()
          if (edit && composerBeforeEdit)
            heldEdits.set(previousAttachmentScope.key, {
              edit,
              message: localMessage(),
              ...readAttachments(),
              before: composerBeforeEdit,
            })
          rememberAttachments(
            previousAttachmentScope.key,
            composerBeforeEdit ?? readAttachments()
          )
        }
        followRenamedAttachmentScopes(previousAttachmentScope, attachments)
        if (!attachments.temporary) {
          returningEdit = heldEdits.get(attachments.key)
          heldEdits.delete(attachments.key)
        }
        applyAttachments(
          attachments.temporary
            ? undefined
            : (returningEdit ?? attachmentDrafts.get(attachments.key))
        )
        if (composerBeforeEdit && !scopeChanged && !accountChanged) {
          setLocalMessage(composerBeforeEdit.message)
          setReplyingToSignal(composerBeforeEdit.replyingTo)
          setEditingMessage(null)
          composerBeforeEdit = null
        }
      }
      previousAttachmentScope = attachments
      setAppliedAttachmentScope(attachments.key)
      if (accountChanged) {
        setDocumentValidations([])
        setEditingMessage(null)
        setReplyingToSignal(null)
        composerBeforeEdit = null
        setLocalMessage("")
        setUserHasTyped(false)
        setClearedDraftPrompt(null)
        setImages([])
        setDocuments([])
        setAudios([])
        setIsWaitingForResponse(false)
        for (const id of Object.keys(waitingByAgentId)) {
          setWaitingByAgentId((state) => {
            state[id] = false
          })
        }
        // The next account's threads can reuse ids ("main"); never attribute
        // them to this account's agents.
        setAgentByThread((state) => {
          for (const id of Object.keys(state)) delete state[id]
        })
        setIsOpen(false)
        pendingReturnFocus = null
        lastAppliedHydration = null
      }
      if (newThreadRestarted && !accountChanged) {
        // Clicking New Thread again while already composing a New Thread for
        // the same agent starts a fresh blank thread instead of carrying the
        // unsent draft forward (DITTO-2586).
        setEditingMessage(null)
        setReplyingToSignal(null)
        composerBeforeEdit = null
        setLocalMessage("")
        setUserHasTyped(false)
        setClearedDraftPrompt(null)
        setImages([])
        setDocuments([])
        setAudios([])
        lastAppliedHydration = null
        previousDraftScope = draftScope
        previousAccountScope = accountScope
        setAppliedAccountScope(accountScope)
        untrack(() => promptStorage.discardPrompt())
        return
      }
      if (scopeChanged) {
        // An edit belongs to the thread where it started. Do not carry the edit
        // text or its cancel snapshot into another thread. Both were kept for
        // the departing chat above, and come back with it below.
        setEditingMessage(null)
        setReplyingToSignal(null)
        composerBeforeEdit = null
        setLocalMessage("")
        setUserHasTyped(false)
        setClearedDraftPrompt(null)
        // Re-apply for the scope we just switched to even if its resolved draft
        // is byte-identical to the one last applied for the previous scope.
        lastAppliedHydration = null
      }
      if (returningEdit) {
        const files = attachmentDrafts.get(attachments.key)
        composerBeforeEdit = {
          // The text only leaves the box when the draft scope changes.
          ...(scopeChanged
            ? returningEdit.before
            : { message: localMessage(), replyingTo: replyingTo() }),
          images: files?.images ?? [],
          documents: files?.documents ?? [],
          audios: files?.audios ?? [],
        }
        setEditingMessage(returningEdit.edit)
        setReplyingToSignal(null)
        setLocalMessage(returningEdit.message)
        setUserHasTyped(true)
      }
      previousDraftScope = draftScope
      previousAccountScope = accountScope
      setAppliedAccountScope(accountScope)

      // Populate the composer with this scope's saved draft.
      //
      // The resolved draft is available SYNCHRONOUSLY when this device has a
      // local mirror, so a reload restores the text on the first frame instead
      // of after a round trip — and restores it at all when the network never
      // answers. A late server copy NEVER wins over text typed in this session:
      // `userHasTyped` is the guard that makes async hydration unable to clobber
      // an in-progress edit.
      if (!resolved) return
      const restoredReply = replyDraftFromDraftMeta(resolved.meta)
      const replyIdentity = restoredReply
        ? `${restoredReply.pairID}\u0001${restoredReply.role}\u0001${String(restoredReply.available ?? "")}\u0001${restoredReply.preview}\u0001${restoredReply.author ?? ""}\u0001${restoredReply.authorUID ?? ""}`
        : ""
      const identity = `${draftScope}\u0000${resolved.updatedAt}\u0000${resolved.prompt}\u0000${replyIdentity}`
      if (identity === lastAppliedHydration) return
      const initialHydration = lastAppliedHydration === null
      lastAppliedHydration = identity
      untrack(() => {
        const message = accountChanged || scopeChanged ? "" : localMessage()
        const clearedPrompt =
          !accountChanged && !scopeChanged ? clearedDraftPrompt() : null
        const suppressedClearedDraft =
          finishedStreamDraftGuardEnabled() &&
          clearedPrompt !== null &&
          resolved.prompt === clearedPrompt
        const typed =
          !accountChanged &&
          !scopeChanged &&
          (userHasTyped() || suppressedClearedDraft)
        const editing =
          !accountChanged &&
          (returningEdit?.edit ?? (!scopeChanged && editingMessage()))
        if (
          initialHydration &&
          (resolved.prompt || restoredReply || message || typed || editing)
        ) {
          discardBlockedComposerPrefill(
            user()?.uid ?? "",
            promptStorage.agentId()
          )
        }
        // A forwarded message is taken on this visit or not at all: text the
        // person is typing or editing wins, and an unused forward must never
        // surface later as a starter in some other draft.
        const forwarded = initialHydration
          ? consumeAppendComposerPrefill(
              user()?.uid ?? "",
              promptStorage.agentId()
            )
          : ""
        if (forwarded && editing && composerBeforeEdit) {
          // The edit keeps the box; the forward waits in the draft behind it.
          const behind = composerBeforeEdit.message
          composerBeforeEdit.message = behind
            ? `${behind.trimEnd()}\n\n${forwarded}`
            : forwarded
          persistDraft(
            composerBeforeEdit.message,
            composerBeforeEdit.replyingTo
          )
        }
        if (typed || editing) {
          // If the user started typing or picked a reply before the server
          // draft GET finished hydrating the same target, apply the server's
          // resolved preview/availability without touching the composer text.
          if (!editing && restoredReply) {
            const currentReply = replyingTo()
            if (
              currentReply &&
              currentReply.pairID === restoredReply.pairID &&
              currentReply.role === restoredReply.role &&
              (restoredReply.preview || restoredReply.available !== undefined)
            ) {
              setReplyingToSignal(
                restoredReply.available === false
                  ? restoredReply
                  : {
                      ...restoredReply,
                      author: restoredReply.author ?? currentReply.author,
                      authorUID:
                        restoredReply.authorUID ?? currentReply.authorUID,
                    }
              )
            }
          }
          return
        }
        setReplyingToSignal(restoredReply)
        const replyMeta = restoredReply
          ? { replyTo: replyDraftToDraftMeta(restoredReply) }
          : undefined
        // It joins a draft already waiting here rather than being held back.
        if (forwarded) {
          const existing = resolved.prompt || message
          const next = existing
            ? `${existing.trimEnd()}\n\n${forwarded}`
            : forwarded
          setLocalMessage(next)
          if (replyMeta) {
            promptStorage.savePrompt(next, replyMeta)
          } else {
            promptStorage.savePrompt(next)
          }
          return
        }
        const starter =
          initialHydration && !resolved.prompt && !restoredReply && !message
            ? consumeComposerPrefill(user()?.uid ?? "", promptStorage.agentId())
            : null
        if (!resolved.prompt && !restoredReply && !message && starter) {
          setLocalMessage(starter)
          promptStorage.savePrompt(starter)
          return
        }
        if (message === resolved.prompt) return
        if (resolved.prompt !== "" && resolved.prompt !== clearedPrompt)
          setClearedDraftPrompt(null)
        setLocalMessage(resolved.prompt)
      })
    }
  )

  const captureDocumentAttachmentTarget = () => {
    flush()
    const scope = attachmentScope()
    const account = previousAccountScope
    const epoch = attachmentScopeEpoch
    const selectedForEdit = editingMessage()
    return (files: readonly File[]) => {
      flush()
      const edit =
        selectedForEdit && sentEdits.has(selectedForEdit)
          ? null
          : selectedForEdit
      if (files.length === 0 || account !== previousAccountScope) return
      const key = currentAttachmentKey(scope)
      const active = previousAttachmentScope?.key === key
      // Temporary departures end the file intent, even if that chat reopens.
      if (scope.temporary && (!active || epoch !== attachmentScopeEpoch)) return
      if (edit && (!active || editingMessage() !== edit)) {
        for (const held of heldEdits.values())
          if (held.edit === edit) held.documents = [...held.documents, ...files]
        return
      }
      // Selecting a file before beginning an edit belongs to the ordinary
      // draft behind it, not to the message now being edited.
      if (active && !edit && composerBeforeEdit) {
        composerBeforeEdit.documents = [
          ...composerBeforeEdit.documents,
          ...files,
        ]
        return
      }
      const current = active ? readAttachments() : attachmentDrafts.get(key)
      const next: AttachmentDraft = {
        images: current?.images ?? [],
        documents: [...(current?.documents ?? []), ...files],
        audios: current?.audios ?? [],
      }
      if (active) applyAttachments(next)
      else rememberAttachments(key, next)
    }
  }

  const beginDocumentValidation = () => {
    flush()
    const scope = attachmentScope()
    const validation: DocumentValidation = {
      token: ++nextValidationToken,
      account: previousAccountScope,
      scope,
      edit: editingMessage(),
      epoch: attachmentScopeEpoch,
    }
    setDocumentValidations((current) => [...current, validation])
    let finished = false
    return () => {
      if (finished) return
      finished = true
      setDocumentValidations((current) =>
        current.filter((item) => item.token !== validation.token)
      )
    }
  }
  const isValidatingDocuments = () => {
    appliedAttachmentScope()
    const { key } = attachmentScope()
    const account = `${accountScopedStateVersion()}:${user()?.uid ?? ""}`
    const edit = editingMessage()
    return documentValidations().some(
      (item) =>
        item.account === account &&
        currentAttachmentKey(item.scope) === key &&
        item.edit === edit &&
        (!item.scope.temporary || item.epoch === attachmentScopeEpoch)
    )
  }

  // Custom setter that updates local state immediately and persists the draft.
  // Debouncing + per-agent keying live in usePromptStorage.savePrompt, which
  // captures the active agent id synchronously — so we must NOT debounce here
  // (a delayed save would read the agent id after a mid-typing switch).
  const setMessage = (msg: string) => {
    flush()
    // Mark that user has typed - prevents draft from overwriting. Also record
    // the exact prompt cleared from a non-empty hydrated draft (for example on
    // send) before checking the feature flag, so late flag resolution still
    // suppresses stale rehydration of that cleared draft without blocking a
    // distinct new draft later in the same scope.
    if (msg !== "") {
      if (!userHasTyped()) setUserHasTyped(true)
      if (clearedDraftPrompt() !== null) setClearedDraftPrompt(null)
    } else {
      const previous = localMessage()
      if (previous !== "") setClearedDraftPrompt(previous)
    }
    setLocalMessage(msg)
    // Edit text is transactional UI state, not the thread's ordinary draft.
    // Keeping it out of draft storage lets Cancel, or sending the edit, restore
    // the previous draft. heldEdits keeps it while another chat is open.
    if (!editingMessage()) {
      persistDraft(msg)
    }
  }

  /**
   * Writes the composer's text to the canonical draft store.
   *
   * An emptied composer DISCARDS rather than saving "": that cancels any
   * keystroke still waiting on the debounce (which would otherwise re-create
   * the row moments after a send cleared it) and removes the local mirror, so
   * a reload does not restore text the user already sent.
   */
  const persistDraft = (
    msg: string,
    replyTarget: MessageReplyDraft | null = replyingTo()
  ) => {
    if (msg === "" && !replyTarget) {
      promptStorage.discardPrompt()
      return
    }
    if (replyTarget) {
      promptStorage.savePrompt(msg, {
        replyTo: replyDraftToDraftMeta(replyTarget),
      })
    } else {
      promptStorage.savePrompt(msg)
    }
  }

  const setReplyingTo = (target: MessageReplyDraft | null) => {
    flush()
    let normalizedTarget: MessageReplyDraft | null = null
    if (target) {
      const pairID = target.pairID.trim()
      if (!pairID) return
      normalizedTarget = { ...target, pairID }
    }
    if (!userHasTyped()) {
      setUserHasTyped(true)
    }
    setReplyingToSignal(normalizedTarget)
    if (!editingMessage()) {
      persistDraft(localMessage(), normalizedTarget)
    }
  }

  const beginMessageReply = (target: MessageReplyDraft) => {
    flush()
    const pairID = target.pairID.trim()
    if (!pairID) return
    if (editingMessage()) {
      cancelMessageEdit()
    }
    setUserHasTyped(true)
    const normalizedTarget = { ...target, pairID }
    setReplyingToSignal(normalizedTarget)
    persistDraft(localMessage(), normalizedTarget)
  }

  const clearMessageReply = () => {
    flush()
    if (!replyingTo()) return
    setUserHasTyped(true)
    setReplyingToSignal(null)
    if (!editingMessage()) {
      persistDraft(localMessage(), null)
    }
  }

  // Function to append text to existing message
  const appendToMessage = (textToAppend: string) => {
    flush()
    const newMessage = localMessage() + textToAppend
    // Mark that user has typed if appending non-empty content
    if (!userHasTyped() && textToAppend.trim() !== "") {
      setUserHasTyped(true)
    }
    setLocalMessage(newMessage)
    if (!editingMessage()) {
      persistDraft(newMessage)
    }
  }

  const beginMessageEdit = (
    pairID: string,
    originalText: string,
    kgID?: string
  ) => {
    flush()
    if (editingMessage() || !pairID || !originalText.trim()) return

    composerBeforeEdit = {
      message: localMessage(),
      images: [...images()],
      documents: [...documents()],
      audios: [...audios()],
      replyingTo: replyingTo(),
    }
    setEditingMessage({
      pairID,
      originalText,
      agentID: promptStorage.agentId(),
      ...(kgID !== undefined ? { kgID } : {}),
    })
    setReplyingToSignal(null)
    setLocalMessage(originalText)
    setImages([])
    setDocuments([])
    setAudios([])
    setUserHasTyped(true)
  }

  const cancelMessageEdit = () => {
    const snapshot = composerBeforeEdit
    setEditingMessage(null)
    composerBeforeEdit = null
    if (!snapshot) return

    setLocalMessage(snapshot.message)
    setImages(snapshot.images)
    setDocuments(snapshot.documents)
    setAudios(snapshot.audios)
    setReplyingToSignal(snapshot.replyingTo)
    persistDraft(snapshot.message, snapshot.replyingTo)
  }

  const finishMessageEdit = (edit: MessageEditDraft, sent: SentEdit) => {
    flush()
    sentEdits.add(edit)
    const unsentFiles = (draft: AttachmentDraft): AttachmentDraft => ({
      images: draft.images.filter((file) => !sent.images.includes(file)),
      documents: draft.documents.filter(
        (file) => !sent.documents.includes(file)
      ),
      audios: draft.audios.filter((file) => !sent.audios.includes(file)),
    })
    if (editingMessage() !== edit) {
      // Another chat is open. The edit's own chat already has its draft saved.
      for (const [key, held] of heldEdits) {
        if (held.edit !== edit) continue
        heldEdits.delete(key)
        const files = attachmentDrafts.get(key)
        const added = unsentFiles(held)
        rememberAttachments(key, {
          images: [...(files?.images ?? []), ...added.images],
          documents: [...(files?.documents ?? []), ...added.documents],
          audios: [...(files?.audios ?? []), ...added.audios],
        })
      }
      return null
    }
    const before = composerBeforeEdit
    setEditingMessage(null)
    composerBeforeEdit = null
    if (
      !before ||
      !(
        before.message ||
        before.replyingTo ||
        before.images.length ||
        before.documents.length ||
        before.audios.length
      )
    )
      return null
    return () => {
      flush()
      // Anything in the box now was added while the edit was being sent.
      const box = localMessage()
      const typed = (
        sent.message && box.startsWith(sent.message)
          ? box.slice(sent.message.length)
          : box
      ).trimStart()
      const added = unsentFiles(readAttachments())
      const message =
        before.message && typed
          ? `${before.message.trimEnd()}\n\n${typed}`
          : before.message || typed
      const reply = replyingTo() ?? before.replyingTo
      setLocalMessage(message)
      setImages([...before.images, ...added.images])
      setDocuments([...before.documents, ...added.documents])
      setAudios([...before.audios, ...added.audios])
      setReplyingToSignal(reply)
      setUserHasTyped(true)
      persistDraft(message, reply)
    }
  }

  const keepsMessageEdit = (edit: MessageEditDraft, text: string) => {
    flush()
    if (editingMessage() === edit) return localMessage() === text
    return [...heldEdits.values()].some(
      (held) => held.edit === edit && held.message === text
    )
  }

  // Store submit callback
  let submitCallback: SubmitCallback | null = null
  let submitCallbackToken = 0
  let beforeSubmitCallback: (() => string | null | undefined) | null = null
  let beforeSubmitCallbackToken = 0
  let returnFocusCallback: ReturnFocusCallback | null = null
  let returnFocusCallbackToken = 0
  let pendingReturnFocus: {
    accountScope: string
    draftScope: string
    surface: string
    options?: FocusMainInputOptions
  } | null = null

  const currentFocusScope = () =>
    untrack(() => ({
      accountScope: `${accountScopedStateVersion()}:${user()?.uid ?? ""}`,
      draftScope: promptStorage.scopeKey(),
      surface: mainSurface(),
    }))

  createEffect(
    () => ({
      accountScope: `${accountScopedStateVersion()}:${user()?.uid ?? ""}`,
      draftScope: promptStorage.scopeKey(),
      surface: mainSurface(),
    }),
    ({ accountScope, draftScope, surface }) => {
      if (!pendingReturnFocus) return
      if (
        pendingReturnFocus.accountScope !== accountScope ||
        pendingReturnFocus.draftScope !== draftScope ||
        pendingReturnFocus.surface !== surface
      ) {
        pendingReturnFocus = null
      }
    }
  )

  const registerSubmitCallback = (callback: SubmitCallback) => {
    const token = ++submitCallbackToken
    submitCallback = callback
    return () => {
      if (submitCallbackToken !== token) return
      submitCallback = null
      submitCallbackToken += 1
    }
  }

  const registerBeforeSubmitCallback = (
    callback: (() => string | null | undefined) | null
  ) => {
    if (callback === null) {
      beforeSubmitCallback = null
      beforeSubmitCallbackToken += 1
      return () => {}
    }

    const token = ++beforeSubmitCallbackToken
    beforeSubmitCallback = callback
    return () => {
      if (beforeSubmitCallbackToken !== token) return
      beforeSubmitCallback = null
      beforeSubmitCallbackToken += 1
    }
  }

  const registerReturnFocusCallback = (callback: ReturnFocusCallback) => {
    const token = ++returnFocusCallbackToken
    returnFocusCallback = callback
    if (pendingReturnFocus) {
      const pending = pendingReturnFocus
      const scope = currentFocusScope()
      pendingReturnFocus = null
      if (
        pending.accountScope === scope.accountScope &&
        pending.draftScope === scope.draftScope &&
        pending.surface === scope.surface
      ) {
        callback(pending.options)
      }
    }
    return () => {
      if (returnFocusCallbackToken !== token) return
      returnFocusCallback = null
      returnFocusCallbackToken += 1
    }
  }

  const handleSubmit = async (): Promise<ComposeSubmitReceipt> => {
    if (!submitCallback) {
      return {
        status: "unavailable",
        reason: "The active composer is not ready.",
      }
    }
    try {
      return await submitCallback()
    } catch (error) {
      return {
        status: "failed",
        reason:
          error instanceof Error
            ? error.message
            : "The message could not send.",
      }
    }
  }

  const openComposeModal = () => setIsOpen(true)
  const closeComposeModal = () => setIsOpen(false)
  const focusMainInput = (options?: FocusMainInputOptions) => {
    cancelPendingModalFocusRestore()
    if (returnFocusCallback) {
      pendingReturnFocus = null
      returnFocusCallback(options)
      return
    }
    pendingReturnFocus = {
      ...currentFocusScope(),
      options,
    }
  }
  // A destination can change before the scope effect applies its draft. Do
  // not render or start uploading the departing files under that destination.
  const attachmentsReady = () =>
    appliedAttachmentScope() === attachmentScope().key &&
    appliedAccountScope() ===
      `${accountScopedStateVersion()}:${user()?.uid ?? ""}`

  let mountedComposerSocketHandlers = 0
  let composerHandlerMountSeq = 0
  const registerComposerSocketHandler = (): CallbackDisposer => {
    mountedComposerSocketHandlers += 1
    composerHandlerMountSeq += 1
    let active = true
    return () => {
      if (!active) return
      active = false
      mountedComposerSocketHandlers = Math.max(
        0,
        mountedComposerSocketHandlers - 1
      )
    }
  }

  // Resolve the active server session identity for socket/queue checks, matching
  // SendMessage's `activeThreadId() ?? MAIN_SESSION_ID` semantics. Local-only
  // New Thread drafts (`__new_thread__:<agentId>`) exist only while no server
  // thread is selected, so the active server session is Main.
  const activeServerSessionID = (): string => {
    const id = promptStorage.agentId()
    if (!id || isNewThreadDraftAgentID(id)) return MAIN_SESSION_ID
    return id
  }

  // Keep per-thread and global waiting flags synced from the realtime socket
  // even when SendMessage is unmounted (for example while Settings > Apps is
  // open to connect Instagram or X). When SendMessage is mounted, it handles
  // these frames directly alongside local-SSE and code-thread state.
  createEffect(
    () => chatSocket?.client() ?? null,
    (client) => {
      if (!client) return
      let disposed = false
      const pendingSyncStatusChecks = new Set<string>()
      const syncCheckGeneration = new Map<string, number>()
      const bumpSyncCheckGeneration = (sessionID: string, graphID: string) => {
        if (!sessionID) return
        const key = `${graphID}\0${sessionID}`
        syncCheckGeneration.set(key, (syncCheckGeneration.get(key) ?? 0) + 1)
      }
      const clearGlobalWaitingIfIdle = () => {
        if (
          isWaitingForResponse() &&
          !isArtifactAssistantStreamActive() &&
          !isAnyThreadWaitingInAnyGraph()
        ) {
          setIsWaitingForResponse(false)
        }
      }
      const queueHasOtherRunningRow = (
        sessionID: string,
        graphID: string,
        excludeEvent?: ChatSocketEvent
      ) => {
        const activeSessionID = activeServerSessionID()
        const isActiveThread =
          sessionID === activeSessionID && graphID === activeGraph().kgID
        const queueState = queryClient?.getQueryData<ChatQueueState>(
          chatQueueKey(user()?.uid ?? "", graphID, sessionID)
        )
        if (!queueState && !isActiveThread) return true
        return (queueState?.items ?? []).some(
          (row) =>
            row.status === "running" &&
            (!excludeEvent || !queueRowsMatch(row, excludeEvent))
        )
      }

      const verifyScopeIdle = (
        uid: string,
        syncSessionID: string,
        syncGraphID: string
      ) => {
        if (
          !uid ||
          !syncSessionID ||
          conversation?.isSessionStreaming(syncSessionID, syncGraphID) ||
          isArtifactAssistantStreamActive() ||
          queueHasOtherRunningRow(syncSessionID, syncGraphID)
        ) {
          return
        }
        const scopeKey = `${syncGraphID}\0${syncSessionID}`
        const inflightKey = `${uid}\0${scopeKey}`
        if (pendingSyncStatusChecks.has(inflightKey)) return
        pendingSyncStatusChecks.add(inflightKey)
        const checkGen = syncCheckGeneration.get(scopeKey) ?? 0
        const checkMountSeq = composerHandlerMountSeq
        void (async () => {
          try {
            const status = await getStreamStatus(uid, {
              sessionId: syncSessionID,
              kgID: syncGraphID,
            })
            if (
              disposed ||
              mountedComposerSocketHandlers > 0 ||
              composerHandlerMountSeq !== checkMountSeq ||
              user()?.uid !== uid ||
              status.isStreaming ||
              (syncCheckGeneration.get(scopeKey) ?? 0) !== checkGen ||
              conversation?.isSessionStreaming(syncSessionID, syncGraphID) ||
              isArtifactAssistantStreamActive() ||
              queueHasOtherRunningRow(syncSessionID, syncGraphID)
            ) {
              return
            }
            if (
              activeCodeThreadId() === syncSessionID ||
              !!codeThreadJobId(syncSessionID)
            ) {
              const probe = await probeCodeThreadActivity(
                uid,
                syncSessionID,
                syncGraphID
              )
              if (
                probe.state !== "idle" ||
                disposed ||
                mountedComposerSocketHandlers > 0 ||
                composerHandlerMountSeq !== checkMountSeq ||
                user()?.uid !== uid ||
                (syncCheckGeneration.get(scopeKey) ?? 0) !== checkGen ||
                conversation?.isSessionStreaming(syncSessionID, syncGraphID) ||
                isArtifactAssistantStreamActive() ||
                queueHasOtherRunningRow(syncSessionID, syncGraphID)
              ) {
                return
              }
            }
            setThreadWaiting(syncSessionID, false, undefined, syncGraphID)
            flush()
            clearGlobalWaitingIfIdle()
          } catch {
            // Keep waiting state intact on transient status check errors.
          } finally {
            pendingSyncStatusChecks.delete(inflightKey)
          }
        })()
      }

      const dispose = client.onEvent((event) => {
        const eventSessionID = event.threadID || event.agentID
        const threadWaiting = promptStatusThreadWaiting(event)
        if (threadWaiting?.waiting) {
          bumpSyncCheckGeneration(
            threadWaiting.sessionId,
            threadWaiting.graphID ?? ""
          )
        }
        if (
          event.type === "stream.start" ||
          (event.type === "message" &&
            (event.status === "running" || event.status === "queued"))
        ) {
          bumpSyncCheckGeneration(
            streamSessionIDForEvent(event) || eventSessionID || "",
            eventGraphID(event)
          )
        }

        // SendMessage owns waiting-state updates whenever it is mounted.
        if (mountedComposerSocketHandlers > 0) return

        if (threadWaiting) {
          setThreadWaiting(
            threadWaiting.sessionId,
            threadWaiting.waiting,
            threadWaiting.agentId,
            threadWaiting.graphID
          )
          flush()
          if (!threadWaiting.waiting) {
            clearGlobalWaitingIfIdle()
          }
        }

        if (isTerminalQueueMessage(event)) {
          const rowSessionID = streamSessionIDForEvent(event) || eventSessionID
          const rowGraphID = eventGraphID(event)
          if (
            rowSessionID &&
            !conversation?.isSessionStreaming(rowSessionID, rowGraphID) &&
            !queueHasOtherRunningRow(rowSessionID, rowGraphID, event)
          ) {
            setThreadWaiting(
              rowSessionID,
              false,
              event.chatAgentID || undefined,
              rowGraphID
            )
            flush()
            clearGlobalWaitingIfIdle()
          }
          return
        }

        if (event.type === "resume.miss") {
          const missSessionID = streamSessionIDForEvent(event) || eventSessionID
          const missGraphID = eventGraphID(event)
          if (
            missSessionID &&
            !conversation?.isSessionStreaming(missSessionID, missGraphID) &&
            !queueHasOtherRunningRow(missSessionID, missGraphID)
          ) {
            setThreadWaiting(missSessionID, false, undefined, missGraphID)
            flush()
            clearGlobalWaitingIfIdle()
          }
          return
        }

        if (event.type === "sync.required") {
          const uid = user()?.uid ?? ""
          if (!uid) return
          const eventSession = streamSessionIDForEvent(event)
          if (eventSession) {
            const syncGraphID = eventGraphID(event)
            if (
              isThreadWaiting(eventSession, syncGraphID) ||
              isWaitingForResponse()
            ) {
              verifyScopeIdle(uid, eventSession, syncGraphID)
            }
            return
          }
          const waitingScopes = Object.entries(waitingByAgentId)
            .filter(([, waiting]) => waiting === true)
            .map(([key]) => {
              const sep = key.indexOf("\x00")
              return sep >= 0
                ? { graphID: key.slice(0, sep), sessionID: key.slice(sep + 1) }
                : null
            })
            .filter(
              (scope): scope is { graphID: string; sessionID: string } =>
                scope !== null &&
                scope.graphID !== UNRESOLVED_GRAPH_SCOPE &&
                !!scope.sessionID
            )
          for (const scope of waitingScopes) {
            verifyScopeIdle(uid, scope.sessionID, scope.graphID)
          }
          if (
            waitingScopes.length === 0 &&
            isWaitingForResponse() &&
            activeGraph().ready
          ) {
            verifyScopeIdle(uid, activeServerSessionID(), activeGraph().kgID)
          }
          return
        }

        if (!activeGraph().ready) return
        const intent = promptStatusComposerIntent(event, {
          selfUid: user()?.uid ?? "",
          sessionId: activeServerSessionID(),
          kgID: activeGraph().kgID,
        })
        if (intent === null || isArtifactAssistantStreamActive()) return
        if (intent) {
          if (!isWaitingForResponse()) setIsWaitingForResponse(true)
        } else if (isWaitingForResponse()) {
          setIsWaitingForResponse(false)
        }
      })
      return () => {
        disposed = true
        pendingSyncStatusChecks.clear()
        dispose()
      }
    }
  )

  return (
    <ComposeContext
      value={{
        message: localMessage,
        appliedAccountScope,
        setMessage,
        appendToMessage,
        images: () => (attachmentsReady() ? images() : []),
        setImages,
        documents: () => (attachmentsReady() ? documents() : []),
        setDocuments,
        audios: () => (attachmentsReady() ? audios() : []),
        setAudios,
        captureDocumentAttachmentTarget,
        isValidatingDocuments,
        beginDocumentValidation,
        editingMessage,
        beginMessageEdit,
        cancelMessageEdit,
        finishMessageEdit,
        keepsMessageEdit,
        replyingTo,
        setReplyingTo,
        beginMessageReply,
        clearMessageReply,
        handleSubmit,
        isWaitingForResponse,
        setIsWaitingForResponse,
        departingPrompt,
        setDepartingPrompt,
        setThreadWaiting,
        isThreadWaiting,
        threadAgentId,
        isAnyThreadWaiting,
        isAnyThreadWaitingInAnyGraph,
        waitingThreadIds,
        registerComposerSocketHandler,
        registerSubmitCallback,
        registerBeforeSubmitCallback,
        beforeSubmit: () => beforeSubmitCallback?.(),
        isOpen,
        setIsOpen,
        openComposeModal,
        closeComposeModal,
        registerReturnFocusCallback,
        focusMainInput,
      }}
    >
      {props.children}
    </ComposeContext>
  )
}

/** The composer, or undefined outside a ComposeProvider (tests, previews). */
export const useOptionalComposeContext = (): ComposeContextType | undefined =>
  useContext(ComposeContext) ?? undefined

export const useComposeContext = (): ComposeContextType => {
  const context = useContext(ComposeContext)
  if (!context) {
    throw new Error("useComposeContext must be used within a ComposeProvider")
  }
  return context
}
