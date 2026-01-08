import {
  createContext,
  createSignal,
  For,
  JSX,
  Suspense,
  useContext,
} from "solid-js"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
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

interface ModalState {
  modals: {
    [key in ModalId]?: SingleModalState
  }
}

export interface SingleModalState {
  zIndex: number
  component: () => JSX.Element
  initialTabId?: string
}

type ModalAction =
  | {
      type: "OPEN_MODAL"
      id: ModalId
      component: () => JSX.Element
      initialTabId?: string
    }
  | { type: "CLOSE_MODAL"; id: ModalId }
  | { type: "CLOSE_ALL" }
  | { type: "BRING_TO_FRONT"; id: ModalId }

const modalReducer = (state: ModalState, action: ModalAction): ModalState => {
  switch (action.type) {
    case "OPEN_MODAL": {
      // Calculate the highest z-index among all modals
      const maxZIndex = Object.values(state.modals)
        .map((modal) => modal?.zIndex || 0)
        .reduce((max, current) => Math.max(max, current), 0)

      return {
        ...state,
        modals: {
          ...state.modals,
          [action.id]: {
            component: action.component,
            zIndex: maxZIndex + 1, // Set z-index higher than any existing modal
            initialTabId: action.initialTabId,
          },
        },
      }
    }

    case "CLOSE_MODAL":
      if (!state.modals[action.id]) {
        return state
      }

      const { [action.id]: _, ...remainingModals } = state.modals
      return {
        ...state,
        modals: remainingModals,
      }

    case "CLOSE_ALL": {
      // Only update if there are open modals
      const hasOpenModals = Object.keys(state.modals).length > 0
      if (!hasOpenModals) return state

      return { ...state, modals: {} }
    }

    case "BRING_TO_FRONT": {
      const currentModal = state.modals[action.id]
      if (!currentModal) return state

      // Find the highest z-index from other modals
      const otherModals = Object.entries(state.modals)
        .filter(([id]) => id !== action.id)
        .map(([, modal]) => modal)

      const maxZIndex = otherModals.reduce(
        (max, modal) => Math.max(max, modal?.zIndex || 0),
        0
      )

      // Only update if the modal's z-index isn't already higher than others
      const currentZIndex = currentModal.zIndex || 0
      if (currentZIndex >= maxZIndex) return state

      return {
        ...state,
        modals: {
          ...state.modals,
          [action.id]: {
            ...currentModal,
            zIndex: maxZIndex + 1,
          },
        },
      }
    }

    default:
      return state
  }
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

  return (
    <ModalContext.Provider value={contextValue}>
      {props.children}
      <For each={Object.entries(modals())}>
        {([id, modal]) => (
          <Suspense fallback={<LoadingSpinner />}>{modal.component()}</Suspense>
        )}
      </For>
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
