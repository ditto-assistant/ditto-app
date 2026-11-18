import { Component, createEffect, createSignal, onCleanup } from "solid-js"
import { toast } from "@/lib/toast"
import type { TemplateRequirement } from "@/api/workflowTemplates"
import { nativeAppConnectAccess } from "@/api/nativeApps"
import { type GoogleSettingsUpdate, updateGoogleSettings } from "@/api/apps"
import { Button } from "@/components/ui/button"
import { Loader2, Plug } from "@/components/shell/AppIcons"
import { useAuth } from "@/hooks/useAuth"
import { useConnectComposioApp } from "@/hooks/useComposioApps"
import { useConnectNativeApp, useNativeApps } from "@/hooks/useNativeApps"
import { queryData } from "@/lib/queryData"
import {
  isComposioConnectionPending,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import { useGitHubOAuth } from "@/hooks/useGitHub"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useSlackOAuth } from "@/hooks/useSlack"
import { useRefreshConnections } from "@/hooks/useWorkflowTemplates"
import { msg, useT } from "@/i18n"
import { getErrorMessage } from "@/types/errors"
import {
  type ComposioConnectWindow,
  openComposioConnectPopup,
} from "@/lib/composioConnectFlow"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { isDesktopApp } from "@/lib/platform"
import { TextAction } from "./WorkflowActions"

// How long to keep re-checking readiness after the person finishes an OAuth
// popup: long enough for the provider's redirect and our token exchange.
const SETTLE_POLL_MS = 2_500
const SETTLE_POLL_LIMIT = 24

const GOOGLE_SERVICE_FLAG: Record<string, keyof GoogleSettingsUpdate> = {
  gmail: "gmailEnabled",
  calendar: "calendarEnabled",
  docs: "docsEnabled",
  sheets: "sheetsEnabled",
  drive: "driveEnabled",
}

/**
 * One click to connect the app a workflow template needs, where the person
 * already is: an OAuth popup (for a Google account that's already connected,
 * switching the service on and asking Google for its permission), then the
 * template's readiness refreshes in place. No trip to Settings.
 */
