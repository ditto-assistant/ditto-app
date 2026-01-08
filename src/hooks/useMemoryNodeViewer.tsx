import {
  Accessor,
  Component,
  createContext,
  createEffect,
  createSignal,
  JSX,
  onCleanup,
  onMount,
  useContext,
} from "solid-js"
import { Memory } from "@/api/getMemories"
import { useModal } from "./useModal"

// Global signal for memory link clicks from MarkdownRenderer
// This allows MarkdownRenderer to trigger memory viewing without needing direct context access
const [pendingMemoryFromMarkdown, setPendingMemoryFromMarkdown] = createSignal<{
  memory: Memory
  timestamp: number
} | null>(null)

// Global signal for node data to be shown in the modal
// This bypasses context timing issues with MemoryLinkHandler
const [globalNodeData, setGlobalNodeData] = createSignal<Memory | null>(null)

export { setPendingMemoryFromMarkdown, globalNodeData, setGlobalNodeData }

interface MemoryNodeViewerContextType {
  nodeData: Accessor<Memory | null>
  setNodeData: (data: Memory | null) => void
  onDelete: Accessor<((node: Memory) => void) | undefined>
  setOnDelete: (callback: ((node: Memory) => void) | undefined) => void
}

const MemoryNodeViewerContext = createContext<
  MemoryNodeViewerContextType | undefined
>(undefined)

export function MemoryNodeViewerProvider({
  children,
}: {
  children: JSX.Element
}) {
  const [nodeData, setNodeData] = createSignal<Memory | null>(null)
  const [onDelete, setOnDelete] = createSignal<
    ((node: Memory) => void) | undefined
  >(undefined)

  // Note: This provider only stores data. Modal opening is handled by MemoryLinkHandler
  // which must be rendered inside ModalProvider.

  return (
    <MemoryNodeViewerContext.Provider
      value={{
        nodeData,
        setNodeData,
        onDelete,
        setOnDelete,
      }}
    >
      {children}
    </MemoryNodeViewerContext.Provider>
  )
}

/**
 * Component that handles memory link clicks from MarkdownRenderer.
 * Must be rendered inside both MemoryNodeViewerProvider and ModalProvider.
 */
export const MemoryLinkHandler: Component = () => {
  const { createOpenHandler } = useModal()
  const openModal = createOpenHandler("memoryNodeViewer")

  // Listen for custom event from MarkdownRenderer instead of relying on signal
  // This avoids HMR issues with module-level signals
  onMount(() => {
    const handleMemoryLinkEvent = (event: CustomEvent<Memory>) => {
      setGlobalNodeData(event.detail)
      openModal()
    }

    window.addEventListener(
      "memory-link-click",
      handleMemoryLinkEvent as EventListener
    )

    onCleanup(() => {
      window.removeEventListener(
        "memory-link-click",
        handleMemoryLinkEvent as EventListener
      )
    })
  })

  // Also keep signal-based approach as fallback for non-HMR scenarios
  createEffect(() => {
    const pending = pendingMemoryFromMarkdown()
    if (pending) {
      setPendingMemoryFromMarkdown(null)
      setGlobalNodeData(pending.memory)
      openModal()
    }
  })

  return null
}

/**
 * Create a memory node viewer hook.
 * @param options.optional - If true, returns a no-op version when used outside the provider (useful for portals)
 */
export function createMemoryNodeViewer(options?: { optional?: boolean }) {
  const context = useContext(MemoryNodeViewerContext)

  if (context === undefined) {
    if (options?.optional) {
      // Return a no-op version for use outside the provider (e.g., in portals)
      return {
        nodeData: () => null,
        setNodeData: () => {},
        onDelete: () => undefined,
        setOnDelete: () => {},
        showMemoryNode: () => {},
        hideMemoryNode: () => {},
        isAvailable: false,
      }
    }
    throw new Error(
      "createMemoryNodeViewer must be used within a MemoryNodeViewerProvider"
    )
  }

  const { createOpenHandler, createCloseHandler, getModalState } = useModal()
  const openModal = createOpenHandler("memoryNodeViewer")
  const closeModal = createCloseHandler("memoryNodeViewer")

  // Add a ref to track if a modal is already open to prevent duplicate operations
  const isModalOpenRef = createSignal(false)

  const showMemoryNode = (
    node: Memory,
    deleteCallback?: (node: Memory) => void
  ) => {
    const modalState = getModalState("memoryNodeViewer")
    const isModalActuallyOpen = !!modalState
    const currentNodeData = context.nodeData()

    // Only prevent reopening if modal is actually open AND showing the same node
    if (isModalActuallyOpen && currentNodeData?.id === node.id) {
      return // Don't reopen the same node while it's already open
    }

    // If modal is closed but nodeData still has the same node, clear it first
    // This ensures SolidJS detects the change when we set it again
    if (!isModalActuallyOpen && currentNodeData?.id === node.id) {
      context.setNodeData(null)
      // Force a microtask delay to ensure SolidJS processes the null state
      Promise.resolve().then(() => {
        context.setNodeData(node)
        if (deleteCallback) {
          context.setOnDelete(() => deleteCallback)
        }
        isModalOpenRef[1](true)
        openModal()
      })
      return
    }

    // Set the node data and open modal
    context.setNodeData(node)
    if (deleteCallback) {
      context.setOnDelete(() => deleteCallback)
    }
    isModalOpenRef[1](true)
    openModal()
  }

  const hideMemoryNode = () => {
    // First close the modal
    closeModal()
    isModalOpenRef[1](false)

    // Clear the data immediately so the same memory can be reopened
    // The timeout was causing issues where nodeData persisted after modal closed
    context.setNodeData(null)
    context.setOnDelete(undefined)
  }

  return {
    ...context,
    showMemoryNode,
    hideMemoryNode,
    isAvailable: true,
  }
}

// Export as useMemoryNodeViewer for backward compatibility
export const useMemoryNodeViewer = createMemoryNodeViewer
