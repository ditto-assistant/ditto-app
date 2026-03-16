import { useQueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { exchangeGoogleCode, getGoogleAuthURL } from "@/api/apps"
import { useAuth } from "@/hooks/useAuth"
import { BASE_URL, getOAuthRedirectOrigin } from "@/firebaseConfig"

/**
 * Hook for managing the Google OAuth popup flow.
 * Opens a popup window to Google's consent screen,
 * handles the callback, and refreshes status.
 */
export function useGoogleOAuth() {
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
      const redirectUri = `${getOAuthRedirectOrigin()}/google/callback`
      const authURL = await getGoogleAuthURL(uid, redirectUri)

      // Open popup
      const width = 600
      const height = 700
      const left = window.screenX + (window.outerWidth - width) / 2
      const top = window.screenY + (window.outerHeight - height) / 2
      const popup = window.open(
        authURL,
        "google-oauth",
        `width=${width},height=${height},left=${left},top=${top},popup=1`
      )

      if (!popup) {
        toast.error("Popup blocked. Please allow popups for this site.")
        setIsConnecting(false)
        return
      }

      // Listen for the callback message
      const oauthOrigin = getOAuthRedirectOrigin()
      const handleMessage = async (event: MessageEvent) => {
        // Accept messages from our own origin, the canonical OAuth origin, or the backend
        if (
          event.origin !== window.location.origin &&
          event.origin !== oauthOrigin &&
          event.origin !== BASE_URL
        ) {
          return
        }

        if (event.data?.type === "google-oauth-callback") {
          window.removeEventListener("message", handleMessage)
          popup.close()

          const { code, error } = event.data
          if (error) {
            toast.error(`Google sign-in failed: ${error}`)
            setIsConnecting(false)
            return
          }

          if (code) {
            try {
              await exchangeGoogleCode(uid, code, redirectUri)
              queryClient.invalidateQueries({
                queryKey: ["google-status", uid],
              })
              toast.success("Google account connected!")
            } catch (err) {
              toast.error(
                err instanceof Error
                  ? err.message
                  : "Failed to connect Google account"
              )
            }
          }
          setIsConnecting(false)
        }
      }

      window.addEventListener("message", handleMessage)

      // Poll for popup close (in case user closes it manually)
      const pollTimer = setInterval(() => {
        if (popup.closed) {
          clearInterval(pollTimer)
          window.removeEventListener("message", handleMessage)
          setIsConnecting(false)
        }
      }, 500)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to start Google sign-in"
      )
      setIsConnecting(false)
    }
  }

  return { connect, isConnecting }
}
