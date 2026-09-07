import type { ModelPolicy } from "@/api/modelPolicy"

/** Outcome of one fan-out run: which agents saved and which failed. */
export interface PolicyFanOutResult {
  policy: ModelPolicy
  ok: string[]
  failed: string[]
}

export interface PolicyFanOutOptions {
  /** PUT one agent's policy (rejects on failure). */
  save: (agentId: string, policy: ModelPolicy) => Promise<unknown>
  /** Called once when the queue drains, with the LAST run's outcome. */
  onSettled: (result: PolicyFanOutResult) => void
  /** Parallel PUTs at a time (default 4). */
  concurrency?: number
}

/** Run `work` over `ids` with at most `limit` in flight; never rejects. */
export async function runBounded(
  ids: readonly string[],
  limit: number,
  work: (id: string) => Promise<unknown>
): Promise<{ ok: string[]; failed: string[] }> {
  const ok: string[] = []
  const failed: string[] = []
  let cursor = 0
  const worker = async () => {
    while (cursor < ids.length) {
      const id = ids[cursor]
      cursor += 1
      try {
        await work(id)
        ok.push(id)
      } catch {
        failed.push(id)
      }
    }
  }
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, ids.length)) },
    () => worker()
  )
  await Promise.all(workers)
  return { ok, failed }
}

/**
 * Applies a model policy to several agents with bounded concurrency. Rapid
 * successive changes (slider drags, chip taps) coalesce: while a run is in
 * flight only the newest queued policy is kept, and `onSettled` fires once
 * when everything has drained, so the user sees one summary toast.
 */
export function createPolicyFanOut(options: PolicyFanOutOptions): {
  queue: (policy: ModelPolicy, agentIds: readonly string[]) => void
  isRunning: () => boolean
} {
  const limit = options.concurrency ?? 4
  let pending: { policy: ModelPolicy; agentIds: string[] } | null = null
  let running = false

  const drain = async () => {
    running = true
    let last: PolicyFanOutResult | null = null
    try {
      while (pending) {
        const job = pending
        pending = null
        const { ok, failed } = await runBounded(job.agentIds, limit, (id) =>
          options.save(id, job.policy)
        )
        last = { policy: job.policy, ok, failed }
      }
    } finally {
      running = false
    }
    if (last) options.onSettled(last)
  }

  return {
    queue: (policy, agentIds) => {
      if (agentIds.length === 0) return
      pending = { policy, agentIds: [...agentIds] }
      if (!running) void drain()
    },
    isRunning: () => running,
  }
}
