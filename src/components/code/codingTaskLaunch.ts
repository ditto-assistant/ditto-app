import type {
  HostSessionStartRequest,
  HostSessionStartResult,
  SessionHost,
} from "@/api/sessionControl"
import { formatGeneratedBranchName } from "@/lib/t3code/git"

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
    }
  | { kind: "cloud" }

export type CodingTaskLaunchResult =
  | {
      target: CodingTaskTarget
      status: "started"
      threadId?: string
      jobId?: string
    }
  | { target: CodingTaskTarget; status: "failed"; error: unknown }

export interface CodingTaskLaunchDeps {
  startHost: (
    hostId: string,
    request: HostSessionStartRequest
  ) => Promise<HostSessionStartResult>
  /** Resolves the cloud job id, or throws/returns a reason it did not start. */
  startCloud: (
    prompt: string
  ) => Promise<{ jobId: string } | { reason: string }>
  newRequestId: () => string
}

/** Machines a task can start on now, most capable first. */
export function launchableMachines(
  hosts: readonly SessionHost[] | undefined
): SessionHost[] {
  return [...(hosts ?? [])]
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
 * Machines the person owns that cannot take a task yet, with why, so the
 * launcher can say what to turn on instead of hiding them.
 */
export function blockedMachines(
  hosts: readonly SessionHost[] | undefined
): { host: SessionHost; reason: "offline" | "not_enabled" | "no_harness" }[] {
  const ready = new Set(launchableMachines(hosts).map((h) => h.id))
  return (hosts ?? [])
    .filter((host) => host.revoked !== true && !ready.has(host.id))
    .map((host) => ({
      host,
      reason: !host.online
        ? ("offline" as const)
        : host.sessionStart !== true
          ? ("not_enabled" as const)
          : ("no_harness" as const),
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
 * Every launch runs against a Ditto endpoint (tools and remote control, and
 * Router billing on the router route). A machine with no default one needs
 * the launcher to name it.
 */
export function machineNeedsEndpoint(host: SessionHost): boolean {
  return !host.inventory?.router?.endpoint?.trim()
}

/** The project and harness a machine starts with until the person picks. */
export function machineDefaults(host: SessionHost): {
  project: string
  harness: string
} {
  return {
    project: host.inventory?.projects[0] ?? "",
    harness: startableHarnesses(host)[0] ?? "",
  }
}

const BRANCH_WORDS = 6

/**
 * A worktree branch for the task, named the way T3 Code names generated
 * branches (`sanitizeBranchFragment` under a static prefix): `ditto/<words>`.
 */
export function worktreeBranchFor(prompt: string): string {
  const words = prompt.trim().split(/\s+/).slice(0, BRANCH_WORDS).join(" ")
  return formatGeneratedBranchName(words, {
    mode: "static",
    prefix: "ditto",
    instructions: "",
  })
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
  const branch = options.worktree ? worktreeBranchFor(text) : undefined
  return Promise.all(
    targets.map(async (target): Promise<CodingTaskLaunchResult> => {
      try {
        if (target.kind === "cloud") {
          const res = await deps.startCloud(text)
          if ("reason" in res) {
            return { target, status: "failed", error: new Error(res.reason) }
          }
          return { target, status: "started", jobId: res.jobId }
        }
        const res = await deps.startHost(target.hostId, {
          harness: target.harness,
          project: target.project,
          prompt: text,
          title,
          requestId: deps.newRequestId(),
          ...(branch ? { worktree: branch } : {}),
          ...(target.endpoint ? { endpoint: target.endpoint } : {}),
        })
        return { target, status: "started", threadId: res.threadId }
      } catch (error) {
        return { target, status: "failed", error }
      }
    })
  )
}
