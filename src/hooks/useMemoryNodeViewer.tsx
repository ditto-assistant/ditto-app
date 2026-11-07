import {
  Accessor,
  Component,
  createContext,
  createEffect,
  createSignal,
  useContext,
} from "solid-js"
import { createStore } from "solid-js"
import { Memory } from "@/api/getMemories"
import { track } from "@/lib/analytics"
import { ModalId, useModal } from "./useModal"
import type { JSX } from "@solidjs/web"

// Store for memory link state - shared across components
// Using a store instead of signals for cleaner state management
interface MemoryLinkStore {
  pendingMemory: Memory | null
  nodeData: Memory | null
}

const [memoryLinkStore, setMemoryLinkStore] = createStore<MemoryLinkStore>({
  pendingMemory: null,
  nodeData: null,
})

// Export store accessors for use in other components
export const getMemoryLinkStore = () => memoryLinkStore
export const setPendingMemory = (memory: Memory | null) =>
  setMemoryLinkStore((draft) => {
    draft.pendingMemory = memory
  })
export const setNodeData = (data: Memory | null) =>
  setMemoryLinkStore((draft) => {
    draft.nodeData = data
  })

interface MemoryNodeViewerContextType {
  nodeData: Accessor<Memory | null>
  setNodeData: (data: Memory | null) => void
  onDelete: Accessor<((node: Memory) => void) | undefined>
  setOnDelete: (callback: ((node: Memory) => void) | undefined) => void
}

const MemoryNodeViewerContext =
  createContext<MemoryNodeViewerContextType | null>(null)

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
    <MemoryNodeViewerContext
      value={{
        nodeData,
        setNodeData,
        onDelete,
        setOnDelete,
      }}
    >
      {children}
    </MemoryNodeViewerContext>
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
  createEffect(
    () => memoryLinkStore.pendingMemory,
    (pending) => {
      if (pending?.id) {
        // Clear pending and set as current node data atomically
        setMemoryLinkStore((draft) => {
          draft.pendingMemory = null
          draft.nodeData = pending
        })
        openModal()
      } else if (pending && !pending.id) {
        // Bad data — clear pending without opening modal
        setMemoryLinkStore((draft) => {
          draft.pendingMemory = null
        })
      }
    }
  )

  return null
}

/**
 * Create a memory node viewer hook.
 * @param options.optional - If true, returns a no-op version when used outside the provider (useful for portals)
 */
export function createMemoryNodeViewer(options?: { optional?: boolean }) {
  const context = useContext(MemoryNodeViewerContext)

  if (context === null) {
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

    // If modal is closed but nodeData still has the same node, publish the node and open together
    if (!isModalActuallyOpen && currentNodeData?.id === node.id) {
      context.setNodeData(node)
      if (deleteCallback) {
        context.setOnDelete(() => deleteCallback)
      }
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
