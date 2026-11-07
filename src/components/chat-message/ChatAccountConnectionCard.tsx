import { createMemo, Match, Show, Switch } from "solid-js"
import { z } from "zod"
import AppIcon from "@/components/apps/AppIcon"
import { TEAMSNAP_ICON_URL } from "@/components/apps/nativeAppBranding"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { Loader2, Plug } from "@/components/shell/AppIcons"
import { nativeAppConnectAccess } from "@/api/nativeApps"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { useConnectNativeApp, useNativeApps } from "@/hooks/useNativeApps"
import { msg, useT } from "@/i18n"
import { getAPIBaseURL } from "@/lib/apiBase"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { queryData } from "@/lib/queryData"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"
import { toast } from "@/lib/toast"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"

/** The one tool allowed to produce this card (backend trust binding too). */
export const OFFER_ACCOUNT_CONNECTION_TOOL = "offer_account_connection"
const KIND = "connector_account_action"

const ConnectorAccountActionSchema = z
  .object({
    kind: z.literal(KIND),
    action: z.enum(["add_account", "reconnect"]),
    app: z.object({
      source: z.enum(["google", "composio", "app"]),
      slug: z.string().min(1).max(80),
      name: z.string().trim().min(1).max(200),
      provider: z.string().max(80).optional().default(""),
    }),
    account: z
      .object({
        accountId: z.string().min(1).max(400),
        connectionId: z.string().min(1).max(200),
        name: z.string().max(200).optional().default(""),
        email: z.string().max(320).optional().default(""),
      })
      .optional(),
  })
  .refine((card) => card.action === "add_account" || !!card.account, {
    message: "a reconnect names its account",
  })
  .refine(
    (card) =>
      card.app.source !== "composio" ||
      normalizeConnectSlug(card.app.slug) === card.app.slug,
    { message: "composio slug must be canonical" }
  )
  .refine((card) => card.app.source !== "app" || card.app.provider !== "", {
    message: "a native app names its provider",
  })

export type ConnectorAccountAction = z.infer<
  typeof ConnectorAccountActionSchema
>

/**
 * Parses the card offer_account_connection returns. Only that tool's result
 * may become this card: a lookalike `kind` from any other tool is data.
 */
export function parseConnectorAccountAction(
  toolName: string | undefined,
  value: unknown
): ConnectorAccountAction | undefined {
  if (toolName !== OFFER_ACCOUNT_CONNECTION_TOOL) return undefined
  const record = findStructuredOutputRecord(
    value,
    (record) => record.kind === KIND
  )
  const parsed = ConnectorAccountActionSchema.safeParse(record)
  return parsed.success ? parsed.data : undefined
}

/**
 * "Add another Gmail account" / "Reconnect work@example.com": the agent
 * offers the action, the person starts it. The button runs the same flow
 * Settings uses for that kind of account; nothing connects until the person
 * finishes signing in.
 */
