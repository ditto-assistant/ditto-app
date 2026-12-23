import { App as CapacitorApp } from "@capacitor/app"
import { Capacitor, type PluginListenerHandle } from "@capacitor/core"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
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
import {
  clearPendingMobileApproval,
  parseBittensorNativeCallbackURL,
  type PendingMobileApproval,
  readPendingMobileApproval,
  type WalletSignInResult,
} from "@/lib/bittensorSignIn"
import { SiTao } from "@/lib/brand-icons"

/**
 * "Sign in with TAO" on the sign-in and create-account cards (DITTO-2803).
 * - Web/PWA: appears when a Substrate wallet extension is detected and the
 *   backend `sign_in_with_bittensor` flag is on.
 * - Desktop: appears when `sign_in_with_bittensor` is on.
 * - Native iOS/Android: appears only when both `sign_in_with_bittensor` and
 *   `sign_in_with_bittensor_mobile` are on; also restores an unexpired PKCE
 *   approval if the OS relaunched the app on callback.
 */
export function BittensorSignInButton(props: {
  disabled?: boolean
  onSession: (session: WalletSignInResult) => Promise<void>
}) {
  const t = useT()
  const native = Capacitor.isNativePlatform()
  const available = useBittensorSignInAvailable()
  const [open, setOpen] = createSignal(false)
  const [restoredApproval, setRestoredApproval] =
    createSignal<PendingMobileApproval | null>(null)

  const restorePendingIfMatching = (expectedChallengeId?: string) => {
    const pending = readPendingMobileApproval()
    if (!pending) return
    if (expectedChallengeId && pending.challengeId !== expectedChallengeId) {
      return
    }
    setRestoredApproval(pending)
    setOpen(true)
  }

  if (native) {
    let checkedPending = false
    createEffect(available, (isAvailable) => {
      if (!isAvailable || checkedPending) return
      checkedPending = true
      if (!open()) restorePendingIfMatching()
    })

    let disposed = false
    let listenerHandle: PluginListenerHandle | undefined
    void (async () => {
      const handle = await CapacitorApp.addListener("appUrlOpen", ({ url }) => {
        if (disposed || !available()) return
        const parsed = parseBittensorNativeCallbackURL(url)
        if (!parsed || open()) return
        restorePendingIfMatching(parsed.challengeId)
      })
      if (disposed) {
        await handle.remove()
        return
      }
      listenerHandle = handle
    })().catch(() => undefined)

    onCleanup(() => {
      disposed = true
      void listenerHandle?.remove().catch(() => undefined)
    })
  }

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setRestoredApproval(null)
      if (native) clearPendingMobileApproval()
    }
  }

  return (
    <Show when={available()}>
      <Button
        variant="outline"
        class="mb-2 min-h-12 w-full rounded-md border-border bg-input font-semibold shadow-none"
        aria-label={t(msg("Sign in with TAO"))}
        disabled={props.disabled}
        onClick={() => {
          setRestoredApproval(null)
          setOpen(true)
        }}
        data-testid="bittensor-sign-in"
      >
        <SiTao class="h-4 w-4" aria-hidden="true" />
        <span>
          <T>Sign in with TAO</T>
          <span class="block text-xs font-normal text-muted-foreground">
            <T>Sign a message. No payment.</T>
          </span>
        </span>
      </Button>
      <Dialog open={open()} onOpenChange={handleOpenChange}>
        <DialogContent class="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Sign in with TAO</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Sign in with your Bittensor coldkey. No email needed. Your
                wallet signs a one-time message; Ditto never sees your keys.
              </T>
            </DialogDescription>
          </DialogHeader>
          <Show when={open()}>
            <BittensorWalletFlow
              purpose="sign-in"
              hideIntro
              initialMobileApproval={restoredApproval()}
              onCancel={() => handleOpenChange(false)}
              onSession={async (session) => {
                await props.onSession(session)
                setRestoredApproval(null)
                setOpen(false)
              }}
            />
          </Show>
        </DialogContent>
      </Dialog>
    </Show>
  )
}
