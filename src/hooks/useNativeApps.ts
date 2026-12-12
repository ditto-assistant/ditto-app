import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import {
  connectNativeApp,
  getNativeAppConnectAttempt,
  listNativeApps,
  type NativeAppAuthorization,
} from "@/api/nativeApps"
import { msg, useT } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { useRefreshConnections } from "@/hooks/useWorkflowTemplates"
import { toast } from "@/lib/toast"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"
import { notifyError } from "@/lib/errors"
import { getAPIBaseURL } from "@/lib/apiBase"
import { closeConnectionWindow } from "@/lib/connectionWindow"
import {
  isDesktopExternalSignInPopup,
  openSignInPopup,
  requireSafeAuthorizationURL,
  UnsafeAuthorizationURLError,
} from "@/lib/oauthNavigation"
import { withCachedQueryData } from "@/lib/untrackedQueryData"

export const NATIVE_APPS_QUERY_KEY = "native-apps"

const EMPTY_NATIVE_APPS: Awaited<ReturnType<typeof listNativeApps>> = {
  apps: [],
}

/** Same-origin channel a finished sign-in window uses to wake its tab. */
export const NATIVE_APP_CALLBACK_CHANNEL = "ditto-native-app-callback"

export function useNativeApps(enabled: Accessor<boolean> = () => true) {
  const { user } = useAuth()
  const queryKey = () => [NATIVE_APPS_QUERY_KEY, user()?.uid] as const
  const query = useQuery(() => ({
    queryKey: queryKey(),
    queryFn: listNativeApps,
    enabled: !!user()?.uid && enabled(),
    placeholderData: EMPTY_NATIVE_APPS,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  }))
  return withCachedQueryData<
    Awaited<ReturnType<typeof listNativeApps>>,
    typeof query
  >(query, queryKey, {
    placeholderData: () => EMPTY_NATIVE_APPS,
  })
}

export function useRefreshNativeApps() {
  const client = useQueryClient()
  const refreshConnections = useRefreshConnections()
  return () => {
    for (const key of [NATIVE_APPS_QUERY_KEY, "agent-tools"])
      void client.invalidateQueries({ queryKey: [key] })
    // Client invalidation alone can re-read the server's old catalog. Reuse
    // the canonical refresh=1 bypass once AFTER a confirmed connection change.
    void refreshConnections()
  }
}

