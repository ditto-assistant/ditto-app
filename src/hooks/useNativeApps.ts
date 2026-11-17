import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import {
  connectNativeApp,
  getNativeAppConnectAttempt,
  listNativeApps,
  type NativeAppAuthorization,
} from "@/api/nativeApps"
import { msg, useT } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useRefreshConnections } from "@/hooks/useWorkflowTemplates"
import { toast } from "@/lib/toast"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"
import { notifyError } from "@/lib/errors"
import { getAPIBaseURL } from "@/lib/apiBase"
import { closeConnectionWindow } from "@/lib/connectionWindow"
import { isDesktopApp } from "@/lib/platform"

export const NATIVE_APPS_QUERY_KEY = "native-apps"

export function useNativeApps(enabled: Accessor<boolean> = () => true) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: [NATIVE_APPS_QUERY_KEY, user()?.uid],
    queryFn: listNativeApps,
    enabled: !!user()?.uid && enabled(),
    placeholderData: { apps: [] },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  }))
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
  const refresh = useRefreshNativeApps()
  const [busyApp, setBusyApp] = createSignal("")
  const [checkApp, setCheckApp] = createSignal("")
  type Attempt = {
    appId: string
    providerId: string
    authorization: NativeAppAuthorization
    user: NonNullable<ReturnType<typeof user>>
    popup: Window | null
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
      else if (candidate.popup?.closed) {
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
          candidate.popup?.closed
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
  const onMessage = (event: MessageEvent) => {
    const candidate = attempt
    if (
      !candidate ||
      !candidate.ready ||
      !current(candidate) ||
      event.origin !== new URL(getAPIBaseURL(), window.location.href).origin ||
      !candidate.popup ||
      event.source !== candidate.popup ||
      event.data?.type !== "ditto-connected-app-oauth" ||
      event.data?.appId !== candidate.appId
    )
      return
    if (candidate.id) void check(candidate)
    else {
      // Compatibility for connectors that have not adopted attempt receipts.
      // This wakes an authoritative directory refresh, never an optimistic account.
      forget()
      refresh()
      settle = setTimeout(refresh, 2500)
    }
  }
  window.addEventListener("message", onMessage)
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
  })

  const connect = async (
    appId: string,
    providerId: string,
    authorization: NativeAppAuthorization = {}
  ) => {
    const signedInUser = user()
    if (busyApp() || !signedInUser) return
    const desktop = isDesktopApp()
    const groupMeDesktop =
      desktop && appId === "groupme" && providerId === "groupme-native"
    if (groupMeDesktop && !window.dittoDesktop?.auth?.groupMeConnectionPopup) {
      toast.error(t(msg("Update Ditto Desktop to connect a GroupMe account.")))
      return
    }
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
      focusPopup(popup)
      toast.error(t(msg("Finish or close the open connection window first.")))
      return
    }
    forget()
    clearTimeout(settle)
    settle = undefined
    popup = null
    const openIssuedDesktopPopup =
      groupMeDesktop ||
      (desktop && appId === "teamsnap" && providerId === "teamsnap-native")
    const popupFeatures = "popup,width=560,height=760"
    if (!openIssuedDesktopPopup) {
      popup = window.open("", "_blank", popupFeatures)
      if (!popup) {
        toast.error(t(msg("Allow pop-ups to connect this app.")))
        return
      }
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
      if (openIssuedDesktopPopup) {
        // Keep the authorization in the session that received the binding
        // cookie. Electron can validate the issued URL before opening it.
        popup = window.open(result.authorizationUrl, "_blank", popupFeatures)
        if (!popup) {
          forget()
          toast.error(
            t(msg("Could not open the connection window. Try again."))
          )
          return
        }
        candidate.popup = popup
      } else if (candidate.popup) {
        candidate.popup.location.href = result.authorizationUrl
      }
      start(candidate)
    } catch (error) {
      if (!current(candidate)) return
      closePopup(candidate.popup)
      popup = null
      forget()
      toast.error(getErrorMessage(error))
    }
  }
  return { connect, busyApp, checkApp, isChecking, isConnecting }
}

// The callback only wakes the opener; authenticated server status remains the
// source of connection truth. No account/token is passed through the browser.
export function completeNativeAppCallback() {
  const url = new URL(window.location.href)
  if (url.searchParams.get("native_connection") !== "complete") return
  url.searchParams.delete("native_connection")
  url.searchParams.delete("native_app")
  window.history.replaceState(null, "", url)
  // Not `if (window.opener)`: the provider's sign-in page usually severs the
  // opener (see closeConnectionWindow), which left this window open.
  closeConnectionWindow()
}