export const ConnectAppButton: Component<{
  requirement: TemplateRequirement
  size?: "sm" | "xs"
  // "text": the workflow surfaces' inline text action, for a line inside a
  // sentence ("Connect Slack to use this."). Default: the gallery's button.
  look?: "button" | "text"
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const refresh = useRefreshConnections()
  const composio = useConnectComposioApp()
  const native = useConnectNativeApp()
  const nativeApps = useNativeApps(
    () => props.requirement.connect?.kind === "native"
  )
  const google = useGoogleOAuth()
  const googleStatus = useGoogleStatus()
  const github = useGitHubOAuth()
  const slack = useSlackOAuth()
  const googleConnected = () =>
    googleStatus.isSuccess && googleStatus.data.isConnected
  const [busy, setBusy] = createSignal(false)
  // Set while a Google OAuth popup is open for a service still to enable.
  const [pendingGoogleService, setPendingGoogleService] = createSignal("")
  const [desktopAttempt, setDesktopAttempt] = createSignal<{
    uid: string
    id: string
  }>()

  let mounted = true
  let poll: number | undefined
  let popupWatch: number | undefined
  const stopPolling = () => {
    if (poll !== undefined) window.clearInterval(poll)
    poll = undefined
  }
  onCleanup(() => {
    mounted = false
    stopPolling()
    if (popupWatch !== undefined) window.clearInterval(popupWatch)
  })

  // Keep re-resolving readiness for a while: the popup closes before the
  // backend has finished storing the new connection.
  const settle = () => {
    stopPolling()
    let n = 0
    void refresh()
    poll = window.setInterval(() => {
      n += 1
      void refresh()
      if (n >= SETTLE_POLL_LIMIT) {
        stopPolling()
        setBusy(false)
      }
    }, SETTLE_POLL_MS)
  }

  const enableGoogleService = async (service: string) => {
    const uid = user()?.uid
    const flag = GOOGLE_SERVICE_FLAG[service]
    if (!uid || !flag) return
    await updateGoogleSettings(uid, { [flag]: true })
    await refresh()
  }

  // A Google account that just finished connecting still needs the service
  // the template uses switched on; do it the moment the account appears.
  createEffect(
    () => [googleConnected(), pendingGoogleService()] as const,
    ([connected, service]) => {
      if (!connected || !service) return
      setPendingGoogleService("")
      enableGoogleService(service)
        .catch((e) => toast.error(getErrorMessage(e)))
        .finally(() => setBusy(false))
    }
  )

  // The browser has a separate session on Desktop. The existing completion
  // queue signals when the attempt settles, so readiness doesn't depend on
  // a popup closing or a short polling window while someone signs in.
  createEffect(
    () => {
      const attempt = desktopAttempt()
      if (!attempt) return
      const current = user()?.uid === attempt.uid
      return {
        current,
        pending:
          current && isComposioConnectionPending(attempt.uid, attempt.id),
      }
    },
    (state) => {
      if (!state || state.pending) return
      setDesktopAttempt(undefined)
      if (state.current) void refresh()
    }
  )

  const watchComposioPopup = (
    popup: ComposioConnectWindow,
    uid: string,
    connectedAccountId: string
  ) => {
    if (popupWatch !== undefined) window.clearInterval(popupWatch)
    popupWatch = window.setInterval(() => {
      if (!popup.closed) return
      window.clearInterval(popupWatch)
      popupWatch = undefined
      releaseComposioAuthorization(uid, connectedAccountId)
      if (user()?.uid === uid) settle()
      else setBusy(false)
    }, 400)
  }

  const connectComposio = async (slug: string) => {
    const uid = user()?.uid
    if (!uid) {
      setBusy(false)
      return
    }

    const desktop = isDesktopApp()
    // A web popup needs to open inside the click, before minting a link.
    const popup = desktop
      ? null
      : openComposioConnectPopup(slug, {
          closeButtonText: t(msg("Cancel")),
        })
    if (!desktop && !popup) {
      toast.error(
        t(msg("Allow pop-ups to connect {{app}}."), {
          app: props.requirement.app,
        })
      )
      setBusy(false)
      return
    }

    const isCurrent = () => mounted && user()?.uid === uid
    let attemptId: string | undefined
    try {
      const { redirectUrl, connectedAccountId } = await composio.mutate({
        slug,
      })
      attemptId = connectedAccountId
      if (!isCurrent() || popup?.closed) {
        popup?.close()
        releaseComposioAuthorization(uid, connectedAccountId)
        setBusy(false)
        return
      }
      if (!popup) {
        await openURLForCurrentPlatform(redirectUrl)
        if (isCurrent()) setDesktopAttempt({ uid, id: connectedAccountId })
        setBusy(false)
        return
      }

      popup.location.href = redirectUrl
      watchComposioPopup(popup, uid, connectedAccountId)
    } catch (error) {
      popup?.close()
      if (attemptId) releaseComposioAuthorization(uid, attemptId)
      setBusy(false)
      if (isCurrent()) toast.error(getErrorMessage(error))
    }
  }

  const onClick = async () => {
    const c = props.requirement.connect
    if (!c || busy()) return
    setBusy(true)
    try {
      switch (c.kind) {
        case "native": {
          const app = queryData(nativeApps)?.apps.find(
            (app) => app.id === c.appId && app.enabled
          )
          const provider = app?.providers.find(
            (provider) =>
              provider.canConnect && (!c.provider || c.provider === provider.id)
          )
          setBusy(false)
          if (app && provider) {
            await native.connect(
              app.id,
              provider.id,
              nativeAppConnectAccess(provider)
            )
          } else
            toast.error(t(msg("This app is not available for your account.")))
          return
        }
        case "composio":
          if (c.toolkit) await connectComposio(c.toolkit)
          else setBusy(false)
          return
        case "google": {
          const service = c.service ?? ""
          if (googleConnected()) {
            // Switching the service on is not enough: the account's grant
            // may not cover it (connected while it was off). Turn it on
            // first, so the consent Google shows asks for its permission,
            // then ask; earlier grants are kept (include_granted_scopes).
            await enableGoogleService(service)
            setBusy(false)
            await google.connect()
            // The popup finishes after this returns; keep re-checking
            // readiness until the new grant is stored.
            settle()
            return
          }
          setPendingGoogleService(service)
          await google.connect()
          return
        }
        case "github":
          await github.connect()
          settle()
          return
        case "slack":
          await slack.connect()
          settle()
          return
      }
    } catch (e) {
      setBusy(false)
      setPendingGoogleService("")
      toast.error(getErrorMessage(e))
    }
  }

  const working = () =>
    (props.requirement.connect?.kind === "native" && nativeApps.isPending) ||
    !!native.busyApp() ||
    busy() ||
    composio.isPending ||
    google.isConnecting() ||
    slack.isConnecting() ||
    github.isConnecting()

  const turnOn = () =>
    props.requirement.connect?.kind === "google" && googleConnected()

  const label = () =>
    props.requirement.connect?.kind === "native" &&
    native.checkApp() === props.requirement.connect.appId
      ? t(msg("Check connection"))
      : turnOn()
        ? t(msg("Turn on {{app}}"), { app: props.requirement.app })
        : t(msg("Connect {{app}}"), { app: props.requirement.app })

  if (props.look === "text")
    return (
      <TextAction
        data-connect-app-action
        aria-busy={working() ? "true" : "false"}
        disabled={!props.requirement.connect || working()}
        onClick={() => void onClick()}
      >
        {working() && (
          <Loader2
            size={14}
            class="mr-1 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        {label()}
      </TextAction>
    )

  return (
    <Button
      size="sm"
      variant="outline"
      class={
        props.size === "xs"
          ? "h-6 gap-1 rounded-full px-2 text-[11px] font-medium"
          : undefined
      }
      disabled={!props.requirement.connect || working()}
      onClick={(e: MouseEvent) => {
        // Rows it sits in are clickable themselves.
        e.stopPropagation()
        void onClick()
      }}
      title={props.requirement.why || undefined}
    >
      {working() ? (
        <Loader2 size={12} class="animate-spin" />
      ) : (
        <Plug size={12} />
      )}
      {label()}
    </Button>
  )
}
