import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  MessageSquareDashed,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-solid"
import {
  Component,
  createSignal,
  type JSX,
  Match,
  Show,
  Switch,
} from "solid-js"
import type {
  Challenge,
  Connection,
  Connector,
  ConnectorCredentials,
} from "@/api/connectors"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { T } from "@/i18n"
import { connectorOAuthRedirectUri } from "@/lib/connectorOAuth"
import { cn } from "@/lib/utils"
import { DiscordBotPanel, SlackBotPanel } from "./AppsTabContent"
import { formatRelative } from "./passport/formatters"

/** Which chat app hosts a Ditto bot you can talk to from inside it. */
export type BotKind = "slack" | "discord"

/**
 * One chat app as this tab presents it: a single card for a service, merging
 * its two independent halves.
 *
 * The backend models them separately (a connector/connection for history sync,
 * a bot install for /ditto), and the old tab showed them as separate cards, so
 * Slack could read as connected in one place and not in another. Merging them
 * into one entry is what lets the list answer "is this app connected?" with one
 * status, and the dialog explain the two halves under their own headings.
 */
export interface ConnectionApp {
  id: string
  name: string
  logoKey: string
  description: string
  /** Catalog entry for history sync. Absent when only the bot exists. */
  connector?: Connector
  /** The live sync connection, if the user has set one up. */
  connection?: Connection
  /** The bot half, when this app hosts one and its flag is on. */
  bot: BotKind | null
  botInstalls: number
  /** True once either half is live. */
  connected: boolean
  /** A live half that needs the user (expired session, sync error). */
  needsAttention: boolean
  comingSoon: boolean
}

export type ConnectStep =
  | { kind: "challenge"; challenge: Challenge }
  | { kind: "done" }
  | { kind: "error" }

/** Everything the tab knows about one app's status, in one word. */
export const ConnectionStatusPill: Component<{ app: ConnectionApp }> = (
  props
) => {
  const tone = (): string => {
    if (props.app.needsAttention)
      return "border-destructive/30 bg-destructive/10 text-destructive"
    if (props.app.connected)
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
    return "border-border bg-muted text-muted-foreground"
  }
  return (
    <span
      class={cn(
        "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        tone()
      )}
    >
      <Switch fallback={<T>Not connected</T>}>
        <Match when={props.app.needsAttention}>
          <T>Needs attention</T>
        </Match>
        <Match when={props.app.connected}>
          <T>Connected</T>
        </Match>
        <Match when={props.app.comingSoon}>
          <T>Coming soon</T>
        </Match>
      </Switch>
    </span>
  )
}

const DialogSection: Component<{
  title: JSX.Element
  description: JSX.Element
  children: JSX.Element
}> = (props) => (
  <section class="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
    <div class="space-y-1">
      <h3 class="text-sm font-semibold">{props.title}</h3>
      <p class="text-xs text-muted-foreground">{props.description}</p>
    </div>
    {props.children}
  </section>
)

/**
 * One app's settings: history sync on top, the in-app /ditto bot underneath.
 *
 * The split is the point. Connecting an app and talking to Ditto inside it are
 * different jobs with different controls, and flattening them into one card is
 * what made the old tab unreadable.
 */
