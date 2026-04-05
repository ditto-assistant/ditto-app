import {
  Brain,
  CircleDollarSign,
  MessageSquare,
  Settings,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-solid"
import { Component, For, JSX } from "solid-js"
import { Portal } from "solid-js/web"
import { Button } from "@/components/ui/button"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

interface FeatureCardProps {
  icon: JSX.Element
  title: string
  description: string
}

const FeatureCard: Component<FeatureCardProps> = (props) => (
  <div class="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
    <div class="mt-0.5 shrink-0 text-primary">{props.icon}</div>
    <div>
      <p class="text-sm font-medium text-foreground">{props.title}</p>
      <p class="text-xs text-muted-foreground mt-0.5">{props.description}</p>
    </div>
  </div>
)

const FEATURES: FeatureCardProps[] = [
  {
    icon: <MessageSquare class="h-5 w-5" />,
    title: "Send text, voice, images, or documents",
    description:
      "Use the input bar at the bottom to chat, attach files, or record your voice.",
  },
  {
    icon: <Brain class="h-5 w-5" />,
    title: "Ditto remembers what matters",
    description:
      "As you chat, Ditto builds a memory of you — no more repeating yourself.",
  },
  {
    icon: <WandSparkles class="h-5 w-5" />,
    title: "Choose your AI model",
    description:
      "Tap the model switcher to pick from Gemini, GPT, Kimi, and more.",
  },
  {
    icon: <Settings class="h-5 w-5" />,
    title: "Customize your experience",
    description:
      "Open Settings to manage your profile, subscription, and preferences.",
  },
]

interface OnboardingOverlayProps {
  onDismiss: (source: "x-button" | "get-started" | "backdrop") => void
}

/**
 * OnboardingOverlay — shown on first login to orient new users.
 *
 * Covers Phase 1 of the onboarding flow (issue #716):
 * highlights SendMessage, memory, model switcher, and settings.
 *
 * - Always dismissible via X button, "Get Started" CTA, ESC key, or backdrop click
 * - Respects prefers-reduced-motion for animations
 * - Mobile-friendly (full-screen on small screens, centered card on desktop)
 */
const OnboardingOverlay: Component<OnboardingOverlayProps> = (props) => {
  const handleGetStarted = () => {
    track("onboarding_get_started")
    props.onDismiss("get-started")
  }

  const handleBackdrop = (e: MouseEvent) => {
    if (e.target === e.currentTarget) {
      props.onDismiss("backdrop")
    }
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      props.onDismiss("x-button")
    }
  }

  return (
    <Portal>
      {/* Backdrop */}
      <div
        class={cn(
          "fixed inset-0 z-50 flex items-center justify-center p-4",
          "bg-background/80 backdrop-blur-sm",
          "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
        )}
        onClick={handleBackdrop}
        onKeyDown={handleKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="Welcome to Ditto"
        tabIndex={-1}
      >
        {/* Card */}
        <div
          class={cn(
            "relative w-full max-w-md rounded-2xl border border-border bg-card shadow-xl",
            "p-6 flex flex-col gap-5",
            "motion-safe:animate-in motion-safe:slide-in-from-bottom-4 motion-safe:duration-300"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Close button */}
          <button
            type="button"
            class="absolute top-4 right-4 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            onClick={() => props.onDismiss("x-button")}
            aria-label="Close welcome guide"
          >
            <X class="h-4 w-4" />
          </button>

          {/* Header */}
          <div class="flex flex-col items-center text-center gap-3 pt-1">
            <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
              <Sparkles class="h-7 w-7 text-primary" />
            </div>
            <div>
              <h2 class="text-xl font-bold text-foreground">
                Welcome to Ditto!
              </h2>
              <p class="text-sm text-muted-foreground mt-1">
                Your personal AI — I remember what matters to you and get
                smarter over time.
              </p>
            </div>
          </div>

          {/* Feature highlights */}
          <div class="flex flex-col gap-2">
            <For each={FEATURES}>
              {(feature) => (
                <FeatureCard
                  icon={feature.icon}
                  title={feature.title}
                  description={feature.description}
                />
              )}
            </For>
          </div>

          {/* Free trial credit callout */}
          <div
            class="rounded-lg border border-primary/30 bg-primary/5 p-3 flex flex-col gap-1.5"
            role="note"
            aria-label="Free trial information"
          >
            <div class="flex items-center gap-2">
              <CircleDollarSign class="h-4 w-4 text-primary shrink-0" />
              <p class="text-sm font-semibold text-foreground">
                $5 free credits included — no card needed
              </p>
            </div>
            <p class="text-xs text-muted-foreground pl-6">
              Credits are dollars of AI usage — no confusing token counts. Your
              $5 trial is yours to explore. When you subscribe, you get fresh
              credits every month (starting at $5/mo). If you run through them
              fast, Ditto will suggest the right plan for your usage.
            </p>
          </div>

          {/* CTA */}
          <Button
            class="w-full"
            onClick={handleGetStarted}
            aria-label="Get started with Ditto"
          >
            Get Started — Claim Your $5 Credits
          </Button>
        </div>
      </div>
    </Portal>
  )
}

export default OnboardingOverlay
