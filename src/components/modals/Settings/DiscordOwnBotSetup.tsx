import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  applicationIdFromInviteURL,
  createDiscordBYOBInstall,
  DISCORD_PORTAL,
  discordInteractionsEndpoint,
  discordPortalPage,
  listDiscordBYOBGuilds,
} from "@/api/discord"
import type { DiscordInstall } from "@/api/discord"
import type { SecretMetadata } from "@/api/secrets"
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2,
} from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useDiscordOAuth, useDiscordStatus } from "@/hooks/useDiscord"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useSecretsKeyring, useSecretsList } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import SecretFormDialog from "./secrets/SecretFormDialog"

/**
 * "Use your own bot": the bring-your-own-bot Discord setup, one step at a time
 * (DITTO-2381).
 *
 * Every step's state is read from the server, not remembered: the token step
 * is done when Secrets holds a Discord bot credential, the invite step when
 * that bot is in a server, the connect step when a server is bound to it. The
 * one exception is the Interactions Endpoint URL, which only Discord knows
 * about; the person confirms it, and the confirmation is kept per application.
 *
 * The token is pasted into the existing add-secret dialog and never passes
 * through this component. Order follows the server: the endpoint URL comes
 * last because Discord verifies it against the key recorded at binding.
 */

type StepId = "token" | "invite" | "connect" | "endpoint"
type StepState = "done" | "current" | "upcoming"

const ENDPOINT_SAVED_KEY = "ditto.discordOwnBot.endpointSaved."

const readEndpointSaved = (appId: string): boolean => {
  try {
    return (
      appId !== "" && localStorage.getItem(ENDPOINT_SAVED_KEY + appId) === "1"
    )
  } catch {
    return false
  }
}

