import { createQuery, useQueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { connectCursor, disconnectCursor, getCursorStatus } from "@/api/cursor"
import { useAuth } from "@/hooks/useAuth"

export function useCursorStatus() {
  const { user } = useAuth()
  return createQuery(() => ({
    queryKey: ["cursor-status", user()?.uid],
    queryFn: () => getCursorStatus(user()!.uid),
    enabled: !!user()?.uid,
    staleTime: 30_000,
    retry: false,
  }))
}

export function useCursorConnection() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [isConnecting, setIsConnecting] = createSignal(false)
  const [isDisconnecting, setIsDisconnecting] = createSignal(false)

  const invalidate = (uid: string) =>
    queryClient.invalidateQueries({ queryKey: ["cursor-status", uid] })

  const connect = async (apiKey: string) => {
    const uid = user()?.uid
    if (!uid) {
      toast.error("Please sign in first")
      return false
    }

    setIsConnecting(true)
    try {
      await connectCursor(uid, apiKey)
      invalidate(uid)
      toast.success("Cursor connected")
      return true
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to connect Cursor"
      )
      return false
    } finally {
      setIsConnecting(false)
    }
  }

  const disconnect = async () => {
    const uid = user()?.uid
    if (!uid) return

    setIsDisconnecting(true)
    try {
      await disconnectCursor(uid)
      invalidate(uid)
      toast.success("Cursor disconnected")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect Cursor"
      )
    } finally {
      setIsDisconnecting(false)
    }
  }

  return { connect, disconnect, isConnecting, isDisconnecting }
}
