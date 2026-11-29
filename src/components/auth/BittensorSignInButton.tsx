import { createSignal, Show } from "solid-js"
import { BittensorWalletFlow } from "@/components/auth/BittensorWalletFlow"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useBittensorSignInAvailable } from "@/hooks/useBittensorSignIn"
import { msg, T, useT } from "@/i18n"
import type { WalletSignInResult } from "@/lib/bittensorSignIn"
import { SiTao } from "@/lib/brand-icons"

/**
 * "Sign in with TAO" on the sign-in and create-account cards (DITTO-2803).
 * In browsers it appears only when a Substrate wallet extension is detected
 * and the backend flag is on; absent on native iOS/Android.
 * The flow hands back a custom token; the caller signs in with it and runs
 * the usual post-sign-in path.
 */
export function BittensorSignInButton(props: {
  disabled?: boolean
  onSession: (session: WalletSignInResult) => Promise<void>
}) {
  const t = useT()
  const available = useBittensorSignInAvailable()
  const [open, setOpen] = createSignal(false)

  return (
    <Show when={available()}>
      <Button
        variant="outline"
        class="h-11 w-full rounded-md border-border bg-input font-medium shadow-none"
        aria-label={t(msg("Sign in with TAO"))}
        disabled={props.disabled}
        onClick={() => setOpen(true)}
        data-testid="bittensor-sign-in"
      >
        <SiTao class="h-4 w-4" aria-hidden="true" />
        <T>Sign in with TAO</T>
      </Button>
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent class="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Sign in with TAO</T>
            </DialogTitle>
            <DialogDescription>
              <T>Use your Bittensor coldkey. No email or ID needed.</T>
            </DialogDescription>
          </DialogHeader>
          <Show when={open()}>
            <BittensorWalletFlow
              purpose="sign-in"
              onCancel={() => setOpen(false)}
              onSession={async (session) => {
                await props.onSession(session)
                setOpen(false)
              }}
            />
          </Show>
        </DialogContent>
      </Dialog>
    </Show>
  )
}
