import { createEffect, createSignal, For, Show } from "solid-js"
import { FLAG_DISCORD } from "@/api/features"
import type {
  KeyringWallet,
  SecretMetadata,
  SecretProvider,
  WalletUnlockProof,
} from "@/api/secrets"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { KeyRound } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import { useFeature } from "@/hooks/useFeatures"
import { cn } from "@/lib/utils"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  formatErrorDetails,
  notifyError,
  sendErrorFeedback,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import {
  usePatchSecret,
  usePutSecret,
  useSecretsVocabulary,
} from "@/hooks/useSecrets"
import {
  accessModeDescription,
  accessModeLabel,
  isSecretScope,
  looksLikeDiscordBotToken,
  normalizeDiscordBotToken,
  parseList,
  surfaceLabel,
  tierDescription,
  tierLabel,
} from "./secretsFormat"
import SecretProjectField from "./SecretProjectField"
import WalletUnlockPrompt from "./WalletUnlockPrompt"

interface SecretFormDialogProps {
  open: boolean
  /**
   * Present when editing; absent when creating. A provider credential (a
   * Discord bot token) has a fixed policy, so "editing" one means rotating its
   * token: the form opens in create mode with the name and provider locked.
   */
  secret?: SecretMetadata
  /** A trusted UI action can select a provider; it never supplies a value. */
  initialProvider?: "discord" | "telegram_bot"
  onSaved?: (secret: SecretMetadata) => void
  rotateValue?: boolean
  wallet?: KeyringWallet | null
  hasPassphrase?: boolean
  onClose: () => void
}

/** "" is an ordinary secret; anything else is a validated provider token. */
type SecretKind = "" | SecretProvider

interface SecretAccessPolicy {
  accessMode: string
  allowedHosts: readonly string[]
  allowedSurfaces: readonly string[]
}

const MODE_STRICTNESS: Record<string, number> = {
  always: 0,
  session: 1,
  ask: 2,
}

/** The vault's "any destination" allowlist entry (backend egress, #2843). */
export const ANY_HOST = "*"

/**
 * The allowlist to send for what was typed in "Allowed destinations". The vault
 * requires a non-empty list for an opaque secret; an empty field means "any
 * destination", which is spelled ["*"].
 */
export const destinationList = (typed: string): string[] => {
  const hosts = parseList(typed).filter((h) => h !== ANY_HOST)
  return hosts.length > 0 ? hosts : [ANY_HOST]
}

/** Whether an allowlist lets the secret go anywhere: [] (legacy) or ["*"]. */
const isUnrestricted = (hosts: readonly string[]): boolean =>
  hosts.length === 0 || (hosts.length === 1 && hosts[0] === ANY_HOST)

const widensAllowlist = (
  before: readonly string[],
  next: readonly string[]
): boolean => {
  // An unrestricted stored allowlist ([] or ["*"]) cannot be widened. Adding
  // entries to it narrows access, even though those entries are "new" strings.
  if (isUnrestricted(before)) return false
  // Moving from a restricted list to unrestricted removes the restriction.
  return isUnrestricted(next) || next.some((value) => !before.includes(value))
}

export const widensSecretAccess = (
  before: SecretAccessPolicy,
  next: SecretAccessPolicy
): boolean =>
  widensAllowlist(before.allowedHosts, next.allowedHosts) ||
  widensAllowlist(before.allowedSurfaces, next.allowedSurfaces) ||
  (MODE_STRICTNESS[next.accessMode] ?? 2) <
    (MODE_STRICTNESS[before.accessMode] ?? 2)

/**
 * Create a secret, or edit an existing one's policy.
 *
 * The two modes are genuinely different operations against the backend, not one
 * form with a flag:
 *
 *   - CREATE writes ciphertext, so it needs the value and the passphrase.
 *   - EDIT changes policy only and never touches the ciphertext, so it does NOT
 *     need the passphrase, and deliberately does not offer to change the value.
 *     That asymmetry is the product: tightening an allowlist should never be
 *     the harder action.
 *
 * The one case an edit does need the passphrase is a WIDENING one (adding a
 * host or surface, or loosening the access mode). We detect that client-side to
 * decide whether to show the field, but the server re-derives it against the
 * stored policy under a compare-and-swap, so a client that lies gets refused.
 */
