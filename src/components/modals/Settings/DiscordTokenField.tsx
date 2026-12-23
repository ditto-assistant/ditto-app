import {
  type Component,
  createSignal,
  createUniqueId,
  onCleanup,
  Show,
} from "solid-js"
import { KeyRound, Loader2 } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { usePutSecret } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import {
  looksLikeDiscordBotToken,
  normalizeDiscordBotToken,
} from "./secrets/secretsFormat"

/**
 * The bot token, pasted in place (DITTO-2381).
 *
 * The value lives only in this masked field until it is sent, as a Discord
 * provider credential, straight to the secrets vault (PUT /api/v5/secrets),
 * which checks it with Discord before storing it. It never reaches the chat,
 * the composer, a message, a tool result or the model: nothing here writes
 * anywhere else, and both fields are cleared once the save answers and when
 * the field goes away.
 */
export const DiscordTokenField: Component<{
  /** The secret's name: fixed when replacing a saved bot's token. */
  name: string
  /** Set when vault setup just happened here, so it is not asked again. */
  passphrase?: string
  rotating?: boolean
  onSaved: () => void
  onCancel?: () => void
}> = (props) => {
  const t = useT()
  const put = usePutSecret()
  const tokenId = createUniqueId()
  const passId = createUniqueId()
  const helpId = createUniqueId()
  const [token, setToken] = createSignal("")
  const [pass, setPass] = createSignal("")
  const [problem, setProblem] = createSignal<string>()

  const clear = () => {
    setToken("")
    setPass("")
  }
  onCleanup(clear)

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    if (put.isPending) return
    const value = normalizeDiscordBotToken(token())
    if (!looksLikeDiscordBotToken(value)) {
      setProblem(
        t(
          msg(
            "That doesn't look like a bot token. Copy it from your application's Bot page with Reset Token."
          )
        )
      )
      return
    }
    const passphrase = props.passphrase || pass()
    if (!passphrase) {
      setProblem(t(msg("Enter your Secrets passphrase.")))
      return
    }
    setProblem(undefined)
    try {
      await put.mutate({
        name: props.name,
        value,
        passphrase,
        provider: "discord",
      })
      clear()
      props.onSaved()
    } catch (err) {
      // The backend's copy says what to do; it never echoes the token.
      setPass("")
      setProblem(toUserFacingError(err, t).message)
    }
  }

  return (
    <form
      class="space-y-2"
      onSubmit={(e) => void submit(e)}
      autocomplete="off"
      data-testid="discord-token-field"
    >
      <div class="space-y-1">
        <label for={tokenId} class="block text-xs font-medium">
          <Show when={props.rotating} fallback={<T>Bot token</T>}>
            <T>New bot token</T>
          </Show>
        </label>
        <input
          id={tokenId}
          type="password"
          class="min-h-11 w-full rounded-md border border-border bg-background px-3 font-mono text-base sm:text-sm"
          placeholder={t(msg("Paste the token from the Bot page"))}
          autocomplete="off"
          spellcheck={false}
          autocapitalize="off"
          data-1p-ignore=""
          data-lpignore="true"
          aria-describedby={helpId}
          value={token()}
          onInput={(e) => setToken(e.currentTarget.value)}
        />
        <p id={helpId} class="text-xs text-muted-foreground">
          <T>
            Saved encrypted in your Secrets after Discord checks it. It never
            goes into the chat.
          </T>
        </p>
      </div>
      <Show when={!props.passphrase}>
        <div class="space-y-1">
          <label for={passId} class="block text-xs font-medium">
            <T>Secrets passphrase</T>
          </label>
          <input
            id={passId}
            type="password"
            class="min-h-11 w-full rounded-md border border-border bg-background px-3 text-base sm:text-sm"
            autocomplete="off"
            value={pass()}
            onInput={(e) => setPass(e.currentTarget.value)}
          />
        </div>
      </Show>
      <Show when={problem()}>
        {(text) => (
          <p role="alert" class="text-sm text-destructive">
            {text()}
          </p>
        )}
      </Show>
      <div class="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="default"
          size="sm"
          class={cn(
            "min-h-11 gap-2",
            put.isPending && "pointer-events-none opacity-50"
          )}
          aria-disabled={put.isPending ? "true" : "false"}
        >
          <Show
            when={put.isPending}
            fallback={<KeyRound class="h-4 w-4" aria-hidden="true" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
          </Show>
          <T>Check and save</T>
        </Button>
        <Show when={props.onCancel}>
          {(cancel) => (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-11"
              onClick={() => {
                clear()
                cancel()()
              }}
            >
              <T>Cancel</T>
            </Button>
          )}
        </Show>
      </div>
    </form>
  )
}
