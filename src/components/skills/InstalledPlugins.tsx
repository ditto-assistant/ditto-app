import { Loader2 } from "lucide-solid"
import { createSignal, For, Match, Show, Switch } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { InstalledPlugin, PluginScope } from "@/api/plugins"
import {
  SettingsEmpty,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch as Toggle } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  usePluginInstall,
  usePluginList,
  useRemovePlugin,
  useSetPluginEnabled,
} from "@/hooks/usePlugins"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { firstOf, installSources } from "@/lib/pluginSkills"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { hasErrorStatus } from "@/types/errors"
import { Disclosure, LicenseBadge, SourceLink } from "./PluginParts"
import { PluginDetails } from "./PluginReview"
import { controlNameFor } from "./pluginLabels"
import { PluginUpdateDialog } from "./PluginUpdateDialog"

const SHOWN_SKILLS = 8
const WHERE = "Settings › Skills"

function InstalledPluginRow(props: {
  installed: InstalledPlugin
  scope: PluginScope
  canManage: boolean
  /** An official app's name, for installs its bundle made. */
  appName?: string
}) {
  const t = useT()
  const { requestConfirmation } = useConfirmationDialog()
  // The list carries no author, notices or what was left out; the outline does.
  const detail = usePluginInstall(
    () => props.installed.id,
    () => props.scope
  )
  const outline = () => queryData(detail)?.plugin
  const sources = () =>
    installSources({ ...props.installed, plugin: outline() })
  const skills = () =>
    firstOf(
      props.installed.skills.map((skill) => skill.name),
      SHOWN_SKILLS
    )
  const setEnabled = useSetPluginEnabled()
  const remove = useRemovePlugin()
  // Shown while the change is saving, so the switch follows the click.
  const [pendingEnabled, setPendingEnabled] = createSignal<boolean>()
  const enabled = () => pendingEnabled() ?? props.installed.enabled
  const [updatesOpen, setUpdatesOpen] = createSignal(false)

  const toggle = async (next: boolean) => {
    if (setEnabled.isPending) return
    setPendingEnabled(next)
    try {
      await setEnabled.mutate({
        id: props.installed.id,
        scope: props.scope,
        enabled: next,
      })
    } catch (err) {
      notifyError(err, t, {
        operation: next
          ? t(msg("Couldn't turn on {{name}}"), { name: props.installed.name })
          : t(msg("Couldn't turn off {{name}}"), {
              name: props.installed.name,
            }),
        where: WHERE,
      })
    } finally {
      setPendingEnabled(undefined)
    }
  }

  const confirmRemove = async () => {
    if (remove.isPending) return
    const name = props.installed.name
    const confirmed = await requestConfirmation({
      title: t(msg("Remove {{name}}?"), { name }),
      content:
        props.scope.scope === "company"
          ? t(
              msg(
                "Agents in this organization's Spaces stop using its skills. You can install it again later."
              )
            )
          : t(
              msg(
                "Your agents stop using its skills. You can install it again later."
              )
            ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
    })
    if (!confirmed) return
    try {
      await remove.mutate({ id: props.installed.id, scope: props.scope })
      toast.success(t(msg("Removed {{name}}"), { name }))
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Couldn't remove {{name}}"), { name }),
        where: WHERE,
      })
    }
  }

  return (
    <li
      class="grid min-w-0 gap-2 px-4 py-3"
      data-testid="installed-plugin"
      data-plugin={props.installed.name}
    >
      <div class="flex min-w-0 items-start gap-3">
        <div class="grid min-w-0 flex-1 gap-1">
          <p class="break-words font-medium">
            {outline()?.displayName || props.installed.name}
          </p>
          <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Show when={outline()?.author.name}>
              {(author) => (
                <span>
                  <T>
                    by <Var>{author()}</Var>
                  </T>
                </span>
              )}
            </Show>
            <span class="font-mono">
              {props.installed.license || t(msg("No licence"))}
            </span>
            <Show
              when={
                outline() && outline()!.license.status !== "allowed"
                  ? outline()!.license.status
                  : undefined
              }
            >
              {(status) => <LicenseBadge status={status()} />}
            </Show>
            <SourceLink source={sources().source} />
          </p>
          <Show when={sources().catalog}>
            {(catalog) => (
              <p class="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                <T>Listed in</T> <SourceLink source={catalog()} />
              </p>
            )}
          </Show>
          <Show when={props.appName}>
            {(app) => (
              <p class="text-xs text-muted-foreground">
                <T>
                  Added with the <Var>{app()}</Var> app
                </T>
              </p>
            )}
          </Show>
        </div>
        <Show
          when={props.canManage}
          fallback={
            <span class="shrink-0 text-xs text-muted-foreground">
              {props.installed.enabled ? t(msg("On")) : t(msg("Off"))}
            </span>
          }
        >
          <Toggle
            class="min-h-11 shrink-0 md:min-h-8"
            checked={enabled()}
            disabled={setEnabled.isPending}
            aria-label={t(msg("Let agents use {{name}}"), {
              name: props.installed.name,
            })}
            onChange={(next) => void toggle(next)}
          />
        </Show>
      </div>
      <Show when={props.installed.skills.length > 0}>
        <ul
          class="flex min-w-0 flex-wrap gap-1.5"
          aria-label={t(msg("Skills in {{name}}"), {
            name: props.installed.name,
          })}
        >
          <For each={skills().shown}>
            {(name) => (
              <li class="max-w-full break-all rounded-md border border-border px-1.5 py-0.5 font-mono text-xs">
                {name}
              </li>
            )}
          </For>
          <Show when={skills().more > 0}>
            <li class="px-1 py-0.5 text-xs text-muted-foreground">
              {t(msg("and {{count}} more"), { count: skills().more })}
            </li>
          </Show>
        </ul>
      </Show>
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <Show when={props.canManage}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="min-h-11 md:min-h-8"
            aria-label={t(msg("Check {{name}} for updates"), {
              name: props.installed.name,
            })}
            onClick={() => setUpdatesOpen(true)}
          >
            <T>Check for updates</T>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="min-h-11 md:min-h-8"
            disabled={remove.isPending}
            aria-label={t(msg("Remove {{name}}"), {
              name: props.installed.name,
            })}
            onClick={() => void confirmRemove()}
          >
            <Show when={remove.isPending}>
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            </Show>
            <T>Remove</T>
          </Button>
        </Show>
      </div>
      <Show when={outline()}>
        {(plugin) => (
          <Disclosure
            summary={<T>Details</T>}
            label={controlNameFor(t(msg("Details")), props.installed.name, t)}
          >
            <PluginDetails plugin={plugin()} showHeader={false} />
          </Disclosure>
        )}
      </Show>
      <Show when={updatesOpen()}>
        <PluginUpdateDialog
          installed={props.installed}
          scope={props.scope}
          onClose={() => setUpdatesOpen(false)}
        />
      </Show>
    </li>
  )
}

