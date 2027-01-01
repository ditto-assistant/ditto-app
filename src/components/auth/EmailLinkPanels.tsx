import { ExternalLink, MailCheck } from "lucide-solid"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { emailInboxLinks } from "@/lib/emailInboxProviders"
import { cn } from "@/lib/utils"

export const EMAIL_LINK_RESEND_COOLDOWN_S = 60
export const EMAIL_LINK_RATE_LIMIT_COOLDOWN_S = 5 * 60

/**
 * Counts down whole seconds to zero. `start` restarts it from an event
 * handler; nothing runs while it is at zero.
 *
 * Each tick reads the remaining time from a deadline rather than subtracting
 * a second, because a background tab throttles `setInterval` and the count
 * would otherwise keep the button locked long after the cooldown ended. The
 * signal is written only from the timer and `start`: Solid 2 refuses signal
 * writes during component setup.
 */
export function createCountdown(initialSeconds = 0) {
  const [remaining, setRemaining] = createSignal(Math.max(0, initialSeconds))
  let deadline = Date.now() + Math.max(0, initialSeconds) * 1000
  let timer: ReturnType<typeof setInterval> | undefined

  const stop = () => {
    if (timer) clearInterval(timer)
    timer = undefined
  }
  const run = () => {
    stop()
    if (deadline <= Date.now()) return
    timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setRemaining(left)
      if (left === 0) stop()
    }, 1000)
  }
  const start = (seconds: number) => {
    const left = Math.max(0, seconds)
    deadline = Date.now() + left * 1000
    setRemaining(left)
    run()
  }
  run()
  onCleanup(stop)
  return { remaining, start }
}

/** "1:05", "0:42" */
function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`
}

/**
 * What the person sees after a sign-in link was sent: the address it went to,
 * shortcuts to the common inboxes, and a resend that says when it unlocks.
 */
export function EmailLinkSent(props: {
  email: string
  /** Resolves to the cooldown to start, or `null` if nothing was sent. */
  onResend: () => Promise<number | null>
  onUseDifferentEmail: () => void
  /** Analytics event for an inbox shortcut, named for the flow that sent it. */
  inboxEvent: string
  busy?: boolean
  /**
   * Whether password sign-in (and "Forgot your password?") is available on
   * this host; defaults to true when omitted so callers explicitly opt out.
   */
  showPasswordResetHint?: boolean
}) {
  const t = useT()
  const countdown = createCountdown(EMAIL_LINK_RESEND_COOLDOWN_S)
  const [resending, setResending] = createSignal(false)
  // A resend can settle after this panel is gone; restarting the countdown
  // then would start a timer nothing is left to clear.
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const resend = async () => {
    if (resending() || countdown.remaining() > 0) return
    setResending(true)
    try {
      const cooldown = await props.onResend()
      if (cooldown !== null && !disposed) countdown.start(cooldown)
    } catch (error) {
      // The caller reports its own failures; this only keeps a rejection
      // from escaping the click handler.
      console.error("Error resending the sign-in link:", error)
    } finally {
      setResending(false)
    }
  }

  return (
    <div class="space-y-4 text-center sm:space-y-5">
      <div class="mx-auto flex size-12 items-center justify-center rounded-lg border bg-muted/50 text-primary sm:size-14">
        <MailCheck class="size-6 sm:size-7" aria-hidden="true" />
      </div>
      <p class="text-sm leading-6 text-muted-foreground" role="status">
        <T>
          We sent a sign-in link to{" "}
          <strong class="break-all font-medium text-foreground">
            {props.email}
          </strong>
          . Open it on this device to finish. It also confirms your email.
        </T>
      </p>
      <nav
        aria-label={t(msg("Open your inbox"))}
        class="flex flex-wrap justify-center gap-2"
      >
        <For each={emailInboxLinks(props.email)}>
          {(inbox) => (
            <a
              href={inbox.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t(msg("Open {{provider}}"), {
                provider: inbox.name,
              })}
              class={cn(
                buttonVariants({ variant: "outline" }),
                "h-11 gap-1.5 rounded-full px-4 text-sm font-semibold"
              )}
              onClick={() => track(props.inboxEvent, { provider: inbox.id })}
            >
              {inbox.name}
              <ExternalLink class="size-3.5" aria-hidden="true" />
            </a>
          )}
        </For>
      </nav>
      <p class="text-xs leading-5 text-muted-foreground">
        <T>Can't find it? Check your spam or junk folder.</T>
      </p>
      {/* Any send can reach an address that already has a password: opening
          the link removes one set on an address that was never confirmed
          (Firebase's anti-takeover rule), so say so before it is lost
          unawares. */}
      <Show
        when={props.showPasswordResetHint !== false}
        fallback={
          <p class="text-xs leading-5 text-muted-foreground">
            <T>
              If you set a password before confirming this email, the link
              replaces that password and verifies your address automatically.
            </T>
          </p>
        }
      >
        <p class="text-xs leading-5 text-muted-foreground">
          <T>
            If you set a password but never confirmed this email, the link
            replaces that password. You can set a new one with "Forgot your
            password?".
          </T>
        </p>
      </Show>
      <Button
        type="button"
        variant="outline"
        class="h-11 w-full rounded-lg text-base font-semibold sm:h-12"
        onClick={() => void resend()}
        disabled={props.busy || resending() || countdown.remaining() > 0}
      >
        {resending()
          ? t(msg("Sending..."))
          : countdown.remaining() > 0
            ? t(msg("Resend link in {{time}}"), {
                time: formatCountdown(countdown.remaining()),
              })
            : t(msg("Resend link"))}
      </Button>
      <Button
        type="button"
        variant="ghost"
        class="w-full"
        onClick={() => props.onUseDifferentEmail()}
        disabled={props.busy}
      >
        <T>Use a different email</T>
      </Button>
    </div>
  )
}

/**
 * Asks for the address when a sign-in link is opened somewhere that did not
 * request it (another device or browser). Firebase checks the address against
 * the link, so a forwarded link cannot sign in whoever opens it.
 */
export function EmailLinkConfirm(props: {
  initialEmail?: string
  onConfirm: (email: string) => void
  onCancel: () => void
  busy?: boolean
}) {
  const [value, setValue] = createSignal(props.initialEmail ?? "")

  return (
    <form
      class="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        const email = value().trim()
        if (email) props.onConfirm(email)
      }}
    >
      <p class="text-sm leading-6 text-muted-foreground">
        <T>
          For your security, enter the email address where you received this
          sign-in link.
        </T>
      </p>
      <div class="space-y-2">
        <label
          for="email-link-confirm"
          class="block text-sm font-medium text-foreground"
        >
          <T>Email</T>
        </label>
        <Input
          id="email-link-confirm"
          type="email"
          placeholder="you@example.com"
          value={value()}
          onInput={(e) => setValue(e.currentTarget.value)}
          autocomplete="email"
          disabled={props.busy}
          class="h-11 rounded-md bg-input px-3 shadow-none"
          required
        />
      </div>
      <Button
        type="submit"
        class="h-11 w-full rounded-md font-semibold"
        disabled={props.busy}
      >
        {props.busy ? <T>Signing in...</T> : <T>Continue</T>}
      </Button>
      <Button
        type="button"
        variant="ghost"
        class="w-full"
        onClick={() => props.onCancel()}
        disabled={props.busy}
      >
        <T>Back to sign in</T>
      </Button>
    </form>
  )
}
