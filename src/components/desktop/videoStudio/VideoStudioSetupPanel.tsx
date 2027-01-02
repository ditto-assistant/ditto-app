import { removesListItem } from "@/lib/doubleClick"
import { createMemo, createSignal, For, Show } from "solid-js"
import { Check, Copy, FolderPlus, RefreshCw, Trash2 } from "lucide-solid"
import {
  SettingsEmpty,
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import type {
  DesktopVideoStudioDependency,
  DesktopVideoStudioRepo,
} from "@/types/desktopCapabilities"
import {
  DEPENDENCY_LABELS,
  videoStudioBridge,
  type VideoStudioStatusHandle,
} from "./videoStudioStatus"

const WHERE = "Settings, Video Studio"

/**
 * Video Studio setup on this Mac: the opt-in, the repository checkouts cloud
 * agents may record from, and the local tools the pipeline needs. Replaces
 * the devtools-console steps.
 */
export default function VideoStudioSetupPanel(props: {
  studio: VideoStudioStatusHandle
}) {
  const t = useT()
  const { user } = useAuth()
  const [busy, setBusy] = createSignal(false)
  const status = () => props.studio.status()

  const run = async (
    operation: string,
    action: (uid: string) => Promise<void>
  ) => {
    const uid = user()?.uid
    if (!uid || busy()) return
    setBusy(true)
    try {
      await action(uid)
    } catch (error) {
      if (user()?.uid === uid)
        notifyError(error, t, { operation, where: WHERE })
    } finally {
      setBusy(false)
    }
  }

  const toggle = (enabled: boolean) =>
    run(t(msg("Couldn't change Video Studio")), async (uid) => {
      const api = videoStudioBridge()
      const result = await api?.videoStudioSetEnabled?.(uid, enabled)
      if (!result?.ok) throw new Error(result?.code ?? "unavailable")
      props.studio.adopt(uid, result.value)
      void props.studio.refresh()
    })

  const addRepo = () =>
    run(t(msg("Couldn't add that checkout")), async (uid) => {
      const api = videoStudioBridge()
      const result = await api?.videoStudioChooseRepo?.(uid)
      if (!result) throw new Error("unavailable")
      if (!result.ok) {
        if (result.code === "video-repo-not-checkout") {
          toast.error(
            t(
              msg(
                "Choose the top folder of a git checkout, the one that holds .git."
              )
            )
          )
          return
        }
        if (result.code === "video-repo-no-origin") {
          toast.error(
            t(
              msg(
                "That checkout has no origin remote in owner/name form. Add one, then try again."
              )
            )
          )
          return
        }
        throw new Error(result.code)
      }
      await props.studio.refresh()
    })

  const removeRepo = (repo: DesktopVideoStudioRepo) =>
    run(t(msg("Couldn't remove that checkout")), async (uid) => {
      const api = videoStudioBridge()
      const result = await api?.videoStudioRemoveRepo?.(uid, repo.key)
      if (!result?.ok)
        throw new Error(result?.ok === false ? result.code : "unavailable")
      await props.studio.refresh()
    })

  const missing = createMemo(
    () => status()?.dependencies?.filter((dep) => !dep.installed) ?? []
  )

  return (
    <div class="settings-stack" data-testid="video-studio-setup">
      <SettingsGroup>
        <SettingsRow
          title={t(msg("Make videos on this Mac"))}
          description={t(
            msg(
              "Ditto can record, narrate and cut demo videos from the checkouts below. Agents ask before they act, and a local STOP ends every job."
            )
          )}
          action={
            <Switch
              aria-label={t(msg("Make videos on this Mac"))}
              checked={status()?.enabled ?? false}
              disabled={busy() || !status()}
              class="min-h-11 min-w-11 justify-center"
              onChange={(checked) => void toggle(checked)}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup
        title={t(msg("Repositories"))}
        description={t(
          msg(
            "Agents name a checkout by its owner/name. A checkout needs a [simulator] table in its committed .ditto/config.toml to record."
          )
        )}
        action={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy() || !status()}
            data-testid="video-studio-add-repo"
            onClick={() => void addRepo()}
          >
            <FolderPlus class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            <T>Add checkout</T>
          </Button>
        }
      >
        <Show
          when={(status()?.repos.length ?? 0) > 0}
          fallback={
            <SettingsEmpty
              title={t(msg("No checkouts yet"))}
              description={t(
                msg(
                  "Add the folder of a repository you want videos of. It stays on this Mac."
                )
              )}
            />
          }
        >
          <ul
            class="divide-y divide-border"
            aria-label={t(msg("Repositories"))}
          >
            <For each={status()?.repos ?? []} keyed={(repo) => repo.key}>
              {(repo) => (
                <RepoRow
                  repo={repo()}
                  disabled={busy()}
                  onRemove={() => void removeRepo(repo())}
                />
              )}
            </For>
          </ul>
        </Show>
      </SettingsGroup>

      <Show when={status()?.dependencies}>
        {(dependencies) => (
          <SettingsGroup
            title={t(msg("Local tools"))}
            description={
              missing().length === 0
                ? t(msg("Everything Video Studio needs is installed."))
                : t(
                    msg(
                      "Install these in Terminal, then check again. Agents report the same command when a tool is missing."
                    )
                  )
            }
            action={
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy()}
                data-testid="video-studio-recheck"
                onClick={() => void props.studio.refresh()}
              >
                <RefreshCw class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                <T>Check again</T>
              </Button>
            }
          >
            <ul
              class="divide-y divide-border"
              aria-label={t(msg("Local tools"))}
            >
              <For each={dependencies()} keyed={(dep) => dep.name}>
                {(dep) => <DependencyRow dependency={dep()} />}
              </For>
            </ul>
          </SettingsGroup>
        )}
      </Show>
    </div>
  )
}

