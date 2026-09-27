import {
  Accessor,
  createContext,
  createEffect,
  createSignal,
  JSX,
  Setter,
  useContext,
} from "solid-js"
import { createStore } from "solid-js/store"
import { usePromptStorage } from "@/hooks/usePromptStorage"
import { useAuth } from "@/hooks/useAuth"
import { consumeComposerPrefill } from "@/lib/pendingComposerPrefill"

type CallbackDisposer = () => void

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

interface ComposeContextType {
  message: Accessor<string>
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
  editingMessage: Accessor<MessageEditDraft | null>
  beginMessageEdit: (
    pairID: string,
    originalText: string,
    kgID?: string
  ) => void
  cancelMessageEdit: () => void
  finishMessageEdit: () => void
  handleSubmit: () => void
  /**
   * Back-compat single "is the active composer waiting" flag. Left as a global
   * boolean so existing consumers (SendMessage, ChatFeed, ComposeModal) keep
   * their exact behavior. Prefer the per-thread accessors below for anything
   * background-stream aware.
   */
  isWaitingForResponse: Accessor<boolean>
  setIsWaitingForResponse: (isWaiting: boolean) => void
  /**
   * Per-thread ("agent") waiting state. Keyed by thread/agent id ("main" for
   * the default thread). Foundation for background-stream awareness where
   * several agents can be waiting/streaming at once while the user views a
   * different thread. `isThreadWaiting(id)` is reactive.
   */
  setThreadWaiting: (id: string, waiting: boolean) => void
  isThreadWaiting: (id: string) => boolean
  isAnyThreadWaiting: () => boolean
  /**
   * Clear every per-thread waiting flag at once. For recovery paths that learn
   * from an authoritative, user-wide signal that nothing is streaming anymore
   * (account switch, stream-status poll) — a missed terminal socket event
   * would otherwise leave a thread labelled "Streaming" forever.
   */
  clearAllThreadWaiting: () => void
  registerSubmitCallback: (callback: () => void) => CallbackDisposer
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

const ComposeContext = createContext<ComposeContextType | undefined>(undefined)

export function ComposeProvider(props: { children: JSX.Element }) {
  // Don't destructure promptData - access via object to maintain getter reactivity
  const promptStorage = usePromptStorage()
  const { user, accountScopedStateVersion } = useAuth()
  const [isOpen, setIsOpen] = createSignal(false)
  const [isWaitingForResponse, setIsWaitingForResponse] = createSignal(false)
  // Per-thread waiting map — see ComposeContextType.setThreadWaiting.
  const [waitingByAgentId, setWaitingByAgentId] = createStore<
    Record<string, boolean>
  >({})
  const setThreadWaiting = (id: string, waiting: boolean) => {
    setWaitingByAgentId(id, waiting)
  }
  const isThreadWaiting = (id: string) => waitingByAgentId[id] === true
  const isAnyThreadWaiting = () =>
    Object.values(waitingByAgentId).some((waiting) => waiting === true)
  const clearAllThreadWaiting = () => {
    for (const id of Object.keys(waitingByAgentId)) {
      setWaitingByAgentId(id, false)
    }
  }
  // Use local state for better typing performance
  const [localMessage, setLocalMessage] = createSignal("")
  const [isInitialized, setIsInitialized] = createSignal(false)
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

  // Drafts are per-agent and graph (see usePromptStorage). When either changes
  // we RESET the "initialized" gate + typed guard and clear the composer so the
  // next effect repopulates from the new agent's own draft — each agent keeps
  // its own in-progress text. Tracks agentId ONLY (it writes the other signals
  // but doesn't read them), so it re-runs on switches, not on typing.
  let previousDraftScope: string | null = null
  let previousAccountScope: string | null = null
  createEffect(() => {
    const draftScope = promptStorage.scopeKey()
    const accountScope = `${accountScopedStateVersion()}:${user()?.uid ?? ""}`
    const accountChanged =
      previousAccountScope !== null && previousAccountScope !== accountScope
    if (accountChanged) {
      setEditingMessage(null)
      composerBeforeEdit = null
      setLocalMessage("")
      setUserHasTyped(false)
      setIsInitialized(false)
      setImages([])
      setDocuments([])
      setAudios([])
      setIsWaitingForResponse(false)
      clearAllThreadWaiting()
      setIsOpen(false)
    }
    if (previousDraftScope !== null && previousDraftScope !== draftScope) {
      // An edit belongs to the thread where it started. Do not carry the edit
      // text or its cancel snapshot into another thread. Restore any attachment
      // draft kept in the snapshot on an ordinary graph/thread switch. Across
      // account changes, no transient content may survive into the next user.
      if (composerBeforeEdit && !accountChanged) {
        setImages(composerBeforeEdit.images)
        setDocuments(composerBeforeEdit.documents)
        setAudios(composerBeforeEdit.audios)
      }
      setEditingMessage(null)
      composerBeforeEdit = null
      setLocalMessage("")
      setUserHasTyped(false)
      setIsInitialized(false)
    }
    previousDraftScope = draftScope
    previousAccountScope = accountScope
  })

  // Populate the composer with the active agent's saved draft once its query
  // resolves. Runs on first load AND after an agent switch (the effect above
  // reopens the gate). The user-typed / empty-message guards keep a fast typer's
  // in-progress text from being clobbered by a late-arriving draft response.
  createEffect(() => {
    // Track the full account/agent/graph identity as well as query data. The
    // mocked and fallback promptData getter may be non-reactive, but a scope
    // transition must always re-evaluate hydration for the new account.
    promptStorage.scopeKey()
    const data = promptStorage.promptData
    // Mark as initialized once we have a response (even if empty)
    if (!isInitialized() && data !== undefined) {
      const starter = consumeComposerPrefill(
        user()?.uid ?? "",
        promptStorage.agentId()
      )
      // Only populate draft if user hasn't typed and message is still empty
      if (!userHasTyped() && localMessage() === "" && data?.prompt) {
        setLocalMessage(data.prompt)
      } else if (!userHasTyped() && localMessage() === "" && starter) {
        setLocalMessage(starter)
        promptStorage.savePrompt(starter)
      }
      setIsInitialized(true)
    }
  })

  // Custom setter that updates local state immediately and persists the draft.
  // Debouncing + per-agent keying live in usePromptStorage.savePrompt, which
  // captures the active agent id synchronously — so we must NOT debounce here
  // (a delayed save would read the agent id after a mid-typing switch).
  const setMessage = (msg: string) => {
    // Mark that user has typed - prevents draft from overwriting
    if (!userHasTyped() && msg !== "") {
      setUserHasTyped(true)
    }
    setLocalMessage(msg)
    // Edit text is transactional UI state, not the thread's ordinary draft.
    // Keeping it out of draft storage lets Cancel restore the previous draft
    // and prevents an abandoned edit from resurfacing after a thread switch.
    if (!editingMessage()) {
      promptStorage.savePrompt(msg)
    }
  }

  // Function to append text to existing message
  const appendToMessage = (textToAppend: string) => {
    const newMessage = localMessage() + textToAppend
    // Mark that user has typed if appending non-empty content
    if (!userHasTyped() && textToAppend.trim() !== "") {
      setUserHasTyped(true)
    }
    setLocalMessage(newMessage)
    if (!editingMessage()) {
      promptStorage.savePrompt(newMessage)
    }
  }

  const beginMessageEdit = (
    pairID: string,
    originalText: string,
    kgID?: string
  ) => {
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
    promptStorage.savePrompt(snapshot.message)
  }

  const finishMessageEdit = () => {
    setEditingMessage(null)
    composerBeforeEdit = null
  }

  // Store submit callback
  let submitCallback: (() => void) | null = null
  let submitCallbackToken = 0
  let beforeSubmitCallback: (() => string | null | undefined) | null = null
  let beforeSubmitCallbackToken = 0
  let returnFocusCallback: (() => void) | null = null
  let returnFocusCallbackToken = 0

  const registerSubmitCallback = (callback: () => void) => {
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

  const handleSubmit = () => {
    if (submitCallback) {
      submitCallback()
    }
  }

  const openComposeModal = () => setIsOpen(true)
  const closeComposeModal = () => setIsOpen(false)
  const focusMainInput = () => {
    returnFocusCallback?.()
  }

  return (
    <ComposeContext.Provider
      value={{
        message: localMessage,
        setMessage,
        appendToMessage,
        images,
        setImages,
        documents,
        setDocuments,
        audios,
        setAudios,
        editingMessage,
        beginMessageEdit,
        cancelMessageEdit,
        finishMessageEdit,
        handleSubmit,
        isWaitingForResponse,
        setIsWaitingForResponse,
        setThreadWaiting,
        isThreadWaiting,
        isAnyThreadWaiting,
        clearAllThreadWaiting,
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
    </ComposeContext.Provider>
  )
}

export const useComposeContext = (): ComposeContextType => {
  const context = useContext(ComposeContext)
  if (!context) {
    throw new Error("useComposeContext must be used within a ComposeProvider")
  }
  return context
}
