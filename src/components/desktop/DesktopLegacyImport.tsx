import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js"
import { Button } from "@/components/ui/button"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import type { DesktopLegacyImportStatus } from "@/types/desktop"

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

// Offers a one-time import of a Ditto Desktop install's local data. Nothing is
// copied until the person reviews the exact list and restarts; the old app's
// folder is only read, and data this app already has is kept aside. Memory
// and Pi sessions go to the signed-in account that consents.
export default function DesktopLegacyImport() {
  const t = useT()
  const { user } = useAuth()
  const api = window.dittoDesktop?.legacyImport
  const [status, setStatus] = createSignal<DesktopLegacyImportStatus>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)

  const refresh = async (uid = user()?.uid) => {
    if (!api || !uid) return
    try {
      const result = await api.inspect(uid)
      if (uid !== user()?.uid) return
      if (result.ok) setStatus(result.value)
      else setFailed(true)
    } catch {
      if (uid === user()?.uid) setFailed(true)
    }
  }
  createEffect(
    () => user()?.uid,
    (uid) => {
      setStatus(undefined)
      setFailed(false)
      void refresh(uid)
    }
  )

  const schedule = async (reviewID: string) => {
    const uid = user()?.uid
    if (!api || !uid || busy()) return
    setBusy(true)
    setFailed(false)
    try {
      const result = await api.schedule(uid, reviewID)
      if (result.ok) {
        await api.restart()
        return
      }
      setFailed(true)
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const lastFailure = () => {
    const current = status()
    return current && "lastFailure" in current ? current.lastFailure : undefined
  }
  const visible = () => {
    const state = status()?.state
    return (
      failed() ||
      Boolean(lastFailure()) ||
      (state !== undefined && state !== "absent")
    )
  }

  return (
    <Show when={api && visible()}>
      <SettingsGroup
        title={t(msg("Bring over Ditto Desktop"))}
        description={t(
          msg(
            "Copy local memory, chat sync and Pi sessions from the Ditto Desktop app on this computer. Ditto Desktop's own folder is left as it is."
          )
        )}
      >
        <div class="space-y-4">
          <Show when={lastFailure()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>
                The last import didn't finish, so nothing was changed. Review it
                again to retry.
              </T>
            </p>
          </Show>
          <Switch>
            <Match when={status()?.state === "imported"}>
              <p class="text-sm">
                <T>Ditto Desktop data was brought over.</T>
              </p>
            </Match>
            <Match when={status()?.state === "pending"}>
              <p class="text-sm">
                <T>Restart Ditto to finish bringing your data over.</T>
              </p>
              <Button onClick={() => void api?.restart()}>
                <T>Restart now</T>
              </Button>
            </Match>
            <Match when={status()?.state === "blocked"}>
              <p class="text-sm text-muted-foreground">
                <T>
                  An earlier import left files behind, so this one is paused to
                  keep them safe.
                </T>
              </p>
            </Match>
            <Match
              when={(() => {
                const current = status()
                return current?.state === "ready" ? current : undefined
              })()}
            >
              {(review) => (
                <>
                  <p class="text-sm">
                    {t(msg("{{count}} items, {{size}} MB:"), {
                      count: review().files.length,
                      size: megabytes(review().bytes),
                    })}
                  </p>
                  <ul class="space-y-1 text-sm text-muted-foreground">
                    <For each={review().files}>
                      {(file) => <li class="break-all">{file.relative}</li>}
                    </For>
                  </ul>
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Sign-ins, passwords and connected accounts are not copied.
                      Sign in to your local chats again after importing.
                    </T>
                  </p>
                  <Show when={review().setAside.length > 0}>
                    <p class="text-sm text-muted-foreground">
                      <T>
                        This app already has some local data. It will be kept in
                        a separate folder, not merged or deleted.
                      </T>
                    </p>
                  </Show>
                  <Show when={review().unhandled.length > 0}>
                    <p class="text-sm text-muted-foreground">
                      {t(msg("Not included: {{names}}"), {
                        names: review().unhandled.join(", "),
                      })}
                    </p>
                  </Show>
                  <Button
                    disabled={busy()}
                    onClick={() => void schedule(review().reviewID)}
                  >
                    <T>Import and restart</T>
                  </Button>
                </>
              )}
            </Match>
          </Switch>
          <Show when={failed()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>Couldn't check Ditto Desktop's data. Try again later.</T>
            </p>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
