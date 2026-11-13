import { Loader2, TriangleAlert } from "lucide-solid"
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
} from "solid-js"
import type {
  InstalledPlugin,
  PluginDiff,
  PluginScope,
  PluginUpdate,
} from "@/api/plugins"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useApplyPluginUpdate, useCheckPluginUpdate } from "@/hooks/usePlugins"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { hostChanges, planUpdate, updateRequest } from "@/lib/pluginSkills"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { getErrorCode } from "@/types/errors"
import { Disclosure, InlineError, SourceLink } from "./PluginParts"
import {
  changeBadgeVariant,
  changeLabel,
  skillStatusLabel,
} from "./pluginLabels"

/** A unified diff, line by line; the +/- prefixes carry the meaning too. */
function PatchBlock(props: { patch: string }) {
  const lines = createMemo(() => props.patch.replace(/\n$/, "").split("\n"))
  return (
    <pre class="max-h-96 max-w-full overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-5">
      <For each={lines()}>
        {(line) => (
          <span
            class={cn(
              "block whitespace-pre",
              line.startsWith("+") &&
                !line.startsWith("+++") &&
                "bg-[var(--status-positive)]/15",
              line.startsWith("-") &&
                !line.startsWith("---") &&
                "bg-destructive/10",
              line.startsWith("@@") && "text-muted-foreground"
            )}
          >
            {line || " "}
          </span>
        )}
      </For>
    </pre>
  )
}

function Change(props: { from?: string; to?: string }) {
  return (
    <span class="flex min-w-0 flex-wrap items-center gap-x-1.5 break-all font-mono text-xs">
      <Show when={props.from}>
        <span class="text-muted-foreground line-through">{props.from}</span>
      </Show>
      <Show when={props.from && props.to}>
        <span aria-hidden="true">→</span>
      </Show>
      <Show when={props.to}>
        <span>{props.to}</span>
      </Show>
    </span>
  )
}

