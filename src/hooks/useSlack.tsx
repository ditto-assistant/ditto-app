import { App } from "@capacitor/app"
import { Capacitor, type PluginListenerHandle } from "@capacitor/core"
import {
  DefaultWebViewOptions,
  InAppBrowser,
  iOSViewStyle,
} from "@capacitor/inappbrowser"
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { createSignal, onCleanup } from "solid-js"
import { toast } from "@/lib/toast"
import {
  deleteSlackInstall,
  exchangeSlackCode,
  getSlackAuthURL,
  getSlackStatus,
  type SlackInstallPatch,
  type SlackStatus,
  updateSlackInstall,
} from "@/api/slack"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { notifyError, workflowInvalidReason } from "@/lib/errors"
import {
  getSlackRedirectUri,
  parseSlackOAuthCallbackURL,
  SLACK_NATIVE_HTTPS_CALLBACK_URL,
  SLACK_OAUTH_CALLBACK_MESSAGE_TYPE,
} from "@/lib/slackOAuth"
import { isBundledDesktopOrigin } from "@/lib/connectorOAuth"

export function useSlackStatus() {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: ["slack-status", user()?.uid],
    queryFn: () => getSlackStatus(user()!.uid),
    enabled: !!user()?.uid,
    staleTime: 30_000,
  }))
}

export function useUpdateSlackInstall() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (vars: { installId: string; patch: SlackInstallPatch }) =>
      updateSlackInstall(user()!.uid, vars.installId, vars.patch),
    // Patch the cached install in place from the server's response instead of
    // invalidating. invalidate would refetch and hand <For> brand-new install
    // objects, remounting the row mid-edit — a visible "reload" that resets the
    // tool matrix and looked like the checkbox bouncing back. Replacing only the
    // edited install keeps every other row (and the query network) untouched.
    onSuccess: (updated) => {
      const uid = user()?.uid
      if (!uid) return
      queryClient.setQueryData<SlackStatus>(["slack-status", uid], (old) =>
        old
          ? {
              ...old,
              installs: old.installs.map((i) =>
                i.id === updated.id ? updated : i
              ),
            }
          : old
      )
    },
    onError: (error: Error) => {
      // A refused tool list comes with a sentence written for the person that
      // names the tools; the shared copy for its code talks about workflows.
      const reason = workflowInvalidReason(error)
      if (reason) {
        toast.error(reason)
        return
      }
      notifyError(error, t, {
        operation: t(msg("Failed to update Slack settings")),
        where: "Settings › Apps › Slack",
      })
    },
  }))
}

