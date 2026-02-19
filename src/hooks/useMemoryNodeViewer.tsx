import {
  Accessor,
  batch,
  Component,
  createContext,
  createEffect,
  createSignal,
  JSX,
  useContext,
} from "solid-js"
import { createStore } from "solid-js/store"
import { Memory } from "@/api/getMemories"
import { track } from "@/lib/analytics"
import { ModalId, useModal } from "./useModal"

// Module-level signal for node data shown in MemoryNodeModal.
// Using a signal (not store property) for reliable reactive tracking in createMemo —
// the original "working memory links" approach (see git: 6d0bb43).
const [_linkNodeData, _setLinkNodeData] = createSignal<Memory | null>(null)
export const getLinkNodeData = _linkNodeData
export const setLinkNodeData = (data: Memory | null) => _setLinkNodeData(data)

// Store for pending memory from memory link clicks (MarkdownRenderer, SeedMemories, etc.)
interface MemoryLinkStore {
  pendingMemory: Memory | null
  // nodeData is now a module-level signal (getLinkNodeData) for reliable reactivity
}

const [memoryLinkStore, setMemoryLinkStore] = createStore<MemoryLinkStore>({
  pendingMemory: null,
})

// Export store accessors for use in other components
export const getMemoryLinkStore = () => memoryLinkStore
export const setPendingMemory = (memory: Memory | null) =>
  setMemoryLinkStore("pendingMemory", memory)
// setNodeData kept for backward compat (MemoryNodeModal uses it on delete)
export const setNodeData = (data: Memory | null) => _setLinkNodeData(data)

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
 * Must be rendered inside ModalProvider.
 * Watches the memoryLinkStore for pending memories and opens the modal.
 */
export const MemoryLinkHandler: Component = () => {
  const { createOpenHandler } = useModal()
  const openModal = createOpenHandler(ModalId.memoryNodeViewer)

  // Watch the store for pending memory and open modal when set.
  // Guard: only open the modal if the memory has a valid id — avoids
  // opening a blank modal when the fetch result is malformed or empty.
  createEffect(() => {
    const pending = memoryLinkStore.pendingMemory
    if (pending?.id) {
      // Clear pending and set the signal-based node data, then open modal
      setMemoryLinkStore("pendingMemory", null)
      _setLinkNodeData(pending)
      openModal()
    } else if (pending && !pending.id) {
      // Bad data — clear pending without opening modal
      setMemoryLinkStore("pendingMemory", null)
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
  const openModal = createOpenHandler(ModalId.memoryNodeViewer)
  const closeModal = createCloseHandler(ModalId.memoryNodeViewer)

  // Add a ref to track if a modal is already open to prevent duplicate operations
  const isModalOpenRef = createSignal(false)

  const showMemoryNode = (
    node: Memory,
    deleteCallback?: (node: Memory) => void
  ) => {
    track("memory_detail", { action: "view" })
    const modalState = getModalState(ModalId.memoryNodeViewer)
    const isModalActuallyOpen = !!modalState
    const currentNodeData = context.nodeData()

    // Only prevent reopening if modal is actually open AND showing the same node
    if (isModalActuallyOpen && currentNodeData?.id === node.id) {
      return // Don't reopen the same node while it's already open
    }

    // If modal is closed but nodeData still has the same node, use batch for atomic updates
    if (!isModalActuallyOpen && currentNodeData?.id === node.id) {
      batch(() => {
        context.setNodeData(node)
        if (deleteCallback) {
          context.setOnDelete(() => deleteCallback)
        }
      })
      isModalOpenRef[1](true)
      openModal()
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

/** @public - Used by MemoryNodeModal */
export const useMemoryNodeViewer = createMemoryNodeViewer
