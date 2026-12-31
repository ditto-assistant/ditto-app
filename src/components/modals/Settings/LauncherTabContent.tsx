import { createSignal, onSettled, Show } from "solid-js"
import {
  LAUNCHER_SHORTCUTS,
  type LauncherPatch,
  type LauncherPreferences,
} from "../../../../desktop/launcher/model"
import { LauncherScopes } from "./LauncherScopes"
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { ThemedSelect } from "@/components/ui/themed-select"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"

const OFF = "off"

/** Settings for the Mac launcher bar. They are kept on this Mac by the bar. */
export default function LauncherTabContent() {
  const t = useT()
  const api = window.dittoDesktop?.launcher
  const [saved, setSaved] = createSignal<LauncherPreferences>()
  const [failed, setFailed] = createSignal(false)
  const [saving, setSaving] = createSignal(false)

  // A read that a save overtook would put the old choice back.
  let saves = 0
  const load = async () => {
    const before = saves
    const next = await api?.preferences?.().catch(() => false as const)
    if (before !== saves) return
    setFailed(!next)
    if (next) setSaved(next)
  }
  const save = async (patch: LauncherPatch) => {
    if (saving()) return
    setSaving(true)
    saves++
    const next = await api?.configure?.(patch).catch(() => false as const)
    saves++
    setSaving(false)
    if (next) setSaved(next)
    else toast.error(t(msg("Couldn’t save that. Try again.")))
  }
  onSettled(() => {
    void load()
    // Spotlight's shortcut is turned off in System Settings, then they return.
    const refresh = () => void load()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  })

  const shortcutNote = (now: LauncherPreferences) =>
    now.shortcut && !now.shortcutActive
      ? t(msg("Another app is using this shortcut."))
      : t(msg("Opens the launcher from any app."))

  return (
    <SettingsPage>
      <Show when={failed() && !saved()}>
        <SettingsRow
          role="alert"
          title={t(msg("Couldn’t load the launcher’s settings"))}
          action={
            <Button variant="outline" onClick={() => void load()}>
              {t(msg("Try again"))}
            </Button>
          }
        />
      </Show>
      <Show when={saved()}>
        {(now) => (
          <>
            <SettingsGroup title={t(msg("Shortcut"))}>
              <SettingsRow
                title={t(msg("Open the launcher"))}
                description={shortcutNote(now())}
                action={
                  <ThemedSelect
                    class="w-40"
                    aria-label={t(msg("Open the launcher"))}
                    disabled={saving()}
                    value={now().shortcut ?? OFF}
                    options={[
                      ...LAUNCHER_SHORTCUTS.map((option) => ({
                        value: option.accelerator as string,
                        label: option.label,
                      })),
                      { value: OFF, label: t(msg("Off")) },
                    ]}
                    onChange={(value) =>
                      void save({ shortcut: value === OFF ? null : value })
                    }
                  />
                }
              />
              <Show
                when={
                  now().shortcut === "Command+Space" &&
                  now().spotlight === "command-space"
                }
              >
                <SettingsRow
                  tone="warning"
                  title={t(msg("Spotlight still uses ⌘ Space"))}
                  description={t(
                    msg(
                      "Turn it off under Keyboard Shortcuts, Spotlight, Show Spotlight search."
                    )
                  )}
                  action={
                    <Button
                      variant="outline"
                      onClick={() => void api?.openKeyboardSettings?.()}
                    >
                      {t(msg("Open System Settings"))}
                    </Button>
                  }
                />
              </Show>
            </SettingsGroup>
            <LauncherScopes
              now={now()}
              saving={saving()}
              onChange={(scope) => void save({ scope })}
            />
            <SettingsGroup title={t(msg("Terminal commands"))}>
              <SettingsRow
                title={t(msg("Suggest commands you run often"))}
                description={t(
                  msg(
                    "Learns from your terminal history, which stays on this Mac. Commands that look like they hold a password or key are left out."
                  )
                )}
                action={
                  <Switch
                    checked={now().commands}
                    disabled={saving()}
                    onChange={(commands) => void save({ commands })}
                    aria-label={t(msg("Suggest commands you run often"))}
                  />
                }
              />
              <Show when={now().commands && now().terminals.length > 0}>
                <SettingsRow
                  title={t(msg("Terminal"))}
                  description={t(
                    msg(
                      "Commands run without a window. Press ⌥ Return to run one here instead."
                    )
                  )}
                  action={
                    <ThemedSelect
                      class="w-40"
                      aria-label={t(msg("Terminal"))}
                      disabled={saving()}
                      value={now().terminal}
                      options={now().terminals.map((name) => ({
                        value: name,
                        label: name,
                      }))}
                      onChange={(terminal) => void save({ terminal })}
                    />
                  }
                />
              </Show>
            </SettingsGroup>
          </>
        )}
      </Show>
    </SettingsPage>
  )
}
