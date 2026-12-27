import { App } from "@capacitor/app"
import { Capacitor, type PluginListenerHandle } from "@capacitor/core"
import {
  DefaultWebViewOptions,
  InAppBrowser,
  iOSViewStyle,
} from "@capacitor/inappbrowser"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createSignal, onCleanup } from "solid-js"
import { toast } from "@/lib/toast"
import {
  deleteDiscordInstall,
  exchangeDiscordCode,
  getDiscordAuthURL,
  getDiscordStatus,
} from "@/api/discord"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  DISCORD_NATIVE_HTTPS_CALLBACK_URL,
  DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE,
  getDiscordRedirectUri,
  parseDiscordOAuthCallbackURL,
} from "@/lib/discordOAuth"
import { isBundledDesktopOrigin } from "@/lib/connectorOAuth"

export function useDiscordStatus() {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: ["discord-status", user()?.uid],
    queryFn: () => getDiscordStatus(user()!.uid),
    enabled: !!user()?.uid,
    staleTime: 30_000,
  }))
}

export function useDiscordOAuth() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const [isConnecting, setIsConnecting] = createSignal(false)
  // Teardown for the in-flight connect flow (native listeners or the web
  // popup's message listener + poll timer). Both paths register here so an
  // unmount mid-flow can't leak a listener or interval.
  let cleanupFlow: (() => void | Promise<void>) | undefined

  onCleanup(() => {
    if (cleanupFlow) {
      void cleanupFlow()
    }
  })

  const invalidateDiscordQueries = (uid: string) => {
    queryClient.invalidateQueries({ queryKey: ["discord-status", uid] })
  }

  const notifyConnectFailed = (error: unknown) =>
    notifyError(error, t, {
      operation: t(msg("Couldn't connect {{provider}}"), {
        provider: "Discord",
      }),
      where: "Apps › Discord",
      id: "discord-connect",
    })

  // Discord sends a code here instead of an authorization. Pressing Cancel on
  // its page is the common one, and is not a failure.
  const notifyDeclined = (code: string) => {
    if (code === "access_denied") {
      toast.info(t(msg("Authorization was cancelled.")))
      return
    }
    notifyConnectFailed(new Error(`Discord OAuth returned ${code}`))
  }

  const removeNativeListener = async (
    handle: PluginListenerHandle | undefined
  ) => {
    try {
      await handle?.remove()
    } catch (err) {
      console.warn("[Discord OAuth] Failed to remove native listener", err)
    }
  }

  const closeNativeBrowser = async () => {
    try {
      await InAppBrowser.close()
    } catch (err) {
      console.warn("[Discord OAuth] Failed to close native browser", err)
    }
  }

  const connectNative = async (uid: string) => {
    const redirectUri = getDiscordRedirectUri(true, window.location.origin)
    const { url, state } = await getDiscordAuthURL(uid, redirectUri)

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
      if (cleanupFlow === cleanupListeners) {
        cleanupFlow = undefined
      }
    }

    cleanupFlow = cleanupListeners

    const finish = async () => {
      await cleanupListeners()
      setIsConnecting(false)
    }

    const handleCallbackURL = async (callbackURL: string) => {
      const callback = parseDiscordOAuthCallbackURL(callbackURL)
      if (!callback || isSettled) return

      isSettled = true
      await closeNativeBrowser()

      if (callback.error) {
        notifyDeclined(callback.error)
        await finish()
        return
      }

      if (!callback.code) {
        toast.error(
          t(msg("Discord sign-in failed: missing authorization code"))
        )
        await finish()
        return
      }

      if (callback.state !== state) {
        toast.error(t(msg("Discord sign-in failed: invalid OAuth state")))
        await finish()
        return
      }

      try {
        await exchangeDiscordCode(uid, callback.code, state, redirectUri)
        invalidateDiscordQueries(uid)
        toast.success(t(msg("Discord connected!")))
      } catch (err) {
        notifyConnectFailed(err)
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
    const redirectUri = getDiscordRedirectUri(false, window.location.origin)
    const { url, state } = await getDiscordAuthURL(uid, redirectUri)

    const width = 600
    const height = 700
    const left = window.screenX + (window.outerWidth - width) / 2
    const top = window.screenY + (window.outerHeight - height) / 2
    const popup = window.open(
      url,
      "discord-oauth",
      `width=${width},height=${height},left=${left},top=${top},popup=1`
    )

    if (!popup) {
      toast.error(t(msg("Popup blocked. Please allow popups for this site.")))
      setIsConnecting(false)
      return
    }

    let pollTimer: ReturnType<typeof setInterval> | undefined

    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      if (event.data?.type !== DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE) return

      teardownWeb()
      popup.close()

      const { code, error, state: callbackState } = event.data
      if (error) {
        notifyDeclined(error)
        setIsConnecting(false)
        return
      }

      if (callbackState !== state) {
        toast.error(t(msg("Discord sign-in failed: invalid OAuth state")))
        setIsConnecting(false)
        return
      }

      if (code) {
        try {
          await exchangeDiscordCode(uid, code, state, redirectUri)
          invalidateDiscordQueries(uid)
          toast.success(t(msg("Discord connected!")))
        } catch (err) {
          notifyConnectFailed(err)
        }
      } else {
        // Neither a code nor an error came back (malformed callback). Say so
        // rather than dropping the user back to an idle button with no feedback
        // — the native path already reports this case.
        toast.error(
          t(msg("Discord sign-in failed: missing authorization code"))
        )
      }
      setIsConnecting(false)
    }

    // Clears BOTH the message listener and the poll timer, then de-registers
    // itself. Called when the flow settles, when the popup closes, and from
    // onCleanup if the component unmounts mid-flow — without that last path
    // an unmount while the popup is open leaks the listener and the interval.
    const teardownWeb = () => {
      window.removeEventListener("message", handleMessage)
      if (pollTimer !== undefined) {
        clearInterval(pollTimer)
        pollTimer = undefined
      }
      if (cleanupFlow === teardownWeb) {
        cleanupFlow = undefined
      }
    }

    window.addEventListener("message", handleMessage)

    pollTimer = setInterval(() => {
      if (popup.closed) {
        teardownWeb()
        setIsConnecting(false)
      }
    }, 500)

    cleanupFlow = teardownWeb
  }

  const connectDesktop = async (
    uid: string,
    { forcePopup = false }: { forcePopup?: boolean } = {}
  ) => {
    const oauthBridge = window.dittoDesktop?.oauth
    if (!oauthBridge?.authorize) {
      throw new Error("Desktop OAuth bridge is unavailable.")
    }
    const redirectUri = DISCORD_NATIVE_HTTPS_CALLBACK_URL
    const { url, state } = await getDiscordAuthURL(uid, redirectUri)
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
        toast.error(t(msg("Discord sign-in failed: invalid OAuth state")))
      } else if (result.code === "invalid") {
        toast.error(t(msg("Failed to start Discord sign-in")))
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
          toast.error(t(msg("Failed to start Discord sign-in")))
        }
      }
      setIsConnecting(false)
      return
    }

    const callback = parseDiscordOAuthCallbackURL(result.callbackUrl)
    if (!callback) {
      toast.error(t(msg("Discord sign-in failed: invalid callback")))
      setIsConnecting(false)
      return
    }
    if (callback.error) {
      notifyDeclined(callback.error)
      setIsConnecting(false)
      return
    }
    if (callback.state !== state) {
      toast.error(t(msg("Discord sign-in failed: invalid OAuth state")))
      setIsConnecting(false)
      return
    }
    if (!callback.code) {
      toast.error(t(msg("Discord sign-in failed: missing authorization code")))
      setIsConnecting(false)
      return
    }

    try {
      await exchangeDiscordCode(uid, callback.code, state, redirectUri)
      invalidateDiscordQueries(uid)
      toast.success(t(msg("Discord connected!")))
    } catch (err) {
      notifyConnectFailed(err)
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
      if (cleanupFlow) {
        await cleanupFlow()
      }
      notifyConnectFailed(err)
      setIsConnecting(false)
    }
  }

  const connect = () => runConnect()

  const disconnect = async (installId: string) => {
    const uid = user()?.uid
    if (!uid) return
    try {
      await deleteDiscordInstall(uid, installId)
      invalidateDiscordQueries(uid)
      toast.success(t(msg("Discord server removed")))
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Couldn't remove {{name}}"), { name: "Discord" }),
        where: "Apps › Discord",
        id: `discord-disconnect:${installId}`,
      })
    }
  }

  return { connect, disconnect, isConnecting }
}
