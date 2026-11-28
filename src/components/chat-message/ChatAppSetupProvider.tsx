import type { JSX } from "@solidjs/web"
import {
  type Accessor,
  createContext,
  createSignal,
  Match,
  onCleanup,
  Switch,
  useContext,
} from "solid-js"
import type { ConnectorCredentials } from "@/api/connectors"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  type ChatApp,
  chatAppStatus,
  ConnectForm,
  type ConnectStep,
} from "@/components/modals/Settings/ChatAppDialog"
import { useChatApps } from "@/components/modals/Settings/useChatApps"
import { Check, X } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import {
  onConnectorOAuthPopupDone,
  openConnectorOAuthPopup,
} from "@/lib/connectorOAuth"
import {
  clearOnboardingReturn,
  setOnboardingReturn,
} from "@/lib/onboardingReturn"
import {
  type ChatAppSetup,
  ChatAppSetupContext,
  type ChatAppSetupStatus,
  setupTileId,
} from "./chatAppSetupContext"

/** What the open form needs from the provider that owns it. */
interface SetupState {
  app: (slug: string) => ChatApp | undefined
  status: (slug: string) => ChatAppSetupStatus | undefined
  loading: Accessor<boolean>
  failed: Accessor<boolean>
  retry: () => void
  /** The app whose authorize page is open in a pop-out, until it reports. */
  waiting: Accessor<string | null>
  restart: () => void
  close: () => void
  connect: (
    provider: string,
    creds: ConnectorCredentials,
    signal?: AbortSignal
  ) => Promise<ConnectStep>
}

const SetupStateContext = createContext<SetupState | null>(null)

/**
 * Connects chat apps inside the setup chat's card (DITTO-2778): one app's
 * form opens under the tiles, and an app that signs in with its provider does
 * so in a pop-out that comes back to this same chat. Nothing here opens a
 * dialog or Settings. Loaded only during conversational onboarding.
 */
export default function ChatAppSetupProvider(props: { children: JSX.Element }) {
  const chat = useChatApps({ where: "Setup chat › Connect an app" })
  const [open, setOpen] = createSignal<string | null>(null)
  const [waiting, setWaiting] = createSignal<string | null>(null)

  const appFor = (slug: string) => chat.apps().find((app) => app.id === slug)
  // Whose first step on the web is the provider's authorize page: the
  // catalog says so (Slack and Discord today), not a list of names.
  const signsInWithProvider = (slug: string) =>
    appFor(slug)?.connector?.authKind === "oauth"

  const status = (slug: string): ChatAppSetupStatus | undefined => {
    const app = appFor(slug)
    if (!app) return undefined
    switch (chatAppStatus(app)) {
      case "attention":
        return "needs_attention"
      case "pending":
        return "connecting"
      case "connected":
        return "connected"
      case "coming-soon":
        return "coming_soon"
      default:
        return chat.requiresPaidPlan() ? "paid_plan" : "available"
    }
  }

  // The pop-out cannot reach this tab directly once the provider has been
  // visited; its callback page reports through storage instead.
  onCleanup(
    onConnectorOAuthPopupDone((provider, outcome) => {
      if (!signsInWithProvider(provider)) return
      // Refreshed even when the panel has moved on (Start over, closed, or
      // another app): the pop-out may still have finished the connection.
      if (waiting() === provider) setWaiting(null)
      chat.refreshConnections()
      if (outcome === "connected" && open() === provider) setOpen(null)
    })
  )

  const finish = (
    provider: string,
    popup: Window | null,
    oauth: boolean,
    step: ConnectStep
  ): ConnectStep => {
    const popupOpened = step.kind === "oauth-opened" && (popup || step.popup)
    if (popupOpened) setWaiting(provider)
    else popup?.close()
    // The trip has left: this tab for the authorize page (no pop-out, or one
    // closed before the page was ready), or (native app) the system browser,
    // whose return reopens the app on the callback route.
    const leaving =
      (step.kind === "challenge" && step.challenge.kind === "oauth") ||
      (step.kind === "oauth-opened" && !popupOpened)
    if (oauth && !leaving) clearOnboardingReturn()
    if (step.kind === "done") {
      chat.refreshConnections()
      if (open() === provider) setOpen(null)
    }
    return step
  }

  const connect = (
    provider: string,
    creds: ConnectorCredentials,
    signal?: AbortSignal
  ): Promise<ConnectStep> => {
    // Opened inside the person's click, before anything is awaited, so popup
    // blockers let it through; only an authorize step uses it.
    const oauth = signsInWithProvider(provider)
    const popup = oauth ? openConnectorOAuthPopup(provider) : null
    // A sign-in can leave this tab (no pop-out, a pop-out closed before the
    // authorize page was ready, or the native app's system browser): it comes
    // back to the chat, never to Settings. Cleared once it stays here.
    if (oauth) setOnboardingReturn("/")
    return chat
      .handleConnect(provider, creds, signal, { oauthWindow: popup })
      .then(
        (step) => finish(provider, popup, oauth, step),
        (error: unknown) => {
          popup?.close()
          if (oauth) clearOnboardingReturn()
          throw error
        }
      )
  }

  const state: SetupState = {
    app: appFor,
    status,
    loading: chat.loading,
    failed: () => !!chat.error(),
    retry: () => void chat.retryLists(),
    waiting,
    restart: () => setWaiting(null),
    close: () => {
      setOpen(null)
      setWaiting(null)
    },
    connect,
  }

  const setup: ChatAppSetup = {
    status,
    open,
    toggle: (slug) => {
      setWaiting(null)
      setOpen((current) => (current === slug ? null : slug))
    },
    Panel: SetupPanel,
  }

  return (
    <SetupStateContext value={state}>
      <ChatAppSetupContext value={setup}>{props.children}</ChatAppSetupContext>
    </SetupStateContext>
  )
}

