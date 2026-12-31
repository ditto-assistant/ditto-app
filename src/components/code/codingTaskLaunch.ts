import {
  CHAT_SESSION_PROJECT,
  type HostSessionStartRequest,
  type HostSessionStartResult,
  type SessionHost,
  type SessionMode,
} from "@/api/sessionControl"
import { formatGeneratedBranchName } from "@/lib/t3code/git"
import { getErrorStatus } from "@/types/errors"

export const HARNESS_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  gemini: "Gemini",
  grok: "Grok",
  codex: "Codex",
  cursor: "Cursor",
  opencode: "OpenCode",
  pi: "Pi",
  antigravity: "Antigravity",
  t3code: "T3 Code",
}

/** The T3 Code app running on the machine: it brings its own agents, models and tools. */
export const T3_CODE_HARNESS = "t3code"

export function harnessDisplayName(id: string): string {
  return HARNESS_NAMES[id] ?? id
}

/** Preferred ordering for Bring Your Own Subscription CLIs. */
export const BYOS_HARNESS_ORDER = [
  "claude-code",
  "gemini",
  "grok",
  "codex",
] as const

/**
 * Spawning one prompt onto several places at once: the person's own machines
 * (Ditto Desktop or `heyditto host`, started through
 * `POST /api/v5/hosts/{id}/sessions`) and Ditto Cloud (the Code composer's
 * own start path). Pure so the fan-out and defaults are testable without the
 * component.
 */

/** Where a launch goes. A machine names its project and coding harness. */
export type CodingTaskTarget =
  | {
      kind: "machine"
      hostId: string
      name: string
      project: string
      harness: string
      /** Set when the machine has no default Ditto endpoint. */
      endpoint?: string
      /** router | cliproxy | native; omitted uses the machine's default. */
      inference?: string
    }
  | { kind: "cloud" }

export type CodingTaskLaunchResult =
  | {
      target: CodingTaskTarget
      status: "started"
      threadId?: string
      jobId?: string
      requestId?: string
    }
  | {
      target: CodingTaskTarget
      status: "failed"
      error: unknown
      requestId?: string
    }

export interface CodingTaskLaunchDeps {
  startHost: (
    hostId: string,
    request: HostSessionStartRequest
  ) => Promise<HostSessionStartResult>
  /** Resolves the cloud job id, or throws/returns a reason it did not start. */
  startCloud: (
    prompt: string
  ) => Promise<{ jobId: string } | { reason: string }>
  /**
   * The start's idempotency key. The caller keeps one per target and prompt
   * until that start is known to have succeeded or been refused, so a retry
   * after a lost response returns the session already started instead of a
   * second one (see `startOutcomeIsDefinite`).
   */
  requestIdFor: (target: CodingTaskTarget & { kind: "machine" }) => string
}

/**
 * Whether a failed start certainly did not leave a session running, so a
 * retry may use a new key. Only a refusal (4xx other than a timeout) is
 * decided before the start is admitted. Everything else, including
 * `launch_failed` (the host also reports it after its CLI may already have
 * started, or when it got no parseable result), network errors, 5xx and
 * timeouts, may have started it: the key is kept, and a retry of the same
 * start returns that outcome instead of starting a second session.
 */
export function startOutcomeIsDefinite(error: unknown): boolean {
  const status = getErrorStatus(error)
  return status !== undefined && status >= 400 && status < 500 && status !== 408
}

/**
 * Idempotency keys of starts not yet known to have succeeded or been
 * refused, by `startFingerprint`. Module scope, so leaving Code and coming
 * back to retry the same start still sends the same key.
 */
export const pendingStartKeys = new Map<string, string>()

/** Stable identity of one target's start, for keeping its key on retry. */
export function startFingerprint(
  target: CodingTaskTarget & { kind: "machine" },
  prompt: string,
  worktree: boolean
): string {
  return JSON.stringify([
    target.hostId,
    target.harness,
    target.project,
    target.endpoint ?? "",
    target.inference ?? "",
    worktree,
    prompt.trim(),
  ])
}

/** Machines a task can start on now, most capable first. */
export function launchableMachines(
  hosts: readonly SessionHost[] | undefined
): SessionHost[] {
  return [...(Array.isArray(hosts) ? hosts : [])]
    .filter(
      (host) =>
        host.online &&
        host.sessionStart === true &&
        host.revoked !== true &&
        startableHarnesses(host).length > 0 &&
        (host.inventory?.projects.length ?? 0) > 0
    )
    .sort((a, b) => hostLabel(a).localeCompare(hostLabel(b)))
}

/**
 * Machines that can start a BYOS Ditto Chat session right now. Unlike coding
 * tasks, chat sessions work even when the machine has 0 code projects
 * configured (`project: "__ditto_chat__"`).
 */
