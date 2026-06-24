import { ExternalLink, SlidersHorizontal, X } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  lazy,
  on,
  Show,
  Suspense,
} from "solid-js"
import { Button } from "@/components/ui/button"
import {
  requestSettings,
  requestSettingsFocus,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  getInlineSettingsActionTarget,
  getUiActionDescription,
  getUiActionLabel,
} from "@/lib/uiActions"
import type { UiAction } from "@/lib/uiActions"

const SettingsSurfaceContent = lazy(() =>
  import("@/components/modals/Settings/Settings").then((module) => ({
    default: module.SettingsSurfaceContent,
  }))
)

export const InlineSettingsActionPanel: Component<{
  action: UiAction | null
  onClose: () => void
}> = (props) => {
  const target = createMemo(() =>
    props.action ? getInlineSettingsActionTarget(props.action) : null
  )

  createEffect(
    on(
      () => `${target()?.tab ?? ""}:${target()?.target ?? ""}`,
      () => {
        const focusTarget = target()
        if (!props.action || !focusTarget) return

        setSettingsSurfaceTab(focusTarget.tab)
        if (!focusTarget.target || typeof window === "undefined") return

        window.setTimeout(() => requestSettingsFocus(focusTarget.target), 0)
        window.setTimeout(() => requestSettingsFocus(focusTarget.target), 180)
      }
    )
  )

  const openFullSettings = () => {
    const focusTarget = target()
    if (!focusTarget) return

    setSettingsSurfaceTab(focusTarget.tab)
    props.onClose()
    requestSettings()
    if (focusTarget.target && typeof window !== "undefined") {
      window.setTimeout(() => requestSettingsFocus(focusTarget.target), 0)
    }
  }

  return (
    <Show when={props.action && target()}>
      <section
        class="mt-3 overflow-hidden rounded-lg border border-border/70 bg-background/75 text-left shadow-xs"
        aria-label="Inline settings controls"
      >
        <Show when={props.action}>
          {(action) => (
            <>
              <div class="flex items-start gap-3 border-b border-border/70 px-3 py-3">
                <div class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-border/70 bg-muted/45 text-muted-foreground">
                  <SlidersHorizontal size={15} />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-sm font-semibold leading-5 text-foreground">
                    {getUiActionLabel(action())}
                  </div>
                  <p class="mt-0.5 text-xs leading-5 text-muted-foreground">
                    {getUiActionDescription(action())}
                  </p>
                </div>
                <button
                  type="button"
                  class="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={props.onClose}
                  aria-label="Close inline settings controls"
                >
                  <X size={15} />
                </button>
              </div>

              <div class="h-[min(34rem,64vh)] min-h-[20rem] overflow-hidden">
                <Suspense
                  fallback={
                    <div class="flex h-full items-center justify-center text-sm text-muted-foreground">
                      Loading controls...
                    </div>
                  }
                >
                  <SettingsSurfaceContent showDesktopSidebar={false} />
                </Suspense>
              </div>

              <div class="flex justify-end border-t border-border/70 px-3 py-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="gap-2"
                  onClick={openFullSettings}
                >
                  <ExternalLink size={14} />
                  Full settings
                </Button>
              </div>
            </>
          )}
        </Show>
      </section>
    </Show>
  )
}