function RepoRow(props: {
  repo: DesktopVideoStudioRepo
  disabled: boolean
  onRemove: () => void
}) {
  const t = useT()
  return (
    <li
      class="flex min-h-14 items-center gap-3 py-2.5"
      data-testid="video-studio-repo"
    >
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-semibold">{props.repo.key}</p>
        <p
          class="truncate text-xs text-muted-foreground"
          title={props.repo.path}
        >
          {props.repo.path}
        </p>
      </div>
      <span
        class={[
          "shrink-0 text-xs",
          props.repo.hasSimulator === true
            ? "text-muted-foreground"
            : "font-semibold text-foreground",
        ]}
        data-testid="video-studio-repo-state"
      >
        <Show
          when={props.repo.available !== false}
          fallback={<T>Folder missing</T>}
        >
          <Show
            when={props.repo.hasSimulator}
            fallback={<T>No [simulator] table</T>}
          >
            <T>Simulator ready</T>
          </Show>
        </Show>
      </span>
      <Button
        ref={removesListItem}
        type="button"
        size="icon"
        variant="ghost"
        class="h-11 w-11 shrink-0"
        disabled={props.disabled}
        aria-label={t(msg("Remove {{repo}}"), { repo: props.repo.key })}
        onClick={() => props.onRemove()}
      >
        <Trash2 class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </Button>
    </li>
  )
}

function DependencyRow(props: { dependency: DesktopVideoStudioDependency }) {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const copy = async () => {
    if (await copyTextToClipboard(props.dependency.install)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } else toast.error(t(msg("Couldn't copy the command")))
  }
  return (
    <li
      class="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5"
      data-testid="video-studio-dependency"
      data-installed={props.dependency.installed ? "true" : "false"}
    >
      <span class="min-w-32 flex-1 text-sm font-semibold">
        {t(DEPENDENCY_LABELS[props.dependency.name])}
      </span>
      <Show
        when={!props.dependency.installed}
        fallback={
          <span class="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Check class="h-3.5 w-3.5" aria-hidden="true" />
            <T>Installed</T>
          </span>
        }
      >
        <span class="flex min-w-0 max-w-full items-center gap-1">
          <code class="min-w-0 truncate rounded-md bg-muted px-2 py-1 font-mono text-xs">
            {props.dependency.install}
          </code>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            class="h-11 w-11 shrink-0"
            aria-label={t(msg("Copy the install command for {{tool}}"), {
              tool: t(DEPENDENCY_LABELS[props.dependency.name]),
            })}
            onClick={() => void copy()}
          >
            <Show
              when={copied()}
              fallback={<Copy class="h-4 w-4" aria-hidden="true" />}
            >
              <Check class="h-4 w-4" aria-hidden="true" />
            </Show>
          </Button>
        </span>
      </Show>
    </li>
  )
}
