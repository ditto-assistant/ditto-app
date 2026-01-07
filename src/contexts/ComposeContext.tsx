import { debounce } from "perfect-debounce"
import {
  createContext,
  JSX.Element,
  ,
  useContext,
  createMemo,
  useRef,
  createSignal,
} from "solid-js"
import { usePromptStorage } from "@/hooks/usePromptStorage"

interface ComposeContextType {
  message: string
  setMessage: (message: string) => void
  appendToMessage: (textToAppend: string) => void
  handleSubmit: () => void
  isWaitingForResponse: boolean
  setIsWaitingForResponse: (isWaiting: boolean) => void
  registerSubmitCallback: (callback: () => void) => void
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  openComposeModal: () => void
  closeComposeModal: () => void
}

const ComposeContext = createContext<ComposeContextType | undefined>(undefined)

export const ComposeProvider: Component<{ children: JSX.Element }> = ({
  children,
}) => {
  const { promptData, savePrompt } = usePromptStorage()
  const [isOpen, setIsOpen] = createSignal(false)

  // Use local state for better typing performance
  const [localMessage, setLocalMessage] = createSignal("")
  const [isInitialized, setIsInitialized] = createSignal(false)

  // Initialize with saved prompt data only once when promptData first loads
  // We do this during render to avoid createEffect synchronization issues
  if (!isInitialized && promptData) {
    if (promptData.prompt && localMessage === "") {
      setLocalMessage(promptData.prompt)
    }
    setIsInitialized(true)
  }

  // Debounced save function
  const debouncedSave = createMemo(
    () => debounce((text: string) => savePrompt(text), 1500),
    [savePrompt]
  )

  // Custom setter that updates local state immediately and debounces storage
  const setMessage = (
    (msg: string) => {
      setLocalMessage(msg)
      debouncedSave(msg)
    },
    [debouncedSave]
  )

  // Function to append text to existing message
  const appendToMessage = (
    (textToAppend: string) => {
      const newMessage = localMessage + textToAppend
      setLocalMessage(newMessage)
      debouncedSave(newMessage)
    },
    [localMessage, debouncedSave]
  )

  const submitCallback = useRef<(() => void) | null>(null)
  const registerSubmitCallback = (callback: () => void) => {
    submitCallback.current = callback
  }

  const handleSubmit = (() => {
    if (submitCallback.current) {
      submitCallback.current()
    }
  }, [])

  const openComposeModal = (() => setIsOpen(true), [])
  const closeComposeModal = (() => setIsOpen(false), [])

  const [isWaitingForResponse, setIsWaitingForResponse] = React.createSignal(false)

  return (
    <ComposeContext.Provider
      value={{
        message: localMessage,
        setMessage,
        appendToMessage,
        handleSubmit,
        isWaitingForResponse,
        setIsWaitingForResponse,
        registerSubmitCallback,
        isOpen,
        setIsOpen,
        openComposeModal,
        closeComposeModal,
      }}
    >
      {children}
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
