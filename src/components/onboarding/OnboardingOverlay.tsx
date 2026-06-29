import { Bot, CreditCard, Image, Settings, X } from "lucide-solid"
import { createEffect, For, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { Button } from "@/components/ui/button"
import { useOnboarding } from "@/hooks/useOnboarding"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

interface FeatureHighlight {
  icon: () => import("solid-js").JSX.Element
  label: string
  description: string
  color: string
}

const highlights: FeatureHighlight[] = [
  {
    icon: () => <Image class="h-5 w-5" />,
    label: "Rich messages",
    description: "Send text, voice, images, or documents",
    color: "text-blue-400",
  },
  {
    icon: () => <Bot class="h-5 w-5" />,
    label: "AI model",
    description: "Choose your AI model anytime",
    color: "text-purple-400",
  },
  {
    icon: () => <Settings class="h-5 w-5" />,
    label: "Settings",
    description: "Customize your experience",
    color: "text-green-400",
  },
  {
    icon: () => <CreditCard class="h-5 w-5" />,
    label: "Free trial included",
    description: "$5 in free credits to start. Subscribe for monthly credits.",
    color: "text-amber-400",
  },
]

export default function OnboardingOverlay() {
  const { step, dismissed, advance, dismiss } = useOnboarding()

  // Never show the welcome overlay inside the simulator harness: it is a
  // fullscreen z-[9999] portal that would sit on top of the ChatFeed and
  // swallow the Send-button click, so streaming scroll regression tests can
  // never trigger a response. The simulator is not a real first-time user.
  const isVisible = () =>
    !import.meta.env.VITE_SIMULATOR && step() === 0 && !dismissed()

  // ESC key to dismiss
  createEffect(() => {
    if (!isVisible()) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss()
    }
    document.addEventListener("keydown", handler)
    onCleanup(() => document.removeEventListener("keydown", handler))
  })

  const handleGetStarted = () => {
    track("onboarding", { action: "complete_phase_1" })
    advance()
  }

  return (
    <Show when={isVisible()}>
      <Portal>
        <div
          class={cn(
            "fixed inset-0 z-[9999] flex items-center justify-center p-4",
            "bg-black/70 backdrop-blur-sm",
            "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
          )}
          role="dialog"
          aria-modal="true"
          aria-label="Welcome to Ditto"
        >
          <div
            class={cn(
              "relative w-full max-w-sm rounded-2xl border border-white/10",
              "bg-gray-900/95 shadow-2xl shadow-black/50 p-6",
              "motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:fade-in motion-safe:duration-300"
            )}
          >
            {/* Dismiss button */}
            <button
              onClick={dismiss}
              class="absolute right-4 top-4 rounded-md p-1 text-gray-400 hover:text-white transition-colors"
              aria-label="Close welcome tour"
            >
              <X class="h-4 w-4" />
            </button>

            {/* Header */}
            <div class="mb-5 text-center">
              <p class="text-2xl mb-1">👋</p>
              <h2 class="text-lg font-semibold text-white">Welcome to Ditto</h2>
              <p class="mt-1 text-sm text-gray-400">
                Here's what you can do right away
              </p>
            </div>

            {/* Feature highlights */}
            <ul class="space-y-3 mb-6">
              <For each={highlights}>
                {(h) => (
                  <li class="flex items-start gap-3">
                    <span
                      class={cn(
                        "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/5",
                        h.color
                      )}
                    >
                      {h.icon()}
                    </span>
                    <div>
                      <p class="text-sm font-medium text-white">{h.label}</p>
                      <p class="text-xs text-gray-400">{h.description}</p>
                    </div>
                  </li>
                )}
              </For>
            </ul>

            {/* Actions */}
            <div class="flex flex-col gap-2">
              <Button
                onClick={handleGetStarted}
                class="w-full bg-blue-600 hover:bg-blue-500 text-white"
              >
                Get started
              </Button>
              <button
                onClick={dismiss}
                class="text-xs text-gray-500 hover:text-gray-300 transition-colors py-1"
              >
                Don't show again
              </button>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  )
}
