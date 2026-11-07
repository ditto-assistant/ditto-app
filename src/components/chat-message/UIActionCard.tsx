import { ArrowRight, Settings2 } from "@/components/shell/AppIcons"
import { type Component, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { requestSettingsApp } from "@/lib/settingsAppRequest"
import {
  settingsAppForUIActionTarget,
  settingsTabForUIActionTarget,
  type UIAction,
} from "@/lib/uiAction"
import { useAuth } from "@/hooks/useAuth"
import { setSecretFormRequest } from "@/lib/secretFormRequest"
import { T } from "@/i18n"

export const UIActionCard: Component<{ action: UIAction }> = (props) => {
  const { user } = useAuth()
  const isSecretForm = () =>
    props.action.action.target === "secrets.add" ||
    props.action.action.target === "secrets.discord"
  const settingsTab = () =>
    settingsTabForUIActionTarget(props.action.action.target)

  const openSettings = (): void => {
    const tab = settingsTab()
    if (!tab) return
    const app = settingsAppForUIActionTarget(props.action.action.target)
    if (app) requestSettingsApp(app)
    if (isSecretForm()) {
      const uid = user()?.uid
      if (!uid) {
        setSecretFormRequest(undefined)
        setSettingsSurfaceTab(tab)
        requestSettings()
        return
      }
      setSecretFormRequest({
        userId: uid,
        provider:
          props.action.action.target === "secrets.discord"
            ? "discord"
            : undefined,
      })
    }
    setSettingsSurfaceTab(tab)
    requestSettings()
  }

  return (
    <section
      class="rounded-3xl border border-border/80 bg-card/70 p-4 text-card-foreground shadow-sm"
      data-chat-inline-card
      data-testid="ui-action-card"
      aria-label={props.action.title}
    >
      <div class="flex items-start gap-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-background">
          <Settings2 size={18} aria-hidden="true" />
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
          <Show when={isSecretForm()} fallback={<T>Open Settings</T>}>
            <T>Open secure form</T>
          </Show>
          <ArrowRight size={16} aria-hidden="true" />
        </Button>
      </Show>
    </section>
  )
}
