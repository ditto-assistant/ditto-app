import { Wallet } from "lucide-solid"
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

/**
 * "Bittensor wallet" on the sign-in and create-account cards (DITTO-2803).
 * Renders nothing on native iOS/Android or while the backend's flag is off.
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
        aria-label={t(msg("Continue with a Bittensor wallet"))}
        disabled={props.disabled}
        onClick={() => setOpen(true)}
        data-testid="bittensor-sign-in"
      >
        <Wallet class="h-4 w-4" />
        <T>Bittensor wallet</T>
      </Button>
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent class="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Sign in with Bittensor</T>
            </DialogTitle>
            <DialogDescription>
              <T>Use your coldkey. No email or ID needed.</T>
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
