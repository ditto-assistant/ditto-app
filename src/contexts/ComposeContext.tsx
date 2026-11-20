import {
  Accessor,
  createContext,
  createEffect,
  createSignal,
  flush,
  Setter,
  untrack,
  useContext,
} from "solid-js"
import { createStore } from "solid-js"
import { usePromptStorage } from "@/hooks/usePromptStorage"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { mainSurface } from "@/hooks/useHomeScreen"
import { activeTemporaryChatID } from "@/lib/temporaryChats"
import {
  consumeAppendComposerPrefill,
  consumeComposerPrefill,
  discardBlockedComposerPrefill,
} from "@/lib/pendingComposerPrefill"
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
}
type AttachmentDraft = Pick<ComposerSnapshot, "images" | "documents" | "audios">
interface DocumentValidation {
  token: number
  account: string | null
  scope: string
  edit: MessageEditDraft | null
  temporary: boolean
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
  /** Clear only these attachment revisions when their send is accepted. */
  captureAttachmentConsumption: () => () => void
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
  finishMessageEdit: () => void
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
  registerSubmitCallback: (callback: SubmitCallback) => CallbackDisposer
  registerBeforeSubmitCallback: (
    callback: (() => string | null | undefined) | null
  ) => CallbackDisposer
  beforeSubmit: () => string | null | undefined
  isOpen: Accessor<boolean>
  setIsOpen: (isOpen: boolean) => void
  openComposeModal: () => void
  closeComposeModal: () => void
  registerReturnFocusCallback: (callback: () => void) => CallbackDisposer
  focusMainInput: () => void
}

const ComposeContext = createContext<ComposeContextType | null>(null)

/** Mirrors useConversationHistory's sentinel for a graph still resolving. */
const UNRESOLVED_GRAPH_SCOPE = "__unresolved_graph_scope__"

