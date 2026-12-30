import { createEffect, createSignal, For, Show } from "solid-js"
import { FolderPlus, Trash2 } from "lucide-solid"
import { FLAG_DESKTOP_FILES } from "@/api/features"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import type { DesktopFilesStatus } from "@/types/desktopCapabilities"

/** The folders Ditto may read in chats sent from this computer. */
export default function DesktopFilesPanel() {
  const t = useT()
  const auth = useAuth()
  const api = window.dittoDesktop?.capabilities
  const flag = useFeature(FLAG_DESKTOP_FILES)
  const [status, setStatus] = createSignal<DesktopFilesStatus>()
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal<string | null>(null)

  const refresh = async (uid: string) => {
    const result = await api?.filesStatus?.(uid).catch(() => undefined)
    if (auth.user()?.uid !== uid) return
    if (result?.ok) {
      setStatus(result.value)
      setNotice(null)
    } else setNotice(t(msg("Couldn't read your folder list.")))
  }

  createEffect(
    () => auth.user()?.uid,
    (uid) => {
      setStatus(undefined)
      setNotice(null)
      if (!uid || !api) return
      void refresh(uid)
      return api.onEvent((event) => {
        if (event?.scope === "files") void refresh(uid)
      })
    }
  )

  /** Runs one change; `change` returns what went wrong, or null. */
  const update = async (change: (uid: string) => Promise<string | null>) => {
    const uid = auth.user()?.uid
    if (!uid || busy()) return
    setBusy(true)
    setNotice(null)
    try {
      const problem = await change(uid)
      await refresh(uid)
      if (problem && auth.user()?.uid === uid) setNotice(problem)
    } finally {
      setBusy(false)
    }
  }

  const add = () =>
    update(async (uid) => {
      const result = await api?.filesChooseFolder?.(uid).catch(() => undefined)
      if (!result?.ok) return t(msg("Couldn't add that folder."))
      switch (result.value?.reason) {
        case "too-broad":
          return t(
            msg(
              "That folder covers too much or holds private app data. Choose a folder inside your home folder, such as Documents."
            )
          )
        case "too-many":
          return t(msg("Remove a folder before you add another."))
        default:
          return null
      }
    })

  const remove = (folderId: string) =>
    update(async (uid) => {
      const result = await api
        ?.filesRemoveFolder?.(uid, folderId)
        .catch(() => undefined)
      return result?.ok ? null : t(msg("Couldn't remove that folder."))
    })

  return (
    <SettingsGroup title={t(msg("Folders"))}>
      <div class="space-y-3 py-3" data-testid="desktop-files-panel">
        <p class="text-xs text-muted-foreground">
          <T>
            What Ditto reads is sent to the AI model that answers you, like a
            file you attach. Only text files can be read. Hidden files and keys
            are left out.
          </T>
        </p>
        <Show when={notice()}>
          {(text) => (
            <p class="text-xs text-muted-foreground" role="status">
              {text()}
            </p>
          )}
        </Show>
        <Show when={(status()?.folders.length ?? 0) > 0}>
          <ul class="space-y-1.5">
            <For each={status()?.folders ?? []} keyed={(folder) => folder.id}>
              {(folder) => (
                <li class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs">
                  <div class="min-w-0">
                    <p class="truncate font-medium">{folder().name}</p>
                    <p class="truncate text-muted-foreground">
                      {folder().available
                        ? folder().path
                        : t(msg("Moved or removed. Add it again."))}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    class="min-h-11 min-w-11"
                    disabled={busy()}
                    aria-label={t(msg("Remove {{folder}}"), {
                      folder: folder().name,
                    })}
                    onClick={() => void remove(folder().id)}
                  >
                    <Trash2 class="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={flag()}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy()}
            onClick={() => void add()}
          >
            <FolderPlus class="mr-1.5 h-3.5 w-3.5" />
            <T>Add folder</T>
          </Button>
        </Show>
      </div>
    </SettingsGroup>
  )
}
