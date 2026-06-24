import { ExternalLink, SlidersHorizontal } from "lucide-solid"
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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

export const InlineSettingsActionModal: Component<{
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
        if (!focusTarget.target) return

        window.setTimeout(() => requestSettingsFocus(focusTarget.target), 0)
        window.setTimeout(() => requestSettingsFocus(focusTarget.target), 180)
      },
      { defer: true }
    )
  )

  const openFullSettings = () => {
    const focusTarget = target()
    if (!focusTarget) return

    setSettingsSurfaceTab(focusTarget.tab)
    props.onClose()
    requestSettings()
    if (focusTarget.target) {
      window.setTimeout(() => requestSettingsFocus(focusTarget.target), 0)
    }
  }

  return (
    <Dialog
      open={Boolean(props.action && target())}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent
        class="flex h-[min(78vh,46rem)] max-w-[min(58rem,calc(100vw-2rem))] grid-rows-none flex-col gap-0 overflow-hidden rounded-xl border-border/70 bg-background/95 p-0 shadow-2xl backdrop-blur-xl"
        hideCloseButton={false}
      >
        <Show when={props.action}>
          {(action) => (
            <>
              <DialogHeader class="border-b border-border/70 px-4 py-3 text-left">
                <div class="flex items-start gap-3 pr-8">
                  <div class="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md border border-border/70 bg-muted/45 text-muted-foreground">
                    <SlidersHorizontal size={16} />
                  </div>
                  <div class="min-w-0">
                    <DialogTitle class="text-base font-semibold leading-6 text-foreground">
                      {getUiActionLabel(action())}
                    </DialogTitle>
                    <DialogDescription class="mt-1 text-sm leading-5 text-muted-foreground">
                      {getUiActionDescription(action())}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div class="min-h-0 flex-1 overflow-hidden">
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

              <DialogFooter class="border-t border-border/70 px-4 py-3">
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
              </DialogFooter>
            </>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
