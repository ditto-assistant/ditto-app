import { createContext, createSignal, JSX, useContext } from "solid-js"
import { Memory } from "@/api/getMemories"
import { useModal } from "./useModal"

interface MemoryNodeViewerContextType {
  nodeData: Memory | null
  setNodeData: (data: Memory | null) => void
  onDelete?: (node: Memory) => void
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

export function createMemoryNodeViewer() {
  const context = useContext(MemoryNodeViewerContext)

  if (context === undefined) {
    throw new Error(
      "createMemoryNodeViewer must be used within a MemoryNodeViewerProvider"
    )
  }

  const { createOpenHandler, createCloseHandler, getModalState } = useModal()
  const openModal = createOpenHandler("memoryNodeViewer")
  const closeModal = createCloseHandler("memoryNodeViewer")

  // Add a ref to track if a modal is already open to prevent duplicate operations
  const isModalOpenRef = createSignal(false)

  const showMemoryNode =
    ((node: Memory, deleteCallback?: (node: Memory) => void) => {
      const modalState = getModalState("memoryNodeViewer")
      const isModalActuallyOpen = !!modalState

      // Only prevent reopening if modal is actually open AND showing the same node
      if (isModalActuallyOpen && context.nodeData?.id === node.id) {
        return // Don't reopen the same node while it's already open
      }

      // If modal is closed but nodeData still has the same node, clear it first
      // This ensures React detects the change when we set it again
      if (!isModalActuallyOpen && context.nodeData?.id === node.id) {
        context.setNodeData(null)
        // Force a microtask delay to ensure React processes the null state
        Promise.resolve().then(() => {
          context.setNodeData(node)
          if (deleteCallback) {
            context.setOnDelete(() => deleteCallback)
          }
          isModalOpenRef.current = true
          openModal()
        })
        return
      }

      // Set the node data and open modal
      context.setNodeData(node)
      if (deleteCallback) {
        context.setOnDelete(() => deleteCallback)
      }
      isModalOpenRef.current = true
      openModal()
    },
    [context, openModal, getModalState])

  const hideMemoryNode =
    (() => {
      // First close the modal
      closeModal()
      isModalOpenRef.current = false

      // Clear the data immediately so the same memory can be reopened
      // The timeout was causing issues where nodeData persisted after modal closed
      context.setNodeData(null)
      context.setOnDelete(undefined)
    },
    [context, closeModal])

  return {
    ...context,
    showMemoryNode,
    hideMemoryNode,
  }
}

// Export as useMemoryNodeViewer for backward compatibility
export const useMemoryNodeViewer = createMemoryNodeViewer