export function useConnectNativeApp() {
  const t = useT()
  const { user } = useAuth()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const refresh = useRefreshNativeApps()
  const [busyApp, setBusyApp] = createSignal("")
  const [checkApp, setCheckApp] = createSignal("")
  type Attempt = {
    appId: string
    providerId: string
    authorization: NativeAppAuthorization
    user: NonNullable<ReturnType<typeof user>>
    popup: Window
    id?: string
    generation: number
    ready?: boolean
    request?: AbortController
  }
  let attempt: Attempt | undefined
  let popup: Window | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  let owner = ""
  const closePopup = (target: Window | null) => {
    try {
      target?.close()
    } catch {
      /* Embedded browsers may refuse window control. */
    }
  }
  const focusPopup = (target: Window | null) => {
    try {
      target?.focus?.()
    } catch {
      /* Receipt checking does not require window control. */
    }
  }
  const stop = () => {
    clearInterval(timer)
    clearTimeout(deadline)
    timer = undefined
    deadline = undefined
    if (attempt) {
      attempt.generation += 1
      attempt.request?.abort()
      attempt.request = undefined
    }
    setBusyApp("")
  }
  const forget = () => {
    stop()
    attempt = undefined
    setCheckApp("")
  }
  const cleanup = () => {
    forget()
    clearTimeout(settle)
    settle = undefined
    closePopup(popup)
    popup = null
  }
  const current = (candidate: Attempt, generation = candidate.generation) =>
    attempt === candidate &&
    candidate.generation === generation &&
    user()?.uid === candidate.user.uid
  const matches = (
    appId: string,
    providerId: string,
    authorization: NativeAppAuthorization = {}
  ) =>
    attempt?.appId === appId &&
    attempt.providerId === providerId &&
    attempt.authorization.connectionId === authorization.connectionId &&
    attempt.authorization.access === authorization.access
  const isChecking = (
    appId: string,
    providerId: string,
    authorization: NativeAppAuthorization = {}
  ) => checkApp() === appId && matches(appId, providerId, authorization)
  const isConnecting = (
    appId: string,
    providerId: string,
    authorization: NativeAppAuthorization = {}
  ) => busyApp() === appId && matches(appId, providerId, authorization)
  const check = async (candidate: Attempt) => {
    if (!current(candidate) || !candidate.id || candidate.request) return
    const generation = candidate.generation
    const request = new AbortController()
    candidate.request = request
    try {
      const receipt = await getNativeAppConnectAttempt(
        candidate.appId,
        candidate.providerId,
        candidate.id,
        { user: candidate.user, signal: request.signal }
      )
      if (!current(candidate, generation)) return
      if (receipt.status === "connected") {
        // Only this authenticated attempt's receipt proves completion. Existing
        // accounts, popup closure and messages cannot complete a reconnect.
        popup = null
        forget()
        refresh()
        closePopup(candidate.popup)
        if (
          candidate.authorization.connectionId &&
          receipt.connectionId !== candidate.authorization.connectionId
        )
          toast.error(
            t(msg("Authorization did not match this account. Try again."))
          )
      } else if (receipt.status === "failed" || receipt.status === "expired") {
        forget()
        if (isDesktopExternalSignInPopup(candidate.popup)) {
          closePopup(candidate.popup)
          if (popup === candidate.popup) popup = null
        }
        toast.error(
          receipt.status === "expired"
            ? t(
                msg(
                  "This connection attempt expired. Close the connection window and try again."
                )
              )
            : t(
                msg(
                  "Authorization did not finish. Close the connection window and try again."
                )
              )
        )
      }
    } catch (error) {
      if (!current(candidate, generation)) return
      if (hasErrorStatus(error, 404)) {
        // A pruned/missing receipt cannot ever complete this check. Re-read
        // accounts without claiming the grant failed or creating another grant.
        forget()
        popup = null
        closePopup(candidate.popup)
        refresh()
        toast.error(
          t(
            msg(
              "This connection check expired. Review your connected accounts or connect again."
            )
          )
        )
      } else if (hasErrorStatus(error, 401)) {
        stop()
        setCheckApp(candidate.appId)
        notifyError(error, t, {
          operation: t(msg("Could not check the connection")),
          where: "Apps › authorization",
        })
      }
      // Transient errors are not a failed grant. Keep the bounded status check
      // alive without repeatedly invalidating unrelated query-backed surfaces.
    } finally {
      if (candidate.request === request) candidate.request = undefined
    }
  }
  const start = (candidate: Attempt) => {
    stop()
    setCheckApp("")
    setBusyApp(candidate.appId)
    timer = setInterval(() => {
      if (!current(candidate)) return
      if (candidate.id) void check(candidate)
      else if (candidate.popup.closed) {
        forget()
        refresh()
        settle = setTimeout(refresh, 2500)
      }
    }, 2500)
    deadline = setTimeout(() => {
      if (!current(candidate)) return
      stop()
      if (candidate.id) {
        setCheckApp(candidate.appId)
        toast.error(
          candidate.popup.closed
            ? t(
                msg(
                  "The connection window is closed. Choose Check connection to see whether authorization finished."
                )
              )
            : t(
                msg(
                  "Still waiting for authorization. Finish in the connection window, then choose Check connection."
                )
              )
        )
      } else {
        // Preserve the candidate for a validated late callback. stop() has
        // already bounded the timers; only in-flight requests use an older
        // generation, while onMessage validates this live candidate and owner.
        refresh()
      }
    }, 120_000)
    if (candidate.id) void check(candidate)
  }
  // Wakes the live attempt for appId. It only ever triggers an authenticated
  // receipt check or an authoritative directory refresh, never an optimistic
  // account, so a wake from any same-origin source is safe.
  const wake = (candidate: Attempt | undefined, appId: unknown) => {
    if (
      !candidate ||
      !candidate.ready ||
      !current(candidate) ||
      appId !== candidate.appId
    )
      return
    if (candidate.id) void check(candidate)
    else {
      // Compatibility for connectors that have not adopted attempt receipts.
      forget()
      refresh()
      settle = setTimeout(refresh, 2500)
    }
  }
  const onMessage = (event: MessageEvent) => {
    const candidate = attempt
    if (
      !candidate ||
      event.origin !== new URL(getAPIBaseURL(), window.location.href).origin ||
      event.source !== candidate.popup ||
      event.data?.type !== "ditto-connected-app-oauth"
    )
      return
    wake(candidate, event.data?.appId)
  }
  window.addEventListener("message", onMessage)
  // The sign-in window has no opener (DITTO-3203, and a provider's COOP cuts
  // it anyway), so a postMessage callback cannot reach this tab. The generic
  // callback lands back on Ditto's own origin in that window, and
  // completeNativeAppCallback announces it here instead. Same-origin only.
  const callbackChannel =
    typeof BroadcastChannel === "undefined"
      ? undefined
      : new BroadcastChannel(NATIVE_APP_CALLBACK_CHANNEL)
  if (callbackChannel)
    callbackChannel.onmessage = (event: MessageEvent) => {
      if (event.data?.type !== "ditto-connected-app-oauth") return
      wake(attempt, event.data?.appId)
    }
  createEffect(
    () => user()?.uid ?? "",
    (uid) => {
      if (owner && owner !== uid) cleanup()
      owner = uid
    }
  )
  onCleanup(() => {
    cleanup()
    window.removeEventListener("message", onMessage)
    callbackChannel?.close()
  })

  const connect = async (
    appId: string,
    providerId: string,
    authorization: NativeAppAuthorization = {}
  ) => {
    const signedInUser = user()
    if (busyApp() || !signedInUser) return
    if (
      attempt?.id &&
      current(attempt) &&
      matches(appId, providerId, authorization)
    ) {
      // Resume the SAME receipt after a timeout, without opening another grant.
      // A same-owner reauthentication may supply a fresh Firebase user session.
      attempt.user = signedInUser
      focusPopup(attempt.popup)
      start(attempt)
      return
    }
    if (popup && !popup.closed) {
      if (isDesktopExternalSignInPopup(popup)) {
        closePopup(popup)
        popup = null
      } else {
        focusPopup(popup)
        toast.error(t(msg("Finish or close the open connection window first.")))
        return
      }
    }
    forget()
    clearTimeout(settle)
    settle = undefined
    let openedPopup: Window | null = null
    openedPopup = openSignInPopup("popup,width=560,height=760", {
      useDesktopSystemBrowser: desktopSystemBrowserOAuth(),
      onOpenFailed: () => {
        if (!openedPopup || popup !== openedPopup) return
        if (attempt?.popup === openedPopup) {
          forget()
        }
        popup = null
        toast.error(
          t(msg("Couldn't open your browser or sign-in window. Try again."))
        )
      },
    })
    popup = openedPopup
    if (!popup) {
      toast.error(t(msg("Allow pop-ups to connect this app.")))
      return
    }
    const candidate: Attempt = {
      appId,
      providerId,
      // Copy only allowlisted intent; a later caller mutation cannot retarget
      // an in-flight grant or make Check connection resume another account.
      authorization: {
        connectionId: authorization.connectionId,
        access: authorization.access,
      },
      user: signedInUser,
      popup,
      generation: 0,
    }
    attempt = candidate
    setBusyApp(appId)
    const request = new AbortController()
    candidate.request = request
    const generation = candidate.generation
    deadline = setTimeout(() => {
      if (!current(candidate, generation)) return
      closePopup(candidate.popup)
      popup = null
      forget()
      toast.error(t(msg("Could not start the connection. Try again.")))
    }, 30_000)
    try {
      const result = await connectNativeApp(appId, providerId, {
        ...candidate.authorization,
        user: signedInUser,
        signal: request.signal,
      })
      if (!current(candidate, generation)) return
      candidate.request = undefined
      candidate.id = result.attemptId
      candidate.ready = true
      candidate.popup.location.href = requireSafeAuthorizationURL(
        result.authorizationUrl
      )
      start(candidate)
    } catch (error) {
      if (!current(candidate)) return
      closePopup(candidate.popup)
      popup = null
      forget()
      toast.error(
        error instanceof UnsafeAuthorizationURLError
          ? t(
              msg(
                "This server's sign-in page isn't a secure https address, so Ditto didn't open it."
              )
            )
          : getErrorMessage(error)
      )
    }
  }
  return { connect, busyApp, checkApp, isChecking, isConnecting }
}

// The callback only wakes the opener; authenticated server status remains the
// source of connection truth. No account/token is passed through the browser.
export function completeNativeAppCallback() {
  const url = new URL(window.location.href)
  if (url.searchParams.get("native_connection") !== "complete") return
  const appId = url.searchParams.get("native_app")
  url.searchParams.delete("native_connection")
  url.searchParams.delete("native_app")
  window.history.replaceState(null, "", url)
  // Wake the waiting tab without window.opener, which this window lacks.
  if (appId && typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(NATIVE_APP_CALLBACK_CHANNEL)
    channel.postMessage({ type: "ditto-connected-app-oauth", appId })
    channel.close()
  }
  // Not `if (window.opener)`: the provider's sign-in page usually severs the
  // opener (see closeConnectionWindow), which left this window open.
  closeConnectionWindow()
}
