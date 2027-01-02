import { removesListItem } from "@/lib/doubleClick"
import { createEffect, createSignal, For, onSettled, Show } from "solid-js"
import { CHAT_SESSION_PROJECT } from "@/api/sessionControl"
import SettingsDrawer from "@/components/shell/SettingsDrawer"
import {
  SettingsActionRow,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import type {
  DesktopFleetGrant,
  DesktopSessionStartHarness,
  DesktopSessionStartInventory,
  DesktopSessionStartPermissionMode,
  DesktopSessionStartRoute,
  DesktopSessionStartSession,
  DesktopSessionStartStatus,
} from "@/types/desktop"

type Translate = ReturnType<typeof useT>

function relativeTime(iso: string, now: number, t: Translate): string {
  if (!now) return ""
  const seconds = Math.floor((now - new Date(iso).getTime()) / 1000)
  if (!Number.isFinite(seconds) || seconds < 60) return t(msg("just now"))
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t(msg("{{minutes}}m ago"), { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(msg("{{hours}}h ago"), { hours })
  return t(msg("{{days}}d ago"), { days: Math.floor(hours / 24) })
}

function routeLabel(
  route: DesktopSessionStartRoute | null | undefined,
  t: Translate
): string {
  if (route === "router") return t(msg("Ditto Router"))
  if (route === "cliproxy") return t(msg("CLIProxy"))
  if (route === "native") return t(msg("Own sign-in"))
  return ""
}

function defaultRouteCopy(
  inventory: DesktopSessionStartInventory,
  t: Translate
): string {
  const route = routeLabel(inventory.defaultInference, t)
  if (!route) return t(msg("Not set in your heyditto profile"))
  return inventory.profile
    ? t(msg("{{route}} (heyditto profile {{profile}})"), {
        route,
        profile: inventory.profile,
      })
    : route
}

function cliproxyCopy(
  cliproxy: DesktopSessionStartInventory["cliproxy"],
  t: Translate
): string {
  if (!cliproxy.available) return t(msg("Not running"))
  const count = cliproxy.models?.length ?? 0
  return count
    ? t(msg("Running, models: {{count}}"), { count })
    : t(msg("Running"))
}

function harnessState(
  harness: DesktopSessionStartHarness,
  t: Translate,
  cliProxyAvailable: boolean
): string {
  if (!harness.installed) return t(msg("Not installed"))
  if (!harness.startable) return t(msg("Ditto can't start it yet"))
  if (
    harness.signedIn === false &&
    cliProxyAvailable &&
    harness.inference.includes("cliproxy")
  )
    return t(msg("Ready via CLIProxy"))
  if (harness.signedIn === false) return t(msg("Not signed in"))
  if (harness.signedIn === true) return t(msg("Signed in · Ready"))
  return t(msg("Ready"))
}

function harnessRoutes(
  harness: DesktopSessionStartHarness,
  t: Translate
): string {
  if (!harness.installed || !harness.startable) return ""
  return harness.inference
    .map((route) => {
      const label = routeLabel(route, t)
      const count = harness.models?.[route]?.length ?? 0
      return count
        ? t(msg("{{route}} (models: {{count}})"), { route: label, count })
        : label
    })
    .filter(Boolean)
    .join(", ")
}

function sessionState(
  session: DesktopSessionStartSession,
  t: Translate
): string {
  if (session.status === "running") return t(msg("Running"))
  if (session.status === "stopping") return t(msg("Stopping…"))
  if (session.status === "started") return t(msg("Started"))
  return t(msg("Ended"))
}

function folderName(projectPath: string): string {
  const parts = projectPath.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? projectPath
}

interface ExposedProjectFolder {
  readonly path: string
  readonly name: string
  readonly saved: boolean
  readonly workspaceOnly: boolean
}

/**
 * Desktop-only Settings row for "Let Ditto start coding sessions on this
 * computer": the account's opt-in and its state. The row opens a drawer with
 * the permission level, project folders, what this computer reports to Ditto
 * (harnesses, inference routes) and the sessions started here.
 */
export default function DesktopSessionStart() {
  const t = useT()
  const api = window.dittoDesktop?.sessionStart
  const { user } = useAuth()
  const uid = () => user()?.uid
  const [status, setStatus] = createSignal<DesktopSessionStartStatus>()
  const [org, setOrg] = createSignal("")
  const [workflow, setWorkflow] = createSignal("")
  const [project, setProject] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal<"toggle" | "account" | null>(null)
  const [loadFailed, setLoadFailed] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  const [stopping, setStopping] = createSignal<string | null>(null)
  // Set once mounted and every 30 s, so relative times stay current.
  const [now, setNow] = createSignal(0)

  const load = async (
    account: string,
    read: (account: string) => ReturnType<NonNullable<typeof api>["status"]>
  ) => {
    try {
      const result = await read(account)
      if (uid() !== account) return
      if (result?.ok) {
        setLoadFailed(false)
        setStatus(result.value)
      } else if (!status()) {
        setLoadFailed(true)
      }
    } catch {
      if (uid() === account && !status()) setLoadFailed(true)
    }
  }

  // Each account has its own opt-in; never show one account's answer to
  // another.
  createEffect(uid, (account) => {
    setStatus(undefined)
    setOrg("")
    setWorkflow("")
    setProject("")
    setFailed(null)
    setLoadFailed(false)
    if (account && api) void load(account, api.status)
  })

  onSettled(() => {
    if (!api) return
    const off = api.onEvent(() => {
      const account = uid()
      if (account) void load(account, api.status)
    })
    const tickNow = () => setNow(Date.now())
    tickNow()
    const tick = setInterval(tickNow, 30_000)
    return () => {
      off()
      clearInterval(tick)
    }
  })

  const toggle = async (enabled: boolean) => {
    const account = uid()
    if (!api || !account || busy()) return
    setBusy(true)
    setFailed(null)
    try {
      const result = await api.setEnabled(account, enabled)
      if (uid() !== account) return
      if (result?.ok) setStatus(result.value)
      else setFailed(result?.code === "account-mismatch" ? "account" : "toggle")
    } catch {
      if (uid() === account) setFailed("toggle")
    } finally {
      setBusy(false)
    }
  }

  const refresh = async () => {
    const account = uid()
    if (!api || !account || busy()) return
    setBusy(true)
    try {
      await load(account, api.refresh)
    } finally {
      setBusy(false)
    }
  }

  const stop = async (session: DesktopSessionStartSession) => {
    if (!api || stopping()) return
    setStopping(session.requestId)
    const account = uid()
    if (!account) {
      setStopping(null)
      return
    }
    try {
      const result = await api.stop(account, session.requestId)
      // Another account is showing now; this answer isn't theirs.
      if (uid() !== account) return
      if (!result?.ok || !result.value.stopped)
        toast.error(
          t(msg("Couldn't stop this session. It may have already ended."))
        )
    } catch {
      if (uid() === account)
        toast.error(
          t(msg("Couldn't stop this session. It may have already ended."))
        )
    } finally {
      setStopping(null)
    }
  }

  const changeMode = async (select: HTMLSelectElement) => {
    const mode = select.value as DesktopSessionStartPermissionMode
    // The native select already shows the new choice; put back the saved
    // mode when saving it didn't work.
    const showSavedMode = () => {
      select.value = status()?.permissionMode ?? "default"
    }
    const account = uid()
    if (!api || !account || busy()) {
      showSavedMode()
      return
    }
    setBusy(true)
    setFailed(null)
    try {
      const result = await api.setPermissionMode(account, mode)
      if (uid() !== account) return
      if (result?.ok) setStatus(result.value)
      else {
        setFailed(result?.code === "account-mismatch" ? "account" : "toggle")
        showSavedMode()
      }
    } catch {
      if (uid() === account) {
        setFailed("toggle")
        showSavedMode()
      }
    } finally {
      setBusy(false)
    }
  }

  const changeFleet = async (grant: DesktopFleetGrant | null) => {
    const account = uid()
    if (!api?.setFleetGrant || !account || busy()) return
    setBusy(true)
    try {
      const result = await api.setFleetGrant(account, grant)
      if (account !== uid()) return
      if (result.ok) setStatus(result.value)
      else if (result.code !== "cancelled")
        toast.error(t(msg("Check both IDs and choose a Git project.")))
    } catch {
      if (account === uid())
        toast.error(t(msg("Couldn't change workflow access.")))
    } finally {
      setBusy(false)
    }
  }

  const addProject = async () => {
    const account = uid()
    if (!api?.addProject || !account || busy()) return
    setBusy(true)
    setFailed(null)
    try {
      const result = await api.addProject(account)
      if (uid() !== account) return
      if (result?.ok) {
        setStatus(result.value)
      } else if (result?.code === "limit-reached") {
        toast.error(t(msg("You can add up to 32 project folders.")))
      } else if (result?.code === "account-mismatch") {
        setFailed("account")
      } else if (result?.code !== "cancelled") {
        toast.error(t(msg("Couldn't add that project folder. Try again.")))
      }
    } catch {
      if (uid() === account)
        toast.error(t(msg("Couldn't add that project folder. Try again.")))
    } finally {
      setBusy(false)
    }
  }

  const removeProject = async (projectPath: string) => {
    const account = uid()
    if (!api?.removeProject || !account || busy()) return
    setBusy(true)
    setFailed(null)
    try {
      const result = await api.removeProject(account, projectPath)
      if (uid() !== account) return
      if (result?.ok) {
        setStatus(result.value)
      } else if (result?.code === "account-mismatch") {
        setFailed("account")
      } else {
        toast.error(t(msg("Couldn't remove that project folder. Try again.")))
      }
    } catch {
      if (uid() === account)
        toast.error(t(msg("Couldn't remove that project folder. Try again.")))
    } finally {
      setBusy(false)
    }
  }

  const modeLabel = () =>
    t(msg("What sessions started by Ditto may do without asking"))

  const inventory = () => status()?.inventory ?? null
  const sessions = () => status()?.sessions ?? []

  const projectFolders = (): ExposedProjectFolder[] => {
    const savedPaths = status()?.projectPaths ?? []
    const savedSet = new Set(savedPaths)
    const entries: ExposedProjectFolder[] = []
    const seen = new Set<string>()

    for (const item of inventory()?.projects ?? []) {
      if (seen.has(item.path)) continue
      seen.add(item.path)
      const saved = savedSet.has(item.path)
      entries.push({
        path: item.path,
        name: item.name || folderName(item.path),
        saved,
        workspaceOnly: !saved,
      })
    }

    for (const path of savedPaths) {
      if (seen.has(path)) continue
      seen.add(path)
      entries.push({
        path,
        name: folderName(path),
        saved: true,
        workspaceOnly: false,
      })
    }

    return entries
  }

  const connection = () => {
    const current = status()
    if (!current) return ""
    if (!current.enabled) return t(msg("Off"))
    if (current.inventoryState === "outdated")
      return t(
        msg(
          "This version of Ditto Desktop can't start coding sessions yet. Update Ditto Desktop."
        )
      )
    if (current.inventoryState === "unavailable")
      return t(
        msg(
          "Couldn't read this computer's coding tools. Select Refresh to try again."
        )
      )
    if (!current.inventory)
      return t(msg("Checking what this computer can run…"))
    if (!current.connected)
      return t(
        msg(
          "Connect this computer under Ditto device network so Ditto can reach it."
        )
      )
    return t(msg("On. Ditto can start coding sessions on {{machine}}."), {
      machine: current.machineName,
    })
  }

  const label = () =>
    t(msg("Let mobile and web start remote chat & coding sessions here"))

  const modeSummary = () => {
    switch (status()?.permissionMode) {
      case "bypass":
        return t(msg("Skips all permission checks"))
      case "acceptEdits":
        return t(msg("Edits files without asking"))
      default:
        return t(msg("Asks first"))
    }
  }

  /** The row's one line: anything wrong first, else what sessions may do. */
  const summary = () => {
    const current = status()
    if (!current) return t(msg("Use your own coding subscriptions remotely."))
    if (!current.enabled) return t(msg("Off"))
    if (
      current.inventoryState === "outdated" ||
      current.inventoryState === "unavailable" ||
      !current.inventory ||
      !current.connected
    )
      return connection()
    const running = sessions().filter(
      (session) => session.status === "running"
    ).length
    return [
      t(msg("On")),
      modeSummary(),
      running ? t(msg("{{count}} running"), { count: running }) : "",
    ]
      .filter(Boolean)
      .join(" · ")
  }

  const title = () => t(msg("Start sessions from your phone or the web"))
  const harnesses = () => inventory()?.harnesses ?? []
  const installed = () => harnesses().filter((harness) => harness.installed)
  const missing = () => harnesses().filter((harness) => !harness.installed)

  const problems = () => (
    <>
      <Show when={failed() === "toggle"}>
        <p role="alert" class="text-sm text-muted-foreground">
          <T>Couldn't change this setting. Try again.</T>
        </p>
      </Show>
      <Show when={failed() === "account"}>
        <p role="alert" class="text-sm text-muted-foreground">
          <T>Link this computer to the account you're signed in with first.</T>
        </p>
      </Show>
      <Show when={loadFailed()}>
        <p role="alert" class="text-sm text-muted-foreground">
          <T>
            Couldn't load coding session settings. Select Refresh to try again.
          </T>
        </p>
      </Show>
    </>
  )

  return (
    <Show when={Boolean(api)}>
      <SettingsActionRow
        title={title()}
        description={summary()}
        ariaLabel={title()}
        ariaHaspopup="dialog"
        openTestId="desktop-session-start-open"
        action={
          <Switch
            aria-label={label()}
            checked={status()?.enabled ?? false}
            disabled={busy() || !status() || !uid()}
            class="min-h-11 min-w-11 justify-center"
            onChange={(enabled) => void toggle(enabled)}
          />
        }
        trailing="chevron"
        onActivate={() => setOpen(true)}
      />
      {/* The switch works without the drawer, so its errors show here too. */}
      <Show when={!open()}>{problems()}</Show>
      <SettingsDrawer
        open={open()}
        onOpenChange={setOpen}
        title={title()}
        description={t(
          msg(
            "Use your own Claude, Gemini, Grok, and Codex subscriptions from Ditto on mobile or web. Sessions run on this computer with Ditto's tools. Chat sessions need no project folder."
          )
        )}
      >
        <div class="space-y-6" data-testid="desktop-session-start">
          <div class="flex items-center justify-between gap-3">
            <p
              class="text-sm text-muted-foreground"
              role="status"
              data-testid="desktop-session-start-connection"
            >
              {connection()}
            </p>
            <Button
              variant="outline"
              size="sm"
              class="shrink-0"
              disabled={!uid() || busy()}
              data-testid="desktop-session-start-refresh"
              onClick={() => void refresh()}
            >
              <T>Refresh</T>
            </Button>
          </div>
          {problems()}
          <Show when={status()?.enabled}>
            <SettingsRow
              title={t(msg("Permissions"))}
              description={t(
                msg(
                  "Ditto can't start a session that does more than this. Asking first sends each permission request to Ditto for you to answer."
                )
              )}
              action={
                <select
                  aria-label={modeLabel()}
                  class="min-h-11 rounded-md border border-input bg-background p-2 text-foreground"
                  data-testid="desktop-session-start-permission"
                  value={status()?.permissionMode ?? "default"}
                  disabled={busy()}
                  onChange={(event) => void changeMode(event.currentTarget)}
                >
                  <option value="default">{t(msg("Ask first"))}</option>
                  <option value="acceptEdits">
                    {t(msg("Edit files without asking"))}
                  </option>
                  <option value="bypass">
                    {t(msg("Skip all permission checks"))}
                  </option>
                </select>
              }
            />
            <div class="space-y-2" data-testid="desktop-session-start-projects">
              <div class="flex items-center justify-between gap-2">
                <h4 class="text-sm font-medium">
                  <T>Project folders</T>
                </h4>
                <Show when={api?.addProject}>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!uid() || busy()}
                    data-testid="desktop-session-start-add-project"
                    onClick={() => void addProject()}
                  >
                    <T>Add project folder</T>
                  </Button>
                </Show>
              </div>
              <Show
                when={projectFolders().length > 0}
                fallback={
                  <p class="text-sm text-muted-foreground">
                    <T>
                      None yet. Chat sessions work now; add a project folder
                      here or choose one under Projects and coding tools for
                      coding sessions.
                    </T>
                  </p>
                }
              >
                <ul
                  class="divide-y divide-border/70 rounded-lg border border-border/70"
                  aria-label={t(msg("Approved project folders"))}
                >
                  <For each={projectFolders()} keyed={(folder) => folder.path}>
                    {(folder) => (
                      <li
                        class="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                        data-testid="desktop-session-start-project"
                      >
                        <div class="min-w-0">
                          <div class="flex items-center gap-2">
                            <p class="truncate font-medium">{folder().name}</p>
                            <Show when={folder().workspaceOnly}>
                              <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                                <T>Active workspace</T>
                              </span>
                            </Show>
                          </div>
                          <p
                            class="truncate text-xs text-muted-foreground"
                            title={folder().path}
                          >
                            {folder().path}
                          </p>
                        </div>
                        <Show when={folder().saved && api?.removeProject}>
                          <Button
                            ref={removesListItem}
                            variant="ghost"
                            size="sm"
                            class="shrink-0"
                            disabled={busy()}
                            aria-label={t(msg("Remove {{name}}"), {
                              name: folder().name,
                            })}
                            onClick={() => void removeProject(folder().path)}
                          >
                            <T>Remove</T>
                          </Button>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </div>
          </Show>

          <Show when={harnesses().length > 0}>
            <div
              class="space-y-2"
              data-testid="desktop-session-start-harnesses"
            >
              <h4 class="text-sm font-medium">
                <T>Coding tools</T>
              </h4>
              <Show when={installed().length > 0}>
                <ul
                  class="divide-y divide-border/70 rounded-lg border border-border/70"
                  aria-label={t(msg("Coding tools on this computer"))}
                >
                  <For each={installed()} keyed={(harness) => harness.id}>
                    {(harness) => (
                      <li class="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                        <div class="min-w-0">
                          <p class="truncate">{harness().name}</p>
                          <Show when={harnessRoutes(harness(), t)}>
                            <p class="text-xs text-muted-foreground">
                              {harnessRoutes(harness(), t)}
                            </p>
                          </Show>
                        </div>
                        <span class="shrink-0 text-xs text-muted-foreground">
                          {harnessState(
                            harness(),
                            t,
                            Boolean(status()?.inventory?.cliproxy?.available)
                          )}
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={missing().length > 0}>
                <p class="text-xs text-muted-foreground">
                  {t(msg("Not installed: {{names}}"), {
                    names: missing()
                      .map((harness) => harness.name)
                      .join(", "),
                  })}
                </p>
              </Show>
            </div>
          </Show>

          <Show when={sessions().length > 0}>
            <div class="space-y-2">
              <h4 class="text-sm font-medium">
                <T>Started on this computer</T>
              </h4>
              <ul
                class="space-y-2"
                aria-label={t(msg("Coding sessions started on this computer"))}
                data-testid="desktop-session-start-sessions"
              >
                <For each={sessions()} keyed={(session) => session.requestId}>
                  {(session) => {
                    const name = () =>
                      session().harnessName ?? session().harness
                    const projectLabel = () =>
                      session().sessionMode === "chat" ||
                      session().project === CHAT_SESSION_PROJECT
                        ? t(msg("Ditto Chat"))
                        : session().project
                    const meta = () =>
                      [
                        projectLabel(),
                        routeLabel(session().inference, t),
                        session().model ?? "",
                        relativeTime(session().startedAt, now(), t),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    return (
                      <li
                        class="space-y-1 rounded-lg border border-border/70 p-3"
                        data-testid="desktop-session-start-session"
                      >
                        <div class="flex flex-wrap items-center gap-2 text-sm">
                          <span class="font-medium">{name()}</span>
                          <span class="text-xs text-muted-foreground">
                            {sessionState(session(), t)}
                          </span>
                          <Show when={session().stoppable}>
                            <Button
                              variant="ghost"
                              size="sm"
                              class="ml-auto"
                              disabled={stopping() === session().requestId}
                              aria-label={t(msg("Stop {{harness}} session"), {
                                harness: name(),
                              })}
                              onClick={() => void stop(session())}
                            >
                              <T>Stop</T>
                            </Button>
                          </Show>
                        </div>
                        <Show when={session().title}>
                          <p class="truncate text-sm">{session().title}</p>
                        </Show>
                        <p class="text-xs text-muted-foreground">{meta()}</p>
                      </li>
                    )
                  }}
                </For>
              </ul>
            </div>
          </Show>

          <Show when={status()?.enabled}>
            <Show when={api?.setFleetGrant}>
              <details class="space-y-2 text-sm">
                <summary class="cursor-pointer font-medium">
                  <T>Organization workflow access</T>
                </summary>
                <p class="text-muted-foreground">
                  <T>
                    Allow one workflow to start Codex in a separate worktree
                    using your local CLIProxy subscription. Sessions ask before
                    acting. Ditto checks available CPU, memory and quota. Only
                    allow workflows whose editors you trust.
                  </T>
                </p>
                <Show
                  when={status()?.fleetGrant}
                  fallback={
                    <div class="grid gap-2">
                      <label>
                        <T>Organization ID</T>
                        <input
                          class="w-full rounded-md border border-input bg-background p-2"
                          value={org()}
                          onInput={(e) => setOrg(e.currentTarget.value.trim())}
                        />
                      </label>
                      <label>
                        <T>Workflow ID</T>
                        <input
                          class="w-full rounded-md border border-input bg-background p-2"
                          value={workflow()}
                          onInput={(e) =>
                            setWorkflow(e.currentTarget.value.trim())
                          }
                        />
                      </label>
                      <label>
                        <T>Git project</T>
                        <select
                          class="w-full rounded-md border border-input bg-background p-2"
                          value={project()}
                          onChange={(e) => setProject(e.currentTarget.value)}
                        >
                          <option value="">{t(msg("Choose a folder"))}</option>
                          <For
                            each={
                              inventory()?.projects.filter((p) => p.git) ?? []
                            }
                            keyed={(p) => p.path}
                          >
                            {(p) => (
                              <option value={p().path}>{p().name}</option>
                            )}
                          </For>
                        </select>
                      </label>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy() || !org() || !workflow() || !project()}
                        onClick={() =>
                          void changeFleet({
                            orgId: org(),
                            workflowId: workflow(),
                            projectPath: project(),
                          })
                        }
                      >
                        <T>Review access</T>
                      </Button>
                    </div>
                  }
                >
                  {(grant) => (
                    <div class="space-y-2">
                      <p class="break-all">
                        <T>Organization</T> {grant().orgId}
                        <br />
                        <T>Workflow</T> {grant().workflowId}
                        <br />
                        {grant().projectPath}
                      </p>
                      <p role="status">
                        {inventory()?.fleet?.workflowId ===
                          grant().workflowId &&
                        inventory()?.fleet?.orgId === grant().orgId
                          ? t(
                              msg(
                                "Sharing capacity. Remaining quota is {{percent}}%."
                              ),
                              {
                                percent:
                                  inventory()?.fleet?.quotaRemainingPercent ??
                                  0,
                              }
                            )
                          : t(
                              msg(
                                "Waiting for Codex, a recent CLIProxy quota reading and spare capacity. Check your local fleet-cliproxy.json settings."
                              )
                            )}
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy()}
                        onClick={() => void changeFleet(null)}
                      >
                        <T>Revoke workflow access</T>
                      </Button>
                      <p class="text-muted-foreground">
                        <T>
                          Revoke to prevent new sessions. Stop any running
                          sessions above.
                        </T>
                      </p>
                    </div>
                  )}
                </Show>
              </details>
            </Show>
          </Show>

          <details class="space-y-2 text-sm">
            <summary class="cursor-pointer font-medium">
              <T>Connection details</T>
            </summary>
            <Show when={status()}>
              {(current) => (
                <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <dt class="text-muted-foreground">
                    <T>This computer</T>
                  </dt>
                  <dd
                    class="min-w-0 truncate"
                    data-testid="desktop-session-start-machine"
                  >
                    {current().machineName}
                  </dd>
                  <Show when={inventory()}>
                    {(machine) => (
                      <>
                        <dt class="text-muted-foreground">
                          <T>Default route</T>
                        </dt>
                        <dd
                          class="min-w-0"
                          data-testid="desktop-session-start-route"
                        >
                          {defaultRouteCopy(machine(), t)}
                        </dd>
                        <dt class="text-muted-foreground">
                          <T>Ditto endpoint</T>
                        </dt>
                        <dd
                          class="min-w-0 truncate"
                          data-testid="desktop-session-start-endpoint"
                        >
                          {machine().router.endpoint ??
                            t(msg("No Ditto endpoint selected"))}
                        </dd>
                        <dt class="text-muted-foreground">
                          <T>CLIProxy</T>
                        </dt>
                        <dd
                          class="min-w-0"
                          data-testid="desktop-session-start-cliproxy"
                        >
                          {cliproxyCopy(machine().cliproxy, t)}
                        </dd>
                      </>
                    )}
                  </Show>
                </dl>
              )}
            </Show>
          </details>
        </div>
      </SettingsDrawer>
    </Show>
  )
}