export const DiscordOwnBotSetup: Component<{ disabled?: boolean }> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const keyring = useSecretsKeyring()
  const secrets = useSecretsList()
  const status = useDiscordStatus()
  const { disconnect } = useDiscordOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [pasteOpen, setPasteOpen] = createSignal(false)
  const [rotate, setRotate] = createSignal<SecretMetadata | undefined>()
  const [copied, setCopied] = createSignal<"idle" | "copied" | "failed">("idle")
  const [savedTick, setSavedTick] = createSignal(0)

  const vaultReady = () => queryData(keyring)?.configured === true
  const bots = createMemo(() =>
    (queryData(secrets)?.secrets ?? []).filter((s) => s.provider === "discord")
  )
  // Several bots are allowed; setup follows the most recently changed one.
  const bot = createMemo(
    () => [...bots()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  )
  const botLabel = () =>
    bot()?.providerAccount?.label || bot()?.name || t(msg("your bot"))

  const guilds = useQuery(() => ({
    queryKey: [
      "discord-byob-guilds",
      user()?.uid ?? "",
      bot()?.scope ?? "",
      bot()?.name ?? "",
    ] as const,
    // Everything the request needs is in the key, so the fetch never reads a
    // signal outside the tracked options function.
    queryFn: async ({ queryKey: [, uid, scope, name] }) => {
      const res = await listDiscordBYOBGuilds(uid, name, scope)
      if (res.err) throw res.err
      return res.ok
    },
    enabled: !!user()?.uid && !!bot() && !props.disabled,
    staleTime: 15_000,
    retry: false,
  }))

  const appId = () =>
    applicationIdFromInviteURL(queryData(guilds)?.inviteUrl ?? "")
  const ownInstalls = createMemo(() =>
    (queryData(status)?.installs ?? []).filter((i) => i.botIdentity === "byob")
  )
  const boundGuildIds = createMemo(
    () => new Set(ownInstalls().map((i) => i.teamId))
  )
  const botGuilds = () => queryData(guilds)?.guilds ?? []

  const connect = useMutation(() => ({
    mutationFn: async (guildId: string) => {
      const res = await createDiscordBYOBInstall(user()!.uid, {
        secret: bot()!.name,
        scope: bot()!.scope || undefined,
        guildId,
      })
      if (res.err) throw res.err
      return res.ok
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["discord-status", user()?.uid],
      })
    },
  }))

  const guildsError = (): UserFacingError | null =>
    guilds.isError ? toUserFacingError(guilds.error, t) : null
  const connectError = (): UserFacingError | null =>
    connect.isError ? toUserFacingError(connect.error, t) : null

  const endpointSaved = () => {
    savedTick()
    return readEndpointSaved(appId())
  }
  const markEndpointSaved = () => {
    try {
      localStorage.setItem(ENDPOINT_SAVED_KEY + appId(), "1")
    } catch {
      // Storage off: the confirmation lasts for this view only.
    }
    setSavedTick((n) => n + 1)
  }

  const current = (): StepId | "ready" => {
    if (!bot()) return "token"
    if (botGuilds().length === 0) return "invite"
    if (ownInstalls().length === 0) return "connect"
    if (!endpointSaved()) return "endpoint"
    return "ready"
  }
  const order: StepId[] = ["token", "invite", "connect", "endpoint"]
  const stateOf = (id: StepId): StepState => {
    const c = current()
    if (c === "ready") return "done"
    const at = order.indexOf(c)
    const mine = order.indexOf(id)
    return mine < at ? "done" : mine === at ? "current" : "upcoming"
  }
  const stepNumber = () => {
    const c = current()
    return c === "ready" ? order.length : order.indexOf(c) + 1
  }

  const endpointURL = () =>
    appId() ? discordInteractionsEndpoint(getAPIBaseURL(), appId()) : ""
  const copyEndpoint = async () => {
    const ok = await copyTextToClipboard(endpointURL())
    setCopied(ok ? "copied" : "failed")
    window.setTimeout(() => setCopied("idle"), 2000)
  }

  const confirmRemove = (install: DiscordInstall) =>
    showConfirmationDialog({
      title: t(msg("Remove Discord server")),
      content: t(
        msg(
          "Remove {{name}}? Your bot stays in the server but stops answering /ditto through Ditto."
        ),
        { name: install.teamName || install.teamId }
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => disconnect(install.id),
    })

  const openSecrets = () => {
    setSettingsSurfaceTab("secrets")
    requestSettings("secrets")
  }

  const loading = () =>
    keyring.isPending || secrets.isPending || status.isPending

  return (
    <section
      class="space-y-3"
      aria-labelledby="discord-own-bot-title"
      data-testid="discord-own-bot-setup"
    >
      <div class="flex items-baseline justify-between gap-3">
        <h4 id="discord-own-bot-title" class="text-sm font-semibold">
          <T>Use your own bot</T>
        </h4>
        <Show when={!loading()}>
          <span
            class="text-xs text-muted-foreground"
            data-testid="discord-own-bot-progress"
          >
            <Show when={current() !== "ready"} fallback={<T>Set up</T>}>
              {t(msg("Step {{n}} of {{total}}"), {
                n: stepNumber(),
                total: order.length,
              })}
            </Show>
          </span>
        </Show>
      </div>
      <p class="text-sm text-muted-foreground">
        <T>
          Answer as your own Discord application, with its own name and avatar.
          You'll need Manage Server on the server you add it to.
        </T>
      </p>

      <Show
        when={!loading()}
        fallback={
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            <T>Checking your setup...</T>
          </div>
        }
      >
        <Show when={current() === "ready"}>
          <div
            class="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm"
            role="status"
            data-testid="discord-own-bot-ready"
          >
            <Check
              class="mt-0.5 h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <p>
              {t(
                msg(
                  "{{bot}} is ready. Type /ditto in your server; the command can take a minute to appear the first time."
                ),
                { bot: botLabel() }
              )}
            </p>
          </div>
        </Show>

        <ol class="space-y-2">
          <Step
            n={1}
            state={stateOf("token")}
            title={t(msg("Create a bot and paste its token"))}
            done={t(msg("Saved {{bot}} in Secrets"), { bot: botLabel() })}
          >
            <p>
              <T>
                In the Developer Portal choose New Application, open its Bot
                page, then choose Reset Token and copy the token. Discord shows
                it only once.
              </T>
            </p>
            <div class="flex flex-wrap gap-2">
              <ExternalButton href={DISCORD_PORTAL}>
                <T>Open Developer Portal</T>
              </ExternalButton>
              <Show
                when={vaultReady()}
                fallback={
                  <Button
                    variant="default"
                    size="sm"
                    class="min-h-11 gap-2"
                    onClick={openSecrets}
                  >
                    <KeyRound class="h-4 w-4" aria-hidden="true" />
                    <T>Set up Secrets first</T>
                  </Button>
                }
              >
                <Button
                  variant="default"
                  size="sm"
                  class="min-h-11 gap-2"
                  disabled={props.disabled}
                  onClick={() => {
                    setRotate(undefined)
                    setPasteOpen(true)
                  }}
                >
                  <KeyRound class="h-4 w-4" aria-hidden="true" />
                  <T>Paste bot token</T>
                </Button>
              </Show>
            </div>
            <Show when={!vaultReady()}>
              <p class="text-xs text-muted-foreground">
                <T>
                  The token is stored encrypted in Secrets, so Secrets needs a
                  passphrase before you can paste it.
                </T>
              </p>
            </Show>
          </Step>

          <Step
            n={2}
            state={stateOf("invite")}
            title={t(msg("Invite the bot to a server"))}
            done={t(msg("In {{count}} server(s)"), {
              count: botGuilds().length,
            })}
          >
            <Switch>
              <Match when={guilds.isPending && guilds.isFetching}>
                <p class="flex items-center gap-2 text-muted-foreground">
                  <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                  {t(msg("Checking {{bot}} with Discord..."), {
                    bot: botLabel(),
                  })}
                </p>
              </Match>
              <Match when={guildsError()}>
                {(err) => (
                  <ErrorNote
                    error={err()}
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        class="min-h-11 gap-2"
                        onClick={() => {
                          setRotate(bot())
                          setPasteOpen(true)
                        }}
                      >
                        <KeyRound class="h-4 w-4" aria-hidden="true" />
                        <T>Paste a new token</T>
                      </Button>
                    }
                  />
                )}
              </Match>
              <Match when={queryData(guilds)}>
                {(data) => (
                  <>
                    <p>
                      <T>
                        Open the invite, pick your server and choose Authorize.
                        It already asks for the permissions Ditto needs.
                      </T>
                    </p>
                    <div class="flex flex-wrap gap-2">
                      <ExternalButton href={data().inviteUrl} primary>
                        <T>Invite to a server</T>
                      </ExternalButton>
                      <Button
                        variant="outline"
                        size="sm"
                        class="min-h-11 gap-2"
                        disabled={guilds.isFetching}
                        onClick={() => void guilds.refetch()}
                      >
                        <RefreshCw
                          class={cn(
                            "h-4 w-4",
                            guilds.isFetching && "animate-spin"
                          )}
                          aria-hidden="true"
                        />
                        <T>Check again</T>
                      </Button>
                    </div>
                  </>
                )}
              </Match>
            </Switch>
          </Step>

          <Step
            n={3}
            state={stateOf("connect")}
            title={t(msg("Connect the server to Ditto"))}
            done={t(msg("Connected {{names}}"), {
              names: ownInstalls()
                .map((i) => i.teamName || i.teamId)
                .join(", "),
            })}
          >
            <ul class="space-y-2">
              <For each={botGuilds()}>
                {(guild) => (
                  <li class="flex items-center justify-between gap-2">
                    <span class="truncate">{guild.name}</span>
                    <Show
                      when={!boundGuildIds().has(guild.id)}
                      fallback={
                        <span class="flex items-center gap-1 text-xs text-muted-foreground">
                          <Check class="h-3.5 w-3.5" aria-hidden="true" />
                          <T>Connected</T>
                        </span>
                      }
                    >
                      <Button
                        variant="default"
                        size="sm"
                        class="min-h-11 shrink-0 gap-2"
                        disabled={connect.isPending || props.disabled}
                        aria-label={t(msg("Connect {{name}}"), {
                          name: guild.name,
                        })}
                        onClick={() => connect.mutate(guild.id)}
                      >
                        <Show
                          when={
                            connect.isPending && connect.variables === guild.id
                          }
                        >
                          <Loader2
                            class="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                        </Show>
                        <T>Connect</T>
                      </Button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Show when={connectError()}>
              {(err) => <ErrorNote error={err()} />}
            </Show>
          </Step>

          <Step
            n={4}
            state={stateOf("endpoint")}
            title={t(msg("Turn on /ditto"))}
            done={t(msg("Interactions Endpoint URL saved in Discord"))}
          >
            <p>
              <T>
                On your application's General Information page, paste this into
                Interactions Endpoint URL and choose Save Changes.
              </T>
            </p>
            <div class="flex items-stretch gap-2">
              <input
                class="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 font-mono text-xs"
                readonly
                value={endpointURL()}
                aria-label={t(msg("Interactions Endpoint URL"))}
                onFocus={(e) => e.currentTarget.select()}
                data-testid="discord-own-bot-endpoint"
              />
              <Button
                variant="outline"
                size="sm"
                class="min-h-11 shrink-0 gap-2"
                onClick={() => void copyEndpoint()}
              >
                <Show
                  when={copied() === "copied"}
                  fallback={<Copy class="h-4 w-4" aria-hidden="true" />}
                >
                  <Check class="h-4 w-4" aria-hidden="true" />
                </Show>
                {copied() === "copied" ? (
                  <T>Copied</T>
                ) : copied() === "failed" ? (
                  <T>Copy failed</T>
                ) : (
                  <T>Copy</T>
                )}
              </Button>
            </div>
            <div class="flex flex-wrap gap-2">
              <Show when={appId()}>
                <ExternalButton
                  href={discordPortalPage(appId(), "information")}
                >
                  <T>Open General Information</T>
                </ExternalButton>
              </Show>
              <Button
                variant="default"
                size="sm"
                class="min-h-11 gap-2"
                onClick={markEndpointSaved}
              >
                <Check class="h-4 w-4" aria-hidden="true" />
                <T>I saved it</T>
              </Button>
            </div>
            <p class="text-xs text-muted-foreground">
              <T>
                If Discord says it can't verify the URL, check it was copied
                exactly and that a server is connected above, then save again.
              </T>
            </p>
          </Step>
        </ol>

        <Show when={current() === "ready" || stateOf("connect") === "done"}>
          <div class="space-y-1">
            <p class="text-xs font-medium text-muted-foreground">
              <T>Servers using your bot</T>
            </p>
            <ul class="space-y-1">
              <For each={ownInstalls()}>
                {(install) => (
                  <li class="flex items-center justify-between gap-2 text-sm">
                    <span class="truncate">
                      {install.teamName || install.teamId}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      class="h-11 w-11 shrink-0 p-0 text-muted-foreground hover:text-destructive"
                      aria-label={t(msg("Remove {{name}}"), {
                        name: install.teamName || install.teamId,
                      })}
                      onClick={() => confirmRemove(install)}
                    >
                      <Trash2 class="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>

        <Show when={bot()}>
          <p class="text-xs text-muted-foreground">
            <T>Wrong bot or reset the token?</T>{" "}
            <button
              type="button"
              class="underline underline-offset-2 hover:text-foreground"
              onClick={() => {
                setRotate(bot())
                setPasteOpen(true)
              }}
            >
              <T>Paste a new token</T>
            </button>
            <Show when={appId()}>
              {" · "}
              <a
                href={discordPortalPage(appId(), "bot")}
                target="_blank"
                rel="noopener noreferrer"
                class="underline underline-offset-2 hover:text-foreground"
              >
                <T>Open Bot page</T>
              </a>
            </Show>
          </p>
        </Show>
      </Show>

      <SecretFormDialog
        open={pasteOpen()}
        secret={rotate()}
        initialProvider="discord"
        onClose={() => {
          setPasteOpen(false)
          void guilds.refetch()
        }}
      />
    </section>
  )
}

const Step: Component<{
  n: number
  state: StepState
  title: string
  done: string
  children: JSX.Element
}> = (props) => (
  <li
    class={cn(
      "rounded-lg border p-3",
      props.state === "current"
        ? "border-primary/50 bg-card"
        : "border-border/60",
      props.state === "upcoming" && "opacity-60"
    )}
    aria-current={props.state === "current" ? "step" : undefined}
    data-step-state={props.state}
  >
    <div class="flex items-center gap-3">
      <span
        class={cn(
          "grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold",
          props.state === "done" &&
            "border-primary bg-primary text-primary-foreground",
          props.state === "current" && "border-primary text-primary",
          props.state === "upcoming" && "border-border text-muted-foreground"
        )}
        aria-hidden="true"
      >
        <Show when={props.state === "done"} fallback={props.n}>
          <Check class="h-3.5 w-3.5" />
        </Show>
      </span>
      <div class="min-w-0">
        <p class="text-sm font-medium leading-tight">{props.title}</p>
        <Show when={props.state === "done"}>
          <p class="truncate text-xs text-muted-foreground">{props.done}</p>
        </Show>
      </div>
    </div>
    <Show when={props.state === "current"}>
      <div class="mt-3 space-y-3 pl-9 text-sm">{props.children}</div>
    </Show>
  </li>
)

const ExternalButton: Component<{
  href: string
  primary?: boolean
  children: JSX.Element
}> = (props) => (
  <Button
    as="a"
    href={props.href}
    target="_blank"
    rel="noopener noreferrer"
    variant={props.primary ? "default" : "outline"}
    size="sm"
    class="min-h-11 gap-2"
  >
    {props.children}
    <ExternalLink class="h-4 w-4" aria-hidden="true" />
  </Button>
)

const ErrorNote: Component<{ error: UserFacingError; action?: JSX.Element }> = (
  props
) => {
  const t = useT()
  return (
    <div
      role="alert"
      class="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2"
    >
      <p class="flex items-start gap-2 text-destructive">
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{props.error.message}</span>
      </p>
      <Show when={props.error.referenceId}>
        {(ref) => (
          <p class="text-xs text-muted-foreground">
            {t(msg("Reference: {{ref}}"), { ref: ref() })}
          </p>
        )}
      </Show>
      {props.action}
    </div>
  )
}
