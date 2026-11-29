import { Loader2, Zap } from "lucide-solid"
import { createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { bittensorStatus } from "@/hooks/useBittensorSignIn"
import { msg, T, useT, Var } from "@/i18n"
import {
  desktopLocalWallet,
  desktopLocalWalletStatus,
  DesktopWalletCancelledError,
  signInWithDesktopWallet,
  type WalletSignInResult,
} from "@/lib/bittensorSignIn"
import {
  deviceHasSignedInAsync,
  markInstantStartAutoAttempted,
  shouldAutoStartInstantStart,
} from "@/lib/desktopInstantStart"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"

/**
 * Desktop instant start (DITTO-3077): "Start now, no sign-up" at the top of
 * the sign-in and create-account cards. The desktop app makes a Bittensor key
 * on this computer, signs a sign-in challenge with it, and the backend
 * answers with a session for a wallet-only account. The rest of the card
 * stays below it for anyone with an account.
 *
 * Renders nothing, and asks nothing, outside a desktop shell that carries
 * the key. Renders nothing while the backend's `desktop_instant_start` flag
 * is off or this computer cannot seal a key. On the desktop app's first
 * launch on a computer that never signed in, it runs once by itself.
 */
export function DesktopInstantStart(props: {
  disabled?: boolean
  /** The create-account card, for the divider's wording. */
  creatingAccount?: boolean
  onRunningChange?: (running: boolean) => void
  /**
   * Signs in with the session. `signal` aborts when the person cancels or
   * this card goes away; no one may be left signed in after it.
   */
  onSession: (session: WalletSignInResult, signal: AbortSignal) => Promise<void>
}) {
  const t = useT()
  const [offered, setOffered] = createSignal(false)
  const [running, setRunning] = createSignal(false)
  const [error, setError] = createSignal<UserFacingError | null>(null)
  // The run in flight, if any, and whether this card is still mounted.
  const life: { controller: AbortController | null; mounted: boolean } = {
    controller: null,
    mounted: true,
  }
  onCleanup(() => {
    life.mounted = false
    if (!life.controller) return
    life.controller.abort()
    // The run's own `finally` skips an unmounted card, so tell the parent
    // here, or its form stays disabled behind a run that no longer exists.
    props.onRunningChange?.(false)
  })

  const setRun = (value: boolean) => {
    setRunning(value)
    props.onRunningChange?.(value)
  }

  const start = async () => {
    if (life.controller) return
    const current = new AbortController()
    life.controller = current
    setRun(true)
    setError(null)
    try {
      const session = await signInWithDesktopWallet({ signal: current.signal })
      await props.onSession(session, current.signal)
    } catch (caught) {
      if (
        caught instanceof DesktopWalletCancelledError ||
        (caught instanceof DOMException && caught.name === "AbortError")
      )
        return
      const ue = toUserFacingError(caught, t, {
        operation: t(msg("Couldn't start Ditto")),
      })
      console.warn("[instant-start]", ue.referenceId ?? "", ue.technical)
      if (life.mounted) setError(ue)
    } finally {
      if (life.controller === current) life.controller = null
      if (life.mounted) setRun(false)
    }
  }

  // "Sign in to an existing account instead" while it runs: nothing after
  // the request in flight is sent, and no session is used; a sign-in already
  // under way is signed out again (onSession's signal).
  const cancel = () => life.controller?.abort()

  if (desktopLocalWallet()) {
    void Promise.all([
      bittensorStatus(),
      desktopLocalWalletStatus(),
      deviceHasSignedInAsync(),
    ])
      .then(([status, wallet, hasSignedIn]) => {
        if (!life.mounted || !status.instantStart || !wallet?.available) return
        setOffered(true)
        if (!hasSignedIn && shouldAutoStartInstantStart(wallet)) {
          markInstantStartAutoAttempted()
          // A sign-in the person began while the probes were out wins, as
          // it does over the button; they chose another way, so this
          // launch does not start by itself later either.
          if (props.disabled) return
          void start()
        }
      })
      .catch(() => undefined)
  }

  return (
    <Show when={offered()}>
      <section
        class="space-y-2"
        aria-label={t(msg("Start without signing up"))}
        data-testid="desktop-instant-start"
      >
        <Button
          type="button"
          class="h-11 w-full rounded-md font-semibold"
          disabled={props.disabled || running()}
          aria-describedby="desktop-instant-start-note"
          onClick={() => void start()}
        >
          <Show
            when={running()}
            fallback={<Zap class="h-4 w-4" aria-hidden="true" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
          </Show>
          {running()
            ? t(msg("Starting Ditto..."))
            : t(msg("Start now, no sign-up"))}
        </Button>
        <p
          id="desktop-instant-start-note"
          class="text-center text-xs leading-5 text-muted-foreground"
        >
          <T>
            Ditto creates a Bittensor wallet on this computer and signs you in
            with it. No email needed.
          </T>
        </p>
        <p role="status" class="sr-only">
          {running()
            ? t(msg("Starting Ditto with this computer's wallet"))
            : ""}
        </p>
        <Show when={running()}>
          <Button
            type="button"
            variant="ghost"
            class="h-11 w-full"
            onClick={cancel}
          >
            <T>Sign in to an existing account instead</T>
          </Button>
        </Show>
        <Show when={error()}>
          {(ue) => (
            <div
              role="alert"
              class="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
            >
              <p class="font-medium">{ue().title}</p>
              <p class="mt-1 text-muted-foreground">{ue().message}</p>
              <Show when={ue().referenceId}>
                {(ref) => (
                  <p class="mt-1 font-mono text-xs text-muted-foreground">
                    <T>
                      Reference: <Var>{ref()}</Var>
                    </T>
                  </p>
                )}
              </Show>
            </div>
          )}
        </Show>
        <div class="relative py-1 sm:py-2">
          <div class="absolute inset-0 flex items-center">
            <div class="w-full border-t border-border/50" />
          </div>
          <div class="relative flex justify-center text-xs">
            <span class="bg-card px-3 text-muted-foreground">
              {props.creatingAccount
                ? t(msg("or create an account another way"))
                : t(msg("or sign in to an existing account"))}
            </span>
          </div>
        </div>
      </section>
    </Show>
  )
}
