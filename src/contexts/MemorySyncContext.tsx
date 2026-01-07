import { Component, createContext, JSX, useContext } from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import { createMemorySync } from "@/hooks/useMemorySync"

interface SyncState {
  stage: number
}

interface MemorySyncContextType {
  syncsInProgress: Map<string, SyncState>
  triggerSync: (messageId: string) => Promise<void>
  checkStatuses: (messageIDs: string[]) => Promise<void>
  isStreaming: boolean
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

export const MemorySyncProvider: Component<MemorySyncProviderProps> = ({
  children,
}) => {
  const { isWaitingForResponse } = useComposeContext()
  const syncState = createMemorySync(isWaitingForResponse)
  const value = {
    ...syncState,
    isSyncing: syncState.syncsInProgress().size > 0,
    isStreaming: isWaitingForResponse,
  }

  return (
    <MemorySyncContext.Provider value={value}>
      {children}
    </MemorySyncContext.Provider>
  )
}
