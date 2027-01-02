import { removesListItem } from "@/lib/doubleClick"
import { createEffect, createSignal, For, Show } from "solid-js"
import { FolderPlus, Terminal, Trash2 } from "lucide-solid"
import { FLAG_OBSIDIAN } from "@/api/features"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import type { DesktopObsidianStatus } from "@/types/desktopCapabilities"

/**
 * Local Obsidian CLI & vault adapter controls in Settings -> Ditto Code.
 * Gated behind the experimental `obsidian` flag (stays visible if already on
 * so revoking the flag never strands a running local relay).
 */
export default function DesktopObsidianPanel() {
  const t = useT()
  const auth = useAuth()
  const api = window.dittoDesktop?.capabilities
  const flag = useFeature(FLAG_OBSIDIAN)
  const [status, setStatus] = createSignal<DesktopObsidianStatus | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal<string | null>(null)

  const refresh = async (uid: string) => {
    if (!api?.obsidianStatus) return
    try {
      const res = await api.obsidianStatus(uid)
      if (auth.user()?.uid !== uid) return
      if (res.ok) {
        setStatus(res.value)
      } else {
        setNotice(t(msg("Could not read local Obsidian status.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setNotice(t(msg("Could not read local Obsidian status.")))
      }
    }
  }

  createEffect(
    () => auth.user()?.uid,
    (uid) => {
      setStatus(null)
      setNotice(null)
      if (!uid || !api?.obsidianStatus) return
      void refresh(uid)
      return api.onEvent((event) => {
        if (
          event &&
          typeof event === "object" &&
          "scope" in event &&
          event.scope === "obsidian"
        ) {
          void refresh(uid)
        }
      })
    }
  )

  const visible = () =>
    Boolean(api?.obsidianStatus) && (flag() || status()?.enabled === true)

  const toggle = async (enabled: boolean) => {
    const uid = auth.user()?.uid
    if (!uid || !api?.obsidianSetEnabled || busy()) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await api.obsidianSetEnabled(uid, enabled, status()?.mode)
      await refresh(uid)
      if (auth.user()?.uid === uid && !res.ok) {
        setNotice(t(msg("Could not update local Obsidian access.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setNotice(t(msg("Could not update local Obsidian access.")))
      }
    } finally {
      setBusy(false)
    }
  }

  const installCli = async () => {
    const uid = auth.user()?.uid
    if (!uid || !api?.obsidianInstallCli || busy()) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await api.obsidianInstallCli(uid)
      if (auth.user()?.uid !== uid) return
      if (res.ok) setNotice(res.value.message)
      else setNotice(t(msg("Could not register the Obsidian CLI.")))
      await refresh(uid)
    } catch {
      if (auth.user()?.uid === uid) {
        setNotice(t(msg("Could not register the Obsidian CLI.")))
      }
    } finally {
      setBusy(false)
    }
  }

  const addVault = async () => {
    const uid = auth.user()?.uid
    if (!uid || !api?.obsidianChooseVault || busy()) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await api.obsidianChooseVault(uid)
      await refresh(uid)
      if (auth.user()?.uid === uid && !res.ok) {
        setNotice(t(msg("Could not add that Obsidian vault.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setNotice(t(msg("Could not add that Obsidian vault.")))
      }
    } finally {
      setBusy(false)
    }
  }

  const removeVault = async (vaultId: string) => {
    const uid = auth.user()?.uid
    if (!uid || !api?.obsidianRemoveVault || busy()) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await api.obsidianRemoveVault(uid, vaultId)
      await refresh(uid)
      if (auth.user()?.uid === uid && !res.ok) {
        setNotice(t(msg("Could not remove that Obsidian vault.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setNotice(t(msg("Could not remove that Obsidian vault.")))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={visible()}>
      <SettingsGroup title={t(msg("Obsidian (Local Desktop)"))}>
        <div class="space-y-3" data-testid="desktop-obsidian-panel">
          <SettingsRow
            title={t(msg("Expose local Obsidian vaults to chat agents"))}
            description={
              status()?.cliInstalled
                ? t(msg("Obsidian CLI ready at {{path}}"), {
                    path: status()!.cliPath,
                  })
                : t(
                    msg(
                      "Uses the official Obsidian CLI when installed, or reads local vault folders directly."
                    )
                  )
            }
            action={
              <Switch
                aria-label={t(
                  msg("Expose local Obsidian vaults to chat agents")
                )}
                checked={status()?.enabled ?? false}
                disabled={busy()}
                class="min-h-11 min-w-11 justify-center"
                onChange={(checked) => void toggle(checked)}
              />
            }
          />
          <Show when={notice()}>
            {(msgText) => (
              <p class="text-xs text-muted-foreground" role="status">
                {msgText()}
              </p>
            )}
          </Show>
          <div class="flex flex-wrap gap-2">
            <Show when={!status()?.cliInstalled || status()?.canInstallCli}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy()}
                onClick={() => void installCli()}
              >
                <Terminal class="mr-1.5 h-3.5 w-3.5" />
                <T>Detect / install Obsidian CLI</T>
              </Button>
            </Show>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy()}
              onClick={() => void addVault()}
            >
              <FolderPlus class="mr-1.5 h-3.5 w-3.5" />
              <T>Add vault folder</T>
            </Button>
          </div>
          <Show when={(status()?.vaults.length ?? 0) > 0}>
            <div class="space-y-1.5">
              <For each={status()?.vaults ?? []}>
                {(vault) => (
                  <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs">
                    <div class="min-w-0">
                      <p class="truncate font-medium">{vault.name}</p>
                      <p class="truncate text-muted-foreground">{vault.path}</p>
                    </div>
                    <Show when={vault.source === "custom"}>
                      <Button
                        ref={removesListItem}
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={t(msg("Remove {{vault}}"), {
                          vault: vault.name,
                        })}
                        onClick={() => void removeVault(vault.id)}
                      >
                        <Trash2 class="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