/**
 * One scope's installs: the person's account, or a team organization (read
 * only unless they own or administer it).
 */
export function InstalledPluginsGroup(props: {
  scope: PluginScope
  title: JSX.Element
  description?: JSX.Element
  canManage: boolean
  /** Leave the group out while there is nothing in it (read-only members). */
  hideWhenEmpty?: boolean
  /** Official app names by slug, for installs a bundle made. */
  appNames?: Record<string, string>
  emptyHint?: JSX.Element
}) {
  const list = usePluginList(() => props.scope)
  const installs = () => queryData(list)?.installs ?? []
  const loaded = () => queryData(list) !== undefined
  // A member whose access changed reads 403/404; that is not worth a banner.
  const hidden = () =>
    !!props.hideWhenEmpty &&
    ((loaded() && installs().length === 0) ||
      (list.isError &&
        (hasErrorStatus(list.error, 403) || hasErrorStatus(list.error, 404))))

  return (
    <Show when={!hidden()}>
      <SettingsGroup title={props.title} description={props.description}>
        <Switch>
          <Match when={!loaded() && list.isError}>
            <div
              class="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              role="alert"
            >
              <p class="text-sm text-muted-foreground">
                <T>Installed plugins didn't load.</T>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="min-h-11 md:min-h-8"
                onClick={() => void list.refetch()}
              >
                <T>Try again</T>
              </Button>
            </div>
          </Match>
          <Match when={!loaded()}>
            <p
              class="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
              <T>Loading installed plugins…</T>
            </p>
          </Match>
          <Match when={installs().length === 0}>
            <SettingsEmpty
              title={<T>No plugins installed yet.</T>}
              description={props.emptyHint}
            />
          </Match>
          <Match when={installs().length > 0}>
            <ul class="divide-y divide-border">
              <For each={installs()} keyed={(install) => install.id}>
                {(install) => (
                  <InstalledPluginRow
                    installed={install()}
                    scope={props.scope}
                    canManage={props.canManage}
                    appName={
                      install().officialApp
                        ? (props.appNames?.[install().officialApp!] ??
                          install().officialApp)
                        : undefined
                    }
                  />
                )}
              </For>
            </ul>
          </Match>
        </Switch>
      </SettingsGroup>
    </Show>
  )
}
