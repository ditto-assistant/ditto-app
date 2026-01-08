import { Accessor, Component, createContext, JSX, useContext } from "solid-js"
import { SyncStatus } from "@/api/sync"
import { useComposeContext } from "@/contexts/ComposeContext"
import { createMemorySync } from "@/hooks/useMemorySync"

interface MemorySyncContextType {
  syncsInProgress: Accessor<Map<string, SyncStatus>>
  triggerSync: (messageId: string) => Promise<void>
  checkStatuses: (messageIDs: string[]) => Promise<void>
  isStreaming: Accessor<boolean>
}

const MemorySyncContext = createContext<MemorySyncContextType | undefined>(
  undefined
)

export const createMemorySyncContext = () => {
  const context = useContext(MemorySyncContext)
  if (context === undefined) {
    throw new Error(
      "createMemorySyncContext must be used within a MemorySyncProvider"
    )
  }
  return context
}

interface MemorySyncProviderProps {
  children: JSX.Element
}

export const MemorySyncProvider: Component<MemorySyncProviderProps> = (
  props
) => {
  const { isWaitingForResponse } = useComposeContext()
  // Pass the accessor function, not the called value, to maintain reactivity
  const syncState = createMemorySync(isWaitingForResponse)
  const value: MemorySyncContextType = {
    syncsInProgress: syncState.syncsInProgress,
    triggerSync: syncState.triggerSync,
    checkStatuses: syncState.checkStatuses,
    isStreaming: isWaitingForResponse,
  }

  return (
    <MemorySyncContext.Provider value={value}>
      {props.children}
    </MemorySyncContext.Provider>
  )
}
