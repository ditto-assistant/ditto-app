import { AlertTriangle, RefreshCw } from "lucide-solid"
import {
  createContext,
  ErrorBoundary,
  Index,
  JSX,
  Show,
  Suspense,
  useContext,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { applyUpdate } from "@/lib/updateService"
import { msg, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"

// Numeric const-enum pattern for O(1) array access
export const ModalId = {
  feedback: 0,
  imageViewer: 1,
  settings: 2,
  confirmationDialog: 3,
  memoryNodeViewer: 4,
  whatsNew: 5,
  tokenCheckout: 6,
  subjectViewer: 7,
  personalityAssessments: 8,
  artifacts: 9, // Artifacts hub (Library tab)
  newThread: 10,
  keyboardShortcuts: 11,
  newAgent: 12,
} as const

export type ModalId = (typeof ModalId)[keyof typeof ModalId]

const MODAL_COUNT = Object.keys(ModalId).length

type ModalRegistration = {
  component: () => JSX.Element
}

// Registry uses string keys for lazy-loaded component mapping
export type ModalRegistry = Partial<Record<ModalId, ModalRegistration>>

interface SingleModalState {
  zIndex: number
  component: () => JSX.Element
  initialTabId?: string
  openingContext?: "agent"
}

interface ModalContextType {
  createOpenHandler: (
    id: ModalId,
    initialTabId?: string,
    openingContext?: "agent"
  ) => () => void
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
  const t = useT()
  // Pre-sized array store for O(1) access by numeric ModalId
  const [modals, setModals] = createStore<(SingleModalState | undefined)[]>(
    Array(MODAL_COUNT).fill(undefined)
  )

  // Store stable references to all modal handlers
  const stableHandlers = new Map<
    ModalId,
    {
      open: (tabId?: string, openingContext?: "agent") => void
      close: () => void
      bringToFront: () => void
    }
  >()

  // Helper to get max z-index
  const getMaxZIndex = () => {
    return modals.reduce(
      (max, modal) => (modal ? Math.max(max, modal.zIndex) : max),
      0
    )
  }

  // Function to get or create a stable handler for a modal
  const getOrCreateHandlers = (id: ModalId) => {
    if (!stableHandlers.has(id)) {
      stableHandlers.set(id, {
        open: (tabId?: string, openingContext?: "agent") => {
          const registration = props.registry[id]
          if (!registration) {
            console.error(`No modal registered for id: ${id}`)
            return
          }
          // Store the component factory function to be called during render
          setModals(id, {
            component: registration.component,
            zIndex: getMaxZIndex() + 1,
            initialTabId: tabId,
            // Always write this key so a normal reopen clears agent copy.
            openingContext,
          })
        },
        close: () => {
          triggerHaptic(HapticPattern.Medium)
          setModals(id, undefined)
        },
        bringToFront: () => {
          const currentModal = modals[id]
          if (!currentModal) return

          // Find max zIndex among other modals
          const maxZIndex = modals.reduce(
            (max, modal, i) =>
              i !== id && modal ? Math.max(max, modal.zIndex) : max,
            0
          )

          if (currentModal.zIndex >= maxZIndex) return

          setModals(id, "zIndex", maxZIndex + 1)
        },
      })
    }
    return stableHandlers.get(id)!
  }

  // Factory functions that return stable handler references
  const createOpenHandler = (
    id: ModalId,
    initialTabId?: string,
    openingContext?: "agent"
  ) => {
    const handlers = getOrCreateHandlers(id)
    if (initialTabId === undefined && openingContext === undefined) {
      return handlers.open
    }
    return () => handlers.open(initialTabId, openingContext)
  }

  const createCloseHandler = (id: ModalId) => {
    return getOrCreateHandlers(id).close
  }

  const createBringToFrontHandler = (id: ModalId) => {
    return getOrCreateHandlers(id).bringToFront
  }

  const closeAllModals = () => {
    setModals(reconcile(Array(MODAL_COUNT).fill(undefined)))
  }

  const getModalState = (id: ModalId) => modals[id]

  const contextValue: ModalContextType = {
    createOpenHandler,
    createCloseHandler,
    createBringToFrontHandler,
    closeAllModals,
    getModalState,
  }

  // Error fallback for modal chunk load failures
  const modalErrorFallback = (error: Error, reset: () => void) => {
    console.error("[ModalProvider] Modal render error:", error)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) {
            closeAllModals()
            reset()
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle class="flex items-center gap-2">
              <AlertTriangle class="size-5 shrink-0" aria-hidden="true" />
              {t(msg("Couldn’t open this panel"))}
            </DialogTitle>
            <DialogDescription>
              {t(
                msg(
                  "Check your connection and try again. If the problem continues, reload Ditto."
                )
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={applyUpdate}>
              {t(msg("Reload Ditto"))}
            </Button>
            <Button onClick={reset}>
              <RefreshCw class="size-4" aria-hidden="true" />
              {t(msg("Try again"))}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <ModalContext.Provider value={contextValue}>
      {props.children}
      {/* Render modals with ErrorBoundary to catch chunk load failures*/}
      <ErrorBoundary fallback={modalErrorFallback}>
        <Index each={modals}>
          {(modal) => (
            <Show when={modal()}>
              {(m) => <Suspense>{m().component()}</Suspense>}
            </Show>
          )}
        </Index>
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
