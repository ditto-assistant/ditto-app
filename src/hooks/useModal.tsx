import { AlertTriangle, RefreshCw } from "lucide-solid"
import {
  createContext,
  createSignal,
  ErrorBoundary,
  For,
  JSX,
  Suspense,
  useContext,
} from "solid-js"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"

export type ModalId =
  | "feedback"
  | "memoryNetwork"
  | "imageViewer"
  | "settings"
  | "confirmationDialog"
  | "memoryNodeViewer"
  | "whatsNew"
  | "tokenCheckout"
  | "memories"
  | "personalityAssessments"
type ModalRegistration = {
  component: () => JSX.Element
}

export type ModalRegistry = Partial<Record<ModalId, ModalRegistration>>

export interface SingleModalState {
  zIndex: number
  component: () => JSX.Element
  initialTabId?: string
}

interface ModalContextType {
  createOpenHandler: (id: ModalId, initialTabId?: string) => () => void
  createCloseHandler: (id: ModalId) => () => void
  createBringToFrontHandler: (id: ModalId) => () => void
  closeAllModals: () => void
  getModalState: (id: ModalId) => SingleModalState | undefined
}

const ModalContext = createContext<ModalContextType | null>(null)

interface ModalProviderProps {
  children: JSX.Element
  registry: ModalRegistry
}

export function ModalProvider(props: ModalProviderProps) {
  const [modals, setModals] = createSignal<{
    [key in ModalId]?: SingleModalState
  }>({})

  // Store stable references to all modal handlers
  const stableHandlers = new Map<
    ModalId,
    {
      open: (tabId?: string) => void
      close: () => void
      bringToFront: () => void
    }
  >()

  // Helper to get max z-index
  const getMaxZIndex = () => {
    const currentModals = modals()
    return Object.values(currentModals)
      .map((modal) => modal?.zIndex || 0)
      .reduce((max, current) => Math.max(max, current), 0)
  }

  // Function to get or create a stable handler for a modal
  const getOrCreateHandlers = (id: ModalId) => {
    if (!stableHandlers.has(id)) {
      stableHandlers.set(id, {
        open: (tabId?: string) => {
          const registration = props.registry[id]
          if (!registration) {
            console.error(`No modal registered for id: ${id}`)
            return
          }
          // Store the component factory function to be called during render
          setModals((prev) => ({
            ...prev,
            [id]: {
              component: registration.component,
              zIndex: getMaxZIndex() + 1,
              initialTabId: tabId,
            },
          }))
        },
        close: () => {
          triggerHaptic(HapticPattern.Medium)
          setModals((prev) => {
            const { [id]: _, ...rest } = prev
            return rest
          })
        },
        bringToFront: () => {
          setModals((prev) => {
            const currentModal = prev[id]
            if (!currentModal) return prev

            const otherModals = Object.entries(prev)
              .filter(([key]) => key !== id)
              .map(([, modal]) => modal)

            const maxZIndex = otherModals.reduce(
              (max, modal) => Math.max(max, modal?.zIndex || 0),
              0
            )

            if ((currentModal.zIndex || 0) >= maxZIndex) return prev

            return {
              ...prev,
              [id]: {
                ...currentModal,
                zIndex: maxZIndex + 1,
              },
            }
          })
        },
      })
    }
    return stableHandlers.get(id)!
  }

  // Factory functions that return stable handler references
  const createOpenHandler = (id: ModalId, initialTabId?: string) => {
    const handlers = getOrCreateHandlers(id)
    if (initialTabId === undefined) {
      return handlers.open
    }
    return () => handlers.open(initialTabId)
  }

  const createCloseHandler = (id: ModalId) => {
    return getOrCreateHandlers(id).close
  }

  const createBringToFrontHandler = (id: ModalId) => {
    return getOrCreateHandlers(id).bringToFront
  }

  const closeAllModals = () => {
    setModals({})
  }

  const getModalState = (id: ModalId) => modals()[id]

  const contextValue: ModalContextType = {
    createOpenHandler,
    createCloseHandler,
    createBringToFrontHandler,
    closeAllModals,
    getModalState,
  }

  // Error fallback for modal chunk load failures
  const modalErrorFallback = (error: Error, reset: () => void) => (
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
      <div class="bg-background border border-destructive/30 rounded-lg p-6 max-w-md mx-4 shadow-lg">
        <div class="flex items-center gap-3 mb-4">
          <div class="p-2 bg-destructive/10 rounded-full">
            <AlertTriangle class="h-6 w-6 text-destructive" />
          </div>
          <h3 class="text-lg font-semibold text-foreground">
            Failed to Load Modal
          </h3>
        </div>
        <p class="text-sm text-muted-foreground mb-4">
          There was an error loading this component. This may be due to a
          network issue or an outdated app version.
        </p>
        <div class="flex gap-3">
          <button
            onClick={() => {
              reset()
              closeAllModals()
            }}
            class="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors"
          >
            <RefreshCw class="h-4 w-4" />
            Retry
          </button>
          <button
            onClick={() => window.location.reload()}
            class="flex-1 px-4 py-2 border border-border rounded-md hover:bg-muted transition-colors"
          >
            Reload App
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <ModalContext.Provider value={contextValue}>
      {props.children}
      {/* Render modals with ErrorBoundary and Suspense to prevent blocking on data queries */}
      <ErrorBoundary fallback={modalErrorFallback}>
        <Suspense>
          <For each={Object.entries(modals())}>
            {([id, modal]) => modal.component()}
          </For>
        </Suspense>
      </ErrorBoundary>
    </ModalContext.Provider>
  )
}

export function useModal() {
  const context = useContext(ModalContext)

  if (!context) {
    throw new Error("useModal must be used within a ModalProvider")
  }
  return context
}

export const DEFAULT_MODAL_STATE: SingleModalState = {
  component: () => null,
  zIndex: 1,
  initialTabId: undefined,
}
