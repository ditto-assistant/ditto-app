import { Component, createEffect, createSignal, onCleanup } from "solid-js"
import { toast } from "@/lib/toast"
import type { TemplateRequirement } from "@/api/workflowTemplates"
import { nativeAppConnectAccess } from "@/api/nativeApps"
import { type GoogleSettingsUpdate, updateGoogleSettings } from "@/api/apps"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { Button } from "@/components/ui/button"
import { Loader2, Plug } from "@/components/shell/AppIcons"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { useConnectComposioApp } from "@/hooks/useComposioApps"
import { useConnectNativeApp, useNativeApps } from "@/hooks/useNativeApps"
import { queryData } from "@/lib/queryData"
import {
  markComposioAuthorizationReturned,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import { useGitHubOAuth } from "@/hooks/useGitHub"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useSlackOAuth } from "@/hooks/useSlack"
import { useRefreshConnections } from "@/hooks/useWorkflowTemplates"
import { msg, useT } from "@/i18n"
import { getErrorMessage } from "@/types/errors"
import { openComposioConnectPopup } from "@/lib/composioConnectFlow"
import { bindDesktopComposioConnection } from "@/lib/desktopComposioConnect"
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
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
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

  let poll: number | undefined
  let popupWatch: number | undefined
  const stopPolling = () => {
    if (poll !== undefined) window.clearInterval(poll)
    poll = undefined
  }
  onCleanup(() => {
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

  const connectComposio = (slug: string) => {
    const uid = user()?.uid
    let mintedConnectionId = ""
    // Open the popup inside the click so the browser allows it, then point it
    // at the provider once the backend returns the authorization URL.
    const popup = openComposioConnectPopup(slug, {
      closeButtonText: t(msg("Cancel")),
      // The packaged desktop and native windows catch Ditto's callback without
      // loading it here, so no storage event says this attempt came back.
      onReturn: (reason) => {
        if (reason === "callback" && uid)
          markComposioAuthorizationReturned(uid, mintedConnectionId)
      },
      ...(desktopSystemBrowserOAuth()
        ? {
            useDesktopSystemBrowser: true,
            onDesktopOpenFailed: () => {
              if (popupWatch !== undefined) {
                window.clearInterval(popupWatch)
                popupWatch = undefined
              }
              if (mintedConnectionId) {
                releaseComposioAuthorization(
                  user()?.uid ?? "",
                  mintedConnectionId
                )
                mintedConnectionId = ""
              }
              setBusy(false)
              toast.error(
                t(msg("Couldn't open your browser to connect {{app}}."), {
                  app: props.requirement.app,
                })
              )
            },
          }
        : {}),
    })
    if (!popup) {
      toast.error(
        t(msg("Allow pop-ups to connect {{app}}."), {
          app: props.requirement.app,
        })
      )
      setBusy(false)
      return
    }
    void composio.mutate({ slug }).then(
      ({ redirectUrl, connectedAccountId }) => {
        mintedConnectionId = connectedAccountId
        bindDesktopComposioConnection(popup, connectedAccountId)
        popup.location.href = redirectUrl
        if (popupWatch !== undefined) window.clearInterval(popupWatch)
        popupWatch = window.setInterval(() => {
          if (!popup.closed) return
          window.clearInterval(popupWatch)
          popupWatch = undefined
          releaseComposioAuthorization(user()?.uid ?? "", connectedAccountId)
          settle()
        }, 400)
      },
      (error) => {
        popup.close()
        setBusy(false)
        toast.error(getErrorMessage(error))
      }
    )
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
          if (c.toolkit) connectComposio(c.toolkit)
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
          ? // The shell's button reset (font: inherit) outranks a plain size
            // utility here, so the chip grew to body text beside 11px chips.
            "h-6 gap-1 rounded-full px-2 text-[11px]! font-medium!"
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
