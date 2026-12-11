import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { StatusBadge } from "@/components/agent-tasks/StatusBadge"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import type { AgentJobStatus } from "@/api/agentJobs"
import type {
  DesktopCodingJob,
  DesktopCodingJobHarness,
  DesktopCodingJobRoute,
  DesktopCodingJobsCapabilities,
  DesktopCodingJobsEvent,
  DesktopCodingJobsStatus,
  DesktopCodingJobStatus,
} from "@/types/desktop"

const JOB_LIMIT = 20
const EXCERPT_LINES = 3
const EXCERPT_CHARS = 280

const BADGE_STATUS: Record<DesktopCodingJobStatus, AgentJobStatus> = {
  queued: "pending",
  running: "running",
  succeeded: "completed",
  failed: "failed",
  cancelled: "cancelled",
}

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

function routeLabel(route: DesktopCodingJobRoute | null, t: Translate) {
  if (route === "cliproxy") return t(msg("CLIProxy"))
  if (route === "subscription") return t(msg("Own sign-in"))
  return ""
}

/** The last few lines of output, for a glance. */
function excerpt(output: string): string {
  const lines = output
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
  const text = lines.slice(-EXCERPT_LINES).join("\n")
  return text.length > EXCERPT_CHARS
    ? `…${text.slice(-(EXCERPT_CHARS - 1))}`
    : text
}

/** `git diff --stat` ends with its summary line. */
function diffSummary(job: DesktopCodingJob, t: Translate): string {
  const result = job.result
  if (!result) return ""
  const summary = result.stat
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1)
  if (summary) return summary
  if (result.files.length > 0)
    return t(msg("{{count}} files changed"), { count: result.files.length })
  return result.commit ? "" : t(msg("No changes"))
}

function failureCopy(job: DesktopCodingJob, t: Translate): string {
  switch (job.errorCode) {
    case "no_workspace":
      return t(msg("Choose a project folder, then run the job again."))
    case "workspace_not_allowed":
      return t(msg("The project folder changed before this job ran."))
    case "not_ported":
    case "unknown_harness":
      return t(msg("This tool can't run Ditto jobs on this computer yet."))
    case "cliproxy_unavailable":
    case "cliproxy_unsupported":
      return t(msg("CLIProxy wasn't available for this job."))
    case "closing":
    case "interrupted":
      return t(msg("Ditto Desktop closed before this job finished."))
    case "timeout":
      return t(msg("This job ran out of time."))
    case "ditto_routed":
      return t(
        msg(
          "Codex is set up to use Ditto Router. Run heyditto codex-app --unset, or use CLIProxy."
        )
      )
    default:
      return t(msg("This job didn't finish."))
  }
}

function cliproxyCopy(
  cliproxy: DesktopCodingJobsCapabilities["cliproxy"],
  t: Translate
): string {
  switch (cliproxy.state) {
    case "ready":
      return t(msg("Using CLIProxy ({{count}} models)"), {
        count: cliproxy.modelCount,
      })
    case "unreachable":
      return t(msg("CLIProxy isn't running, so jobs use each tool's sign-in."))
    case "no_key":
      return t(
        msg("CLIProxy needs an API key, so jobs use each tool's sign-in.")
      )
    case "unauthorized":
      return t(
        msg("CLIProxy refused its API key, so jobs use each tool's sign-in.")
      )
    case "empty":
      return t(msg("CLIProxy has no models, so jobs use each tool's sign-in."))
    case "invalid":
    case "misconfigured":
      return t(
        msg("CLIProxy isn't set up correctly, so jobs use each tool's sign-in.")
      )
    default:
      return cliproxy.detail
  }
}

function harnessState(harness: DesktopCodingJobHarness, t: Translate): string {
  if (!harness.installed) return t(msg("Not installed"))
  if (!harness.ready) return t(msg("Installed · not available for jobs yet"))
  const route = routeLabel(harness.route, t)
  return route
    ? t(msg("Ready for jobs · {{route}}"), { route })
    : t(msg("Ready for jobs"))
}

/**
 * Desktop-only Settings section for "Run Ditto coding jobs on this
 * computer": the account's opt-in, the relay connection, what jobs would
 * run with (project, CLIProxy, harnesses) and recent jobs with Cancel.
 */
