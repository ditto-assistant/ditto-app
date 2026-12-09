import { Capacitor } from "@capacitor/core"
import { useQueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { toast } from "@/lib/toast"
import { exchangeGoogleCode, getGoogleAuthURL } from "@/api/apps"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { getAPIBaseURL } from "@/firebaseConfig"
import {
  clearGoogleNativeOAuthPendingFlow,
  getGoogleRedirectUri,
  GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
  GOOGLE_OAUTH_CALLBACK_MESSAGE_TYPE,
  GOOGLE_WORKSPACE_CONNECT_SCOPES,
  parseGoogleOAuthCallbackURL,
} from "@/lib/googleOAuth"
import { isBundledDesktopOrigin } from "@/lib/connectorOAuth"
import { signInWithNativeGoogleWorkspace } from "@/lib/nativeGoogleWorkspaceAuth"

/**
 * Hook for managing the Google OAuth connect flow.
 * Web uses a popup window; native Capacitor builds exchange a Google server
 * auth code directly so they do not depend on a browser callback page.
 */
export function useGoogleOAuth() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  const [isConnecting, setIsConnecting] = createSignal(false)

  const invalidateGoogleQueries = (uid: string) => {
    queryClient.invalidateQueries({
      queryKey: ["google-status", uid],
    })
  }

  const googleOAuthStateFromURL = (authURL: string) => {
    try {
      return new URL(authURL).searchParams.get("state") ?? undefined
    } catch {
      return undefined
    }
  }

  const googleOAuthClientIdFromURL = (authURL: string) => {
    try {
      return new URL(authURL).searchParams.get("client_id") ?? undefined
    } catch {
      return undefined
    }
  }

  const connectNative = async (uid: string) => {
    const redirectUri = getGoogleRedirectUri(true, window.location.origin)
    const authURL = await getGoogleAuthURL(uid, redirectUri)
    const state = googleOAuthStateFromURL(authURL)
    const serverClientId = googleOAuthClientIdFromURL(authURL)

    if (!serverClientId) {
      throw new Error("Google sign-in failed: missing OAuth client ID.")
    }

    clearGoogleNativeOAuthPendingFlow()

    const serverAuthCode = await signInWithNativeGoogleWorkspace(
      serverClientId,
      GOOGLE_WORKSPACE_CONNECT_SCOPES
    )
    if (!serverAuthCode) {
      throw new Error("Google sign-in did not return an authorization code.")
    }

    await exchangeGoogleCode(uid, serverAuthCode, redirectUri, state)
    invalidateGoogleQueries(uid)
    toast.success(t(msg("Google account connected!")))
  }

  const connectWeb = async (uid: string) => {
    const redirectUri = getGoogleRedirectUri(false, window.location.origin)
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
      toast.error(t(msg("Popup blocked. Please allow popups for this site.")))
      setIsConnecting(false)
      return
    }

    // Listen for the callback message
    const handleMessage = async (event: MessageEvent) => {
      // Only accept messages from our own origin or the backend
      if (
        event.origin !== window.location.origin &&
        event.origin !== getAPIBaseURL()
      ) {
        return
      }

      if (event.data?.type === GOOGLE_OAUTH_CALLBACK_MESSAGE_TYPE) {
        window.removeEventListener("message", handleMessage)
        popup.close()

        const { code, error, state } = event.data
        if (error) {
          toast.error(t(msg("Google sign-in failed: {{error}}"), { error }))
          setIsConnecting(false)
          return
        }

        if (code) {
          try {
            await exchangeGoogleCode(uid, code, redirectUri, state)
            invalidateGoogleQueries(uid)
            toast.success(t(msg("Google account connected!")))
          } catch (err) {
            toast.error(
              err instanceof Error
                ? err.message
                : t(msg("Failed to connect Google account"))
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
  }

  const connectDesktop = async (uid: string) => {
    const oauthBridge = window.dittoDesktop?.oauth
    if (!oauthBridge?.authorize) {
      throw new Error("Desktop OAuth bridge is unavailable.")
    }
    const redirectUri = GOOGLE_NATIVE_HTTPS_CALLBACK_URL
    const authURL = await getGoogleAuthURL(uid, redirectUri)
    const expectedState = googleOAuthStateFromURL(authURL)

    const result = await oauthBridge.authorize({
      authorizationUrl: authURL,
      redirectUri,
    })
    if (!result.ok) {
      if (result.code !== "cancelled") {
        toast.error(t(msg("Failed to start Google sign-in")))
      }
      return
    }

    const callback = parseGoogleOAuthCallbackURL(result.callbackUrl)
    if (!callback) {
      toast.error(t(msg("Google sign-in failed: invalid callback")))
      return
    }
    if (callback.error) {
      toast.error(
        t(msg("Google sign-in failed: {{error}}"), { error: callback.error })
      )
      return
    }
    if (!expectedState || callback.state !== expectedState) {
      toast.error(t(msg("Google sign-in failed: invalid OAuth state")))
      return
    }
    if (!callback.code) {
      toast.error(t(msg("Google sign-in failed: missing authorization code")))
      return
    }

    await exchangeGoogleCode(
      uid,
      callback.code,
      redirectUri,
      callback.state ?? undefined
    )
    invalidateGoogleQueries(uid)
    toast.success(t(msg("Google account connected!")))
  }

  const connect = async () => {
    if (isConnecting()) return

    const uid = user()?.uid
    if (!uid) {
      toast.error(t(msg("Please sign in first")))
      return
    }

    setIsConnecting(true)
    try {
      if (Capacitor.isNativePlatform()) {
        await connectNative(uid)
        setIsConnecting(false)
      } else if (isBundledDesktopOrigin()) {
        await connectDesktop(uid)
        setIsConnecting(false)
      } else {
        await connectWeb(uid)
      }
    } catch (err) {
      clearGoogleNativeOAuthPendingFlow()
      toast.error(
        err instanceof Error
          ? err.message
          : t(msg("Failed to start Google sign-in"))
      )
      setIsConnecting(false)
    }
  }

  return { connect, isConnecting }
}
