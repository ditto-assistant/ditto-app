import { useCallback, useEffect, useRef, useState } from "react"
import { getSyncStatus, SyncStatus, startSync } from "@/api/sync"
import { useAuth } from "@/hooks/useAuth"

export const useMemorySync = (isStreaming: boolean = false) => {
  const [syncsInProgress, setSyncsInProgress] = useState<
    Map<string, SyncStatus>
  >(new Map())
  const { user } = useAuth()
  const syncsRef = useRef<Map<string, SyncStatus>>(new Map())

  // Keep ref in sync with state
  useEffect(() => {
    syncsRef.current = syncsInProgress
  }, [syncsInProgress])

  const triggerSync = useCallback(
    async (messageId: string) => {
      if (!user?.uid) return

      if (syncsInProgress.has(messageId)) {
        return
      }

      // Start the sync job on the backend
      await startSync(user.uid, messageId)

      // Add to local state to start polling, but with a slight delay to ensure
      // the message streaming is complete and the backend sync job is initiated
      setTimeout(() => {
        setSyncsInProgress((prev) =>
          new Map(prev).set(messageId, { stage: 1, status: "" })
        )
      }, 1000) // 1 second delay to ensure streaming is done
    },
    [user, syncsInProgress]
  )

  const checkStatuses = useCallback(
    async (messageIDs: string[]) => {
      if (messageIDs.length === 0 || !user?.uid) return
      const result = await getSyncStatus(user.uid, messageIDs)

      if (result.ok) {
        const statuses = result.ok
        if (statuses.size > 0) {
          setSyncsInProgress((prev) => {
            const next = new Map(prev)
            statuses.forEach((status, id) => {
              if (!next.has(id)) {
                next.set(id, status)
              }
            })
            return next
          })
        }
      }
    },
    [user]
  )

  useEffect(() => {
    let isCancelled = false
    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const pollStatuses = async () => {
      if (isCancelled) return

      // Don't poll sync status while streaming content
      if (isStreaming) {
        // Schedule a quick check when streaming might stop
        timeoutId = setTimeout(pollStatuses, 1000)
        return
      }

      // Use ref to get current syncs without causing re-renders
      const currentSyncs = syncsRef.current

      // Only poll if there are syncs in progress
      if (currentSyncs.size === 0) {
        // No active syncs, wait longer before checking again (10 seconds instead of 2)
        timeoutId = setTimeout(pollStatuses, 10000)
        return
      }

      const messageIDs = Array.from(currentSyncs.keys())
      if (!user?.uid) {
        console.error("User ID is required to get sync status")
        return
      }
      const result = await getSyncStatus(user.uid, messageIDs)

      if (isCancelled) return

      if (result.ok) {
        const statuses = result.ok
        setSyncsInProgress((prev) => {
          // Create a mutable copy to work with
          const next = new Map(prev)
          let changed = false

          // Update statuses for ongoing jobs, only if the stage is newer
          statuses.forEach((status, id) => {
            const currentStage = next.get(id)?.stage ?? 0
            const newStage = status.stage ?? 0
            if (next.has(id) && newStage > currentStage) {
              next.set(id, status)
              changed = true
            }
          })

          // Remove jobs that are no longer reported by the backend (i.e., completed and deleted)
          messageIDs.forEach((id) => {
            if (!statuses.has(id) && next.has(id)) {
              next.delete(id)
              changed = true
            }
          })

          return changed ? next : prev
        })
      }

      // Schedule the next poll with more frequent checking when syncs are active
      timeoutId = setTimeout(pollStatuses, 5000)
    }

    // Start the polling loop
    pollStatuses()

    return () => {
      isCancelled = true
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
    }
  }, [isStreaming, user?.uid]) // Include isStreaming and user to restart polling when streaming state changes

  return {
    syncsInProgress,
    triggerSync,
    checkStatuses,
  }
}
