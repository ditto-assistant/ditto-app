import { ArrowRight, Compass, Settings2 } from "lucide-solid"
import { type Component, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import { Button } from "@/components/ui/button"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { settingsTabForUIActionTarget, type UIAction } from "@/lib/uiAction"

export const UIActionCard: Component<{ action: UIAction }> = (props) => {
  const settingsTab = () =>
    props.action.action.type === "open_setting"
      ? settingsTabForUIActionTarget(props.action.action.target)
      : null
  const isOnboardingStep = () =>
    props.action.action.type === "show_onboarding_step"

  const openSettings = (): void => {
    const tab = settingsTab()
    if (!tab) return
    setSettingsSurfaceTab(tab)
    requestSettings()
  }

  return (
    <section
      class="rounded-3xl border border-border/80 bg-card/70 p-4 text-card-foreground shadow-sm"
      data-testid="ui-action-card"
      aria-label={props.action.title}
    >
      <div class="flex items-start gap-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-background">
          <Dynamic
            component={isOnboardingStep() ? Compass : Settings2}
            size={18}
            aria-hidden="true"
          />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold leading-tight">
            {props.action.title}
          </p>
          <Show when={props.action.description}>
            <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
              {props.action.description}
            </p>
          </Show>
        </div>
      </div>

      <Show when={settingsTab()}>
        <Button
          type="button"
          variant="outline"
          class="mt-4 min-h-11 w-full justify-between rounded-full px-4"
          onClick={openSettings}
        >
          Open Settings
          <ArrowRight size={16} aria-hidden="true" />
        </Button>
      </Show>

      <Show when={isOnboardingStep()}>
        <p class="mt-3 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
          Live Ditto selected this onboarding state
        </p>
      </Show>
    </section>
  )
}
