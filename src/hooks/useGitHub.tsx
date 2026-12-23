import { flush } from "solid-js"
import { App } from "@capacitor/app"
import { Capacitor, type PluginListenerHandle } from "@capacitor/core"
import {
  DefaultWebViewOptions,
  InAppBrowser,
  iOSViewStyle,
} from "@capacitor/inappbrowser"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal, onCleanup } from "solid-js"
import { toast } from "@/lib/toast"
import {
  disconnectGitHub,
  exchangeGitHubCode,
  getDittoCodeInstallation,
  getGitHubAuthURL,
  getGitHubStatus,
  GitHubReauthorizationRequiredError,
  type GitHubStatus,
  listGitHubRepos,
} from "@/api/github"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import {
  createGitHubCallbackTargetMessage,
  getGitHubRedirectUri,
  GITHUB_CALLBACK_CHANNEL_NAME,
  GITHUB_NATIVE_HTTPS_CALLBACK_URL,
  type GitHubCallbackMessage,
  isGitHubCallbackReadyMessage,
  parseGitHubCallbackMessage,
  parseGitHubOAuthCallbackURL,
} from "@/lib/githubOAuth"
import { isBundledDesktopOrigin } from "@/lib/connectorOAuth"
import {
  untrackedQueryData,
  withCachedQueryData,
} from "@/lib/untrackedQueryData"

type UseGitHubStatusOptions = {
  enabled?: boolean | Accessor<boolean>
}

const EMPTY_GITHUB_STATUS: GitHubStatus = {
  connected: false,
  reauthorizationRequired: false,
  connection: null,
  dittoAccounts: [],
}

export function useGitHubStatus(options: UseGitHubStatusOptions = {}) {
  const { user } = useAuth()
  const queryKey = () => ["github-status", user()?.uid] as const
  const query = useQuery(() => ({
    queryKey: queryKey(),
    queryFn: () => getGitHubStatus(user()!.uid),
    enabled: resolveEnabled(options.enabled) && !!user()?.uid,
    placeholderData: EMPTY_GITHUB_STATUS,
    staleTime: 30_000,
  }))
  return withCachedQueryData(query, queryKey, {
    placeholderData: () => EMPTY_GITHUB_STATUS,
  })
}

type UseGitHubReposOptions = {
  enabled?: boolean | Accessor<boolean>
}

function resolveEnabled(enabled: UseGitHubReposOptions["enabled"]) {
  return typeof enabled === "function" ? enabled() : (enabled ?? true)
}

export function useGitHubRepos(options: UseGitHubReposOptions = {}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const status = useGitHubStatus({ enabled: options.enabled })
  return useQuery(() => ({
    queryKey: ["github-repos", user()?.uid],
    // Keep lazy mention discovery from suspending the app-wide boundary both
    // before and during its disabled-to-fetching transition.
    placeholderData: [],
    queryFn: async () => {
      const uid = user()!.uid
      try {
        return await listGitHubRepos(uid)
      } catch (err) {
        if (err instanceof GitHubReauthorizationRequiredError) {
          const queryKey = ["github-status", uid]
          const current = queryClient.getQueryData<GitHubStatus>(queryKey)
          if (current) {
            queryClient.setQueryData<GitHubStatus>(queryKey, {
              ...current,
              connected: false,
              reauthorizationRequired: true,
            })
          } else {
            void queryClient.invalidateQueries({ queryKey })
          }
        }
        throw err
      }
    },
    enabled:
      resolveEnabled(options.enabled) &&
      !!user()?.uid &&
      !status.isPending &&
      status.status === "success" &&
      // This options computation is owned by whichever Suspense boundary
      // mounted the hook. A tracked `.data` read here registered the whole
      // composer with the GitHub-status resource; reset-then-enable during an
      // @ mention could therefore replace SendMessage and drop the focused
      // textarea. Track the result metadata, but read the payload without
      // subscribing that ancestor boundary.
      !!untrackedQueryData(status)?.connected,
    // The composer mounts this query with enabled=false until an @ mention is
    // active. Keep the idle-pending key data-safe without treating the seed as
    // fresh when mention search later enables the real request.
    initialData: [],
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
    retry: (failureCount, err) =>
      !(err instanceof GitHubReauthorizationRequiredError) && failureCount < 3,
  }))
}