export function chatLaunchableMachines(
  hosts: readonly SessionHost[] | undefined
): SessionHost[] {
  return [...(Array.isArray(hosts) ? hosts : [])]
    .filter(
      (host) =>
        host.online &&
        host.sessionStart === true &&
        host.revoked !== true &&
        startableHarnesses(host).some(
          (id) =>
            harnessSupportsChat(id) ||
            (host.inventory?.projects.length ?? 0) > 0
        )
    )
    .sort((a, b) => hostLabel(a).localeCompare(hostLabel(b)))
}

/**
 * Machines the person owns that cannot take a task yet, with why, so the
 * launcher can say what to turn on instead of hiding them.
 */
export function blockedMachines(hosts: readonly SessionHost[] | undefined): {
  host: SessionHost
  reason: "offline" | "not_enabled" | "no_harness" | "no_project"
}[] {
  const ready = new Set(launchableMachines(hosts).map((h) => h.id))
  return (hosts ?? [])
    .filter((host) => host.revoked !== true && !ready.has(host.id))
    .map((host) => ({
      host,
      reason: !host.online
        ? ("offline" as const)
        : host.sessionStart !== true
          ? ("not_enabled" as const)
          : startableHarnesses(host).length === 0
            ? ("no_harness" as const)
            : ("no_project" as const),
    }))
}

export function hostLabel(host: SessionHost): string {
  return host.displayName?.trim() || host.name
}

export function startableHarnesses(host: SessionHost): string[] {
  return (host.inventory?.harnesses ?? [])
    .filter((h) => h.startable)
    .map((h) => h.id)
}

/**
 * Startable harnesses ordered for Bring Your Own Subscription launches:
 * Claude Code, Gemini, Grok, Codex first, then any other startable harness.
 */
export function orderedByosHarnesses(host: SessionHost): string[] {
  const hasProject = (host.inventory?.projects.length ?? 0) > 0
  const startable = startableHarnesses(host).filter(
    (id) => harnessSupportsChat(id) || hasProject
  )
  const rank = (id: string) => {
    const idx = BYOS_HARNESS_ORDER.indexOf(
      id as (typeof BYOS_HARNESS_ORDER)[number]
    )
    return idx === -1 ? BYOS_HARNESS_ORDER.length : idx
  }
  return [...startable].sort((a, b) => rank(a) - rank(b))
}

export function harnessSignedIn(
  host: SessionHost,
  harness: string
): boolean | null | undefined {
  return host.inventory?.harnesses.find((h) => h.id === harness)?.signedIn
}

/**
 * Default route for BYOS Desktop Subscription launches: prefer `cliproxy` when
 * local CLIProxy is running and supported by the harness, then `native` (the
 * user's own subscription CLI) when the CLI is signed in natively and supports
 * `native`, falling back to the machine default, `router`, or first route.
 */
export function byosDefaultRoute(host: SessionHost, harness: string): string {
  const routes = harnessRoutes(host, harness)
  const cliProxyAvailable = host.inventory?.cliproxy?.available === true
  if (
    (cliProxyAvailable || host.inventory?.defaultInference === "cliproxy") &&
    routes.includes("cliproxy")
  ) {
    return "cliproxy"
  }
  const signedIn = harnessSignedIn(host, harness)
  if (signedIn === true && routes.includes("native")) return "native"
  const machineDefault = host.inventory?.defaultInference ?? ""
  if (machineDefault && routes.includes(machineDefault)) return machineDefault
  if (routes.includes("router")) return "router"
  return routes[0] ?? ""
}

export function byosMachineDefaults(host: SessionHost): {
  harness: string
  inference: string
  sessionMode: SessionMode
  project: string
} {
  const ordered = orderedByosHarnesses(host)
  const cliProxyAvailable = host.inventory?.cliproxy?.available === true
  const harness =
    (cliProxyAvailable
      ? ordered.find((id) => harnessRoutes(host, id).includes("cliproxy"))
      : undefined) ??
    ordered.find(
      (id) =>
        harnessSignedIn(host, id) === true &&
        harnessRoutes(host, id).includes("native")
    ) ??
    ordered[0] ??
    ""
  return {
    harness,
    inference: harness ? byosDefaultRoute(host, harness) : "",
    sessionMode: harnessSupportsChat(harness) ? "chat" : "coding",
    project: host.inventory?.projects[0] ?? CHAT_SESSION_PROJECT,
  }
}

/**
 * Every launch runs against a Ditto endpoint (tools and remote control, and
 * Router billing on the router route). A machine with no default one needs
 * the launcher to name it.
 */
