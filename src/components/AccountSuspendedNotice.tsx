import { Clipboard, LogOut, Mail, ShieldAlert } from "lucide-solid"
import { createSignal, onMount } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { DITTO_AVATAR } from "@/constants"
import { useAuth } from "@/hooks/useAuth"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  accountSuspension,
  clearAccountSuspension,
} from "@/lib/accountSuspension"

export default function AccountSuspendedNotice() {
  const auth = useAuth()
  const [isSigningOut, setIsSigningOut] = createSignal(false)
  let dialogRef: HTMLDivElement | undefined

  onMount(() => queueMicrotask(() => dialogRef?.focus()))

  const copySupportEmail = async () => {
    const suspension = accountSuspension()
    if (!suspension) return

    if (await copyTextToClipboard(suspension.supportEmail)) {
      toast.success("Support email copied")
      return
    }
    toast.error("Could not copy the support email")
  }

  const signOut = async () => {
    setIsSigningOut(true)
    try {
      await auth.signOut()
      clearAccountSuspension()
    } catch {
      toast.error("Could not sign out. Please try again.")
      setIsSigningOut(false)
    }
  }

  return (
    <div
      ref={(element) => {
        dialogRef = element
      }}
      tabindex="-1"
      class="fixed inset-0 z-[10000] flex min-h-[100dvh] items-center justify-center overflow-y-auto bg-background/95 p-4 backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="account-suspended-title"
      aria-describedby="account-suspended-description"
    >
      <Card class="w-full max-w-xl border-border/60 bg-linear-to-b from-background to-muted/25 p-6 shadow-2xl sm:p-10">
        <div class="flex flex-col items-center text-center">
          <div class="relative mb-6">
            <div class="absolute inset-0 scale-150 rounded-full bg-destructive/15 blur-xl" />
            <div class="relative rounded-full border border-destructive/30 bg-destructive/10 p-3.5">
              <ShieldAlert class="size-8 text-destructive" aria-hidden="true" />
            </div>
          </div>

          <img
            src={DITTO_AVATAR}
            alt="Ditto"
            class="mb-5 size-14 rounded-full ring-1 ring-border"
          />

          <h1
            id="account-suspended-title"
            class="text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
          >
            Your account has been suspended
          </h1>
          <p
            id="account-suspended-description"
            class="mt-3 max-w-md text-sm leading-6 text-muted-foreground sm:text-base"
          >
            Access to Ditto is currently unavailable for this account.
          </p>

          <div class="mt-7 w-full rounded-xl border border-border/60 bg-muted/40 p-4 text-left">
            <p class="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Reason
            </p>
            <p class="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">
              {accountSuspension()?.reason}
            </p>
          </div>

          <div class="mt-6 w-full">
            <p class="mb-3 text-sm text-muted-foreground">
              If you believe this is a mistake, contact Ditto Support.
            </p>
            <div class="grid gap-3 sm:grid-cols-2">
              <Button variant="outline" onClick={copySupportEmail}>
                <Clipboard aria-hidden="true" />
                Copy email
              </Button>
              <Button
                as="a"
                href={`mailto:${accountSuspension()?.supportEmail ?? "support@heyditto.ai"}`}
              >
                <Mail aria-hidden="true" />
                Email support
              </Button>
            </div>
            <p class="mt-3 select-all text-sm font-medium text-foreground">
              {accountSuspension()?.supportEmail}
            </p>
          </div>

          <Button
            variant="ghost"
            class="mt-6 text-muted-foreground"
            disabled={isSigningOut()}
            onClick={signOut}
          >
            <LogOut aria-hidden="true" />
            {isSigningOut() ? "Signing out…" : "Sign out"}
          </Button>
        </div>
      </Card>
    </div>
  )
}
