import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  SlidersHorizontal,
} from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { InlineSettingsActionModal } from "@/components/chat-message/InlineSettingsActionModal"
import { useUiActionExecutor } from "@/hooks/useUiActionExecutor"
import {
  getUiActionDescription,
  getUiActionLabel,
  isInlineSettingsUiAction,
  isPreferenceUiAction,
} from "@/lib/uiActions"
import type { UiAction, UiActionResult } from "@/lib/uiActions"
import { cn } from "@/lib/utils"

type ActionStatus = "idle" | "running" | "done" | "error"

const actionKey = (action: UiAction, index: number) =>
  action.id || `${action.type}-${index}`

export const UiActionCard: Component<{ result: UiActionResult }> = (props) => {
  const { executeUiAction } = useUiActionExecutor()
  const [statuses, setStatuses] = createSignal<Record<string, ActionStatus>>({})
  const [errorMessages, setErrorMessages] = createSignal<
    Record<string, string>
  >({})
  const [inlineSettingsAction, setInlineSettingsAction] =
    createSignal<UiAction | null>(null)

  const getStatus = (key: string) => statuses()[key] ?? "idle"

  const runAction = async (action: UiAction, key: string) => {
    if (isInlineSettingsUiAction(action)) {
      setInlineSettingsAction(action)
      return
    }

    setStatuses((current) => ({ ...current, [key]: "running" }))
    setErrorMessages((current) => ({ ...current, [key]: "" }))

    try {
      await executeUiAction(action)
      setStatuses((current) => ({ ...current, [key]: "done" }))
    } catch (error) {
      setStatuses((current) => ({ ...current, [key]: "error" }))
      setErrorMessages((current) => ({
        ...current,
        [key]:
          error instanceof Error
            ? error.message
            : "Ditto could not complete that UI action.",
      }))
    }
  }

  return (
    <div class="rounded-md border border-border/70 bg-background/80 p-3 text-left shadow-xs backdrop-blur-sm">
      <div class="flex items-start gap-3">
        <div class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-border/70 bg-muted/45 text-muted-foreground">
          <SlidersHorizontal size={16} />
        </div>
        <div class="min-w-0 flex-1 space-y-1">
          <div class="text-sm font-medium text-foreground">
            {props.result.title || "Ditto can update the app"}
          </div>
          <Show when={props.result.description || props.result.status}>
            <p class="text-xs leading-5 text-muted-foreground">
              {props.result.description || props.result.status}
            </p>
          </Show>
        </div>
      </div>

      <div class="mt-3 space-y-2">
        <For each={props.result.actions}>
          {(action, index) => {
            const key = () => actionKey(action, index())
            const status = () => getStatus(key())
            const preferenceAction = () => isPreferenceUiAction(action)
            const inlineSettingsAction = () => isInlineSettingsUiAction(action)

            return (
              <div class="flex flex-wrap items-center gap-2 rounded-md border border-border/60 bg-muted/25 px-2.5 py-2">
                <div class="min-w-[12rem] flex-1">
                  <div class="text-sm font-medium text-foreground">
                    {getUiActionLabel(action)}
                  </div>
                  <div class="text-xs leading-5 text-muted-foreground">
                    {getUiActionDescription(action)}
                  </div>
                  <Show when={status() === "error"}>
                    <div class="mt-1 flex items-center gap-1.5 text-xs text-destructive">
                      <AlertCircle size={13} />
                      <span>{errorMessages()[key()]}</span>
                    </div>
                  </Show>
                </div>

                <Button
                  size="sm"
                  variant={preferenceAction() ? "default" : "outline"}
                  class={cn(
                    "min-w-20",
                    status() === "done" && "pointer-events-none opacity-80"
                  )}
                  disabled={status() === "running" || status() === "done"}
                  onClick={() => runAction(action, key())}
                >
                  <Show
                    when={status() === "running"}
                    fallback={
                      <Show
                        when={status() === "done"}
                        fallback={
                          <>
                            <Show when={!preferenceAction()}>
                              <ArrowRight size={14} />
                            </Show>
                            {preferenceAction()
                              ? "Apply"
                              : inlineSettingsAction()
                                ? "Adjust"
                                : "Open"}
                          </>
                        }
                      >
                        <Check size={14} />
                        Done
                      </Show>
                    }
                  >
                    <Loader2 size={14} class="animate-spin" />
                    Working
                  </Show>
                </Button>
              </div>
            )
          }}
        </For>
      </div>

      <InlineSettingsActionModal
        action={inlineSettingsAction()}
        onClose={() => setInlineSettingsAction(null)}
      />
    </div>
  )
}