export function machineNeedsEndpoint(host: SessionHost): boolean {
  return !host.inventory?.router?.endpoint?.trim()
}

/** Like `machineNeedsEndpoint`, for one harness: T3 Code never uses a Ditto endpoint. */
export function launchNeedsEndpoint(
  host: SessionHost,
  harness: string
): boolean {
  return harness !== T3_CODE_HARNESS && machineNeedsEndpoint(host)
}

/** T3 Code sessions always run in a project, so they have no chat mode. */
export function harnessSupportsChat(harness: string): boolean {
  return harness !== T3_CODE_HARNESS
}

/** The inference routes a harness on this machine can run on. */
export function harnessRoutes(host: SessionHost, harness: string): string[] {
  return (
    host.inventory?.harnesses.find((h) => h.id === harness)?.inference ?? []
  )
}

/**
 * The route a launch uses until the person picks: Ditto Router when the
 * harness supports it (the only route whose transcript the app can show,
 * billed in Ditto credits), else the machine's default, else the first.
 */
export function defaultRoute(host: SessionHost, harness: string): string {
  const routes = harnessRoutes(host, harness)
  if (routes.includes("router")) return "router"
  const machineDefault = host.inventory?.defaultInference ?? ""
  if (machineDefault && routes.includes(machineDefault)) return machineDefault
  return routes[0] ?? ""
}

/**
 * Keep a cached inference route while the host still offers it for this
 * harness, or while a start with this route still has a pending idempotency
 * key (so retrying reuses the original key instead of starting a duplicate).
 * Otherwise fall back to the harness's default (or "" when none).
 */
export function reconcileInferenceRoute(
  host: SessionHost,
  harness: string,
  current: string,
  hasPendingKey = false
): string {
  if (!current) return ""
  if (hasPendingKey) return current
  const routes = harnessRoutes(host, harness)
  if (routes.includes(current)) return current
  const fallback = defaultRoute(host, harness)
  return routes.includes(fallback) ? fallback : ""
}

/** The project and harness a machine starts with until the person picks. */
export function machineDefaults(host: SessionHost): {
  project: string
  harness: string
  inference: string
} {
  const harness = startableHarnesses(host)[0] ?? ""
  return {
    project: host.inventory?.projects[0] ?? "",
    harness,
    inference: harness ? defaultRoute(host, harness) : "",
  }
}

const BRANCH_WORDS = 6

/**
 * A worktree branch for the task, named the way T3 Code names generated
 * branches (`sanitizeBranchFragment` under a static prefix), plus a token from
 * the start's key: `ditto/<words>-<token>`. The token keeps two launches of the
 * same prompt from colliding on one branch, and is stable across retries of
 * one start (the backend requires a retried start to match the first).
 */
export function worktreeBranchFor(prompt: string, requestId: string): string {
  const words = prompt.trim().split(/\s+/).slice(0, BRANCH_WORDS).join(" ")
  const token = requestId
    .replace(/[^0-9a-f]/gi, "")
    .slice(0, 6)
    .toLowerCase()
  const base = formatGeneratedBranchName(words, {
    mode: "static",
    prefix: "ditto",
    instructions: "",
  })
  return token ? `${base}-${token}` : base
}

/** A short title for the session list: the prompt's first line, bounded. */
export function taskTitleFor(prompt: string): string {
  const line = prompt.trim().split("\n")[0] ?? ""
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line
}

/**
 * Start the prompt on every target at once. One target failing never stops
 * another; each result says what happened there.
 */
export async function launchCodingTasks(
  targets: readonly CodingTaskTarget[],
  prompt: string,
  options: { worktree: boolean },
  deps: CodingTaskLaunchDeps
): Promise<CodingTaskLaunchResult[]> {
  const text = prompt.trim()
  const title = taskTitleFor(text)
  return Promise.all(
    targets.map(async (target): Promise<CodingTaskLaunchResult> => {
      let requestId: string | undefined
      try {
        if (target.kind === "cloud") {
          const res = await deps.startCloud(text)
          if ("reason" in res) {
            return { target, status: "failed", error: new Error(res.reason) }
          }
          return { target, status: "started", jobId: res.jobId }
        }
        requestId = deps.requestIdFor(target)
        const res = await deps.startHost(target.hostId, {
          harness: target.harness,
          project: target.project,
          prompt: text,
          title,
          requestId,
          ...(options.worktree
            ? { worktree: worktreeBranchFor(text, requestId) }
            : {}),
          ...(target.endpoint ? { endpoint: target.endpoint } : {}),
          ...(target.inference ? { inference: target.inference } : {}),
        })
        return { target, status: "started", threadId: res.threadId, requestId }
      } catch (error) {
        return { target, status: "failed", error, requestId }
      }
    })
  )
}