export const ConnectionAppDialog: Component<{
  app: ConnectionApp | null
  syncing: boolean
  onOpenChange: (open: boolean) => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials
  ) => Promise<ConnectStep>
  onSync: (conn: Connection) => void
  onDisconnect: (conn: Connection) => void
}> = (props) => {
  const [formOpen, setFormOpen] = createSignal(false)

  const closeAndReset = (open: boolean) => {
    if (!open) setFormOpen(false)
    props.onOpenChange(open)
  }

  return (
    <Dialog open={!!props.app} onOpenChange={closeAndReset}>
      <Show when={props.app}>
        {(app) => (
          <DialogContent class="max-h-[85vh] gap-0 overflow-y-auto sm:max-w-xl">
            <DialogHeader class="mb-4 flex-row items-center gap-3 space-y-0 pr-8 text-left">
              <ConnectorLogo
                avatar
                logoKey={app().logoKey}
                provider={app().id}
                size={22}
              />
              <div class="min-w-0 flex-1">
                <DialogTitle class="flex items-center gap-2">
                  {app().name}
                  <ConnectionStatusPill app={app()} />
                </DialogTitle>
                <DialogDescription class="mt-1">
                  {app().description}
                </DialogDescription>
              </div>
            </DialogHeader>

            <div class="space-y-4">
              <DialogSection
                title={<T>Connect and sync</T>}
                description={
                  <T>
                    Bring this app's history into Ditto's memory. Read-only, and
                    you choose when to sync.
                  </T>
                }
              >
                <ConnectPanel
                  app={app()}
                  syncing={props.syncing}
                  formOpen={formOpen()}
                  onToggleForm={() => setFormOpen((open) => !open)}
                  onConnect={props.onConnect}
                  onSync={props.onSync}
                  onDisconnect={props.onDisconnect}
                />
              </DialogSection>

              <DialogSection
                title={<>/ditto in {app().name}</>}
                description={
                  <T>
                    Talk to Ditto from inside the app. It answers from your
                    memories, and only when you address it.
                  </T>
                }
              >
                <Switch
                  fallback={
                    <p class="flex items-start gap-2 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                      <MessageSquareDashed
                        class="mt-0.5 h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <T>
                        Ditto doesn't have a bot for this app yet. History sync
                        above still works.
                      </T>
                    </p>
                  }
                >
                  <Match when={app().bot === "slack"}>
                    <SlackBotPanel />
                  </Match>
                  <Match when={app().bot === "discord"}>
                    <DiscordBotPanel />
                  </Match>
                </Switch>
              </DialogSection>
            </div>
          </DialogContent>
        )}
      </Show>
    </Dialog>
  )
}

