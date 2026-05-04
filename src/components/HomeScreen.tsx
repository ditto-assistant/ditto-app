import { useQueryClient } from "@tanstack/solid-query"
import { CheckCircle2, Sparkles } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import { toast } from "sonner-solid"
import ChatFeed from "@/components/ChatFeed"
import { ChatFeedErrorBoundary } from "@/components/ChatFeedErrorBoundary"
import LayoutSelector from "@/components/LayoutSelector"
import CameraModal from "@/components/modals/CameraModal"
import OnboardingOverlay from "@/components/onboarding/OnboardingOverlay"
import PaymentFailureBanner from "@/components/PaymentFailureBanner"
import SendMessage from "@/components/SendMessage"
import TopBar from "@/components/TopBar"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import { useAuth } from "@/hooks/useAuth"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useOnboarding } from "@/hooks/useOnboarding"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import { useUser } from "@/hooks/useUser"
import useWhatsNew from "@/hooks/useWhatsNew"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup } from "@/lib/billing-state"
import { formatCentsAsUsd } from "@/lib/money"
import { prefetchModals } from "@/lib/prefetchModals"
import { getUpdateState } from "@/lib/updateService"

const BILLING_CONFETTI_COLORS = [
  "#d9a441",
  "#10b981",
  "#60a5fa",
  "#f97316",
  "#e879f9",
  "#f8fafc",
]

const BILLING_CONFETTI_PIECES = Array.from({ length: 38 }, (_, index) => ({
  color: BILLING_CONFETTI_COLORS[index % BILLING_CONFETTI_COLORS.length],
  delayMs: (index * 37) % 460,
  driftPx: (index % 2 === 0 ? 1 : -1) * (38 + ((index * 17) % 150)),
  durationMs: 1280 + ((index * 43) % 520),
  heightPx: index % 3 === 0 ? 12 : 8,
  leftPercent: 6 + ((index * 23) % 88),
  radius: index % 4 === 0 ? "999px" : "2px",
  rotateDeg: (index % 2 === 0 ? 1 : -1) * (180 + ((index * 31) % 420)),
  widthPx: index % 3 === 0 ? 5 : 9,
}))

interface BillingTopupSuccessState {
  amountCents?: number
  key: number
}

