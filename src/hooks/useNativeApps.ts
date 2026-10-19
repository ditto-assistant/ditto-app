import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import { connectNativeApp, listNativeApps } from "@/api/nativeApps"
import { msg, useT } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { toast } from "@/lib/toast"
import { getErrorMessage } from "@/types/errors"
import { getAPIBaseURL } from "@/lib/apiBase"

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
  return () => {
    for (const key of [
      NATIVE_APPS_QUERY_KEY,
      "automation-tools",
      "agent-tools",
      "workflow-templates",
    ])
      void client.invalidateQueries({ queryKey: [key] })
  }
}

export function useConnectNativeApp() {
  const t = useT()
  const { user } = useAuth()
  const refresh = useRefreshNativeApps()
  const [busyApp, setBusyApp] = createSignal("")
  let popup: Window | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  let owner = ""
  let expectedApp = ""
  const scheduleRefresh = () => {
    if (settle) clearTimeout(settle)
    settle = setTimeout(() => {
      settle = undefined
      refresh()
    }, 2500)
  }
  const onMessage = (event: MessageEvent) => {
    if (
      event.origin !== new URL(getAPIBaseURL(), window.location.href).origin ||
      event.source !== popup ||
      event.data?.type !== "ditto-connected-app-oauth" ||
      event.data?.appId !== expectedApp
    )
      return
    refresh()
    stop()
    scheduleRefresh()
  }
  window.addEventListener("message", onMessage)
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = undefined
    setBusyApp("")
  }
  const cleanup = () => {
    stop()
    if (settle) clearTimeout(settle)
    popup?.close()
    popup = null
  }
  createEffect(() => {
    const current = user()?.uid ?? ""
    if (owner && owner !== current) cleanup()
    owner = current
  })
  onCleanup(() => {
    cleanup()
    window.removeEventListener("message", onMessage)
  })

  const connect = async (appId: string, providerId: string) => {
    if (busyApp() || !user()?.uid) return
    if (popup && !popup.closed) {
      popup.focus?.()
      toast.error(t(msg("Finish or close the open connection window first.")))
      return
    }
    if (settle) clearTimeout(settle)
    settle = undefined
    const uid = user()!.uid
    expectedApp = appId
    popup = window.open("", "_blank", "popup,width=560,height=760")
    if (!popup) {
      toast.error(t(msg("Allow pop-ups to connect this app.")))
      return
    }
    setBusyApp(appId)
    try {
      const result = await connectNativeApp(appId, providerId)
      if (user()?.uid !== uid) {
        cleanup()
        return
      }
      popup.location.href = result.authorizationUrl
      let polls = 0
      timer = setInterval(() => {
        if (user()?.uid !== uid) {
          cleanup()
          return
        }
        polls += 1
        if (popup?.closed || polls >= 48) {
          stop()
          // Closing a popup is not proof of connection. Re-read the actual
          // account state after the callback has finished storing credentials.
          refresh()
          scheduleRefresh()
        }
      }, 2500)
    } catch (error) {
      popup?.close()
      stop()
      if (user()?.uid === uid) toast.error(getErrorMessage(error))
    }
  }
  return { connect, busyApp }
}

// The callback only wakes the opener; authenticated server status remains the
// source of connection truth. No account/token is passed through the browser.
export function completeNativeAppCallback() {
  const url = new URL(window.location.href)
  if (url.searchParams.get("native_connection") !== "complete") return
  url.searchParams.delete("native_connection")
  url.searchParams.delete("native_app")
  window.history.replaceState(null, "", url)
  if (window.opener) window.close()
}