export function useSlackOAuth() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const [isConnecting, setIsConnecting] = createSignal(false)
  let cleanupNativeFlow: (() => Promise<void>) | undefined

  onCleanup(() => {
    if (cleanupNativeFlow) {
      void cleanupNativeFlow()
    }
  })

  const invalidateSlackQueries = (uid: string) => {
    queryClient.invalidateQueries({
      queryKey: ["slack-status", uid],
    })
  }

  const removeNativeListener = async (
    handle: PluginListenerHandle | undefined
  ) => {
    try {
      await handle?.remove()
    } catch (err) {
      console.warn("[Slack OAuth] Failed to remove native listener", err)
    }
  }

  const closeNativeBrowser = async () => {
    try {
      await InAppBrowser.close()
    } catch (err) {
      console.warn("[Slack OAuth] Failed to close native browser", err)
    }
  }

  const connectNative = async (uid: string) => {
    const redirectUri = getSlackRedirectUri(true, window.location.origin)
    const { url, state } = await getSlackAuthURL(uid, redirectUri)

    let appUrlOpenHandle: PluginListenerHandle | undefined
    let browserClosedHandle: PluginListenerHandle | undefined
    let browserNavigationHandle: PluginListenerHandle | undefined
    let isSettled = false

    const cleanupListeners = async () => {
      await Promise.all([
        removeNativeListener(appUrlOpenHandle),
        removeNativeListener(browserClosedHandle),
        removeNativeListener(browserNavigationHandle),
      ])
      if (cleanupNativeFlow === cleanupListeners) {
        cleanupNativeFlow = undefined
      }
    }

    cleanupNativeFlow = cleanupListeners

    const finish = async () => {
      await cleanupListeners()
      setIsConnecting(false)
    }

    const handleCallbackURL = async (callbackURL: string) => {
      const callback = parseSlackOAuthCallbackURL(callbackURL)
      if (!callback || isSettled) return

      isSettled = true
      await closeNativeBrowser()

      if (callback.error) {
        toast.error(
          t(msg("Slack sign-in failed: {{error}}"), { error: callback.error })
        )
        await finish()
        return
      }

      if (!callback.code) {
        toast.error(t(msg("Slack sign-in failed: missing authorization code")))
        await finish()
        return
      }

      if (callback.state !== state) {
        toast.error(t(msg("Slack sign-in failed: invalid OAuth state")))
        await finish()
        return
      }

      try {
        await exchangeSlackCode(uid, callback.code, state, redirectUri)
        invalidateSlackQueries(uid)
        toast.success(t(msg("Slack connected!")))
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t(msg("Failed to connect Slack"))
        )
      }

      await finish()
    }

    appUrlOpenHandle = await App.addListener("appUrlOpen", (event) => {
      void handleCallbackURL(event.url)
    })
    browserNavigationHandle = await InAppBrowser.addListener(
      "browserPageNavigationCompleted",
      (event) => {
        if (!event.url) return
        void handleCallbackURL(event.url)
      }
    )
    browserClosedHandle = await InAppBrowser.addListener(
      "browserClosed",
      () => {
        if (isSettled) return
        isSettled = true
        void finish()
      }
    )

    await InAppBrowser.openInWebView({
      url,
      options: {
        ...DefaultWebViewOptions,
        clearCache: false,
        clearSessionCache: false,
        closeButtonText: t(msg("Cancel")),
        showNavigationButtons: false,
        android: {
          ...DefaultWebViewOptions.android,
          hardwareBack: true,
        },
        iOS: {
          ...DefaultWebViewOptions.iOS,
          viewStyle: iOSViewStyle.FULL_SCREEN,
        },
      },
    })
  }

  const connectWeb = async (uid: string) => {
    const redirectUri = getSlackRedirectUri(false, window.location.origin)
    const { url, state } = await getSlackAuthURL(uid, redirectUri)

    const width = 600
    const height = 700
    const left = window.screenX + (window.outerWidth - width) / 2
    const top = window.screenY + (window.outerHeight - height) / 2
    const popup = window.open(
      url,
      "slack-oauth",
      `width=${width},height=${height},left=${left},top=${top},popup=1`
    )

    if (!popup) {
      toast.error(t(msg("Popup blocked. Please allow popups for this site.")))
      setIsConnecting(false)
      return
    }

    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      if (event.data?.type !== SLACK_OAUTH_CALLBACK_MESSAGE_TYPE) return

      window.removeEventListener("message", handleMessage)
      popup.close()

      const { code, error, state: callbackState } = event.data
      if (error) {
        toast.error(t(msg("Slack sign-in failed: {{error}}"), { error }))
        setIsConnecting(false)
        return
      }

      if (callbackState !== state) {
        toast.error(t(msg("Slack sign-in failed: invalid OAuth state")))
        setIsConnecting(false)
        return
      }

      if (code) {
        try {
          await exchangeSlackCode(uid, code, state, redirectUri)
          invalidateSlackQueries(uid)
          toast.success(t(msg("Slack connected!")))
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t(msg("Failed to connect Slack"))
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
  }

  const connectDesktop = async (
    uid: string,
    { forcePopup = false }: { forcePopup?: boolean } = {}
  ) => {
    const oauthBridge = window.dittoDesktop?.oauth
    if (!oauthBridge?.authorize) {
      throw new Error("Desktop OAuth bridge is unavailable.")
    }
    const redirectUri = SLACK_NATIVE_HTTPS_CALLBACK_URL
    const { url, state } = await getSlackAuthURL(uid, redirectUri)
    const useSystemBrowser = !forcePopup && desktopSystemBrowserOAuth()

    const result = await oauthBridge.authorize({
      authorizationUrl: url,
      redirectUri,
      ...(useSystemBrowser
        ? { mode: "system-browser" as const, fallbackToPopup: true }
        : {}),
    })
    if (!result.ok) {
      if (result.code === "state_mismatch") {
        toast.error(t(msg("Slack sign-in failed: invalid OAuth state")))
      } else if (result.code === "invalid") {
        toast.error(t(msg("Failed to start Slack sign-in")))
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
          toast.error(t(msg("Failed to start Slack sign-in")))
        }
      }
      setIsConnecting(false)
      return
    }

    const callback = parseSlackOAuthCallbackURL(result.callbackUrl)
    if (!callback) {
      toast.error(t(msg("Slack sign-in failed: invalid callback")))
      setIsConnecting(false)
      return
    }
    if (callback.error) {
      toast.error(
        t(msg("Slack sign-in failed: {{error}}"), { error: callback.error })
      )
      setIsConnecting(false)
      return
    }
    if (callback.state !== state) {
      toast.error(t(msg("Slack sign-in failed: invalid OAuth state")))
      setIsConnecting(false)
      return
    }
    if (!callback.code) {
      toast.error(t(msg("Slack sign-in failed: missing authorization code")))
      setIsConnecting(false)
      return
    }

    try {
      await exchangeSlackCode(uid, callback.code, state, redirectUri)
      invalidateSlackQueries(uid)
      toast.success(t(msg("Slack connected!")))
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t(msg("Failed to connect Slack"))
      )
    }
    setIsConnecting(false)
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
      } else if (isBundledDesktopOrigin()) {
        await connectDesktop(uid, options)
      } else {
        await connectWeb(uid)
      }
    } catch (err) {
      if (cleanupNativeFlow) {
        await cleanupNativeFlow()
      }
      toast.error(
        err instanceof Error
          ? err.message
          : t(msg("Failed to start Slack sign-in"))
      )
      setIsConnecting(false)
    }
  }

  const connect = () => runConnect()

  const disconnect = async (installId: string) => {
    const uid = user()?.uid
    if (!uid) return
    try {
      await deleteSlackInstall(uid, installId)
      invalidateSlackQueries(uid)
      toast.success(t(msg("Slack workspace removed")))
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t(msg("Failed to remove Slack workspace"))
      )
    }
  }

  return { connect, disconnect, isConnecting }
}