export function ComposeProvider(props: { children: JSX.Element }) {
  // Don't destructure promptData - access via object to maintain getter reactivity
  const promptStorage = usePromptStorage()
  const { user, accountScopedStateVersion } = useAuth()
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
  // Pending attachments — hoisted from SendMessage so they survive a composer
  // remount (see ComposeContextType.images).
  const [images, setImages] = createSignal<Array<string | File>>([])
  const [documents, setDocuments] = createSignal<File[]>([])
  const [audios, setAudios] = createSignal<File[]>([])
  const [editingMessage, setEditingMessage] =
    createSignal<MessageEditDraft | null>(null)
  let composerBeforeEdit: ComposerSnapshot | null = null
  // Files stay in memory, scoped like text. Never persist their bytes/URLs or
  // carry them across account lifecycles. Temporary drafts are discarded on
  // departure, while saved chat drafts survive navigation and layout remounts.
  const attachmentDrafts = new Map<string, AttachmentDraft>()
  let previousAttachmentScope: { key: string; temporary: boolean } | null = null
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
  const attachmentScope = () => {
    const temporary = mainSurface() === "temporary"
    return {
      temporary,
      key: temporary
        ? `temporary\u0000${activeTemporaryChatID() ?? ""}`
        : activeGraph().ready
          ? `saved\u0000${promptStorage.scopeKey()}`
          : `unresolved\u0000${activeGraph().alias}`,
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
  // Identity of the draft last applied, so each resolved value is applied at
  // most once and reading the composer's own text cannot feed back into a loop.
  let lastAppliedHydration: string | null = null
  createEffect(
    () => ({
      draftScope: promptStorage.scopeKey(),
      accountScope: `${accountScopedStateVersion()}:${user()?.uid ?? ""}`,
      // Track late server drafts without subscribing to the composer's own text.
      resolved: promptStorage.hydration(),
      attachments: attachmentScope(),
    }),
    ({ draftScope, accountScope, resolved, attachments }) => {
      const accountChanged =
        previousAccountScope !== null && previousAccountScope !== accountScope
      const scopeChanged =
        previousDraftScope !== null && previousDraftScope !== draftScope
      if (accountChanged) attachmentDrafts.clear()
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
        )
          rememberAttachments(
            previousAttachmentScope.key,
            composerBeforeEdit ?? readAttachments()
          )
        applyAttachments(
          attachments.temporary
            ? undefined
            : attachmentDrafts.get(attachments.key)
        )
        if (composerBeforeEdit && !scopeChanged && !accountChanged) {
          setLocalMessage(composerBeforeEdit.message)
          setEditingMessage(null)
          composerBeforeEdit = null
        }
      }
      previousAttachmentScope = attachments
      setAppliedAttachmentScope(attachments.key)
      if (accountChanged) {
        setDocumentValidations([])
        setEditingMessage(null)
        composerBeforeEdit = null
        setLocalMessage("")
        setUserHasTyped(false)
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
        lastAppliedHydration = null
      }
      if (scopeChanged) {
        // An edit belongs to the thread where it started. Do not carry the edit
        // text or its cancel snapshot into another thread. Its original files
        // were retained under the departing attachment scope above.
        setEditingMessage(null)
        composerBeforeEdit = null
        setLocalMessage("")
        setUserHasTyped(false)
        // Re-apply for the scope we just switched to even if its resolved draft
        // is byte-identical to the one last applied for the previous scope.
        lastAppliedHydration = null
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
      const identity = `${draftScope}\u0000${resolved.updatedAt}\u0000${resolved.prompt}`
      if (identity === lastAppliedHydration) return
      const initialHydration = lastAppliedHydration === null
      lastAppliedHydration = identity
      untrack(() => {
        const message = accountChanged || scopeChanged ? "" : localMessage()
        const typed = !accountChanged && !scopeChanged && userHasTyped()
        const editing = !accountChanged && !scopeChanged && editingMessage()
        if (
          initialHydration &&
          (resolved.prompt || message || typed || editing)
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
        if (typed || editing) return
        // It joins a draft already waiting here rather than being held back.
        if (forwarded) {
          const existing = resolved.prompt || message
          const next = existing
            ? `${existing.trimEnd()}\n\n${forwarded}`
            : forwarded
          setLocalMessage(next)
          promptStorage.savePrompt(next)
          return
        }
        const starter =
          initialHydration && !resolved.prompt && !message
            ? consumeComposerPrefill(user()?.uid ?? "", promptStorage.agentId())
            : null
        if (!resolved.prompt && !message && starter) {
          setLocalMessage(starter)
          promptStorage.savePrompt(starter)
          return
        }
        if (message === resolved.prompt) return
        setLocalMessage(resolved.prompt)
      })
    }
  )

  const captureAttachmentConsumption = () => {
    flush()
    const scope = attachmentScope()
    const account = previousAccountScope
    const captured = readAttachments()
    return () => {
      flush()
      if (account !== previousAccountScope || scope.temporary) return
      const active = previousAttachmentScope?.key === scope.key
      const current = active
        ? readAttachments()
        : attachmentDrafts.get(scope.key)
      if (!current) return
      // Array identity preserves a later remove/re-attach of the same File.
      // Each lane is independent: newer documents don't retain sent images.
      const next: AttachmentDraft = {
        images: current.images === captured.images ? [] : current.images,
        documents:
          current.documents === captured.documents ? [] : current.documents,
        audios: current.audios === captured.audios ? [] : current.audios,
      }
      if (active) applyAttachments(next)
      else rememberAttachments(scope.key, next)
    }
  }

  const captureDocumentAttachmentTarget = () => {
    flush()
    const scope = attachmentScope()
    const account = previousAccountScope
    const epoch = attachmentScopeEpoch
    const edit = editingMessage()
    const ready = scope.temporary || activeGraph().ready
    return (files: readonly File[]) => {
      flush()
      if (!ready || files.length === 0 || account !== previousAccountScope)
        return
      const active = previousAttachmentScope?.key === scope.key
      // Temporary departures end the file intent, even if that chat reopens.
      if (scope.temporary && (!active || epoch !== attachmentScopeEpoch)) return
      if (edit && (!active || editingMessage() !== edit)) return
      // Selecting a file before beginning an edit belongs to the ordinary
      // draft behind it, not to the message now being edited.
      if (active && !edit && composerBeforeEdit) {
        composerBeforeEdit.documents = [
          ...composerBeforeEdit.documents,
          ...files,
        ]
        return
      }
      const current = active
        ? readAttachments()
        : attachmentDrafts.get(scope.key)
      const next: AttachmentDraft = {
        images: current?.images ?? [],
        documents: [...(current?.documents ?? []), ...files],
        audios: current?.audios ?? [],
      }
      if (active) applyAttachments(next)
      else rememberAttachments(scope.key, next)
    }
  }

  const beginDocumentValidation = () => {
    flush()
    const scope = attachmentScope()
    const validation: DocumentValidation = {
      token: ++nextValidationToken,
      account: previousAccountScope,
      scope: scope.key,
      edit: editingMessage(),
      temporary: scope.temporary,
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
    const scope = attachmentScope().key
    const account = `${accountScopedStateVersion()}:${user()?.uid ?? ""}`
    const edit = editingMessage()
    return documentValidations().some(
      (item) =>
        item.account === account &&
        item.scope === scope &&
        item.edit === edit &&
        (!item.temporary || item.epoch === attachmentScopeEpoch)
    )
  }

  // Custom setter that updates local state immediately and persists the draft.
  // Debouncing + per-agent keying live in usePromptStorage.savePrompt, which
  // captures the active agent id synchronously — so we must NOT debounce here
  // (a delayed save would read the agent id after a mid-typing switch).
  const setMessage = (msg: string) => {
    flush()
    // Mark that user has typed - prevents draft from overwriting
    if (!userHasTyped() && msg !== "") {
      setUserHasTyped(true)
    }
    setLocalMessage(msg)
    // Edit text is transactional UI state, not the thread's ordinary draft.
    // Keeping it out of draft storage lets Cancel restore the previous draft
    // and prevents an abandoned edit from resurfacing after a thread switch.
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
  const persistDraft = (msg: string) => {
    if (msg === "") {
      promptStorage.discardPrompt()
      return
    }
    promptStorage.savePrompt(msg)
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
    }
    setEditingMessage({
      pairID,
      originalText,
      agentID: promptStorage.agentId(),
      ...(kgID !== undefined ? { kgID } : {}),
    })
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
    persistDraft(snapshot.message)
  }

  const finishMessageEdit = () => {
    setEditingMessage(null)
    composerBeforeEdit = null
  }

  // Store submit callback
  let submitCallback: SubmitCallback | null = null
  let submitCallbackToken = 0
  let beforeSubmitCallback: (() => string | null | undefined) | null = null
  let beforeSubmitCallbackToken = 0
  let returnFocusCallback: (() => void) | null = null
  let returnFocusCallbackToken = 0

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

  const registerReturnFocusCallback = (callback: () => void) => {
    const token = ++returnFocusCallbackToken
    returnFocusCallback = callback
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
  const focusMainInput = () => {
    returnFocusCallback?.()
  }
  // A destination can change before the scope effect applies its draft. Do
  // not render or start uploading the departing files under that destination.
  const attachmentsReady = () =>
    appliedAttachmentScope() === attachmentScope().key &&
    appliedAccountScope() ===
      `${accountScopedStateVersion()}:${user()?.uid ?? ""}`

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
        captureAttachmentConsumption,
        captureDocumentAttachmentTarget,
        isValidatingDocuments,
        beginDocumentValidation,
        editingMessage,
        beginMessageEdit,
        cancelMessageEdit,
        finishMessageEdit,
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
