import { createQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import {
  disconnectGitHub,
  exchangeGitHubCode,
  getGitHubAuthURL,
  getGitHubStatus,
  listGitHubRepos,
} from "@/api/github"
import { useAuth } from "@/hooks/useAuth"

export function useGitHubStatus() {
  const { user } = useAuth()
  return createQuery(() => ({
    queryKey: ["github-status", user()?.uid],
    queryFn: () => getGitHubStatus(user()!.uid),
    enabled: !!user()?.uid,
    staleTime: 30_000,
  }))
}

type UseGitHubReposOptions = {
  enabled?: boolean | Accessor<boolean>
}

function resolveEnabled(enabled: UseGitHubReposOptions["enabled"]) {
  return typeof enabled === "function" ? enabled() : (enabled ?? true)
}

export function useGitHubRepos(options: UseGitHubReposOptions = {}) {
  const { user } = useAuth()
  const status = useGitHubStatus()
  return createQuery(() => ({
    queryKey: ["github-repos", user()?.uid],
    queryFn: () => listGitHubRepos(user()!.uid),
    enabled:
      resolveEnabled(options.enabled) &&
      !!user()?.uid &&
      !status.isLoading &&
      !status.isPending &&
      !!status.data?.connected,
    staleTime: 60_000,
  }))
}

export function useGitHubOAuth() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [isConnecting, setIsConnecting] = createSignal(false)

  const connect = async () => {
    const uid = user()?.uid
    if (!uid) {
      toast.error("Please sign in first")
      return
    }

    setIsConnecting(true)
    try {
      const redirectUri = `${window.location.origin}/github/callback`
      const { url, state } = await getGitHubAuthURL(uid, redirectUri)

      const width = 600
      const height = 700
      const left = window.screenX + (window.outerWidth - width) / 2
      const top = window.screenY + (window.outerHeight - height) / 2
      const popup = window.open(
        url,
        "github-oauth",
        `width=${width},height=${height},left=${left},top=${top},popup=1`
      )

      if (!popup) {
        toast.error("Popup blocked. Please allow popups for this site.")
        setIsConnecting(false)
        return
      }

      const handleMessage = async (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return
        if (event.data?.type !== "github-oauth-callback") return

        window.removeEventListener("message", handleMessage)
        popup.close()

        const { code, error } = event.data
        if (error) {
          toast.error(`GitHub sign-in failed: ${error}`)
          setIsConnecting(false)
          return
        }

        if (code) {
          try {
            await exchangeGitHubCode(uid, code, state, redirectUri)
            queryClient.invalidateQueries({
              queryKey: ["github-status", uid],
            })
            queryClient.invalidateQueries({
              queryKey: ["github-repos", uid],
            })
            toast.success("GitHub connected!")
          } catch (err) {
            toast.error(
              err instanceof Error ? err.message : "Failed to connect GitHub"
            )
          }
        }
        setIsConnecting(false)
      }

      window.addEventListener("message", handleMessage)

      const pollTimer = setInterval(() => {
        if (popup.closed) {
          clearInterval(pollTimer)
          window.removeEventListener("message", handleMessage)
          setIsConnecting(false)
        }
      }, 500)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to start GitHub sign-in"
      )
      setIsConnecting(false)
    }
  }

  const disconnect = async () => {
    const uid = user()?.uid
    if (!uid) return
    try {
      await disconnectGitHub(uid)
      queryClient.invalidateQueries({ queryKey: ["github-status", uid] })
      queryClient.invalidateQueries({ queryKey: ["github-repos", uid] })
      toast.success("GitHub disconnected")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect GitHub"
      )
    }
  }

  return { connect, disconnect, isConnecting }
}
