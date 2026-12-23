import { Capacitor } from "@capacitor/core"
import { InAppBrowser } from "@capacitor/inappbrowser"
import { useNavigate } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import { createSignal, onSettled, Show } from "solid-js"
import { toast } from "@/lib/toast"
import { exchangeGoogleCode } from "@/api/apps"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { resolveOAuthReturnUrl } from "@/lib/desktopOAuthReturn"
import {
  consumeGoogleNativeOAuthPendingFlow,
  createGoogleNativeCallbackURL,
  GOOGLE_OAUTH_CALLBACK_MESSAGE_TYPE,
  parseGoogleOAuthCallbackSearch,
} from "@/lib/googleOAuth"

/**
 * Handles the Google OAuth redirect callback.
 * Web popup callbacks post the authorization result to the opener; native
 * callbacks finish the stored app flow or hand off to the custom URL scheme.
 */
export default function GoogleOAuthCallback() {
  const t = useT()
  const [message, setMessage] = createSignal(
    t(msg("Connecting Google account..."))
  )
  const [nativeReturnURL, setNativeReturnURL] = createSignal<string | null>(
    null
  )
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { user } = useAuth()

  const returnToAppsSettings = () => {
    navigate("/?openModal=settings&openTab=apps", { replace: true })
  }

  const closeNativeBrowser = async () => {
    try {
      await InAppBrowser.close()
    } catch {
      // The callback may already be in the app, or the browser may be external.
    }
  }

  const completeNativeCallbackInApp = async () => {
    const callback = parseGoogleOAuthCallbackSearch(window.location.search)

    const pendingFlow = consumeGoogleNativeOAuthPendingFlow()
    if (!pendingFlow) return false

    setMessage(t(msg("Finishing Google connection...")))

    if (callback.error) {
      toast.error(
        t(msg("Google sign-in failed: {{error}}"), { error: callback.error })
      )
      await closeNativeBrowser()
      returnToAppsSettings()
      return true
    }

    if (!callback.code) {
      toast.error(t(msg("Google sign-in failed: missing authorization code")))
      await closeNativeBrowser()
      returnToAppsSettings()
      return true
    }

    try {
      const activeUserId = user()?.uid
      await exchangeGoogleCode(
        activeUserId ?? pendingFlow.userId,
        callback.code,
        pendingFlow.redirectUri,
        callback.state ?? undefined
      )
      queryClient.invalidateQueries({
        queryKey: ["google-status", activeUserId ?? pendingFlow.userId],
      })
      toast.success(t(msg("Google account connected!")))
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t(msg("Failed to connect Google account"))
      )
    }

    await closeNativeBrowser()
    returnToAppsSettings()
    return true
  }

  onSettled(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const error = params.get("error")
    // Echo back Google's `state` so the opener can forward it to the backend,
    // which now requires + verifies it (CSRF protection on the connect flow).
    const state = params.get("state")

    if (window.opener) {
      window.opener.postMessage(
        { type: GOOGLE_OAUTH_CALLBACK_MESSAGE_TYPE, code, error, state },
        window.location.origin
      )
      setMessage(t(msg("Returning to Ditto...")))
      window.close()
      return
    }

    if (Capacitor.isNativePlatform()) {
      void completeNativeCallbackInApp().then((handled) => {
        if (!handled) {
          setMessage(t(msg("Returning to Ditto...")))
          returnToAppsSettings()
        }
      })
      return
    }

    const returnURL = resolveOAuthReturnUrl({
      hostedCallbackUrl: window.location.href,
      nativeMobileUrl: createGoogleNativeCallbackURL(window.location.search),
    })
    setNativeReturnURL(returnURL)
    setMessage(t(msg("Returning to Ditto...")))
    window.location.replace(returnURL)

    window.setTimeout(() => {
      setMessage(t(msg("Return to Ditto to finish connecting Google.")))
    }, 1000)
  })

  return (
    <div class="flex h-screen items-center justify-center p-6">
      <div class="flex max-w-sm flex-col items-center gap-4 text-center">
        <p class="text-muted-foreground">{message()}</p>
        <Show when={nativeReturnURL()}>
          {(url) => (
            <a
              class="inline-flex min-h-11 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
              href={url()}
            >
              <T>Continue</T>
            </a>
          )}
        </Show>
      </div>
    </div>
  )
}
