import { AlertTriangle, X } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { createPortalSession } from "@/api/v5/billing"
import { Button } from "@/components/ui/button"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { isNativePlatform } from "@/lib/platform"

const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000
const DISMISS_STORAGE_KEY = "ditto-dismissed-payment-failure"

function readDismissedAt(): string | null {
  try {
    return localStorage.getItem(DISMISS_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeDismissedAt(iso: string) {
  try {
    localStorage.setItem(DISMISS_STORAGE_KEY, iso)
  } catch {
    // Non-fatal; localStorage may be unavailable.
  }
}

interface PaymentFailureBannerProps {
  /** Timestamp of the latest failed payment, or null when everything is fine. */
  paymentFailedAt: Date | null
  /** User's billing mode — controls whether we open the in-app PM list or the legacy portal. */
  billingMode?:
    | "free"
    | "prepaid_manual"
    | "prepaid_auto"
    | "legacy_subscription"
  billingProvider?: "none" | "dodo" | "stripe"
}

/**
 * Banner shown at the top of the app when the user's last payment failed.
 *
 * Local dismissal is keyed on the timestamp, so a fresh failure re-opens the
 * banner even if the user previously dismissed an older failure.
 */
const PaymentFailureBanner: Component<PaymentFailureBannerProps> = (props) => {
  const [dismissedAt, setDismissedAt] = createSignal(readDismissedAt())
  const { createOpenHandler } = useModal()
  const openSettingsBilling = createOpenHandler(ModalId.settings, "general")
  const openTopUpModal = createOpenHandler(ModalId.tokenCheckout)

  const isRecent = createMemo(() => {
    const failedAt = props.paymentFailedAt
    if (!failedAt) return false
    const age = Date.now() - failedAt.getTime()
    return age >= 0 && age <= DAYS_7_MS
  })

  const shouldShow = createMemo(() => {
    if (!isRecent()) return false
    const failedAt = props.paymentFailedAt
    if (!failedAt) return false
    const dismissed = dismissedAt()
    if (!dismissed) return true
    // Reopen on a newer failure.
    return failedAt.toISOString() !== dismissed
  })

  const dismiss = () => {
    const failedAt = props.paymentFailedAt
    if (!failedAt) return
    const iso = failedAt.toISOString()
    writeDismissedAt(iso)
    setDismissedAt(iso)
    track("billing", { action: "dismiss", context: "payment_failed_banner" })
  }

  return (
    <Show when={shouldShow()}>
      <div
        role="alert"
        class="w-full bg-destructive/10 border-b border-destructive/30 px-4 py-2.5 flex items-center gap-3"
      >
        <AlertTriangle class="h-4 w-4 shrink-0 text-destructive" />
        <div class="flex-1 min-w-0 text-sm text-foreground">
          Last payment didn't go through. Add credits or update billing to keep
          chatting.
        </div>
        <Show when={!isNativePlatform()}>
          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={async () => {
              track("billing", {
                action: "update_card",
                context: "payment_failed_banner",
              })
              if (
                props.billingMode === "legacy_subscription" ||
                props.billingProvider === "stripe"
              ) {
                // Legacy subscribers manage cards through the hosted portal.
                try {
                  const result = await createPortalSession(window.location.href)
                  window.location.href = result.url
                } catch (err) {
                  toast.error(
                    err instanceof Error
                      ? err.message
                      : "Couldn't open billing portal."
                  )
                }
                return
              }
              if (props.billingProvider === "dodo") {
                openTopUpModal()
                return
              }
              openSettingsBilling()
            }}
          >
            <Show
              when={props.billingProvider === "dodo"}
              fallback="Update billing"
            >
              Add credits
            </Show>
          </Button>
        </Show>
        <button
          type="button"
          onClick={dismiss}
          class="rounded-md p-1 hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
          aria-label="Dismiss payment failure notice"
        >
          <X class="h-4 w-4 text-muted-foreground" />
        </button>
      </div>
    </Show>
  )
}

export default PaymentFailureBanner
