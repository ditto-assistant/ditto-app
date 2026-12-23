import { Coins, KeyRound, Sparkles } from "lucide-solid"
import { Show } from "solid-js"

import { AppMark } from "@/components/shell/Brand"
import { T } from "@/i18n"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface UsageLimitDialogProps {
  open: boolean
  modelName: string
  showPlanOption: boolean
  hasSubscription?: boolean
  onOpenChange: (open: boolean) => void
  onTao?: () => void
  onBuyCredits: () => void
  onAddApiKey: () => void
  onManagePlan: () => void
}

export function UsageLimitDialog(props: UsageLimitDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        class="message-dialog max-w-md gap-0 overflow-hidden rounded-3xl border p-0 shadow-2xl"
        hideCloseButton
        style={{
          background: "var(--app-surface, var(--background))",
          "border-color": "var(--app-line, var(--border))",
        }}
      >
        <div class="flex items-start gap-4 px-6 pb-5 pt-6">
          <div
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border"
            style={{
              background: "var(--app-raised, var(--card))",
              "border-color": "var(--app-line, var(--border))",
            }}
            aria-hidden="true"
          >
            <AppMark class="h-7 w-7" />
          </div>

          <DialogHeader class="min-w-0 gap-1.5 text-left">
            <p class="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              Ditto
            </p>
            <DialogTitle class="text-xl leading-tight">
              You’re out of usage
            </DialogTitle>
            <DialogDescription class="max-w-[34ch] leading-5">
              Your message wasn’t sent, but your draft is still in the composer.
              Choose how you want to continue with {props.modelName}.
            </DialogDescription>
          </DialogHeader>
        </div>

        <ul
          class="border-y"
          style={{ "border-color": "var(--app-line, var(--border))" }}
          aria-label="Usage options"
        >
          <Show when={props.onTao}>
            <li>
              <Button
                type="button"
                class="min-h-12 w-full"
                onClick={() => props.onTao?.()}
              >
                <T>Pay with TAO</T>
              </Button>
            </li>
          </Show>
          <li>
            <button
              type="button"
              class="message-dialog-primary flex min-h-16 w-full items-center gap-3 bg-foreground px-6 py-4 text-left text-background transition-opacity duration-200 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={props.onBuyCredits}
            >
              <Coins class="h-5 w-5 shrink-0" aria-hidden="true" />
              <span class="min-w-0">
                <strong class="block text-sm font-semibold">Buy credits</strong>
                <span class="mt-0.5 block text-xs opacity-70">
                  Add usage and keep your current setup.
                </span>
              </span>
            </button>
          </li>
          <li class="border-t border-border">
            <button
              type="button"
              class="flex min-h-16 w-full items-center gap-3 px-6 py-4 text-left transition-colors duration-200 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={props.onAddApiKey}
            >
              <KeyRound
                class="h-5 w-5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span class="min-w-0">
                <strong class="block text-sm font-semibold">
                  Add your own API key
                </strong>
                <span class="mt-0.5 block text-xs text-muted-foreground">
                  Use your provider account with eligible models.
                </span>
              </span>
            </button>
          </li>
          <Show when={props.showPlanOption}>
            <li class="border-t border-border">
              <button
                type="button"
                class="flex min-h-16 w-full items-center gap-3 px-6 py-4 text-left transition-colors duration-200 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={props.onManagePlan}
              >
                <Sparkles
                  class="h-5 w-5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span class="min-w-0">
                  <strong class="block text-sm font-semibold">
                    <Show
                      when={props.hasSubscription}
                      fallback={<T>Subscribe to keep using Ditto</T>}
                    >
                      <T>Manage subscription</T>
                    </Show>
                  </strong>
                  <span class="mt-0.5 block text-xs text-muted-foreground">
                    Review your plan and included usage.
                  </span>
                </span>
              </button>
            </li>
          </Show>
        </ul>

        <div class="flex justify-end px-6 py-4">
          <Button
            type="button"
            variant="ghost"
            class="min-h-11 px-4"
            onClick={() => props.onOpenChange(false)}
          >
            Not now
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