export default function SecretFormDialog(props: SecretFormDialogProps) {
  const t = useT()
  const vocabulary = useSecretsVocabulary()
  const putSecret = usePutSecret()
  const patchSecret = usePatchSecret()

  const rotating = () =>
    Boolean(props.secret?.provider) || props.rotateValue === true
  const isEdit = () => props.secret !== undefined && !rotating()
  const walletOnly = () =>
    Boolean(props.wallet) && props.hasPassphrase === false

  const [name, setName] = createSignal("")
  const [scope, setScope] = createSignal("")
  const [value, setValue] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [tier, setTier] = createSignal("standard")
  const [accessMode, setAccessMode] = createSignal("ask")
  const [hosts, setHosts] = createSignal("")
  const [surfaces, setSurfaces] = createSignal<string[]>([])
  const [passphrase, setPassphrase] = createSignal("")
  const [provider, setProvider] = createSignal<SecretKind>("")
  const [ordinaryFallback, setOrdinaryFallback] = createSignal(false)
  const isBot = () => provider() !== ""
  const isTelegram = () => provider() === "telegram_bot"
  const isDiscord = () => provider() === "discord"
  // Discord bot tokens ship with the Discord bot, behind its flag. Without
  // it there is one type, so the picker is not shown at all.
  const discordEnabled = useFeature(FLAG_DISCORD)

  // Names are also ${secrets.NAME} references, so keep the backend's grammar.
  const validName = () => /^[A-Z][A-Z0-9_]{0,63}$/.test(name().trim())

  // Bumped on every open, close and target change: a save answers only the
  // dialog session that started it.
  let session = 0

  // Reset from props on every open so a second edit never inherits the first.
  createEffect(
    () =>
      [
        props.open,
        props.secret,
        props.initialProvider,
        props.rotateValue,
      ] as const,
    ([, s]) => {
      session++
      setName(s?.name ?? "")
      setScope(s?.scope ?? "")
      setDescription(s?.description ?? "")
      setTier(s?.tier ?? "standard")
      setAccessMode(s?.accessMode ?? "ask")
      setHosts((s?.allowedHosts ?? []).filter((h) => h !== ANY_HOST).join(", "))
      setSurfaces(s?.allowedSurfaces ?? [])
      setValue("")
      setPassphrase("")
      setOrdinaryFallback(false)
      setProvider(
        s?.provider === "discord" || s?.provider === "telegram_bot"
          ? s.provider
          : props.initialProvider === "telegram_bot"
            ? "telegram_bot"
            : ""
      )
      setProblem(null)
    }
  )

  // Feature loading must select the requested provider without clearing input.
  createEffect(
    () =>
      props.open &&
      !props.secret &&
      props.initialProvider === "discord" &&
      discordEnabled() &&
      !ordinaryFallback(),
    (ready) => {
      if (ready) setProvider("discord")
    }
  )

  const availableSurfaces = () => {
    if (vocabulary.isPending || !vocabulary.isSuccess) return []
    return vocabulary.data?.surfaces ?? []
  }
  const availableTiers = () => {
    if (vocabulary.isPending || !vocabulary.isSuccess)
      return ["standard", "sealed"]
    return vocabulary.data?.tiers ?? ["standard", "sealed"]
  }
  const availableModes = () => {
    if (vocabulary.isPending || !vocabulary.isSuccess)
      return ["ask", "session", "always"]
    return vocabulary.data?.accessModes ?? ["ask", "session", "always"]
  }

  /**
   * Whether this edit widens access, which is what the passphrase gates.
   * Mirrors the server's rule: a host set that is not a subset of the old one,
   * a surface set that is not a subset, or a less strict access mode.
   */
  const widensAccess = () => {
    const before = props.secret
    if (!before) return false
    return widensSecretAccess(before, {
      accessMode: accessMode(),
      allowedHosts: destinationList(hosts()),
      allowedSurfaces: surfaces(),
    })
  }

  const pending = () => putSecret.isPending || patchSecret.isPending

  const toggleSurface = (surface: string) => {
    setSurfaces((prev) =>
      prev.includes(surface)
        ? prev.filter((s) => s !== surface)
        : [...prev, surface]
    )
  }

  /**
   * Why the last submit didn't save, shown INSIDE the dialog. A toast can't
   * carry this: while the modal is open the rest of the app is inert, so the
   * notification drawer is unreachable and the failure looked like nothing
   * happened (DITTO-2321). `failure` is set for a server refusal and carries
   * the reference; a local check only has a message.
   */
  const [problem, setProblem] = createSignal<{
    message: string
    failure?: UserFacingError
  } | null>(null)
  // Whether "Copy details" worked. Its usual toast would also land in the
  // drawer this modal makes unreachable, so the answer is shown here.
  const [copied, setCopied] = createSignal<"" | "copied" | "failed">("")
  const showProblem = (message: string) => {
    setCopied("")
    setProblem({ message })
  }
  const where = "Settings › Secrets"
  /**
   * The outcome handlers for one save, bound to the dialog session and form
   * that started it. If the dialog was closed (or closed and reopened) while
   * the save was in flight, its outcome belongs to a session that no longer
   * exists: a success must not close the reopened dialog, and a failure is
   * filed with the global notifier instead of shown here.
   */
  const saveHandlers = () => {
    const started = session
    const operation = isBot()
      ? t(msg("Couldn't save the bot token"))
      : isEdit()
        ? t(msg("Couldn't update the secret"))
        : t(msg("Couldn't save the secret"))
    return {
      saved: (result: SecretMetadata) => {
        if (started === session && result) props.onSaved?.(result)
        if (started === session) props.onClose()
      },
      failed: (error: unknown) => {
        if (started !== session) {
          notifyError(error, t, { operation, where })
          return
        }
        showSaveFailure(error, operation)
      },
    }
  }
  const showSaveFailure = (error: unknown, operation: string) => {
    const failure = toUserFacingError(error, t, { operation })
    // The request carried a secret value or passphrase, so log only the
    // reference and machine fields, never the response body.
    console.warn(
      "[secrets save]",
      failure.referenceId ?? "",
      failure.status ?? "",
      failure.code ?? ""
    )
    setCopied("")
    setProblem({ message: failure.message, failure })
  }
  // The report is drafted in the chat composer, which this modal covers, so
  // close the dialog first or the button would look dead, the same failure
  // this region exists to fix.
  const sendFeedback = (failure: UserFacingError) => {
    props.onClose()
    sendErrorFeedback(failure, t, where)
  }
  const copyFailure = async () => {
    const failure = problem()?.failure
    if (!failure) return
    const ok = await copyTextToClipboard(formatErrorDetails(failure, { where }))
    // A resubmit may have replaced the error meanwhile; don't label that one.
    if (problem()?.failure === failure) setCopied(ok ? "copied" : "failed")
  }

  const validateBeforeAuth = () => {
    if (
      !props.secret &&
      props.initialProvider === "discord" &&
      !discordEnabled() &&
      !ordinaryFallback()
    ) {
      showProblem(
        t(msg("Wait for Discord setup to finish loading, then try again."))
      )
      return false
    }
    setProblem(null)
    if (!name().trim()) {
      showProblem(t(msg("Give the secret a name")))
      return false
    }
    if (!isEdit() && !validName()) {
      showProblem(
        t(
          msg(
            "Use a name like BLOCKMACHINE_API_KEY: start with a letter, then use letters, numbers, or underscores (up to 64 characters)."
          )
        )
      )
      return false
    }
    // An existing secret's project can't be changed here, so don't judge it.
    if (!props.secret && scope().trim() && !isSecretScope(scope().trim())) {
      showProblem(
        t(
          msg(
            "Enter the project's folder name: letters, numbers, dots, dashes, or underscores (up to 64 characters)."
          )
        )
      )
      return false
    }
    if (!isEdit()) {
      if (!value()) {
        showProblem(
          isBot()
            ? t(msg("Paste your bot token"))
            : t(msg("Paste the secret value"))
        )
        return false
      }
      if (
        isTelegram() &&
        !/^[1-9][0-9]{3,18}:[a-zA-Z0-9_-]{30,64}$/.test(value().trim())
      ) {
        showProblem(
          t(
            msg(
              "Copy the complete bot token from @BotFather, including the number before the colon."
            )
          )
        )
        return false
      }
      if (isDiscord() && !looksLikeDiscordBotToken(value())) {
        // Never echo the paste: it may be a real credential of another kind.
        showProblem(
          t(
            msg(
              "That doesn't look like a Discord bot token. Copy it from the Discord Developer Portal: your application, then Bot, then Reset Token."
            )
          )
        )
        return false
      }
    }
    return true
  }

  const submitWithAuth = (auth: {
    passphrase?: string
    walletProof?: WalletUnlockProof
  }) => {
    if (!validateBeforeAuth()) return
    const save = saveHandlers()
    if (isEdit()) {
      void patchSecret
        .mutate({
          name: name().trim(),
          scope: scope().trim(),
          description: description().trim(),
          accessMode: accessMode(),
          allowedHosts: destinationList(hosts()),
          allowedSurfaces: surfaces(),
          passphrase: widensAccess() ? auth.passphrase : undefined,
          walletProof: widensAccess() ? auth.walletProof : undefined,
        })
        .then(save.saved)
        .catch(save.failed)
      return
    }
    if (!auth.passphrase && !auth.walletProof) {
      showProblem(
        walletOnly()
          ? t(msg("Sign with your TAO wallet to save"))
          : t(msg("Enter your vault passphrase"))
      )
      return
    }
    if (isBot()) {
      // The server checks the token with Discord and pins its policy, so only
      // the identity fields are sent.
      void putSecret
        .mutate({
          ...auth,
          name: name().trim(),
          scope: scope().trim(),
          value: isTelegram()
            ? value().trim()
            : normalizeDiscordBotToken(value()),
          description: description().trim(),
          provider: isTelegram() ? "telegram_bot" : "discord",
        })
        .then(save.saved)
        .catch(save.failed)
      return
    }
    void putSecret
      .mutate({
        ...auth,
        name: name().trim(),
        scope: scope().trim(),
        value: value(),
        description: description().trim(),
        tier: tier(),
        accessMode: accessMode(),
        allowedHosts: destinationList(hosts()),
        allowedSurfaces: surfaces(),
      })
      .then(save.saved)
      .catch(save.failed)
  }

  const submit = (e: Event) => {
    e.preventDefault()
    if (walletOnly() && (!isEdit() || widensAccess())) {
      showProblem(t(msg("Sign with your TAO wallet to save")))
      return
    }
    submitWithAuth({ passphrase: passphrase() || undefined })
  }

  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <Show
              when={rotating()}
              fallback={
                <Show when={isEdit()} fallback={<T>Add a secret</T>}>
                  <T>Edit access</T>
                </Show>
              }
            >
              <Show when={isBot()} fallback={<T>Replace secret value</T>}>
                <T>Rotate bot token</T>
              </Show>
            </Show>
          </DialogTitle>
          <DialogDescription>
            <Show
              when={!rotating()}
              fallback={t(
                msg(
                  "Enter a new value for {{bot}}. It replaces the saved value after you confirm."
                ),
                {
                  bot:
                    props.secret?.providerAccount?.label ??
                    props.secret?.name ??
                    "",
                }
              )}
            >
              <Show
                when={isEdit()}
                fallback={
                  <Show
                    when={walletOnly()}
                    fallback={
                      <T>
                        Ditto encrypts the value with your passphrase and never
                        shows it back to you or to a model.
                      </T>
                    }
                  >
                    <T>
                      Ditto encrypts the value in your TAO-wallet-protected
                      vault and never shows it back to you or to a model.
                    </T>
                  </Show>
                }
              >
                <T>
                  Change where Ditto may use this secret. The value stays as it
                  is.
                </T>
              </Show>
            </Show>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} class="space-y-4">
          <Show
            when={
              props.initialProvider === "discord" &&
              !props.secret &&
              !discordEnabled() &&
              !ordinaryFallback()
            }
          >
            <p class="text-sm text-muted-foreground">
              <T>
                Discord bot setup isn't available right now. Wait a moment, or
                choose to save an ordinary secret instead.
              </T>
            </p>
            <Button
              type="button"
              variant="outline"
              class="min-h-11"
              onClick={() => {
                setOrdinaryFallback(true)
                setProvider("")
                setProblem(null)
              }}
            >
              <T>Use an ordinary secret</T>
            </Button>
          </Show>
          <Show
            when={
              !isEdit() &&
              !rotating() &&
              props.initialProvider !== "telegram_bot"
            }
          >
            <fieldset class="space-y-2">
              <legend class="text-sm font-medium">
                <T>Type</T>
              </legend>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOrdinaryFallback(true)
                    setValue("")
                    setProvider("")
                  }}
                  aria-pressed={provider() === "" ? "true" : "false"}
                  class={cn(
                    "flex flex-1 items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                    provider() === ""
                      ? "border-primary bg-primary/5"
                      : "hover:bg-accent"
                  )}
                >
                  <KeyRound class="h-4 w-4 shrink-0" />
                  <span class="font-medium">
                    <T>API key or token</T>
                  </span>
                </button>
                <Show when={discordEnabled()}>
                  <button
                    type="button"
                    onClick={() => {
                      setOrdinaryFallback(false)
                      setValue("")
                      setProvider("discord")
                    }}
                    aria-pressed={isDiscord() ? "true" : "false"}
                    class={cn(
                      "flex flex-1 items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                      isDiscord()
                        ? "border-primary bg-primary/5"
                        : "hover:bg-accent"
                    )}
                  >
                    <ConnectorLogo provider="discord" size={16} decorative />
                    <span class="font-medium">
                      <T>Discord bot</T>
                    </span>
                  </button>
                </Show>
                <button
                  type="button"
                  class={cn(
                    "flex flex-1 items-center gap-2 rounded-md border px-3 py-2 text-left text-sm font-medium",
                    isTelegram() && "border-primary bg-primary/5"
                  )}
                  aria-pressed={isTelegram() ? "true" : "false"}
                  onClick={() => {
                    setValue("")
                    setOrdinaryFallback(true)
                    setProvider("telegram_bot")
                  }}
                >
                  <ConnectorLogo provider="telegram" size={16} decorative />
                  <T>Telegram bot</T>
                </button>
              </div>
              <Show when={isTelegram()}>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Open @BotFather in Telegram and send /newbot. Keep group
                    privacy enabled. Paste the token only here. Ditto checks it
                    with Telegram and saves it for this bot. Then open Manage
                    bot in Secrets to connect an agent.
                  </T>
                </p>
              </Show>
              <Show when={isDiscord()}>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Use your own bot instead of the Ditto bot. Ditto checks the
                    token with Discord before saving and uses it only to act as
                    that bot in servers you connect.
                  </T>
                </p>
              </Show>
            </fieldset>
          </Show>

          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label for="secret-name" class="mb-2 block text-sm font-medium">
                <T>Name</T>
              </label>
              <Input
                id="secret-name"
                placeholder={isBot() ? "SUBNET_BOT" : "BLOCKMACHINE_API_KEY"}
                value={name()}
                onInput={(e) => {
                  const input = e.currentTarget
                  const original = input.value
                  const start = input.selectionStart
                  const end = input.selectionEnd
                  const mapOffset = (offset: number | null) =>
                    offset === null
                      ? null
                      : original.slice(0, offset).toUpperCase().length
                  input.value = original.toUpperCase()
                  input.setSelectionRange(mapOffset(start), mapOffset(end))
                  setName(input.value)
                }}
                maxlength={64}
                autocapitalize="characters"
                spellcheck={false}
                aria-describedby="secret-name-help"
                aria-invalid={
                  !isEdit() && name().trim().length > 0 && !validName()
                    ? "true"
                    : "false"
                }
                disabled={isEdit() || rotating() || pending()}
                required
              />
              <p id="secret-name-help" class="text-xs text-muted-foreground">
                <T>
                  Start with a letter; use letters, numbers, or underscores (up
                  to 64 characters). Letters become uppercase. For example:
                  BLOCKMACHINE_API_KEY.
                </T>
              </p>
            </div>
            <SecretProjectField
              value={scope()}
              onChange={setScope}
              choose={props.open && !props.secret && !isBot()}
              disabled={isEdit() || rotating() || pending()}
            />
          </div>

          <Show when={!isEdit() && isBot()}>
            <div class="space-y-1.5">
              <label
                for="secret-bot-token"
                class="mb-2 block text-sm font-medium"
              >
                <T>Bot token</T>
              </label>
              <Input
                id="secret-bot-token"
                type="password"
                autocomplete="off"
                spellcheck={false}
                class="font-mono text-sm"
                placeholder={t(msg("Paste the token from your bot's page"))}
                value={value()}
                onInput={(e) => setValue(e.currentTarget.value)}
                disabled={pending()}
                required
              />
            </div>
          </Show>

          <Show when={!isEdit() && !isBot()}>
            <div class="space-y-1.5">
              <label for="secret-value" class="mb-2 block text-sm font-medium">
                <T>Value</T>
              </label>
              <Textarea
                id="secret-value"
                rows={3}
                class="font-mono text-sm"
                placeholder={t(
                  msg("Paste the key, token, or connection string")
                )}
                value={value()}
                onInput={(e) => setValue(e.currentTarget.value)}
                disabled={pending()}
                required
              />
            </div>
          </Show>

          <div class="space-y-1.5">
            <label
              for="secret-description"
              class="mb-2 block text-sm font-medium"
            >
              <T>Note</T>
            </label>
            <Input
              id="secret-description"
              placeholder={t(msg("What is this for?"))}
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
              disabled={pending()}
            />
          </div>

          <Show when={!isEdit() && !isBot() && !rotating()}>
            <fieldset class="space-y-2">
              <legend class="text-sm font-medium">
                <T>Who can open it</T>
              </legend>
              <div class="flex gap-2">
                <For each={availableTiers()}>
                  {(option) => (
                    <button
                      type="button"
                      onClick={() => setTier(option)}
                      aria-pressed={tier() === option ? "true" : "false"}
                      class={cn(
                        "flex-1 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                        tier() === option
                          ? "border-primary bg-primary/5"
                          : "hover:bg-accent"
                      )}
                    >
                      <span class="font-medium">{tierLabel(option)}</span>
                      <span class="mt-0.5 block text-xs text-muted-foreground">
                        {tierDescription(option)}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </fieldset>
          </Show>

          <Show when={!isBot() && !rotating()}>
            <fieldset class="space-y-2">
              <legend class="text-sm font-medium">
                <T>When Ditto may use it</T>
              </legend>
              <div class="space-y-1.5">
                <For each={availableModes()}>
                  {(option) => (
                    <button
                      type="button"
                      onClick={() => setAccessMode(option)}
                      aria-pressed={accessMode() === option ? "true" : "false"}
                      class={cn(
                        "block w-full rounded-md border px-3 py-2 text-left text-sm transition-colors",
                        accessMode() === option
                          ? "border-primary bg-primary/5"
                          : "hover:bg-accent"
                      )}
                    >
                      <span class="font-medium">{accessModeLabel(option)}</span>
                      <span class="mt-0.5 block text-xs text-muted-foreground">
                        {accessModeDescription(option)}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </fieldset>

            <fieldset class="space-y-2">
              <legend class="text-sm font-medium">
                <T>Where Ditto may use it</T>
              </legend>
              <p class="text-xs text-muted-foreground">
                <T>
                  Pick none to allow every surface. Picking some restricts it to
                  those.
                </T>
              </p>
              <div class="flex flex-wrap gap-2">
                <For each={availableSurfaces()}>
                  {(surface) => (
                    <button
                      type="button"
                      onClick={() => toggleSurface(surface)}
                      aria-pressed={
                        surfaces().includes(surface) ? "true" : "false"
                      }
                      class={cn(
                        "rounded-full border px-3 py-1 text-xs transition-colors",
                        surfaces().includes(surface)
                          ? "border-primary bg-primary/10 font-medium"
                          : "hover:bg-accent"
                      )}
                    >
                      {surfaceLabel(surface)}
                    </button>
                  )}
                </For>
              </div>
            </fieldset>

            <div class="space-y-1.5">
              <label for="secret-hosts" class="mb-2 block text-sm font-medium">
                <T>Allowed destinations</T>
              </label>
              <Input
                id="secret-hosts"
                placeholder="api.stripe.com, *.example.com"
                value={hosts()}
                onInput={(e) => setHosts(e.currentTarget.value)}
                disabled={pending()}
              />
              <p class="text-xs text-muted-foreground">
                <T>
                  Ditto refuses to send this secret anywhere else. Leave empty
                  to allow any destination.
                </T>
              </p>
            </div>
          </Show>

          <Show when={!isEdit() || widensAccess()}>
            <Show
              when={walletOnly() ? props.wallet : null}
              fallback={
                <div class="space-y-1.5">
                  <label
                    for="secret-passphrase"
                    class="mb-2 block text-sm font-medium"
                  >
                    <T>Vault passphrase</T>
                  </label>
                  <Input
                    id="secret-passphrase"
                    type="password"
                    autocomplete="current-password"
                    value={passphrase()}
                    onInput={(e) => setPassphrase(e.currentTarget.value)}
                    disabled={pending()}
                  />
                  <Show when={isEdit()}>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        This change gives the secret more reach, so it needs
                        your passphrase. Narrowing access never does.
                      </T>
                    </p>
                  </Show>
                </div>
              }
            >
              {(wallet) => (
                <div class="space-y-2">
                  <Show when={isEdit()}>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        This change gives the secret more reach, so it needs
                        your TAO wallet signature. Narrowing access never does.
                      </T>
                    </p>
                  </Show>
                  <WalletUnlockPrompt
                    address={wallet().address}
                    cryptoType={wallet().cryptoType}
                    mode={wallet().mode}
                    actionLabel={
                      isEdit()
                        ? t(msg("Sign with TAO wallet to save changes"))
                        : isBot()
                          ? t(msg("Sign with TAO wallet to check and save"))
                          : t(msg("Sign with TAO wallet to save secret"))
                    }
                    pending={pending()}
                    beforeSign={validateBeforeAuth}
                    onProof={(walletProof) => submitWithAuth({ walletProof })}
                    testIdPrefix="secret-form-wallet"
                  />
                </div>
              )}
            </Show>
          </Show>

          <Show when={problem()}>
            {(shown) => (
              <div
                role="alert"
                class="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
                data-testid="secret-save-error"
              >
                <Show when={shown().failure}>
                  {(failure) => (
                    <p class="font-medium text-destructive">
                      {failure().title}
                    </p>
                  )}
                </Show>
                <p class="text-destructive">{shown().message}</p>
                <Show when={shown().failure}>
                  {(failure) => (
                    <p class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                      <Show when={failure().referenceId}>
                        {(ref) => (
                          <span data-testid="secret-save-ref">
                            {t(msg("Reference: {{ref}}"), { ref: ref() })}
                          </span>
                        )}
                      </Show>
                      <Show when={failure().reportable}>
                        <button
                          type="button"
                          class="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-foreground"
                          onClick={() => sendFeedback(failure())}
                        >
                          <T>Send feedback</T>
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-foreground"
                        onClick={() => void copyFailure()}
                      >
                        <T>Copy details</T>
                      </button>
                      <span role="status">
                        <Show when={copied() === "copied"}>
                          <T>Copied</T>
                        </Show>
                        <Show when={copied() === "failed"}>
                          <T>Couldn't copy. Select the reference instead.</T>
                        </Show>
                      </span>
                    </p>
                  )}
                </Show>
              </div>
            )}
          </Show>

          <DialogFooter class="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={props.onClose}
              disabled={pending()}
            >
              <T>Cancel</T>
            </Button>
            <Show when={!(walletOnly() && (!isEdit() || widensAccess()))}>
              <Button type="submit" disabled={pending()}>
                <Show
                  when={pending()}
                  fallback={
                    <Show
                      when={isEdit()}
                      fallback={
                        <Show when={isBot()} fallback={<T>Save secret</T>}>
                          <T>Check and save</T>
                        </Show>
                      }
                    >
                      <T>Save changes</T>
                    </Show>
                  }
                >
                  <Show when={isBot()} fallback={<T>Saving…</T>}>
                    <Show
                      when={isTelegram()}
                      fallback={<T>Checking with Discord…</T>}
                    >
                      <T>Checking with Telegram…</T>
                    </Show>
                  </Show>
                </Show>
              </Button>
            </Show>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
