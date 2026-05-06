import {
  Brain,
  CircleDollarSign,
  MessageSquare,
  Sparkles,
  WandSparkles,
} from "lucide-solid"
import { Component, createSignal, For, JSX, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { User } from "@/api/userSchema"
import {
  createSubscriptionCheckoutSession,
  type DodoPlanCode,
} from "@/api/v5/billing"
import MonthlyCreditPlanPicker from "@/components/billing/MonthlyCreditPlanPicker"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup, isLegacySubscription } from "@/lib/billing-state"
import { formatCentsAsUsd } from "@/lib/money"
import { isNativePlatform } from "@/lib/platform"
import type { OnboardingDismissSource } from "@/hooks/useOnboarding"

interface FeatureCardProps {
  icon: JSX.Element
  title: string
}

const FeatureCard: Component<FeatureCardProps> = (props) => (
  <div class="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
    <div class="mt-0.5 shrink-0 text-primary">{props.icon}</div>
    <p class="text-sm font-medium text-foreground">{props.title}</p>
  </div>
)

const FEATURES: FeatureCardProps[] = [
  {
    icon: <MessageSquare class="h-5 w-5" />,
    title: "Text, voice, and images in one thread.",
  },
  {
    icon: <Brain class="h-5 w-5" />,
    title: "Ditto remembers what matters across conversations.",
  },
  {
    icon: <WandSparkles class="h-5 w-5" />,
    title: "Switch models freely: Gemini, GPT, Claude, and more.",
  },
]

interface OnboardingOverlayProps {
  onDismiss: (source: OnboardingDismissSource) => void
  /** User's current plan tier. Used for future tier-aware messaging. */
  planTier?: number
  billing?: User["billing"]
}

/**
 * Onboarding overlay shown on first login after TOS clears.
 *
 * Shipped with the prepaid billing rollout. Centered modal; copy sticks to
 * the dollar-denominated credit model and avoids the word "tokens".
 */
const OnboardingOverlay: Component<OnboardingOverlayProps> = (props) => {
  const [settingUpBilling, setSettingUpBilling] =
    createSignal<DodoPlanCode | null>(null)

  const handleSetupBilling = async (plan: DodoPlanCode) => {
    track("onboarding_cta", { context: "setup_billing", plan })
    setSettingUpBilling(plan)
    try {
      const session = await createSubscriptionCheckoutSession(plan)
      window.location.href = session.checkoutUrl
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to start checkout."
      )
      setSettingUpBilling(null)
    }
  }

  const handleStartChatting = () => {
    track("onboarding_cta", { context: "start_chatting" })
    props.onDismiss("get-started")
  }

  const showBillingCTA = () =>
    !isNativePlatform() && !hasPayAsYouGoSetup(props.billing)
  const hasBalance = () => (props.billing?.creditBalanceUsd ?? 0) > 0
  const setupLabel = () =>
    isLegacySubscription(props.billing)
      ? "Migrate to pay as you go"
      : "Set up pay as you go"
  const continueLabel = () =>
    hasBalance() || isLegacySubscription(props.billing)
      ? "Continue chatting"
      : "Start chatting"

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onDismiss("backdrop")
      }}
      modal
    >
      <DialogContent
        class="w-full max-w-md rounded-2xl p-6 flex flex-col gap-5 overflow-y-auto max-h-[90dvh]"
        hideCloseButton
      >
        {/* Header */}
        <div class="flex flex-col items-center text-center gap-3 pt-1">
          <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
            <Sparkles class="h-7 w-7 text-primary" />
          </div>
          <div>
            <DialogTitle class="text-xl font-bold text-foreground">
              Welcome to Ditto
            </DialogTitle>
            <p class="text-sm text-muted-foreground mt-1">
              Your AI assistant with memory.
            </p>
          </div>
        </div>

        {/* Feature highlights */}
        <div class="flex flex-col gap-2">
          <For each={FEATURES}>
            {(feature) => (
              <FeatureCard icon={feature.icon} title={feature.title} />
            )}
          </For>
        </div>

        {/* Pricing section */}
        <div
          class="rounded-lg border border-primary/30 bg-primary/5 p-3 flex flex-col gap-2"
          role="note"
          aria-label="How credits work"
        >
          <div class="flex items-center gap-2">
            <CircleDollarSign class="h-4 w-4 text-primary shrink-0" />
            <p class="text-sm font-semibold text-foreground">
              How credits work
            </p>
          </div>
          <p class="text-xs text-muted-foreground">
            Start with 30 free messages. After that, pay as you go with credits
            denominated in dollars.
          </p>
          <p class="text-xs text-muted-foreground">
            Add credits when you are ready to keep chatting. No subscription
            required.
          </p>
          <Show when={hasBalance()}>
            <p class="text-xs font-medium text-foreground">
              Current balance:{" "}
              {formatCentsAsUsd(
                Math.round((props.billing?.creditBalanceUsd ?? 0) * 100)
              )}
            </p>
          </Show>
          <Show when={isLegacySubscription(props.billing)}>
            <p class="text-xs font-medium text-foreground">
              You can move your legacy subscription to pay as you go when you
              are ready.
            </p>
          </Show>
        </div>

        {/* CTAs */}
        <div class="flex flex-col gap-2">
          <Show when={showBillingCTA()}>
            <div class="space-y-2">
              <div>
                <p class="text-sm font-medium text-foreground">
                  {setupLabel()}
                </p>
                <p class="text-xs text-muted-foreground">
                  Choose the monthly credit grant that fits how often you use
                  Ditto.
                </p>
              </div>
              <MonthlyCreditPlanPicker
                compact
                startingPlan={settingUpBilling()}
                onSelectPlan={handleSetupBilling}
                ariaLabel={setupLabel()}
              />
            </div>
          </Show>
          <Button
            class="w-full"
            variant={showBillingCTA() ? "outline" : "default"}
            onClick={handleStartChatting}
            aria-label={continueLabel()}
          >
            {continueLabel()}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default OnboardingOverlay