/** The history-sync half: connect, then sync or disconnect. */
const ConnectPanel: Component<{
  app: ConnectionApp
  syncing: boolean
  formOpen: boolean
  onToggleForm: () => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials
  ) => Promise<ConnectStep>
  onSync: (conn: Connection) => void
  onDisconnect: (conn: Connection) => void
}> = (props) => (
  <Switch
    fallback={
      <p class="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
        <T>History sync isn't available for this app yet.</T>
      </p>
    }
  >
    {/* Connected: counts, freshness, and the two things you can do. */}
    <Match when={props.app.connection}>
      {(conn) => (
        <div class="space-y-3">
          <p class="text-xs text-muted-foreground">
            {conn().messageCount.toLocaleString()} <T>messages</T>
            <Show when={conn().lastSyncedAt}>
              {(date) => (
                <>
                  {" · "}
                  <T>last synced</T> {formatRelative(date())}
                </>
              )}
            </Show>
          </p>
          <Show when={conn().lastError}>
            <p
              class="flex items-start gap-1.5 text-xs text-destructive"
              role="alert"
            >
              <AlertTriangle
                class="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              {conn().lastError}
            </p>
          </Show>
          <div class="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => props.onSync(conn())}
              disabled={props.syncing}
            >
              <Show
                when={props.syncing}
                fallback={
                  <>
                    <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                    <T>Sync now</T>
                  </>
                }
              >
                <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <T>Syncing...</T>
              </Show>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="text-muted-foreground hover:text-destructive"
              onClick={() => props.onDisconnect(conn())}
              disabled={props.syncing}
            >
              <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
              <T>Disconnect</T>
            </Button>
          </div>
        </div>
      )}
    </Match>

    {/* Scaffolded server-side, no live client yet. */}
    <Match when={props.app.connector && props.app.comingSoon}>
      <div class="flex items-center justify-between gap-2">
        <Show when={props.app.connector?.setupUrl}>
          {(url) => (
            <a
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <T>Setup guide</T>
              <ExternalLink class="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </Show>
        <Button size="sm" variant="secondary" disabled class="ml-auto">
          <T>Coming soon</T>
        </Button>
      </div>
    </Match>

    <Match when={props.app.connector}>
      {(connector) => (
        <Show
          when={props.formOpen}
          fallback={
            <Button size="sm" onClick={props.onToggleForm}>
              <Plus class="h-3.5 w-3.5" aria-hidden="true" />
              <T>Connect</T>
            </Button>
          }
        >
          <ConnectForm
            connector={connector()}
            onCancel={props.onToggleForm}
            onConnect={props.onConnect}
          />
        </Show>
      )}
    </Match>
  </Switch>
)

/**
 * Credential form, shaped by the connector's authKind. Drives the (possibly
 * interactive) connect flow: it starts with the provider's initial input
 * (phone), then follows any challenge rounds (e.g. Telegram's login code, then
 * 2FA password) until connected.
 */
const ConnectForm: Component<{
  connector: Connector
  onCancel: () => void
  onConnect: (
    provider: string,
    creds: ConnectorCredentials
  ) => Promise<ConnectStep>
}> = (props) => {
  const [submitting, setSubmitting] = createSignal(false)
  const [phone, setPhone] = createSignal("")

  // Active interactive challenge (code / 2FA password) plus its answer.
  const [challenge, setChallenge] = createSignal<Challenge | null>(null)
  const [answer, setAnswer] = createSignal("")

  const canSubmit = (): boolean => {
    if (challenge()) return answer().trim() !== ""
    switch (props.connector.authKind) {
      case "phone":
        return phone().trim() !== ""
      case "oauth":
        // No fields: the provider's authorize page collects everything.
        return true
      default:
        return false
    }
  }

  const buildCreds = (): ConnectorCredentials | null => {
    const ch = challenge()
    if (ch) return { [ch.field]: answer().trim(), _state: ch.state }
    switch (props.connector.authKind) {
      case "phone":
        return { phone: phone().trim() }
      case "oauth":
        // The backend builds the authorize URL around this exact redirect URI;
        // the same URI must be registered in the provider's app config.
        return { redirectUri: connectorOAuthRedirectUri(props.connector.id) }
      default:
        return null
    }
  }

  const submit = async (e: Event) => {
    e.preventDefault()
    const creds = buildCreds()
    if (!creds || !canSubmit()) return
    setSubmitting(true)
    let redirecting = false
    try {
      const step = await props.onConnect(props.connector.id, creds)
      if (step.kind === "challenge") {
        // An "oauth" challenge is a redirect, not an input: the parent stashes
        // the encrypted state and navigates, so this form just stays disabled.
        if (step.challenge.kind === "oauth") {
          redirecting = true
          return
        }
        setChallenge(step.challenge)
        setAnswer("")
      }
      // "done": the parent closes the dialog. "error": toast shown, stay put.
    } finally {
      // Keep the button disabled while the browser navigates to the authorize
      // page; re-enabling mid-redirect invites a double connect.
      if (!redirecting) setSubmitting(false)
    }
  }

  return (
    <form class="space-y-3" onSubmit={submit}>
      <Switch>
        {/* An interactive challenge overrides the initial fields. */}
        <Match when={challenge()}>
          {(ch) => (
            <Field label={ch().prompt}>
              <Input
                value={answer()}
                onInput={(e) => setAnswer(e.currentTarget.value)}
                type={ch().kind === "password" ? "password" : "text"}
                inputmode={ch().kind === "code" ? "numeric" : undefined}
                autocomplete="one-time-code"
                autofocus
                disabled={submitting()}
              />
            </Field>
          )}
        </Match>

        <Match when={!challenge() && props.connector.authKind === "phone"}>
          <Field label="Phone number">
            <Input
              value={phone()}
              onInput={(e) => setPhone(e.currentTarget.value)}
              placeholder="+15551234567"
              type="tel"
              autocomplete="tel"
              disabled={submitting()}
            />
          </Field>
          <p class="text-xs text-muted-foreground">
            <T>
              We'll send a login code to this number. Ditto reads your chats
              server-side, so there's nothing to install.
            </T>
          </p>
        </Match>

        <Match when={!challenge() && props.connector.authKind === "oauth"}>
          <p class="text-xs text-muted-foreground">
            <T>You'll authorize read-only access, then land back here.</T>
          </p>
        </Match>
      </Switch>

      <div class="flex items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={props.onCancel}
          disabled={submitting()}
        >
          <X class="h-3.5 w-3.5" aria-hidden="true" />
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="sm" disabled={!canSubmit() || submitting()}>
          <Show
            when={submitting()}
            fallback={
              <>
                <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                <T>Connect</T>
              </>
            }
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <T>Connecting...</T>
          </Show>
        </Button>
      </div>
    </form>
  )
}

const Field: Component<{ label: string; children: JSX.Element }> = (props) => (
  <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
    {props.label}
    {props.children}
  </label>
)
