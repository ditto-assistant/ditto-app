import { Check, KeyRound, Loader2, LockOpen } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { z } from "zod"
import { unlockSecrets } from "@/api/secrets"
import { BrowserSessionSchema } from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import SaveBrowserLoginDialog, {
  loginNameForHost,
} from "@/components/modals/Settings/secrets/SaveBrowserLoginDialog"
import { requestSettings } from "@/hooks/useHomeScreen"
import { useInvalidateSecrets, useSecretsKeyring } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { BrowserSessionCard } from "./BrowserSessionCard"
import { useCardOutcome } from "./cardOutcome"

/**
 * The result of the agent's `browser_login` tool (DITTO-3080): the agent tried
 * to sign in on the page its persistent browser is showing with a login saved
 * in the user's vault. The card never holds a credential. It unlocks a saved
 * login for this chat, or offers to save one for the site, and always keeps
 * the live view one tap away so the user can sign in themselves.
 */
export const BrowserLoginResultSchema = z.object({
  kind: z.enum(["browser_login", "browser_login_unlock"]),
  status: z.string(),
  host: z.string().optional(),
  login: z.string().optional(),
  scope: z.string().optional(),
  sessionKind: z.string().optional(),
  sessionId: z.string().optional(),
  filledFields: z.array(z.string()).optional(),
  message: z.string().optional(),
  logins: z
    .array(z.object({ name: z.string(), usernameHint: z.string().optional() }))
    .optional(),
})
export type BrowserLoginResult = z.infer<typeof BrowserLoginResultSchema>

export function parseBrowserLoginResult(
  value: unknown
): BrowserLoginResult | null {
  const result = BrowserLoginResultSchema.safeParse(value)
  return result.success ? result.data : null
}

export const BrowserLoginCard: Component<{
  result: BrowserLoginResult
  raw: unknown
}> = (props) => {
  const session = () => {
    const parsed = BrowserSessionSchema.safeParse(props.raw)
    return parsed.success && parsed.data.viewUrl ? parsed.data : null
  }
  return (
    <div class="my-2 space-y-2" data-testid="browser-login-card">
      <Show when={props.result.status === "unlock_required"}>
        <UnlockLoginPanel result={props.result} />
      </Show>
      <Show
        when={
          props.result.status === "no_saved_login" ||
          props.result.status === "unavailable"
        }
      >
        <NoSavedLoginPanel host={props.result.host ?? ""} />
      </Show>
      <Show when={props.result.status === "filled"}>
        <p class="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Check size={14} aria-hidden="true" />
          <span>
            <T>Signed in with your saved login</T>{" "}
            <span class="font-mono">{props.result.login}</span>
          </span>
        </p>
      </Show>
      <Show when={session()} keyed>
        {(live) => <BrowserSessionCard session={live} />}
      </Show>
    </div>
  )
}

const UnlockLoginPanel: Component<{ result: BrowserLoginResult }> = (props) => {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  const reportOutcome = useCardOutcome()
  const [passphrase, setPassphrase] = createSignal("")
  const [state, setState] = createSignal<"idle" | "running" | "done">("idle")

  const unlock = async (event: Event) => {
    event.preventDefault()
    if (!passphrase() || !props.result.sessionId || !props.result.login) return
    setState("running")
    const result = await unlockSecrets({
      sessionKind: props.result.sessionKind ?? "chat_thread",
      sessionId: props.result.sessionId,
      passphrase: passphrase(),
      scope: props.result.scope || undefined,
      names: [props.result.login],
    })
    setPassphrase("")
    if (result.err) {
      setState("idle")
      notifyError(result.err, t, {
        operation: t(msg("Couldn't unlock that login")),
        where: "browser login card",
      })
      return
    }
    setState("done")
    invalidate()
    track("secrets", { action: "unlock_browser_login" })
    reportOutcome("approved", `Unlocked ${props.result.login}`)
  }

  return (
    <section
      class="rounded-lg border border-border bg-card/70 p-4"
      aria-label={t(msg("Unlock a saved login"))}
    >
      <div class="flex items-start gap-3">
        <KeyRound size={18} class="mt-0.5 shrink-0" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">
            <T>Use your saved login for</T>{" "}
            <span class="font-mono">{props.result.host}</span>?
          </p>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>
              Enter your vault passphrase to let Ditto type it into the page for
              this chat. The password never reaches the model or the transcript.
            </T>
          </p>
          <Show
            when={state() !== "done"}
            fallback={
              <p class="mt-3 flex items-center gap-1 text-sm text-muted-foreground">
                <Check size={14} aria-hidden="true" />
                <T>Unlocked. Ditto is signing in.</T>
              </p>
            }
          >
            <form
              class="mt-3 flex flex-wrap items-center gap-2"
              onSubmit={unlock}
            >
              <label for="browser-login-passphrase" class="sr-only">
                <T>Vault passphrase</T>
              </label>
              <Input
                id="browser-login-passphrase"
                type="password"
                autocomplete="current-password"
                class="h-9 min-w-0 flex-1"
                placeholder={t(msg("Vault passphrase"))}
                value={passphrase()}
                onInput={(e) => setPassphrase(e.currentTarget.value)}
              />
              <Button
                type="submit"
                size="sm"
                disabled={!passphrase() || state() === "running"}
              >
                <Show
                  when={state() !== "running"}
                  fallback={<Loader2 size={14} class="animate-spin" />}
                >
                  <LockOpen size={14} aria-hidden="true" /> <T>Unlock</T>
                </Show>
              </Button>
            </form>
          </Show>
        </div>
      </div>
    </section>
  )
}

const NoSavedLoginPanel: Component<{ host: string }> = (props) => {
  const keyring = useSecretsKeyring()
  const [open, setOpen] = createSignal(false)
  const [saved, setSaved] = createSignal(false)
  const vaultReady = () => queryData(keyring)?.configured === true

  return (
    <section class="rounded-lg border border-border bg-card/70 p-4">
      <p class="text-sm">
        <T>
          Sign in yourself in the live view below. Ditto's browser stays signed
          in, so next time it opens this site already logged in.
        </T>
      </p>
      <Show when={props.host}>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Show
            when={!saved()}
            fallback={
              <span class="flex items-center gap-1 text-sm text-muted-foreground">
                <Check size={14} aria-hidden="true" />
                <T>Login saved. Ask Ditto to sign in again.</T>
              </span>
            }
          >
            <Show
              when={vaultReady()}
              fallback={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => requestSettings("secrets")}
                >
                  <KeyRound size={14} aria-hidden="true" />{" "}
                  <T>Set up your vault to save logins</T>
                </Button>
              }
            >
              <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                <KeyRound size={14} aria-hidden="true" />{" "}
                <T>Save a login for</T>{" "}
                <span class="font-mono">{props.host}</span>
              </Button>
            </Show>
          </Show>
        </div>
      </Show>
      <Show when={open()}>
        <SaveBrowserLoginDialog
          open
          onClose={() => setOpen(false)}
          onSaved={() => setSaved(true)}
          initialDomains={props.host}
          initialName={loginNameForHost(props.host)}
        />
      </Show>
    </section>
  )
}