export function ChatAccountConnectionCard(props: {
  action: ConnectorAccountAction
}) {
  const t = useT()
  const reconnect = () => props.action.action === "reconnect"
  const accountLabel = () => {
    const account = props.action.account
    if (!account) return ""
    if (account.name && account.email)
      return `${account.name} (${account.email})`
    return account.name || account.email
  }
  const title = () =>
    reconnect()
      ? accountLabel()
        ? t(msg("Reconnect {{account}}"), { account: accountLabel() })
        : t(msg("Reconnect {{appName}}"), { appName: props.action.app.name })
      : t(msg("Add another {{appName}} account"), {
          appName: props.action.app.name,
        })
  const detail = () =>
    reconnect()
      ? t(
          msg(
            "Sign in to {{appName}} again so Ditto can use this account. Nothing changes until you finish."
          ),
          { appName: props.action.app.name }
        )
      : t(
          msg(
            "Sign in with the other account. Your current {{appName}} accounts stay connected."
          ),
          { appName: props.action.app.name }
        )
  const iconURL = () =>
    props.action.app.source === "composio"
      ? `${getAPIBaseURL()}/api/v2/composio/apps/${encodeURIComponent(props.action.app.slug)}/icon`
      : props.action.app.slug === "teamsnap"
        ? TEAMSNAP_ICON_URL
        : undefined
  // The visible label is the button's accessible name too: the Composio
  // button labels itself "Connect/Reconnect {{appName}}", and a voice-control
  // user says what they see (WCAG 2.5.3 Label in Name).
  const buttonLabel = () =>
    reconnect()
      ? t(msg("Reconnect {{appName}}"), { appName: props.action.app.name })
      : t(msg("Connect {{appName}}"), { appName: props.action.app.name })

  return (
    <section
      class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-chat-inline-card
      data-testid="chat-account-connection"
      data-account-action={props.action.action}
      aria-label={title()}
    >
      <div class="flex items-start gap-3">
        <span class="flex h-10 w-10 shrink-0 items-center justify-center">
          <Show
            when={iconURL()}
            fallback={
              <ConnectorLogo
                provider={props.action.app.slug}
                size={32}
                decorative
              />
            }
          >
            {(url) => <AppIcon url={url()} alt="" class="h-10 w-10" />}
          </Show>
        </span>
        <div class="min-w-0 flex-1">
          <h3 class="text-sm font-medium break-words">{title()}</h3>
          <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
            {detail()}
          </p>
        </div>
      </div>
      <div class="mt-3 flex">
        <Switch>
          <Match when={props.action.app.source === "composio"}>
            <ChatComposioConnectButton
              slug={props.action.app.slug}
              name={props.action.app.name}
              reconnectId={
                reconnect() ? props.action.account?.connectionId : undefined
              }
              connectionStatus={reconnect() ? "needs_attention" : undefined}
              class="gap-2"
            >
              <Plug size={14} aria-hidden="true" />
              {buttonLabel()}
            </ChatComposioConnectButton>
          </Match>
          <Match when={props.action.app.source === "google"}>
            <GoogleAccountButton label={buttonLabel()} />
          </Match>
          <Match when={props.action.app.source === "app"}>
            <NativeAccountButton action={props.action} label={buttonLabel()} />
          </Match>
        </Switch>
      </div>
    </section>
  )
}

/**
 * Google's consent screen always offers the account chooser
 * (prompt=select_account), so the same flow adds a second account or signs an
 * existing one in again.
 */
function GoogleAccountButton(props: { label: string }) {
  const t = useT()
  const google = useGoogleOAuth()
  const start = async () => {
    if (google.isConnecting()) return
    try {
      await google.connect()
    } catch {
      toast.error(t(msg("Couldn't start the Google sign-in.")))
    }
  }
  return (
    <Button
      variant="outline"
      class="min-h-11 gap-2"
      aria-busy={google.isConnecting() ? "true" : undefined}
      disabled={google.isConnecting()}
      onClick={() => void start()}
    >
      <Show
        when={google.isConnecting()}
        fallback={<Plug size={14} aria-hidden="true" />}
      >
        <Loader2
          size={14}
          class="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      </Show>
      {props.label}
    </Button>
  )
}

function NativeAccountButton(props: {
  action: ConnectorAccountAction
  label: string
}) {
  const t = useT()
  const apps = useNativeApps(() => true)
  const native = useConnectNativeApp()
  const provider = createMemo(() => {
    const app = queryData(apps)?.apps.find(
      (app) => app.id === props.action.app.slug && app.enabled
    )
    return app?.providers.find(
      (provider) =>
        provider.id === props.action.app.provider && provider.canConnect
    )
  })
  const authorization = () => {
    const found = provider()
    const access = found ? nativeAppConnectAccess(found) : {}
    return props.action.action === "reconnect" && props.action.account
      ? { ...access, connectionId: props.action.account.connectionId }
      : access
  }
  const busy = () =>
    apps.isPending ||
    native.isConnecting(
      props.action.app.slug,
      props.action.app.provider,
      authorization()
    )
  const start = async () => {
    const found = provider()
    if (!found) {
      toast.error(t(msg("This app is not available for your account.")))
      return
    }
    try {
      await native.connect(props.action.app.slug, found.id, authorization())
    } catch {
      toast.error(
        t(msg("Couldn't start the {{appName}} sign-in."), {
          appName: props.action.app.name,
        })
      )
    }
  }
  return (
    <Button
      variant="outline"
      class="min-h-11 gap-2"
      aria-busy={busy() ? "true" : undefined}
      disabled={busy()}
      onClick={() => void start()}
    >
      <Show when={busy()} fallback={<Plug size={14} aria-hidden="true" />}>
        <Loader2
          size={14}
          class="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      </Show>
      {native.isChecking(
        props.action.app.slug,
        props.action.app.provider,
        authorization()
      )
        ? t(msg("Check connection"))
        : props.label}
    </Button>
  )
}