/**
 * Whether the Ditto Code GitHub App is installed. Seeded with `null`
 * ("unknown") so no consumer can suspend on it; `null` also stands for a
 * backend that cannot answer, which Code mode treats as "unverified" rather
 * than "not installed".
 */
export function useDittoCodeInstallation(
  options: { enabled?: boolean | Accessor<boolean> } = {}
) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: ["github-installation", user()?.uid],
    queryFn: () => getDittoCodeInstallation(user()!.uid),
    enabled: resolveEnabled(options.enabled) && !!user()?.uid,
    initialData: null,
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
    retry: 1,
  }))
}

export function useGitHubOAuth() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const [isConnecting, setIsConnecting] = createSignal(false)
  const [isDisconnecting, setIsDisconnecting] = createSignal(false)
  const [isInstalling, setIsInstalling] = createSignal(false)
  let cleanupNativeFlow: (() => Promise<void>) | undefined
  let cleanupWebFlow: (() => void) | undefined
  let cleanupAppInstallFlow: (() => void) | undefined

  onCleanup(() => {
    if (cleanupNativeFlow) {
      void cleanupNativeFlow()
    }
    cleanupWebFlow?.()
    cleanupAppInstallFlow?.()
  })

  const invalidateGitHubQueries = (uid: string) => {
    queryClient.invalidateQueries({
      queryKey: ["github-status", uid],
    })
    queryClient.invalidateQueries({
      queryKey: ["github-repos", uid],
    })
    queryClient.invalidateQueries({
      queryKey: ["github-installation", uid],
    })
  }

  const subscribeToCallbackChannel = (
    handleCallback: (callback: GitHubCallbackMessage) => void
  ) => {
    if (typeof BroadcastChannel === "undefined") return () => {}

    try {
      const channel = new BroadcastChannel(GITHUB_CALLBACK_CHANNEL_NAME)
      const handleMessage = (event: MessageEvent) => {
        const callback = parseGitHubCallbackMessage(event.data)
        if (callback) handleCallback(callback)
      }
      channel.addEventListener("message", handleMessage)
      return () => {
        channel.removeEventListener("message", handleMessage)
        channel.close()
      }
    } catch {
      return () => {}
    }
  }

  const removeNativeListener = async (
    handle: PluginListenerHandle | undefined
  ) => {
    try {
      await handle?.remove()
    } catch (err) {
      console.warn("[GitHub OAuth] Failed to remove native listener", err)
    }
  }

  const closeNativeBrowser = async () => {
    try {
      await InAppBrowser.close()
    } catch (err) {
      console.warn("[GitHub OAuth] Failed to close native browser", err)
    }
  }

  const connectNative = async (uid: string) => {
    const redirectUri = getGitHubRedirectUri(true, window.location.origin)
    const { url, state } = await getGitHubAuthURL(uid, redirectUri)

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
      const callback = parseGitHubOAuthCallbackURL(callbackURL)
      if (!callback || isSettled) return

      isSettled = true
      await closeNativeBrowser()

      if (callback.error) {
        toast.error(
          t(msg("GitHub sign-in failed: {{error}}"), { error: callback.error })
        )
        await finish()
        return
      }

      if (!callback.code) {
        toast.error(t(msg("GitHub sign-in failed: missing authorization code")))
        await finish()
        return
      }

      if (callback.state !== state) {
        toast.error(t(msg("GitHub sign-in failed: invalid OAuth state")))
        await finish()
        return
      }

      try {
        await exchangeGitHubCode(uid, callback.code, state, redirectUri)
        invalidateGitHubQueries(uid)
        toast.success(t(msg("GitHub connected!")))
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t(msg("Failed to connect GitHub"))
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
    const redirectUri = getGitHubRedirectUri(false, window.location.origin)
    const callbackOrigin = new URL(redirectUri).origin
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
      toast.error(t(msg("Popup blocked. Please allow popups for this site.")))
      setIsConnecting(false)
      return
    }

    let isSettled = false
    let pollTimer: ReturnType<typeof setInterval> | undefined
    let closeCallbackChannel = () => {}

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer)
      window.removeEventListener("message", handleWindowMessage)
      closeCallbackChannel()
      if (cleanupWebFlow === cleanup) cleanupWebFlow = undefined
    }

    const finish = () => {
      cleanup()
      setIsConnecting(false)
    }

    const handleCallback = async (callback: GitHubCallbackMessage) => {
      if (isSettled || callback.installationId || callback.setupAction) {
        return
      }

      isSettled = true
      popup.close()

      if (callback.error) {
        toast.error(
          t(msg("GitHub sign-in failed: {{error}}"), { error: callback.error })
        )
        finish()
        return
      }

      if (callback.state !== state) {
        toast.error(t(msg("GitHub sign-in failed: invalid OAuth state")))
        finish()
        return
      }

      if (!callback.code) {
        toast.error(t(msg("GitHub sign-in failed: missing authorization code")))
        finish()
        return
      }

      try {
        await exchangeGitHubCode(uid, callback.code, state, redirectUri)
        invalidateGitHubQueries(uid)
        toast.success(t(msg("GitHub connected!")))
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t(msg("Failed to connect GitHub"))
        )
      }
      finish()
    }

    const handleWindowMessage = (event: MessageEvent) => {
      if (event.origin !== callbackOrigin || event.source !== popup) return
      if (isGitHubCallbackReadyMessage(event.data)) {
        popup.postMessage(createGitHubCallbackTargetMessage(), callbackOrigin)
        return
      }
      const callback = parseGitHubCallbackMessage(event.data)
      if (callback) void handleCallback(callback)
    }

    window.addEventListener("message", handleWindowMessage)
    closeCallbackChannel = subscribeToCallbackChannel((callback) => {
      void handleCallback(callback)
    })
    pollTimer = setInterval(() => {
      if (!popup.closed || isSettled) return
      isSettled = true
      toast.error(t(msg("GitHub sign-in was canceled.")))
      finish()
    }, 500)
    cleanupWebFlow = cleanup
  }

  const prepareAppInstallation = () => {
    if (isInstalling()) return

    const uid = user()?.uid
    if (!uid) {
      toast.error(t(msg("Please sign in first")))
      return
    }

    cleanupAppInstallFlow?.()
    setIsInstalling(true)

    let isSettled = false
    let isChecking = false
    let closeCallbackChannel = () => {}

    const cleanup = () => {
      window.removeEventListener("focus", handleWindowFocus)
      closeCallbackChannel()
      if (cleanupAppInstallFlow === cleanup) {
        cleanupAppInstallFlow = undefined
      }
    }

    const finish = () => {
      cleanup()
      setIsInstalling(false)
    }

    const confirmInstallation = () => {
      if (isSettled) return
      isSettled = true
      invalidateGitHubQueries(uid)
      toast.success(t(msg("GitHub App installed!")))
      finish()
    }

    const checkInstallation = async () => {
      if (isSettled || isChecking) return
      isChecking = true

      try {
        // The installation check also records the installation server-side,
        // so ask it first; an older backend answers null and the stored
        // installation id on the status stays the only signal.
        let installation: Awaited<ReturnType<typeof getDittoCodeInstallation>> =
          null
        try {
          installation = await getDittoCodeInstallation(uid)
        } catch {
          installation = null
        }
        if (installation) {
          queryClient.setQueryData(["github-installation", uid], installation)
        }
        const status = await getGitHubStatus(uid)
        queryClient.setQueryData(["github-status", uid], status)
        if (status.connection?.installationId || installation?.installed) {
          confirmInstallation()
        } else {
          isSettled = true
          toast.error(t(msg("GitHub App installation was not completed.")))
          finish()
        }
      } catch (err) {
        isSettled = true
        toast.error(
          err instanceof Error
            ? err.message
            : t(msg("Failed to check GitHub App installation"))
        )
        finish()
      } finally {
        isChecking = false
      }
    }

    const handleCallback = (callback: GitHubCallbackMessage) => {
      if (isSettled) return

      if (callback.error) {
        isSettled = true
        toast.error(
          t(msg("GitHub App installation failed: {{error}}"), {
            error: callback.error,
          })
        )
        finish()
        return
      }

      if (!callback.installationId && !callback.setupAction) return

      if (callback.installationId) {
        confirmInstallation()
        return
      }

      void checkInstallation()
    }

    const handleWindowFocus = () => {
      if (document.visibilityState === "hidden") return
      void checkInstallation()
    }

    window.addEventListener("focus", handleWindowFocus)
    closeCallbackChannel = subscribeToCallbackChannel(handleCallback)
    cleanupAppInstallFlow = cleanup
  }

  const connectDesktop = async (
    uid: string,
    { forcePopup = false }: { forcePopup?: boolean } = {}
  ) => {
    const oauthBridge = window.dittoDesktop?.oauth
    if (!oauthBridge?.authorize) {
      throw new Error("Desktop OAuth bridge is unavailable.")
    }
    const redirectUri = GITHUB_NATIVE_HTTPS_CALLBACK_URL
    const { url, state } = await getGitHubAuthURL(uid, redirectUri)
    const useSystemBrowser = !forcePopup && desktopSystemBrowserOAuth()

    const result = await oauthBridge.authorize({
      authorizationUrl: url,
      redirectUri,
      ...(useSystemBrowser
        ? { mode: "system-browser" as const, fallbackToPopup: true }
        : {}),
    })
    if (!result.ok) {
      if (result.code === "cancelled") {
        toast.error(t(msg("GitHub sign-in was canceled.")))
      } else if (result.code === "state_mismatch") {
        toast.error(t(msg("GitHub sign-in failed: invalid OAuth state")))
      } else if (result.code === "invalid") {
        toast.error(t(msg("Failed to start GitHub sign-in")))
      } else if (useSystemBrowser) {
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
        toast.error(t(msg("Failed to start GitHub sign-in")))
      }
      setIsConnecting(false)
      return
    }

    const callback = parseGitHubOAuthCallbackURL(result.callbackUrl)
    if (!callback) {
      toast.error(t(msg("GitHub sign-in failed: invalid callback")))
      setIsConnecting(false)
      return
    }
    if (callback.error) {
      toast.error(
        t(msg("GitHub sign-in failed: {{error}}"), { error: callback.error })
      )
      setIsConnecting(false)
      return
    }
    if (callback.state !== state) {
      toast.error(t(msg("GitHub sign-in failed: invalid OAuth state")))
      setIsConnecting(false)
      return
    }
    if (!callback.code) {
      toast.error(t(msg("GitHub sign-in failed: missing authorization code")))
      setIsConnecting(false)
      return
    }

    try {
      await exchangeGitHubCode(uid, callback.code, state, redirectUri)
      invalidateGitHubQueries(uid)
      toast.success(t(msg("GitHub connected!")))
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t(msg("Failed to connect GitHub"))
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
      cleanupWebFlow?.()
      toast.error(
        err instanceof Error
          ? err.message
          : t(msg("Failed to start GitHub sign-in"))
      )
      setIsConnecting(false)
    }
  }

  const connect = () => runConnect()

  const disconnect = async () => {
    if (isDisconnecting()) return
    const uid = user()?.uid
    if (!uid) return
    setIsDisconnecting(true)
    flush()
    try {
      await disconnectGitHub(uid)
      invalidateGitHubQueries(uid)
      toast.success(t(msg("GitHub disconnected")))
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t(msg("Failed to disconnect GitHub"))
      )
    } finally {
      setIsDisconnecting(false)
    }
  }

  return {
    connect,
    disconnect,
    prepareAppInstallation,
    isConnecting,
    isDisconnecting,
    isInstalling,
  }
}