/** What an update changes, the parts a person must not miss first. */
export function PluginDiffView(props: { diff: PluginDiff }) {
  const t = useT()
  const hosts = createMemo(() => hostChanges(props.diff))
  const empty = () =>
    !props.diff.license &&
    !props.diff.author &&
    props.diff.mcpServers.length === 0 &&
    props.diff.code.length === 0 &&
    props.diff.skills.length === 0

  return (
    <div class="grid min-w-0 gap-4 text-sm">
      <dl class="grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
        <dt class="text-muted-foreground">
          <T>From</T>
        </dt>
        <dd class="min-w-0">
          <SourceLink source={props.diff.from} />
        </dd>
        <dt class="text-muted-foreground">
          <T>To</T>
        </dt>
        <dd class="min-w-0">
          <SourceLink source={props.diff.to} />
        </dd>
        <Show when={props.diff.author}>
          {(author) => (
            <>
              <dt class="text-muted-foreground">
                <T>Publisher</T>
              </dt>
              <dd class="min-w-0">
                <Change
                  from={author().from || t(msg("(none)"))}
                  to={author().to || t(msg("(none)"))}
                />
              </dd>
            </>
          )}
        </Show>
        <Show when={props.diff.license}>
          {(license) => (
            <>
              <dt class="text-muted-foreground">
                <T>Licence</T>
              </dt>
              <dd class="min-w-0">
                <Change
                  from={license().from || t(msg("(none)"))}
                  to={license().to || t(msg("(none)"))}
                />
              </dd>
            </>
          )}
        </Show>
      </dl>

      <Show when={empty()}>
        <p class="text-muted-foreground">
          <T>
            Only the commit moved: no skill text, MCP server, code, publisher or
            licence changes.
          </T>
        </p>
      </Show>

      <Show when={props.diff.mcpServers.length > 0}>
        <div class="grid min-w-0 gap-2">
          <h4 class="font-semibold">
            <T>MCP servers</T>
          </h4>
          <Show when={hosts().length > 0}>
            <p
              class="flex items-start gap-2 rounded-md border border-[var(--status-warning)] p-2"
              role="note"
            >
              <TriangleAlert
                class="mt-0.5 size-4 shrink-0 text-[var(--status-warning)]"
                aria-hidden="true"
              />
              <span>
                {hosts().length === 1
                  ? t(
                      msg(
                        "1 server would talk to a new host. Check that you trust it."
                      )
                    )
                  : t(
                      msg(
                        "{{count}} servers would talk to a new host. Check that you trust them."
                      ),
                      { count: hosts().length }
                    )}
              </span>
            </p>
          </Show>
          <ul class="divide-y divide-border">
            <For each={props.diff.mcpServers}>
              {(server) => (
                <li
                  class={cn(
                    "grid min-w-0 gap-1 py-2",
                    server.hostChanged &&
                      "border-l-2 border-l-[var(--status-warning)] pl-2"
                  )}
                >
                  <p class="flex flex-wrap items-center gap-2">
                    <span class="break-words font-medium">{server.name}</span>
                    <Badge variant={changeBadgeVariant(server.change)}>
                      {changeLabel(server.change, t)}
                    </Badge>
                    <Show when={server.hostChanged}>
                      <Badge variant="warning">
                        <T>New host</T>
                      </Badge>
                    </Show>
                  </p>
                  <Change from={server.from} to={server.to} />
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <Show when={props.diff.code.length > 0}>
        <div class="grid min-w-0 gap-2">
          <h4 class="font-semibold">
            <T>Code</T>
          </h4>
          <ul class="grid gap-1">
            <For each={props.diff.code}>
              {(code) => (
                <li class="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge
                    variant={code.change === "added" ? "warning" : "secondary"}
                  >
                    {changeLabel(code.change, t)}
                  </Badge>
                  <span class="break-all font-mono text-xs">{code.path}</span>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <Show when={props.diff.skills.length > 0}>
        <div class="grid min-w-0 gap-2">
          <h4 class="font-semibold">
            <T>Skills</T>
          </h4>
          <ul class="divide-y divide-border">
            <For each={props.diff.skills}>
              {(skill) => (
                <li class="grid min-w-0 gap-1 py-2">
                  <p class="flex flex-wrap items-center gap-2">
                    <span class="break-words font-mono">{skill.name}</span>
                    <Badge variant={changeBadgeVariant(skill.change)}>
                      {changeLabel(skill.change, t)}
                    </Badge>
                    <Show
                      when={
                        skill.fromStatus &&
                        skill.toStatus &&
                        skill.fromStatus !== skill.toStatus
                      }
                    >
                      <span class="text-xs text-muted-foreground">
                        {t(msg("{{from}} to {{to}}"), {
                          from: skillStatusLabel(skill.fromStatus!, t),
                          to: skillStatusLabel(skill.toStatus!, t),
                        })}
                      </span>
                    </Show>
                  </p>
                  <Show when={skill.patch}>
                    {(patch) => (
                      <Disclosure
                        summary={t(msg("Show changes to {{name}}"), {
                          name: skill.name,
                        })}
                      >
                        <PatchBlock patch={patch()} />
                      </Disclosure>
                    )}
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
    </div>
  )
}

/**
 * Checks one install against its upstream and shows the diff. Nothing
 * applies without the person's click, and an update that changes what they
 * approved (a server host, new code, the publisher or licence) is confirmed
 * as a new install.
 */
export function PluginUpdateDialog(props: {
  installed: InstalledPlugin
  scope: PluginScope
  onClose: () => void
}) {
  const t = useT()
  const confirmId = createUniqueId()
  const check = useCheckPluginUpdate()
  const apply = useApplyPluginUpdate()
  const [update, setUpdate] = createSignal<PluginUpdate>()
  const [error, setError] = createSignal<UserFacingError | null>(null)
  const [reinstallConfirmed, setReinstallConfirmed] = createSignal(false)
  const [movedAgain, setMovedAgain] = createSignal(false)
  const plan = createMemo(() => {
    const current = update()
    return current ? planUpdate(current) : undefined
  })
  const available = () => {
    const current = plan()
    return current?.kind === "available" ? current : undefined
  }
  const reinstall = () => {
    const current = plan()
    return current?.kind === "reinstall" ? current : undefined
  }
  const blocked = () => {
    const current = plan()
    return current?.kind === "blocked" ? current : undefined
  }
  const request = () => {
    const current = plan()
    return current
      ? updateRequest(current, { reinstallConfirmed: reinstallConfirmed() })
      : undefined
  }
  const name = () => props.installed.name
  let checks = 0

  // `movedAgain` is the reason for this check: the notice describes only the
  // result it was asked for, never a later retry's.
  const runCheck = async (movedAgain = false) => {
    const id = ++checks
    setError(null)
    setMovedAgain(false)
    setReinstallConfirmed(false)
    try {
      const result = await check.mutate({
        id: props.installed.id,
        scope: props.scope,
      })
      if (id === checks) {
        setUpdate(result)
        setMovedAgain(movedAgain)
      }
    } catch (err) {
      if (id !== checks) return
      setUpdate(undefined)
      setError(
        toUserFacingError(err, t, {
          operation: t(msg("Couldn't check {{name}} for updates"), {
            name: name(),
          }),
        })
      )
    }
  }
  onSettled(() => {
    void runCheck()
  })

  const runApply = async () => {
    const body = request()
    if (!body || apply.isPending) return
    setError(null)
    try {
      await apply.mutate({
        id: props.installed.id,
        scope: props.scope,
        update: body,
      })
      toast.success(t(msg("Updated {{name}}"), { name: name() }))
      props.onClose()
    } catch (err) {
      const code = getErrorCode(err)
      // The upstream moved again, or the change now counts as a new install:
      // show the diff as it is now rather than applying an older one.
      if (code === "plugin_changed" || code === "plugin_reinstall_required") {
        await runCheck(true)
        return
      }
      setError(
        toUserFacingError(err, t, {
          operation: t(msg("Couldn't update {{name}}"), { name: name() }),
        })
      )
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !apply.isPending) props.onClose()
      }}
    >
      <DialogContent
        class="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        data-testid="plugin-update-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {t(msg("Updates for {{name}}"), { name: name() })}
          </DialogTitle>
          <DialogDescription>
            <T>
              Ditto compares the installed version with the newest upstream
              commit. Nothing changes until you apply an update.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div class="grid min-w-0 gap-4">
          <Show when={movedAgain() && plan()}>
            <p class="text-sm" role="status">
              <T>
                The plugin changed upstream while you were reviewing. These are
                its latest changes.
              </T>
            </p>
          </Show>
          <Show when={error()}>
            {(current) => (
              <InlineError error={current()} onRetry={() => void runCheck()} />
            )}
          </Show>
          <Show when={check.isPending}>
            <p
              class="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
              <T>Checking for a newer version…</T>
            </p>
          </Show>
          <Show when={!check.isPending && plan()?.kind === "current"}>
            <p class="text-sm" role="status">
              <T>Up to date. This is the newest version upstream.</T>
            </p>
          </Show>
          <Show when={!check.isPending && available()}>
            {(current) => (
              <div class="grid min-w-0 gap-3">
                <p class="text-sm">
                  <T>A newer version is available. Review what changes.</T>
                </p>
                <PluginDiffView diff={current().diff} />
              </div>
            )}
          </Show>
          <Show when={!check.isPending && reinstall()}>
            {(current) => (
              <div class="grid min-w-0 gap-3">
                <div
                  class="grid gap-2 rounded-md border border-[var(--status-warning)] p-3 text-sm"
                  role="note"
                >
                  <p class="font-medium">
                    <T>This update counts as a new install</T>
                  </p>
                  <p class="text-muted-foreground">
                    <T>
                      It changes something you approved when you installed this
                      plugin, so review it as if you were installing it for the
                      first time:
                    </T>
                  </p>
                  <ul class="grid list-disc gap-1 pl-5">
                    <For each={current().reasons}>
                      {(reason) => <li class="break-words">{reason}</li>}
                    </For>
                  </ul>
                </div>
                <PluginDiffView diff={current().diff} />
                <label
                  for={confirmId}
                  class="flex min-h-11 items-start gap-2 text-sm"
                >
                  <input
                    id={confirmId}
                    type="checkbox"
                    class="mt-0.5 size-4"
                    checked={reinstallConfirmed()}
                    onChange={(event) =>
                      setReinstallConfirmed(event.currentTarget.checked)
                    }
                  />
                  <span>
                    <T>
                      I reviewed these changes and want to install this version.
                    </T>
                  </span>
                </label>
              </div>
            )}
          </Show>
          <Show when={!check.isPending && blocked()}>
            {(current) => (
              <div class="grid min-w-0 gap-3">
                <div
                  class="grid gap-1 rounded-md border border-destructive/40 p-3 text-sm"
                  role="note"
                >
                  <p class="font-medium">
                    <T>This update can't be installed</T>
                  </p>
                  <Show when={current().reason}>
                    <p class="break-words text-muted-foreground">
                      {current().reason}
                    </p>
                  </Show>
                  <p class="text-muted-foreground">
                    <T>The installed version keeps working.</T>
                  </p>
                </div>
                <Show when={current().diff}>
                  {(diff) => <PluginDiffView diff={diff()} />}
                </Show>
              </div>
            )}
          </Show>
        </div>

        <DialogFooter class="gap-2">
          <Button
            type="button"
            variant="outline"
            class="min-h-11 md:min-h-9"
            disabled={apply.isPending}
            onClick={() => props.onClose()}
          >
            <T>Close</T>
          </Button>
          <Show
            when={
              !check.isPending &&
              (plan()?.kind === "available" || plan()?.kind === "reinstall")
            }
          >
            <Button
              type="button"
              class="min-h-11 md:min-h-9"
              disabled={!request() || apply.isPending}
              aria-busy={apply.isPending ? "true" : "false"}
              data-testid="plugin-apply-update"
              onClick={() => void runApply()}
            >
              <Show when={apply.isPending}>
                <Loader2 class="size-4 animate-spin" aria-hidden="true" />
              </Show>
              {plan()?.kind === "reinstall"
                ? t(msg("Install new version"))
                : t(msg("Apply update"))}
            </Button>
          </Show>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