export default function HomeScreen() {
  const modal = useModal()
  const { showTOS, setShowTOS } = useTOSCheck()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  let billingPollInterval: number | undefined
  let billingTopupSuccessSequence = 0
  let previousBillingSnapshot:
    | { balanceUsd: number; pending: boolean; pendingAmountCents: number }
    | undefined
  const [billingTopupSuccess, setBillingTopupSuccess] =
    createSignal<BillingTopupSuccessState | null>(null)

  const showBillingTopupSuccess = (amountCents?: number) => {
    const normalizedAmount =
      amountCents !== undefined && amountCents > 0 ? amountCents : undefined

    setBillingTopupSuccess({
      amountCents: normalizedAmount,
      key: ++billingTopupSuccessSequence,
    })

    toast.success(
      normalizedAmount
        ? `${formatCentsAsUsd(normalizedAmount)} credits added. Ready to chat.`
        : "Credits added. Ready to chat.",
      { duration: 4000 }
    )
  }

  // Onboarding overlay state (scoped per-user; synced with backend flag)
  const userId = () => user()?.uid
  const serverOnboardingDismissed = () =>
    userQuery.isLoading
      ? undefined
      : userQuery.data?.preferences.onboardingDismissed
  const onboarding = useOnboarding(userId, serverOnboardingDismissed)

  // Onboarding shows only after TOS is resolved and for logged-in users with
  // a loaded user profile. Always false during loading states.
  const showOnboarding = createMemo(
    () =>
      !!user() &&
      !showTOS() &&
      !userQuery.isLoading &&
      userQuery.data !== undefined &&
      !onboarding.isDismissed()
  )

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Prefetch lazy-loaded modal chunks after app is interactive
  onMount(() => prefetchModals())

  createEffect(() => {
    const billing = userQuery.data?.billing
    const thresholdUsd = (billing?.autoTopupThresholdCents ?? 0) / 100
    const belowAutoTopupThreshold =
      !!billing?.autoTopupEnabled &&
      hasPayAsYouGoSetup(billing) &&
      thresholdUsd > 0 &&
      billing.creditBalanceUsd <= thresholdUsd
    const shouldPoll = !!billing?.autoTopupPending || belowAutoTopupThreshold

    if (billingPollInterval) {
      window.clearInterval(billingPollInterval)
      billingPollInterval = undefined
    }
    if (!shouldPoll) return

    billingPollInterval = window.setInterval(() => {
      const uid = user()?.uid
      userQuery.refetch()
      if (uid) {
        queryClient.invalidateQueries({
          queryKey: ["billing-history", uid],
        })
      }
    }, 2500)
  })

  createEffect(() => {
    const billing = userQuery.data?.billing
    if (!billing) return

    const nextSnapshot = {
      balanceUsd: billing.creditBalanceUsd,
      pending: !!billing.autoTopupPending,
      pendingAmountCents: billing.autoTopupPendingAmountCents ?? 0,
    }
    const previous = previousBillingSnapshot
    previousBillingSnapshot = nextSnapshot

    if (!previous?.pending || nextSnapshot.pending) return
    if (nextSnapshot.balanceUsd <= previous.balanceUsd) return

    const balanceDeltaCents = Math.round(
      (nextSnapshot.balanceUsd - previous.balanceUsd) * 100
    )
    showBillingTopupSuccess(
      previous.pendingAmountCents > 0
        ? previous.pendingAmountCents
        : balanceDeltaCents
    )
  })

  onCleanup(() => {
    if (billingPollInterval) window.clearInterval(billingPollInterval)
  })

  // Handle URL parameters for opening modals - runs once on mount
  // Uses onMount + direct URL parsing to avoid SolidJS reactive system issues
  onMount(() => {
    // Read directly from browser URL to avoid router timing issues in dev mode
    const urlParams = new URLSearchParams(window.location.search)
    const openModalParam = urlParams.get("openModal")
    const openTab = urlParams.get("openTab")
    const tokenSuccess = urlParams.get("tokenSuccess")
    const topupSuccess = urlParams.get("topupSuccess")
    const payAsYouGoSuccess = urlParams.get("payAsYouGoSuccess")
    const portalReturn = urlParams.get("portalReturn")
    // Exit early if no params to process
    if (
      !openModalParam &&
      !tokenSuccess &&
      !topupSuccess &&
      !payAsYouGoSuccess &&
      !portalReturn
    ) {
      return
    }
    // Clear URL parameters using non-reactive history API
    window.history.replaceState({}, document.title, window.location.pathname)
    // Invalidate user cache after returning from Stripe to show updated balance/subscription
    if (
      portalReturn ||
      tokenSuccess === "true" ||
      topupSuccess === "true" ||
      payAsYouGoSuccess === "true" ||
      urlParams.get("success") === "true"
    ) {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    }
    // Handle token success redirect: show a quick toast and refresh user data
    // (invalidation already happened above). No separate modal any more.
    if (tokenSuccess === "true" || topupSuccess === "true") {
      track("subscription", { action: "purchase_success", context: "checkout" })
      showBillingTopupSuccess()
      return
    }
    if (payAsYouGoSuccess === "true") {
      track("subscription", {
        action: "pay_as_you_go_setup_success",
        context: "checkout",
      })
      toast.success("Pay as you go is ready.", { duration: 4000 })
      return
    }
    // Handle modal opening from URL params
    // Convert string param to numeric ModalId
    const openModal =
      openModalParam !== null
        ? ModalIdEnum[openModalParam as keyof typeof ModalIdEnum]
        : undefined
    if (openModal !== undefined) {
      if (openModal === ModalIdEnum.settings && openTab) {
        const openSettingsWithTab = modal.createOpenHandler(
          ModalIdEnum.settings,
          openTab
        )
        openSettingsWithTab()
      } else {
        const openModalHandler = modal.createOpenHandler(openModal)
        openModalHandler()
      }
    }
  })

  // Handle showing What's New modal when app is reloaded after update
  createEffect(() => {
    const forceReloadLazy = localStorage.getItem("force-reload-lazy") === "true"
    if (forceReloadLazy) {
      localStorage.removeItem("force-reload-lazy")

      // Force aggressive viewport recalculation after PWA update
      // Critical for mobile PWA where viewport might not recalculate properly
      // Dispatch events multiple times to ensure browser settles
      const timeouts = [100, 500, 1000, 2000]
      timeouts.forEach((delay) => {
        setTimeout(() => {
          window.dispatchEvent(new Event("resize"))
          window.dispatchEvent(new Event("orientationchange"))
          if ("visualViewport" in window && window.visualViewport) {
            window.visualViewport.dispatchEvent(new Event("resize"))
          }
          // Force layout recalculation
          void (document.body.offsetHeight + window.innerHeight)
        }, delay)
      })

      // Show What's New modal when app is reloaded after update
      const storedVersionToShow = localStorage.getItem("show-whats-new-version")
      if (storedVersionToShow) {
        // Use the stored version that was saved before the update
        openWhatsNew(storedVersionToShow)
        localStorage.removeItem("show-whats-new-version")
      } else {
        // Fallback to current version from updateState
        const updateState = getUpdateState()
        if (updateState.currentVersion) {
          openWhatsNew(updateState.currentVersion)
        }
      }
    }
  })

  const handleCameraOpen = () => {
    setIsCameraOpen(true)
  }

  const handleCameraClose = () => {
    setIsCameraOpen(false)
  }

  const handleCaptureImage = (imageDataURL: string) => {
    // Forward the capture to SendMessage's handler
    if (imageCaptureHandlerRef) {
      imageCaptureHandlerRef(imageDataURL)
    }
  }

  return (
    <>
      <PaymentFailureBanner
        paymentFailedAt={userQuery.data?.billing.paymentFailedAt ?? null}
        billingMode={userQuery.data?.billing.mode}
        billingProvider={userQuery.data?.billing.billingProvider}
      />

      <LayoutSelector
        topBar={<TopBar />}
        chatFeed={
          <ChatFeedErrorBoundary>
            <ChatFeed
              sendMessage={
                <div style={{ display: isCameraOpen() ? "none" : "block" }}>
                  <SendMessage
                    onCameraOpen={handleCameraOpen}
                    onImageCapture={(handler) => {
                      imageCaptureHandlerRef = handler
                    }}
                  />
                </div>
              }
            />
          </ChatFeedErrorBoundary>
        }
      />

      <CameraModal
        isOpen={isCameraOpen()}
        onClose={handleCameraClose}
        onCapture={handleCaptureImage}
      />

      <TermsOfServiceDialog
        open={showTOS}
        onOpenChange={setShowTOS}
        isNewAccount={true} // Always show Accept/Decline for users who haven't accepted TOS
      />

      <Show when={showOnboarding()}>
        <OnboardingOverlay
          onDismiss={onboarding.dismiss}
          planTier={userQuery.data?.planTier ?? 0}
          billing={userQuery.data?.billing}
        />
      </Show>

      <Show when={billingTopupSuccess()} keyed>
        {(success) => (
          <BillingTopupSuccess
            amountCents={success.amountCents}
            onDone={() => {
              if (billingTopupSuccess()?.key === success.key) {
                setBillingTopupSuccess(null)
              }
            }}
          />
        )}
      </Show>
    </>
  )
}

