import { Capacitor } from "@capacitor/core"
import { useQueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { toast } from "@/lib/toast"
import { exchangeGoogleCode, getGoogleAuthURL } from "@/api/apps"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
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
export function useGoogleOAuth(service?: "youtube" | "youtube-publish") {
  const authUrlFor = (uid: string, redirectUri: string) =>
    service
      ? getGoogleAuthURL(uid, redirectUri, service)
      : getGoogleAuthURL(uid, redirectUri)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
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
    const authURL = await authUrlFor(uid, redirectUri)
    const state = googleOAuthStateFromURL(authURL)
    const serverClientId = googleOAuthClientIdFromURL(authURL)

    if (!serverClientId) {
      throw new Error("Google sign-in failed: missing OAuth client ID.")
    }

    clearGoogleNativeOAuthPendingFlow()

    const scopes = service
      ? (new URL(authURL).searchParams.get("scope") ?? "")
          .split(/\s+/)
          .filter(Boolean)
      : GOOGLE_WORKSPACE_CONNECT_SCOPES
    if (!scopes.length)
      throw new Error("Google sign-in failed: missing OAuth scopes.")
    const serverAuthCode = await signInWithNativeGoogleWorkspace(
      serverClientId,
      scopes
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
    const authURL = await authUrlFor(uid, redirectUri)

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

  const connectDesktop = async (
    uid: string,
    { forcePopup = false }: { forcePopup?: boolean } = {}
  ) => {
    const oauthBridge = window.dittoDesktop?.oauth
    if (!oauthBridge?.authorize) {
      throw new Error("Desktop OAuth bridge is unavailable.")
    }
    const redirectUri = GOOGLE_NATIVE_HTTPS_CALLBACK_URL
    const authURL = await authUrlFor(uid, redirectUri)
    const expectedState = googleOAuthStateFromURL(authURL)
    const useSystemBrowser = !forcePopup && desktopSystemBrowserOAuth()

    const result = await oauthBridge.authorize({
      authorizationUrl: authURL,
      redirectUri,
      ...(useSystemBrowser
        ? { mode: "system-browser" as const, fallbackToPopup: true }
        : {}),
    })
    if (!result.ok) {
      if (result.code === "state_mismatch") {
        toast.error(t(msg("Google sign-in failed: invalid OAuth state")))
      } else if (result.code === "invalid") {
        toast.error(t(msg("Failed to start Google sign-in")))
      } else if (result.code !== "cancelled") {
        if (useSystemBrowser) {
          toast.error(
            t(
              msg(
                "Browser sign-in didn't return to Ditto. You can retry in an in-app window."
              )
            ),
            {
              action: {
                label: t(msg("Use in-app window")),
                onClick: () => void runConnect({ forcePopup: true }),
              },
            }
          )
        } else {
          toast.error(t(msg("Failed to start Google sign-in")))
        }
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

  const runConnect = async (options?: { forcePopup?: boolean }) => {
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
        await connectDesktop(uid, options)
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

  const connect = () => runConnect()

  return { connect, isConnecting }
}