/** One chat app's form, drawn inside the card under its tiles. */
function SetupPanel(props: { slug: string; name: string; id: string }) {
  const t = useT()
  const state = useContext(SetupStateContext)
  if (!state) return null
  const app = () => state.app(props.slug)
  // Closing removes the control that had focus (Close, Cancel): move focus
  // to the tile that opened this panel first, so it never drops to the page.
  const close = () => {
    document.getElementById(setupTileId(props.id))?.focus()
    state.close()
  }
  return (
    <section
      id={props.id}
      class="mt-3 rounded-xl border border-border bg-background p-3"
      aria-label={t(msg("Connect {{appName}}"), { appName: props.name })}
      data-testid="chat-app-inline-connect"
      data-app={props.slug}
    >
      <div class="mb-3 flex items-center gap-2">
        <ConnectorLogo provider={props.slug} size={20} decorative />
        <h3 class="text-sm font-medium">
          {t(msg("Connect {{appName}}"), { appName: props.name })}
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="ml-auto size-9"
          aria-label={t(msg("Close"))}
          onClick={close}
        >
          <X class="size-4" aria-hidden="true" />
        </Button>
      </div>
      <Switch
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>This app can't be connected right now.</T>
          </p>
        }
      >
        <Match when={state.failed()}>
          <div role="alert" class="space-y-2">
            <p class="text-sm">
              <T>
                Your apps couldn't load. Check your connection and try again.
              </T>
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={state.retry}
            >
              <T>Try again</T>
            </Button>
          </div>
        </Match>
        <Match when={!app() && state.loading()}>
          <p class="text-sm text-muted-foreground" role="status">
            <T>Loading your apps…</T>
          </p>
        </Match>
        <Match when={state.status(props.slug) === "connected"}>
          <p
            class="flex items-center gap-1.5 text-sm font-medium text-[var(--status-positive)]"
            role="status"
          >
            <Check class="size-4" aria-hidden="true" />
            {t(msg("{{appName}} is connected."), { appName: props.name })}
          </p>
        </Match>
        <Match when={state.status(props.slug) === "coming_soon"}>
          <p class="text-sm text-muted-foreground">
            {t(msg("{{appName}} is coming soon."), { appName: props.name })}
          </p>
        </Match>
        <Match when={state.status(props.slug) === "paid_plan"}>
          <p class="text-sm text-muted-foreground">
            <T>
              Connecting chat apps comes with a paid plan. You can add one after
              setup.
            </T>
          </p>
        </Match>
        <Match when={state.waiting() === props.slug}>
          <div class="space-y-2" role="status">
            <p class="text-sm">
              {t(
                msg(
                  "Finish signing in to {{appName}} in the window that opened. This chat updates when you're done."
                ),
                { appName: props.name }
              )}
            </p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={state.restart}
            >
              <T>Start over</T>
            </Button>
          </div>
        </Match>
        <Match when={app()?.connector}>
          {(connector) => (
            <ConnectForm
              connector={connector()}
              onCancel={close}
              onConnect={state.connect}
            />
          )}
        </Match>
      </Switch>
    </section>
  )
}