export default function DesktopCodingJobs() {
  const t = useT()
  const api = window.dittoDesktop?.codingJobs
  const { user } = useAuth()
  const uid = () => user()?.uid
  const [status, setStatus] = createSignal<DesktopCodingJobsStatus>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const [loadFailed, setLoadFailed] = createSignal(false)
  const [cancelling, setCancelling] = createSignal<string | null>(null)
  // Set once mounted and every 30 s, so relative times stay current.
  const [now, setNow] = createSignal(0)

  const refresh = async (account: string) => {
    if (!api) return
    try {
      const result = await api.status(account)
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
    setFailed(false)
    setLoadFailed(false)
    if (account) void refresh(account)
  })

  const updateJobs = (
    update: (jobs: DesktopCodingJob[]) => DesktopCodingJob[]
  ) => {
    const current = status()
    if (current) setStatus({ ...current, jobs: update(current.jobs) })
  }

  const applyEvent = (event: DesktopCodingJobsEvent) => {
    if (event.type === "job") {
      updateJobs((jobs) =>
        [event.job, ...jobs.filter((job) => job.id !== event.job.id)]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, JOB_LIMIT)
      )
    } else if (event.type === "output") {
      updateJobs((jobs) =>
        jobs.map((job) =>
          job.id === event.id
            ? {
                ...job,
                output: event.output,
                outputTruncated: event.outputTruncated,
              }
            : job
        )
      )
    } else if (event.type === "relay") {
      const current = status()
      if (current) setStatus({ ...current, connected: event.connected })
    } else if (event.type === "settings") {
      const account = uid()
      if (account) void refresh(account)
    }
  }

  onSettled(() => {
    if (!api) return
    const off = api.onEvent(applyEvent)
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
    setFailed(false)
    try {
      const result = await api.setEnabled(account, enabled)
      if (uid() !== account) return
      if (result?.ok) {
        const current = status()
        if (current) setStatus({ ...current, ...result.value })
      } else {
        setFailed(true)
      }
    } catch {
      if (uid() === account) setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const cancel = async (job: DesktopCodingJob) => {
    if (!api || cancelling()) return
    setCancelling(job.id)
    try {
      const result = await api.cancel(job.id)
      if (!result?.ok || !result.value.cancelled)
        toast.error(t(msg("Couldn't cancel this job. It may have finished.")))
    } catch {
      toast.error(t(msg("Couldn't cancel this job. It may have finished.")))
    } finally {
      setCancelling(null)
    }
  }

  const capabilities = () => status()?.capabilities ?? null
  const harnesses = () => capabilities()?.harnesses ?? []
  const jobs = () => status()?.jobs ?? []
  const project = () => capabilities()?.workspaces[0]?.name ?? null
  const harnessName = (id: string) =>
    harnesses().find((harness) => harness.id === id)?.name ?? id

  const connection = createMemo(() => {
    const current = status()
    if (!current) return ""
    if (!current.enabled) return t(msg("Off"))
    return current.connected
      ? t(msg("Connected. Ditto's workflows can send jobs here."))
      : t(msg("Connecting to Ditto…"))
  })

  const label = () => t(msg("Run Ditto coding jobs on this computer"))

  return (
    <Show when={Boolean(api)}>
      <SettingsGroup
        title={t(msg("Ditto coding jobs"))}
        action={
          <Button
            variant="ghost"
            size="sm"
            disabled={!uid()}
            data-testid="desktop-coding-jobs-refresh"
            onClick={() => {
              const account = uid()
              if (account) void refresh(account)
            }}
          >
            <T>Refresh</T>
          </Button>
        }
      >
        <div class="space-y-3" data-testid="desktop-coding-jobs">
          <SettingsRow
            title={label()}
            description={t(
              msg(
                "Ditto's workflows can run coding tasks on this computer using your own Claude Code, Codex, Cursor, Grok, OpenCode or Pi sign-ins, with no Ditto credits used. Jobs run in the project folder you chose, on a separate git branch."
              )
            )}
            action={
              <Switch
                aria-label={label()}
                checked={status()?.enabled ?? false}
                disabled={busy() || !status() || !uid()}
                class="min-h-11 min-w-11 justify-center"
                onChange={(enabled) => void toggle(enabled)}
              />
            }
          />
          <p
            class="text-sm text-muted-foreground"
            role="status"
            data-testid="desktop-coding-jobs-connection"
          >
            {connection()}
          </p>
          <Show when={failed()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>Couldn't change this setting. Try again.</T>
            </p>
          </Show>
          <Show when={loadFailed()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>Couldn't load coding jobs. Select Refresh to try again.</T>
            </p>
          </Show>

          <Show when={status()}>
            <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              <dt class="text-muted-foreground">
                <T>Project folder</T>
              </dt>
              <dd
                class="min-w-0 truncate"
                data-testid="desktop-coding-jobs-project"
              >
                {project() ??
                  t(
                    msg(
                      "None yet. Choose one under Local project & coding engine."
                    )
                  )}
              </dd>
              <Show when={capabilities()}>
                {(current) => (
                  <>
                    <dt class="text-muted-foreground">
                      <T>Inference</T>
                    </dt>
                    <dd
                      class="min-w-0"
                      data-testid="desktop-coding-jobs-cliproxy"
                    >
                      {cliproxyCopy(current().cliproxy, t)}
                    </dd>
                  </>
                )}
              </Show>
            </dl>

            <Show when={harnesses().length > 0}>
              <ul
                class="divide-y divide-border/70 rounded-lg border border-border/70"
                aria-label={t(msg("Coding tools on this computer"))}
                data-testid="desktop-coding-jobs-harnesses"
              >
                <For each={harnesses()} keyed={(harness) => harness.id}>
                  {(harness) => (
                    <li class="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span class="min-w-0 truncate">{harness().name}</span>
                      <span class="shrink-0 text-xs text-muted-foreground">
                        {harnessState(harness(), t)}
                      </span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>

            <Show when={jobs().length > 0}>
              <div class="space-y-2">
                <h4 class="text-sm font-medium">
                  <T>Recent jobs</T>
                </h4>
                <ul
                  class="space-y-2"
                  aria-label={t(msg("Recent coding jobs"))}
                  data-testid="desktop-coding-jobs-list"
                >
                  <For each={jobs()} keyed={(job) => job.id}>
                    {(job) => {
                      const active = () =>
                        job().status === "queued" || job().status === "running"
                      const meta = () =>
                        [
                          routeLabel(job().inference.route, t),
                          relativeTime(job().createdAt, now(), t),
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      const output = () => excerpt(job().output)
                      const summary = () => diffSummary(job(), t)
                      return (
                        <li
                          class="space-y-1.5 rounded-lg border border-border/70 p-3"
                          data-testid="desktop-coding-job"
                        >
                          <div class="flex flex-wrap items-center gap-2 text-sm">
                            <span class="font-medium">
                              {harnessName(job().harness)}
                            </span>
                            <StatusBadge status={BADGE_STATUS[job().status]} />
                            <span class="text-xs text-muted-foreground">
                              {meta()}
                            </span>
                            <Show when={active()}>
                              <Button
                                variant="ghost"
                                size="sm"
                                class="ml-auto"
                                disabled={cancelling() === job().id}
                                aria-label={t(msg("Cancel {{harness}} job"), {
                                  harness: harnessName(job().harness),
                                })}
                                onClick={() => void cancel(job())}
                              >
                                <T>Cancel</T>
                              </Button>
                            </Show>
                          </div>
                          <Show when={job().title}>
                            <p class="truncate text-sm">{job().title}</p>
                          </Show>
                          <Show when={output()}>
                            <pre class="max-h-20 overflow-hidden whitespace-pre-wrap break-words rounded-md bg-muted/40 px-2 py-1.5 font-mono text-xs text-muted-foreground">
                              {output()}
                            </pre>
                          </Show>
                          <Show when={job().branch}>
                            <p class="text-xs text-muted-foreground">
                              <span class="font-mono">{job().branch}</span>
                              <Show when={summary()}>
                                {" · "}
                                {summary()}
                              </Show>
                            </p>
                          </Show>
                          <Show when={job().status === "failed"}>
                            <p class="text-xs text-muted-foreground">
                              {failureCopy(job(), t)}
                            </p>
                          </Show>
                        </li>
                      )
                    }}
                  </For>
                </ul>
              </div>
            </Show>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
