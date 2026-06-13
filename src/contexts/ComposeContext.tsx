import { debounce } from "perfect-debounce"
import {
  Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  JSX,
  on,
  useContext,
} from "solid-js"
import { usePromptStorage } from "@/hooks/usePromptStorage"
import { useThreads } from "@/hooks/useThreads"

interface ComposeContextType {
  message: Accessor<string>
  setMessage: (message: string) => void
  appendToMessage: (textToAppend: string) => void
  handleSubmit: () => void
  isWaitingForResponse: Accessor<boolean>
  setIsWaitingForResponse: (isWaiting: boolean) => void
  isThreadWaitingForResponse: (threadId?: string | null) => boolean
  setThreadWaitingForResponse: (
    threadId: string | null | undefined,
    isWaiting: boolean
  ) => void
  registerSubmitCallback: (callback: () => void) => void
  registerBeforeSubmitCallback: (
    callback: (() => string | null | undefined) | null
  ) => void
  beforeSubmit: () => string | null | undefined
  isOpen: Accessor<boolean>
  setIsOpen: (isOpen: boolean) => void
  openComposeModal: () => void
  closeComposeModal: () => void
  registerReturnFocusCallback: (callback: () => void) => void
  focusMainInput: () => void
}

const ComposeContext = createContext<ComposeContextType | undefined>(undefined)

const normalizeComposeThreadID = (threadId?: string | null) =>
  threadId || "main"

export function ComposeProvider(props: { children: JSX.Element }) {
  const { activeThreadId } = useThreads()
  const draftAgentId = createMemo(() => activeThreadId() ?? "main")
  // Don't destructure promptData - access via object to maintain getter reactivity
  const promptStorage = usePromptStorage(draftAgentId)
  const [isOpen, setIsOpen] = createSignal(false)
  const [waitingByAgentId, setWaitingByAgentId] = createSignal<
    Record<string, boolean>
  >({})
  // Use local state for better typing performance
  const [localMessage, setLocalMessage] = createSignal("")
  const [isInitialized, setIsInitialized] = createSignal(false)
  // Track if user has typed - prevents draft API response from overwriting user input
  const [userHasTyped, setUserHasTyped] = createSignal(false)

  createEffect(
    on(draftAgentId, () => {
      setLocalMessage("")
      setUserHasTyped(false)
      setIsInitialized(false)
    })
  )

  // Initialize with saved prompt data when promptData first loads.
  // Use createEffect to reactively wait for promptData to be available
  createEffect(() => {
    const data = promptStorage.promptData
    // Mark as initialized once we have a response (even if empty)
    if (!isInitialized() && data !== undefined) {
      // Only populate draft if user hasn't typed and message is still empty
      if (!userHasTyped() && localMessage() === "" && data?.prompt) {
        setLocalMessage(data.prompt)
      }
      setIsInitialized(true)
    }
  })

  // Debounced save function
  const debouncedSave = debounce(
    (text: string) => promptStorage.savePrompt(text),
    500
  )

  // Custom setter that updates local state immediately and debounces storage
  const setMessage = (msg: string) => {
    // Mark that user has typed - prevents draft from overwriting
    if (!userHasTyped() && msg !== "") {
      setUserHasTyped(true)
    }
    setLocalMessage(msg)
    debouncedSave(msg)
  }

  // Function to append text to existing message
  const appendToMessage = (textToAppend: string) => {
    const newMessage = localMessage() + textToAppend
    // Mark that user has typed if appending non-empty content
    if (!userHasTyped() && textToAppend.trim() !== "") {
      setUserHasTyped(true)
    }
    setLocalMessage(newMessage)
    debouncedSave(newMessage)
  }

  const isThreadWaitingForResponse = (threadId?: string | null) =>
    !!waitingByAgentId()[normalizeComposeThreadID(threadId)]

  const setThreadWaitingForResponse = (
    threadId: string | null | undefined,
    isWaiting: boolean
  ) => {
    const key = normalizeComposeThreadID(threadId)
    setWaitingByAgentId((prev) => {
      if (isWaiting) return { ...prev, [key]: true }
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const isWaitingForResponse = () => isThreadWaitingForResponse(draftAgentId())

  const setIsWaitingForResponse = (isWaiting: boolean) => {
    setThreadWaitingForResponse(draftAgentId(), isWaiting)
  }

  // Store submit callback
  let submitCallback: (() => void) | null = null
  let beforeSubmitCallback: (() => string | null | undefined) | null = null
  let returnFocusCallback: (() => void) | null = null

  const registerSubmitCallback = (callback: () => void) => {
    submitCallback = callback
  }

  const registerBeforeSubmitCallback = (
    callback: (() => string | null | undefined) | null
  ) => {
    beforeSubmitCallback = callback
  }

  const registerReturnFocusCallback = (callback: () => void) => {
    returnFocusCallback = callback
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
        handleSubmit,
        isWaitingForResponse,
        setIsWaitingForResponse,
        isThreadWaitingForResponse,
        setThreadWaitingForResponse,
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
