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
  type DiscordAuthor,
  type DiscordBYOBGuilds,
  type DiscordInstall,
  getDiscordBYOBGuilds,
  updateDiscordBYOBCommand,
} from "@/api/discord"
import type { SecretMetadata } from "@/api/secrets"
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Pencil,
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
  checkDiscordCommandName,
  DEFAULT_DISCORD_COMMAND,
  type DiscordCommandNameCheck,
  normalizeDiscordCommandName,
  suggestDiscordCommandName,
} from "@/lib/discordCommandName"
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
  author?: DiscordAuthor & { name: string }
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
  const botInstalls = createMemo(() =>
    (queryData(status)?.installs ?? []).filter(
      (i) =>
        i.botIdentity === "byob" &&
        appId() !== "" &&
        i.botApplicationId === appId()
    )
  )
  // A connected bot can already have a different author in this server.
  // Viewing a card must never transfer that connection.
  const matchesAuthor = (i: DiscordInstall) => {
    const a = props.author
    const saved = i.settings?.discordAuthor
    return (
      !a ||
      (saved?.agentId === a.agentId &&
        saved.agentUserId === a.agentUserId &&
        (saved.kgId ?? "") === (a.kgId ?? ""))
    )
  }
  const ownInstalls = createMemo(() => botInstalls().filter(matchesAuthor))
  const boundGuildIds = createMemo(
    () => new Set(ownInstalls().map((i) => i.teamId))
  )
  const botGuilds = () => queryData(guilds)?.guilds ?? []

  // The slash command (DITTO-3532). It belongs to the bot, so a connected
  // server's answer wins; otherwise what the server says the bot uses now
  // (/ditto for a bot new to Ditto, or a backend that predates the field).
  const activeCommand = () =>
    botInstalls()[0]?.commandName ||
    queryData(guilds)?.commandName ||
    DEFAULT_DISCORD_COMMAND
  // Only a backend that reports the command can take a chosen one: an older
  // one ignores the field and keeps /ditto, so the field is not offered.
  const commandChoosable = () => queryData(guilds)?.commandName !== undefined
  // undefined until the person edits the field: an untouched field sends no
  // name, so the backend keeps the bot's current command.
  const [commandDraft, setCommandDraft] = createSignal<string | undefined>()
  // Set when a chosen name was not what the server saved: the name it did.
  const [authorNotSaved, setAuthorNotSaved] = createSignal(false)
  const [commandNotSaved, setCommandNotSaved] = createSignal("")
  // Who and which bot a request was made for. A result that arrives after
  // the account or bot changed belongs to neither the screen nor its draft.
  const scopeKey = () =>
    JSON.stringify([
      user()?.uid ?? "",
      bot() ? botKey(bot()!) : "",
      props.author,
    ])
  const [connectScope, setConnectScope] = createSignal("")
  createEffect(scopeKey, () => {
    setAuthorNotSaved(false)
    setCommandDraft(undefined)
    setCommandNotSaved("")
  })
  const commandField = () => commandDraft() ?? activeCommand()
  const commandCheck = createMemo(() => checkDiscordCommandName(commandField()))
  const suggestedCommand = () => {
    const s =
      queryData(guilds)?.suggestedCommandName ||
      suggestDiscordCommandName(queryData(guilds)?.bot ?? "")
    return checkDiscordCommandName(s).ok &&
      s !== activeCommand() &&
      s !== normalizeDiscordCommandName(commandField())
      ? s
      : ""
  }
  const commandFieldId = createUniqueId()
  const commandHintId = createUniqueId()
  const commandErrorId = createUniqueId()

  const connect = useMutation(() => ({
    mutationFn: async (guildId: string) => {
      const owner = user()
      const secret = bot()
      if (!owner || !secret) throw new Error("no bot selected")
      const scope = scopeKey()
      const draft = commandChoosable() ? commandDraft() : undefined
      const chosen =
        draft === undefined ? undefined : normalizeDiscordCommandName(draft)
      // Older clients' request exactly, unless a name was chosen.
      const res = props.author
        ? await connectDiscordBYOB(
            owner,
            secret.name,
            secret.scope,
            guildId,
            chosen,
            props.author
          )
        : chosen === undefined
          ? await connectDiscordBYOB(owner, secret.name, secret.scope, guildId)
          : await connectDiscordBYOB(
              owner,
              secret.name,
              secret.scope,
              guildId,
              chosen
            )
      if (res.err) throw res.err
      // The account and bot that started this, even if they change meanwhile.
      return { install: res.ok, uid: owner.uid, scope, chosen }
    },
    onSuccess: async ({ install, uid, scope, chosen }) => {
      if (scope === scopeKey()) {
        setAuthorNotSaved(!matchesAuthor(install))
        setCommandDraft(undefined)
        // A server that ignored the name (an older backend, or one rolled
        // back mid-setup) answers with its own; never claim the chosen one.
        setCommandNotSaved(
          chosen !== undefined && install.commandName !== chosen
            ? install.commandName || DEFAULT_DISCORD_COMMAND
            : ""
        )
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["discord-status", uid] }),
        queryClient.invalidateQueries({
          queryKey: ["discord-byob-guilds", uid],
        }),
      ])
    },
  }))

  const guildsError = (): UserFacingError | null =>
    guilds.isError ? toUserFacingError(guilds.error, t) : null
  const connectError = (): UserFacingError | null =>
    connect.isError && connectScope() === scopeKey()
      ? toUserFacingError(connect.error, t)
      : null

  // What Discord itself has saved as the bot's Interactions Endpoint URL,
  // as the backend read it with the bot's token. Authoritative wherever the
  // backend reports it: a flag one browser remembers is lost on every other
  // device and after storage is cleared, and step 4 then came back for a bot
  // whose URL Discord had saved long before.
  // A state this app does not know reads like an older backend, so it never
  // shows the wrong instructions.
  const endpointReported = () => {
    const reported = queryData(guilds)?.interactionsEndpoint
    return reported === "ok" || reported === "unset" || reported === "other"
      ? reported
      : undefined
  }
  const endpointSaved = () => {
    const reported = endpointReported()
    if (reported !== undefined) return reported === "ok"
    savedTick()
    return readEndpointSaved(appId())
  }
  // The bot (scopeKey) "I saved it" last asked Discord about, so the answer
  // is never shown for another account or bot.
  const [endpointCheckedFor, setEndpointCheckedFor] = createSignal("")
  const endpointChecked = () => endpointCheckedFor() === scopeKey()
  // On a backend that reports the URL, "I saved it" asks Discord again; on
  // an older one it is self-attested and can be taken back ("Show step 4
  // again").
  const setEndpointSaved = (saved: boolean) => {
    if (endpointReported() !== undefined) {
      if (!saved || guilds.isFetching) return
      const checkedFor = scopeKey()
      // A check that ends after the bot changed says nothing about the new
      // one, and must not replace that bot's own answer.
      void guilds.refetch().then(() => {
        if (scopeKey() === checkedFor) setEndpointCheckedFor(checkedFor)
      })
      return
    }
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
    const replacing = () =>
      !!props.author &&
      botInstalls().some((i) => i.teamId === p.guild.id && !matchesAuthor(i))
    const blocked = () =>
      connect.isPending ||
      !!props.disabled ||
      (commandChoosable() && commandDraft() !== undefined && !commandCheck().ok)
    return (
      <Button
        variant="default"
        size="sm"
        class={cn("min-h-11 shrink-0 gap-2", blocked() && PENDING)}
        aria-disabled={blocked() ? "true" : "false"}
        aria-label={
          replacing()
            ? t(msg("Change author for {{name}} to {{agent}}"), {
                name: p.guild.name,
                agent: props.author?.name ?? "",
              })
            : t(msg("Connect {{name}}"), { name: p.guild.name })
        }
        onClick={() => {
          if (blocked()) return
          setConnectScope(scopeKey())
          setCommandNotSaved("")
          connect.mutate(p.guild.id)
        }}
      >
        <Show
          when={
            connect.isPending &&
            connect.variables === p.guild.id &&
            connectScope() === scopeKey()
          }
        >
          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
        </Show>
        <Show when={replacing()} fallback={<T>Connect</T>}>
          <T>Change author</T>
        </Show>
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
      <Show when={props.author}>
        {(a) => (
          <div class="space-y-1 text-sm">
            <p class="break-words font-medium">
              {t(msg("Author · {{name}}"), { name: a().name })}
            </p>
            <p class="text-muted-foreground">
              <T>
                This agent answers in servers you connect here. Its private
                chats and notes stay private.
              </T>
            </p>
            <Show when={authorNotSaved()}>
              <p role="alert" class="text-destructive">
                <T>
                  The server connected, but the author wasn’t saved. Reload and
                  try again.
                </T>
              </p>
            </Show>
          </div>
        )}
      </Show>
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
                      "{{bot}} is ready. Type /{{command}} in your server; the command can take a minute to appear the first time."
                    ),
                    { bot: botLabel(), command: activeCommand() }
                  )}
                </p>
                <Show when={endpointReported() === undefined}>
                  <Button
                    variant="link"
                    size="sm"
                    class="min-h-11 px-0"
                    onClick={() => setEndpointSaved(false)}
                  >
                    <T>Show step 4 again</T>
                  </Button>
                </Show>
              </div>
            </div>
          </Show>

          <Show when={commandNotSaved()}>
            {(name) => (
              <p
                role="status"
                class="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
                data-testid="discord-own-bot-command-not-saved"
              >
                {t(
                  msg(
                    "The server is connected, but Ditto didn't save the command name you chose. Your bot uses /{{command}}."
                  ),
                  { command: name() }
                )}
              </p>
            )}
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
              <Show when={commandChoosable()}>
                <div class="space-y-1" data-testid="discord-own-bot-command">
                  <label for={commandFieldId} class="block text-xs font-medium">
                    <T>Slash command</T>
                  </label>
                  <div class="flex min-h-11 items-center rounded-md border border-border bg-background focus-within:ring-2 focus-within:ring-ring">
                    <span
                      class="pl-3 font-mono text-muted-foreground"
                      aria-hidden="true"
                    >
                      /
                    </span>
                    <input
                      id={commandFieldId}
                      class="min-h-11 w-full min-w-0 bg-transparent pr-3 font-mono text-base outline-none sm:text-sm"
                      autocomplete="off"
                      autocapitalize="none"
                      spellcheck={false}
                      value={commandField()}
                      aria-invalid={commandCheck().ok ? "false" : "true"}
                      aria-describedby={
                        commandCheck().ok
                          ? commandHintId
                          : `${commandHintId} ${commandErrorId}`
                      }
                      onInput={(e) => setCommandDraft(e.currentTarget.value)}
                    />
                  </div>
                  <p id={commandHintId} class="text-xs text-muted-foreground">
                    <T>
                      What people type in Discord to ask your bot. Keep /ditto
                      or choose a name; it applies to every server this bot is
                      connected to.
                    </T>
                  </p>
                  <Show when={!commandCheck().ok}>
                    <p id={commandErrorId} class="text-xs text-destructive">
                      {commandNameProblem(commandCheck(), t)}
                    </p>
                  </Show>
                  <Show when={suggestedCommand()}>
                    {(name) => (
                      <Button
                        variant="link"
                        size="sm"
                        class="min-h-11 px-0 text-xs"
                        onClick={() => setCommandDraft(name())}
                      >
                        {t(msg("Use /{{command}}"), { command: name() })}
                      </Button>
                    )}
                  </Show>
                </div>
              </Show>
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
              title={t(msg("Turn on /{{command}}"), {
                command: activeCommand(),
              })}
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
                  class={cn(
                    "min-h-11 gap-2",
                    endpointReported() !== undefined &&
                      guilds.isFetching &&
                      PENDING
                  )}
                  aria-disabled={
                    endpointReported() !== undefined && guilds.isFetching
                      ? "true"
                      : "false"
                  }
                  onClick={() => setEndpointSaved(true)}
                >
                  <Check class="h-4 w-4" aria-hidden="true" />
                  <T>I saved it</T>
                </Button>
              </div>
              <Show
                when={endpointChecked() && !guilds.isFetching && guildsError()}
              >
                {(err) => <ErrorNote error={err()} />}
              </Show>
              <Show
                when={
                  endpointChecked() &&
                  !guilds.isFetching &&
                  !guilds.isError &&
                  endpointReported() !== undefined &&
                  endpointReported() !== "ok"
                }
              >
                <p
                  role="status"
                  class="text-sm"
                  data-testid="discord-own-bot-endpoint-not-saved"
                >
                  {endpointReported() === "other" ? (
                    <T>
                      Discord has a different Interactions Endpoint URL saved
                      for this bot. Replace it with the URL above and choose
                      Save Changes.
                    </T>
                  ) : (
                    <T>
                      Discord doesn't have this URL saved yet. Paste it into
                      Interactions Endpoint URL and choose Save Changes.
                    </T>
                  )}
                </p>
              </Show>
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

          {/* Only a backend that reports the command can change it. Keyed by
              install: another bot or account gets a fresh editor, never a
              draft or result meant for the last one. */}
          <Show
            when={ownInstalls()[0]?.commandName ? ownInstalls()[0]?.id : ""}
            keyed
          >
            {(installId) => (
              <CommandSettings
                installId={installId}
                active={activeCommand()}
                disabled={props.disabled}
              />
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

const commandNameProblem = (
  check: DiscordCommandNameCheck,
  t: ReturnType<typeof useT>
): string => {
  if (check.ok) return ""
  switch (check.reason) {
    case "empty":
      return t(msg("Enter a command name, or keep /ditto."))
    case "spaces":
      return t(msg("Command names can't contain spaces. Use - or _ instead."))
    case "too_long":
      return t(msg("Command names can be at most 32 characters."))
    default:
      return t(msg("Use letters, numbers, - or _ in command names."))
  }
}

/**
 * The connected bot's slash command, and changing it (DITTO-3532). The
 * command belongs to the bot, so the change reaches every server connected
 * through it. The server registers the new name with Discord before saving
 * it, so the name shown here is always one Discord accepted.
 */
const CommandSettings: Component<{
  installId: string
  active: string
  disabled?: boolean
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const fieldId = createUniqueId()
  const hintId = createUniqueId()
  const errorId = createUniqueId()
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  // The server answered without the requested name (it did not apply it).
  const [notSaved, setNotSaved] = createSignal(false)
  const check = createMemo(() => checkDiscordCommandName(draft()))
  let input: HTMLInputElement | undefined
  let change: HTMLButtonElement | undefined

  // Focus follows the form: into the field on open, back to Change on close,
  // never to <body> (the dialog's focus trap would jump to its top).
  function close() {
    setEditing(false)
    queueMicrotask(() => change?.focus())
  }

  const save = useMutation(() => ({
    mutationFn: async (name: string) => {
      const owner = user()
      if (!owner) throw new Error("not signed in")
      const res = await updateDiscordBYOBCommand(owner, props.installId, name)
      if (res.err) throw res.err
      const install = res.ok as DiscordInstall
      return { saved: install.commandName === name, uid: owner.uid }
    },
    onSuccess: async ({ saved, uid }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["discord-status", uid] }),
        queryClient.invalidateQueries({
          queryKey: ["discord-byob-guilds", uid],
        }),
      ])
      // Only close on a name the server says it saved; otherwise keep the
      // form open and say so, with the name the bot still uses.
      setNotSaved(!saved)
      if (saved) close()
    },
  }))
  const saveError = (): UserFacingError | null =>
    save.isError ? toUserFacingError(save.error, t) : null
  const blocked = () => save.isPending || !!props.disabled

  const open = () => {
    save.reset()
    setNotSaved(false)
    setDraft(props.active)
    setEditing(true)
    queueMicrotask(() => input?.focus())
  }
  const submit = () => {
    if (blocked()) return
    const c = check()
    if (!c.ok) {
      input?.focus()
      return
    }
    if (c.name === props.active) {
      close()
      return
    }
    save.mutate(c.name)
  }

  return (
    <div
      class="space-y-2 rounded-lg border border-border/60 p-3 text-sm"
      data-testid="discord-own-bot-command-settings"
    >
      <Show
        when={editing()}
        fallback={
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p>
              <T>Slash command</T>{" "}
              <code
                class="font-mono"
                data-testid="discord-own-bot-active-command"
              >
                /{props.active}
              </code>
            </p>
            <Button
              ref={(el: HTMLButtonElement) => (change = el)}
              variant="outline"
              size="sm"
              class={cn("min-h-11 gap-2", props.disabled && PENDING)}
              aria-disabled={props.disabled ? "true" : "false"}
              aria-label={t(msg("Change slash command"))}
              onClick={() => {
                if (!props.disabled) open()
              }}
            >
              <Pencil class="h-4 w-4" aria-hidden="true" />
              <T>Change</T>
            </Button>
          </div>
        }
      >
        <form
          class="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <label for={fieldId} class="block text-xs font-medium">
            <T>Slash command</T>
          </label>
          <div class="flex min-h-11 items-center rounded-md border border-border bg-background focus-within:ring-2 focus-within:ring-ring">
            <span
              class="pl-3 font-mono text-muted-foreground"
              aria-hidden="true"
            >
              /
            </span>
            <input
              ref={(el) => (input = el)}
              id={fieldId}
              class="min-h-11 w-full min-w-0 bg-transparent pr-3 font-mono text-base outline-none sm:text-sm"
              autocomplete="off"
              autocapitalize="none"
              spellcheck={false}
              value={draft()}
              aria-invalid={check().ok ? "false" : "true"}
              aria-describedby={check().ok ? hintId : `${hintId} ${errorId}`}
              onInput={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault()
                  e.stopPropagation()
                  close()
                }
              }}
            />
          </div>
          <p id={hintId} class="text-xs text-muted-foreground">
            <T>
              Applies to every server this bot is connected to. Discord can take
              a minute to show the new name.
            </T>
          </p>
          <Show when={!check().ok}>
            <p id={errorId} class="text-xs text-destructive">
              {commandNameProblem(check(), t)}
            </p>
          </Show>
          <Show when={saveError()}>{(err) => <ErrorNote error={err()} />}</Show>
          <Show when={notSaved() && !save.isPending}>
            <ErrorNote
              message={t(
                msg(
                  "Ditto didn't save the new name. Your bot still uses /{{command}}."
                ),
                { command: props.active }
              )}
            />
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="default"
              size="sm"
              class={cn("min-h-11 gap-2", blocked() && PENDING)}
              aria-disabled={blocked() ? "true" : "false"}
            >
              <Show when={save.isPending}>
                <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
              </Show>
              <T>Save command</T>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="min-h-11"
              onClick={() => close()}
            >
              <T>Cancel</T>
            </Button>
          </div>
        </form>
      </Show>
    </div>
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
            {", "}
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