interface BillingTopupSuccessProps {
  amountCents?: number
  onDone: () => void
}

function BillingTopupSuccess(props: BillingTopupSuccessProps) {
  let timeoutId: number | undefined

  onMount(() => {
    timeoutId = window.setTimeout(props.onDone, 2600)
  })

  onCleanup(() => {
    if (timeoutId) window.clearTimeout(timeoutId)
  })

  return (
    <Portal>
      <div
        class="billing-topup-success pointer-events-none fixed inset-0 z-[10000] overflow-hidden"
        aria-live="polite"
        aria-label="Credits added"
      >
        <For each={BILLING_CONFETTI_PIECES}>
          {(piece) => (
            <span
              class="billing-confetti-piece"
              style={
                {
                  "--billing-confetti-delay": `${piece.delayMs}ms`,
                  "--billing-confetti-drift": `${piece.driftPx}px`,
                  "--billing-confetti-duration": `${piece.durationMs}ms`,
                  "--billing-confetti-height": `${piece.heightPx}px`,
                  "--billing-confetti-left": `${piece.leftPercent}%`,
                  "--billing-confetti-radius": piece.radius,
                  "--billing-confetti-rotate": `${piece.rotateDeg}deg`,
                  "--billing-confetti-width": `${piece.widthPx}px`,
                  "background-color": piece.color,
                } as JSX.CSSProperties
              }
            />
          )}
        </For>

        <div class="billing-topup-success-card pointer-events-none fixed left-1/2 top-24 flex -translate-x-1/2 items-center gap-3 rounded-md border border-amber-400/40 bg-background/95 px-4 py-3 text-foreground shadow-2xl shadow-amber-950/30 backdrop-blur-md">
          <span class="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300">
            <CheckCircle2 class="h-5 w-5" />
          </span>
          <span class="min-w-0">
            <span class="flex items-center gap-1.5 text-sm font-semibold">
              Credits added
              <Sparkles class="h-3.5 w-3.5 text-amber-300" />
            </span>
            <span class="block text-xs text-muted-foreground">
              <Show
                when={props.amountCents}
                fallback="Auto top-up succeeded. You can keep chatting."
              >
                {(amountCents) =>
                  `${formatCentsAsUsd(amountCents())} top-up succeeded.`
                }
              </Show>
            </span>
          </span>
        </div>
      </div>
    </Portal>
  )
}
