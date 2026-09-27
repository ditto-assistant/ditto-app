import { createSignal, Show } from "solid-js"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import RotatePassphraseDialog from "./RotatePassphraseDialog"

interface ForgotPassphraseLinkProps {
  /** Which surface the link sits under, for analytics only. */
  context: string
  class?: string
}

/**
 * "Forgot your passphrase?" next to a vault passphrase field, opening the
 * recovery-code reset directly.
 *
 * The person this is for has just typed a passphrase that did not work, and
 * possibly been locked out for it. Before this link the only route to recovery
 * was knowing that "Settings > Secrets > Change passphrase > Use my recovery
 * code" existed — from inside whichever dialog they were stuck in.
 *
 * Self-contained on purpose: it owns the recovery dialog it opens, so every
 * passphrase field gets the same flow without each caller wiring a callback.
 * When it sits inside another dialog, the recovery dialog stacks above it; the
 * user resets, is offered a new kit, and lands back where they were with a
 * passphrase that now works.
 */
export default function ForgotPassphraseLink(props: ForgotPassphraseLinkProps) {
  const [open, setOpen] = createSignal(false)
  return (
    <>
      <button
        type="button"
        data-testid="forgot-passphrase-link"
        class={cn(
          "min-h-11 text-left text-sm text-primary underline-offset-4 hover:underline focus-visible:underline",
          props.class
        )}
        onClick={() => {
          track("secrets", {
            action: "forgot_passphrase",
            context: props.context,
          })
          setOpen(true)
        }}
      >
        <T>Forgot your passphrase?</T>
      </button>
      <Show when={open()}>
        <RotatePassphraseDialog
          open
          initialMode="recovery"
          onClose={() => setOpen(false)}
        />
      </Show>
    </>
  )
}
