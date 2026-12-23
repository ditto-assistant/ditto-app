import { createEffect, createSignal, Show } from "solid-js"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch as ToggleSwitch } from "@/components/ui/switch"
import type { DittoDesktopUpdateSnapshot } from "@/types/desktop"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import {
  formatIdleUpdateStatus,
  parseUpdateSnapshot,
} from "@/desktop/desktopUpdate"

export function DesktopUpdatesSection() {
  const t = useT()
  const updatesApi = () =>
    typeof window !== "undefined" ? window.dittoDesktop?.updates : undefined

  const [updateSnapshot, setUpdateSnapshot] =
    createSignal<DittoDesktopUpdateSnapshot | null>(null)
  const [updateLoaded, setUpdateLoaded] = createSignal(false)
  const [updateBusy, setUpdateBusy] = createSignal(false)

  const applyUpdateSnapshot = (next: DittoDesktopUpdateSnapshot | null) => {
    if (!next) return
    setUpdateSnapshot((prev) => (prev && next.seq < prev.seq ? prev : next))
  }

  createEffect(
    () => updatesApi(),
    (updates) => {
      if (!updates) {
        setUpdateSnapshot(null)
        setUpdateLoaded(false)
        return
      }
      let cancelled = false
      const unsub = updates.onState((raw) => {
        if (cancelled) return
        const parsed = parseUpdateSnapshot(raw)
        if (parsed) {
          applyUpdateSnapshot(parsed)
          setUpdateLoaded(true)
        }
      })
      void Promise.resolve(updates.state())
        .then((raw) => {
          if (cancelled) return
          const parsed = parseUpdateSnapshot(raw)
          if (parsed) {
            applyUpdateSnapshot(parsed)
          }
          setUpdateLoaded(true)
        })
        .catch(() => {
          if (cancelled) return
          setUpdateLoaded(true)
        })
      return () => {
        cancelled = true
        unsub()
      }
    }
  )

  const handleToggleAutoUpdateWhenIdle = async (enabled: boolean) => {
    const updates = updatesApi()
    if (!updates?.setAutoUpdateWhenIdle || !updateLoaded()) return
    setUpdateBusy(true)
    try {
      const raw = await updates.setAutoUpdateWhenIdle(enabled)
      applyUpdateSnapshot(parseUpdateSnapshot(raw))
    } catch {
      toast.error(t(msg("Could not update desktop auto-update preference.")))
    } finally {
      setUpdateBusy(false)
    }
  }

  const handleRestartToUpdate = async () => {
    const updates = updatesApi()
    if (!updates?.install) return
    setUpdateBusy(true)
    try {
      await updates.install()
    } catch {
      toast.error(t(msg("Could not restart Ditto to install update.")))
    } finally {
      setUpdateBusy(false)
    }
  }

  const handleCheckForUpdates = async () => {
    const updates = updatesApi()
    if (!updates?.check) return
    setUpdateBusy(true)
    try {
      const raw = await updates.check()
      applyUpdateSnapshot(parseUpdateSnapshot(raw))
    } catch {
      toast.error(t(msg("Could not check for desktop updates.")))
    } finally {
      setUpdateBusy(false)
    }
  }

  return (
    <Show when={Boolean(updatesApi()) && updateSnapshot() !== null}>
      <SettingsGroup title={t(msg("Desktop updates"))}>
        <div class="space-y-3" data-testid="browser-settings-desktop-updates">
          <SettingsRow
            title={t(msg("Automatically install updates when Ditto is idle"))}
            description={t(
              msg(
                "Quietly download verified desktop and browser engine updates and restart only after local tasks, browser tabs, renders, and chat bridges stop."
              )
            )}
            action={
              <ToggleSwitch
                checked={updateSnapshot()?.autoUpdateWhenIdle === true}
                disabled={
                  updateBusy() ||
                  !updateLoaded() ||
                  !updatesApi()?.setAutoUpdateWhenIdle
                }
                aria-label={t(
                  msg("Automatically install updates when Ditto is idle")
                )}
                data-testid="browser-settings-auto-update-idle-toggle"
                onChange={(checked) =>
                  void handleToggleAutoUpdateWhenIdle(checked)
                }
              />
            }
          />
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
            <p
              class="text-xs text-muted-foreground"
              data-testid="browser-settings-update-status"
            >
              {formatIdleUpdateStatus(updateSnapshot())}
            </p>
            <div class="flex items-center gap-2">
              <Show
                when={updateSnapshot()?.kind === "ready"}
                fallback={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      updateBusy() || updateSnapshot()?.kind === "checking"
                    }
                    data-testid="browser-settings-check-updates-btn"
                    onClick={() => void handleCheckForUpdates()}
                  >
                    <T>Check for updates</T>
                  </Button>
                }
              >
                <Button
                  size="sm"
                  variant="default"
                  disabled={updateBusy()}
                  data-testid="browser-settings-restart-update-btn"
                  onClick={() => void handleRestartToUpdate()}
                >
                  <T>Restart to update</T>
                </Button>
              </Show>
            </div>
          </div>
        </div>
      </SettingsGroup>
    </Show>
  )
}
