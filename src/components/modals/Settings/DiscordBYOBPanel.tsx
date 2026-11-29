import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Errored,
  For,
  lazy,
  Loading,
  Match,
  onSettled,
  Show,
  snapshot,
  Switch,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  connectDiscordBYOB,
  type DiscordBYOBGuilds,
  getDiscordBYOBGuilds,
} from "@/api/discord"
import type { SecretMetadata } from "@/api/secrets"
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
} from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useDiscordStatus } from "@/hooks/useDiscord"
import { useSecretsKeyring, useSecretsList } from "@/hooks/useSecrets"
import { msg, Plural, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  sendErrorFeedback,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import { DiscordTokenField } from "./DiscordTokenField"

// Only someone without Secrets needs it; it stays out of the setup's bundle.
const VaultSetupCard = lazy(() => import("./secrets/VaultSetupCard"))

/**
 * "Use my own bot": connecting the person's own Discord bot, one step at a
 * time (DITTO-2216, DITTO-2381).
 *
 * Every step's state is read from the server, not remembered: the token step
 * is done when Secrets holds a Discord bot credential, the invite step when
 * that bot is in a server, the connect step when a server is bound to that
 * bot's application. The one exception is the Interactions Endpoint URL,
 * which only Discord knows; the person confirms it, kept per application.
 *
 * The token is entered only in the secure add-secret form and never passes
 * through this component. Order follows the server: the endpoint URL comes
 * last, because Discord verifies it against the key recorded at binding.
 */

const PORTAL = "https://discord.com/developers/applications"
const portalPage = (appId: string, page: "bot" | "information") =>
  `${PORTAL}/${appId}/${page}`

type StepId = "token" | "invite" | "connect" | "endpoint"
type StepState = "done" | "current" | "upcoming"

const ENDPOINT_SAVED_KEY = "ditto.discordOwnBot.endpointSaved."

// How a pending (aria-disabled) button looks: the same as a disabled one.
const PENDING = "pointer-events-none opacity-50"

// Server-list errors a new token fixes; anything else (Discord unreachable,
// rate limited, setup updating) is worth a retry with the token already saved.
// A token for a different bot is a new secret, not a rotation: rotating keeps
// the same bot, and the server refuses a token for another one.
const ROTATE_FIXES = new Set(["discord_token_rejected"])
const NEW_SECRET_FIXES = new Set([
  "discord_bot_mismatch",
  "discord_byob_secret_missing",
])
const TOKEN_PROBLEMS = new Set([...ROTATE_FIXES, ...NEW_SECRET_FIXES])

const readEndpointSaved = (appId: string): boolean => {
  try {
    return (
      appId !== "" && localStorage.getItem(ENDPOINT_SAVED_KEY + appId) === "1"
    )
  } catch {
    return false
  }
}

const writeEndpointSaved = (appId: string, saved: boolean): void => {
  try {
    if (saved) localStorage.setItem(ENDPOINT_SAVED_KEY + appId, "1")
    else localStorage.removeItem(ENDPOINT_SAVED_KEY + appId)
  } catch {
    // Storage off: the confirmation lasts for this view only.
  }
}

/** The invite only ever opens Discord's own authorize page. */
const safeInvite = (raw: string | undefined): URL | undefined => {
  try {
    const url = new URL(raw ?? "")
    return url.origin === "https://discord.com" &&
      url.pathname === "/oauth2/authorize"
      ? url
      : undefined
  } catch {
    return undefined
  }
}

const botKey = (secret: { scope: string; name: string }) =>
  JSON.stringify([secret.scope, secret.name])

export const DiscordBYOBPanel: Component<{
  disabled?: boolean
  /** In a chat card: no focus or scroll on mount, the transcript is the page. */
  inline?: boolean
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const keyring = useSecretsKeyring()
  const secrets = useSecretsList()
  const status = useDiscordStatus()
  const botSelectId = createUniqueId()
  const endpointLabelId = createUniqueId()

  // The token field is open for a new bot (undefined secret) or to replace a
  // saved bot's token; null when closed.
  const [pasting, setPasting] = createSignal<{
    secret?: SecretMetadata
  } | null>(null)
  // Set only when Secrets was set up here, so the token save does not ask for
  // the passphrase twice. Memory only; gone with the panel.
  const [vaultPass, setVaultPass] = createSignal("")
  // True from submitting vault setup until Continue: the server reports the
  // vault configured before the person has saved the recovery code, so the
  // setup card must stay mounted until then or the only copy is lost.
  const [settingUpVault, setSettingUpVault] = createSignal(false)
  const [appIdInput, setAppIdInput] = createSignal("")
  const appIdFieldId = createUniqueId()
  const [copied, setCopied] = createSignal<"idle" | "copied" | "failed">("idle")
  const [savedTick, setSavedTick] = createSignal(0)
  const [chosenKey, setChosenKey] = createSignal("")

  const vaultReady = () => queryData(keyring)?.configured === true
  const bots = createMemo(() =>
    (queryData(secrets)?.secrets ?? []).filter((s) => s.provider === "discord")
  )
  // Several bots are allowed: follow the chosen one, else the most recently
  // changed one (which is the one just pasted).
  const bot = createMemo(
    () =>
      bots().find((s) => botKey(s) === chosenKey()) ??
      [...bots()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  )
  const botLabel = () =>
    bot()?.providerAccount?.label || bot()?.name || t(msg("your bot"))

  // Everything the request needs is in the key, so a result can never belong
  // to another account or another bot than the one on screen.
  const guilds = useQuery(() => ({
    queryKey: [
      "discord-byob-guilds",
      user()?.uid ?? "",
      bot()?.scope ?? "",
      bot()?.name ?? "",
    ] as const,
    queryFn: async ({ queryKey: [, uid, scope, name] }) => {
      const owner = user()
      if (!owner || owner.uid !== uid) throw new Error("account changed")
      const res = await getDiscordBYOBGuilds(owner, name, scope)
      if (res.err) throw res.err
      return res.ok as DiscordBYOBGuilds
    },
    enabled: !!user()?.uid && !!bot() && !props.disabled,
    staleTime: 15_000,
    retry: false,
  }))

  const invite = createMemo(() => safeInvite(queryData(guilds)?.inviteUrl))
  const appId = () => {
    const id = invite()?.searchParams.get("client_id") ?? ""
    return /^[0-9]{17,20}$/.test(id) ? id : ""
  }
  // Only this bot's servers: an earlier bot's servers say nothing about it.
  const ownInstalls = createMemo(() =>
    (queryData(status)?.installs ?? []).filter(
      (i) =>
        i.botIdentity === "byob" &&
        appId() !== "" &&
        i.botApplicationId === appId()
    )
  )
  const boundGuildIds = createMemo(
    () => new Set(ownInstalls().map((i) => i.teamId))
  )
  const botGuilds = () => queryData(guilds)?.guilds ?? []

  const connect = useMutation(() => ({
    mutationFn: async (guildId: string) => {
      const owner = user()
      const secret = bot()
      if (!owner || !secret) throw new Error("no bot selected")
      const res = await connectDiscordBYOB(
        owner,
        secret.name,
        secret.scope,
        guildId
      )
      if (res.err) throw res.err
      // The account that started this, even if another signs in meanwhile.
      return { install: res.ok, uid: owner.uid }
    },
    onSuccess: ({ uid }) =>
      queryClient.invalidateQueries({ queryKey: ["discord-status", uid] }),
  }))

  const guildsError = (): UserFacingError | null =>
    guilds.isError ? toUserFacingError(guilds.error, t) : null
  const connectError = (): UserFacingError | null =>
    connect.isError ? toUserFacingError(connect.error, t) : null

  const endpointSaved = () => {
    savedTick()
    return readEndpointSaved(appId())
  }
  // Self-attested, so it can be taken back: "Show step 4 again" reopens it.
  const setEndpointSaved = (saved: boolean) => {
    writeEndpointSaved(appId(), saved)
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
    appId()
      ? `${getAPIBaseURL().replace(/\/+$/, "")}/v1/discord/interactions/${appId()}`
      : ""
  let copiedTimer: number | undefined
  const copyEndpoint = async () => {
    const ok = await copyTextToClipboard(endpointURL())
    window.clearTimeout(copiedTimer)
    setCopied(ok ? "copied" : "failed")
    copiedTimer = window.setTimeout(() => setCopied("idle"), 2000)
  }

  const openPaste = (secret?: SecretMetadata) =>
    setPasting({ secret: secret ? snapshot(secret) : undefined })

  // A new bot gets the first free DISCORD_BOT name; a replaced token keeps
  // its secret's name (the server only rotates within the same bot).
  const newBotName = () => {
    const taken = new Set(
      (queryData(secrets)?.secrets ?? []).map((x) => x.name)
    )
    if (!taken.has("DISCORD_BOT")) return "DISCORD_BOT"
    let n = 2
    while (taken.has(`DISCORD_BOT_${n}`)) n++
    return `DISCORD_BOT_${n}`
  }
  const typedAppId = () =>
    /^[0-9]{17,20}$/.test(appIdInput().trim()) ? appIdInput().trim() : ""

  // Until the bot's servers are known, the step cannot be told either.
  const loading = () =>
    keyring.isPending ||
    secrets.isPending ||
    status.isPending ||
    (!!bot() && guilds.isPending && guilds.isFetching)

  // The section opens far down a long dialog. Once the step is known, bring
  // the section and that step into view, keep the step in view as the steps
  // advance, and give it focus: the control that finished a step is gone, and
  // focus left on <body> is taken back by the dialog's focus trap, which
  // jumps to its first control and scrolls to the top.
  let section: HTMLElement | undefined
  let heading: HTMLHeadingElement | undefined
  let shownStep: string | undefined
  onSettled(() => {
    if (!props.inline) heading?.focus({ preventScroll: true })
  })
  createEffect(
    () => (loading() ? undefined : current()),
    (step) => {
      if (step === undefined || step === shownStep) return
      const first = shownStep === undefined
      shownStep = step
      const target = () =>
        section?.querySelector(
          step === "ready"
            ? '[data-testid="discord-own-bot-ready"]'
            : '[aria-current="step"]'
        )
      // Focus first, in a microtask: the trap checks for focus on <body>
      // after paint, so focus has to land before that check, not in a frame.
      if (!first)
        queueMicrotask(() => {
          const el = target()
          if (el instanceof HTMLElement) el.focus({ preventScroll: true })
        })
      requestAnimationFrame(() => {
        if (first && props.inline) return
        if (first) section?.scrollIntoView?.({ block: "start" })
        target()?.scrollIntoView?.({
          block: step === "ready" ? "start" : "nearest",
        })
      })
    }
  )

  // Pending buttons stay focusable (aria-disabled, not disabled): a disabled
  // button drops focus to <body>, and the dialog's focus trap then focuses its
  // first control and scrolls the dialog to the top.
  const CheckAgain = () => (
    <Button
      variant="outline"
      size="sm"
      class={cn("min-h-11 gap-2", guilds.isFetching && PENDING)}
      aria-disabled={guilds.isFetching ? "true" : "false"}
      onClick={() => {
        if (!guilds.isFetching) void guilds.refetch()
      }}
    >
      <RefreshCw
        class={cn("h-4 w-4", guilds.isFetching && "animate-spin")}
        aria-hidden="true"
      />
      <T>Check again</T>
    </Button>
  )
  const ConnectButton = (p: { guild: { id: string; name: string } }) => {
    const blocked = () => connect.isPending || !!props.disabled
    return (
      <Button
        variant="default"
        size="sm"
        class={cn("min-h-11 shrink-0 gap-2", blocked() && PENDING)}
        aria-disabled={blocked() ? "true" : "false"}
        aria-label={t(msg("Connect {{name}}"), { name: p.guild.name })}
        onClick={() => {
          if (!blocked()) connect.mutate(p.guild.id)
        }}
      >
        <Show when={connect.isPending && connect.variables === p.guild.id}>
          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
        </Show>
        <T>Connect</T>
      </Button>
    )
  }

  return (
    <section
      ref={(el) => (section = el)}
      class="scroll-mt-4 space-y-3"
      aria-labelledby="discord-own-bot-title"
      data-testid="discord-own-bot-setup"
    >
      <div class="flex items-baseline justify-between gap-3">
        <h4
          ref={(el) => (heading = el)}
          id="discord-own-bot-title"
          tabindex="-1"
          class="text-sm font-semibold outline-none"
        >
          <T>Set up your bot</T>
        </h4>
        <Show when={!loading()}>
          <span
            class="text-xs text-muted-foreground"
            data-testid="discord-own-bot-progress"
          >
            <Show when={current() !== "ready"} fallback={<T>Ready</T>}>
              {t(msg("Step {{n}} of {{total}}"), {
                n: stepNumber(),
                total: order.length,
              })}
            </Show>
          </span>
        </Show>
      </div>
      {/* In chat the reply already says what this is; keep the card short. */}
      <Show when={!props.inline}>
        <p class="text-sm text-muted-foreground">
          <T>
            Answer as your own Discord application, with its own name and
            avatar. You'll need Manage Server on the server you add it to.
          </T>
        </p>
      </Show>

      <Show
        when={!loading()}
        fallback={
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            <T>Checking your setup...</T>
          </div>
        }
      >
        <Show
          when={!secrets.isError}
          fallback={
            <ErrorNote
              error={toUserFacingError(secrets.error, t)}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  class="min-h-11"
                  onClick={() => void secrets.refetch()}
                >
                  <T>Retry loading saved bots</T>
                </Button>
              }
            />
          }
        >
          <Show when={bots().length > 1}>
            <div class="space-y-1">
              <label for={botSelectId} class="block text-sm font-medium">
                <T>Bot</T>
              </label>
              <select
                id={botSelectId}
                class="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={bot() ? botKey(bot()!) : ""}
                onChange={(e) => setChosenKey(e.currentTarget.value)}
              >
                <For each={bots()}>
                  {(secret) => (
                    <option value={botKey(secret)}>
                      {secret.providerAccount?.label || secret.name}
                      {secret.scope ? ` · ${secret.scope}` : ""}
                    </option>
                  )}
                </For>
              </select>
            </div>
          </Show>

          <Show when={current() === "ready"}>
            <div
              class="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm outline-none"
              role="status"
              tabindex="-1"
              data-testid="discord-own-bot-ready"
            >
              <Check
                class="mt-0.5 h-4 w-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div class="space-y-1">
                <p>
                  {t(
                    msg(
                      "{{bot}} is ready. Type /ditto in your server; the command can take a minute to appear the first time."
                    ),
                    { bot: botLabel() }
                  )}
                </p>
                <Button
                  variant="link"
                  size="sm"
                  class="min-h-11 px-0"
                  onClick={() => setEndpointSaved(false)}
                >
                  <T>Show step 4 again</T>
                </Button>
              </div>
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
                  page, then choose Reset Token and copy the token. Discord
                  shows it only once.
                </T>
              </p>
              <div class="space-y-1">
                <label for={appIdFieldId} class="block text-xs font-medium">
                  <T>Paste your Discord Application ID (optional)</T>
                </label>
                <input
                  id={appIdFieldId}
                  inputmode="numeric"
                  class="min-h-11 w-full rounded-md border border-border bg-background px-3 font-mono text-base sm:text-sm"
                  placeholder="123456789012345678"
                  autocomplete="off"
                  value={appIdInput()}
                  onInput={(e) => setAppIdInput(e.currentTarget.value)}
                />
                <p class="text-xs text-muted-foreground">
                  <T>
                    From General Information. With it, the button below opens
                    your application's Bot page directly.
                  </T>
                </p>
              </div>
              <div class="flex flex-wrap gap-2">
                <ExternalButton
                  href={typedAppId() ? portalPage(typedAppId(), "bot") : PORTAL}
                >
                  <Show
                    when={typedAppId()}
                    fallback={<T>Open Developer Portal</T>}
                  >
                    <T>Open your Bot page</T>
                  </Show>
                </ExternalButton>
              </div>
              <Show
                when={!settingUpVault() && (vaultReady() || vaultPass())}
                fallback={
                  <div class="space-y-2">
                    <p class="text-xs text-muted-foreground">
                      <T>
                        The token is stored encrypted in Secrets, which needs a
                        passphrase first. Set one here; the token field follows.
                      </T>
                    </p>
                    <Errored
                      fallback={
                        <ErrorNote
                          message={t(
                            msg(
                              "Couldn't load Secrets setup. Reload and try again."
                            )
                          )}
                        />
                      }
                    >
                      <Loading>
                        <VaultSetupCard
                          onSetupStarted={() => setSettingUpVault(true)}
                          onSetupFailed={() => setSettingUpVault(false)}
                          onCreatedWithPassphrase={(p) => setVaultPass(p)}
                          onCreated={() => {
                            setSettingUpVault(false)
                            void keyring.refetch()
                          }}
                        />
                      </Loading>
                    </Errored>
                  </div>
                }
              >
                <DiscordTokenField
                  name={newBotName()}
                  passphrase={vaultPass() || undefined}
                  onSaved={() => {
                    // Used once, for this save; later changes ask again.
                    setVaultPass("")
                    void guilds.refetch()
                  }}
                />
              </Show>
            </Step>

            <Step
              n={2}
              state={stateOf("invite")}
              title={t(msg("Invite the bot to a server"))}
              done={
                <Plural
                  n={botGuilds().length}
                  one="In 1 server"
                  other="In {n} servers"
                />
              }
            >
              <Switch>
                <Match when={props.disabled}>
                  <p class="text-muted-foreground">
                    <T>
                      Connecting your own bot needs a paid plan. Your saved bot
                      stays in Secrets until then.
                    </T>
                  </p>
                </Match>
                <Match when={guildsError()}>
                  {(err) => (
                    <ErrorNote
                      error={err()}
                      action={
                        <Show
                          when={TOKEN_PROBLEMS.has(err().code ?? "")}
                          fallback={<CheckAgain />}
                        >
                          <Button
                            variant="outline"
                            size="sm"
                            class="min-h-11 gap-2"
                            onClick={() =>
                              openPaste(
                                ROTATE_FIXES.has(err().code ?? "")
                                  ? bot()
                                  : undefined
                              )
                            }
                          >
                            <KeyRound class="h-4 w-4" aria-hidden="true" />
                            <T>Paste a new token</T>
                          </Button>
                        </Show>
                      }
                    />
                  )}
                </Match>
                <Match when={queryData(guilds) && !invite()}>
                  <ErrorNote
                    message={t(
                      msg(
                        "Couldn't build an invite link for this bot. Check the bot's configuration in the Developer Portal, then check again."
                      )
                    )}
                    action={<CheckAgain />}
                  />
                </Match>
                <Match when={invite()}>
                  {(url) => (
                    <>
                      <p>
                        <T>
                          Open the invite, pick your server and choose
                          Authorize. It already asks for the permissions Ditto
                          needs.
                        </T>
                      </p>
                      <div class="flex flex-wrap gap-2">
                        <ExternalButton href={url().href} primary>
                          <T>Invite to a server</T>
                        </ExternalButton>
                        <CheckAgain />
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
              <p class="text-muted-foreground">
                <T>Other bots in the server stay connected.</T>
              </p>
              <ul class="space-y-2">
                <For each={botGuilds()}>
                  {(guild) => (
                    <li class="flex items-center justify-between gap-2">
                      <span class="truncate">{guild.name}</span>
                      <ConnectButton guild={guild} />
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
                  On your application's General Information page, paste this
                  into Interactions Endpoint URL and choose Save Changes.
                </T>
              </p>
              <div class="flex items-end gap-2">
                <div class="min-w-0 flex-1 space-y-1">
                  <p
                    id={endpointLabelId}
                    class="text-xs font-medium text-muted-foreground"
                  >
                    <T>Interactions Endpoint URL</T>
                  </p>
                  <p
                    class="min-h-11 select-all break-all rounded-md border border-border bg-background px-3 py-2.5 font-mono text-xs"
                    aria-labelledby={endpointLabelId}
                    data-testid="discord-own-bot-endpoint"
                  >
                    {endpointURL()}
                  </p>
                </div>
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
                  <ExternalButton href={portalPage(appId(), "information")}>
                    <T>Open General Information</T>
                  </ExternalButton>
                </Show>
                <Button
                  variant="default"
                  size="sm"
                  class="min-h-11 gap-2"
                  onClick={() => setEndpointSaved(true)}
                >
                  <Check class="h-4 w-4" aria-hidden="true" />
                  <T>I saved it</T>
                </Button>
              </div>
              <p class="text-xs text-muted-foreground">
                <T>
                  If Discord says it can't verify the URL, check that you copied
                  it exactly and that a server is connected above, then save
                  again.
                </T>
              </p>
            </Step>
          </ol>

          <Show
            when={
              stateOf("connect") === "done" &&
              botGuilds().some((g) => !boundGuildIds().has(g.id))
            }
          >
            <div class="space-y-2" data-testid="discord-own-bot-more-servers">
              <p class="text-xs font-medium text-muted-foreground">
                <T>More servers for this bot</T>
              </p>
              <ul class="space-y-1">
                <For
                  each={botGuilds().filter((g) => !boundGuildIds().has(g.id))}
                >
                  {(guild) => (
                    <li class="flex items-center justify-between gap-2 text-sm">
                      <span class="truncate">{guild.name}</span>
                      <ConnectButton guild={guild} />
                    </li>
                  )}
                </For>
              </ul>
              <Show when={connectError()}>
                {(err) => <ErrorNote error={err()} />}
              </Show>
            </div>
          </Show>

          <Show when={stateOf("connect") === "done" && invite()}>
            {(url) => (
              <div class="flex flex-wrap gap-2">
                <ExternalButton href={url().href}>
                  <T>Invite to another server</T>
                </ExternalButton>
                <CheckAgain />
              </div>
            )}
          </Show>

          <Show when={bot()}>
            <div class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
              <span>
                <T>Wrong bot or reset the token?</T>
              </span>
              <Button
                variant="link"
                size="sm"
                class="min-h-11 px-0 text-xs"
                onClick={() => openPaste(bot())}
              >
                <T>Paste a new token</T>
              </Button>
              <Show when={appId()}>
                <Button
                  as="a"
                  href={portalPage(appId(), "bot")}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="link"
                  size="sm"
                  class="min-h-11 px-0 text-xs"
                >
                  <T>Open Bot page</T>
                </Button>
              </Show>
            </div>
          </Show>
        </Show>
      </Show>

      <Show when={bot() && pasting()}>
        {(open) => (
          <DiscordTokenField
            name={open().secret?.name ?? newBotName()}
            rotating={!!open().secret}
            passphrase={vaultPass() || undefined}
            onSaved={() => {
              setPasting(null)
              void guilds.refetch()
            }}
            onCancel={() => setPasting(null)}
          />
        )}
      </Show>
    </section>
  )
}

const Step: Component<{
  n: number
  state: StepState
  title: string
  done: JSX.Element
  children: JSX.Element
}> = (props) => (
  <li
    class={cn(
      "rounded-lg border p-3 outline-none",
      props.state === "current"
        ? "border-primary/50 bg-card"
        : "border-border/60",
      props.state === "upcoming" && "text-muted-foreground"
    )}
    aria-current={props.state === "current" ? "step" : undefined}
    tabindex={props.state === "current" ? -1 : undefined}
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
        <p class="text-sm font-medium leading-tight">
          {props.title}
          <span class="sr-only">
            {" — "}
            <Switch>
              <Match when={props.state === "done"}>
                <T>done</T>
              </Match>
              <Match when={props.state === "current"}>
                <T>current step</T>
              </Match>
              <Match when={props.state === "upcoming"}>
                <T>not started</T>
              </Match>
            </Switch>
          </span>
        </p>
        <Show when={props.state === "done"}>
          <p class="truncate text-xs text-muted-foreground">{props.done}</p>
        </Show>
      </div>
    </div>
    <Show when={props.state === "current"}>
      <div class="mt-3 space-y-3 text-sm sm:pl-9">{props.children}</div>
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

const ErrorNote: Component<{
  error?: UserFacingError
  message?: string
  action?: JSX.Element
}> = (props) => {
  const t = useT()
  return (
    <div
      role="alert"
      class="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2"
    >
      <p class="flex items-start gap-2 text-destructive">
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{props.error?.message ?? props.message}</span>
      </p>
      <div class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
        <Show when={props.error?.referenceId}>
          {(ref) => <span>{t(msg("Reference: {{ref}}"), { ref: ref() })}</span>}
        </Show>
        <Show when={props.error?.reportable && props.error}>
          {(failure) => (
            <button
              type="button"
              class="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-foreground"
              onClick={() =>
                sendErrorFeedback(failure(), t, "Discord › Use my own bot")
              }
            >
              <T>Send feedback</T>
            </button>
          )}
        </Show>
      </div>
      {props.action}
    </div>
  )
}
