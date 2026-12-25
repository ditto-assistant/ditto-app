import { useQueryClient } from "@tanstack/solid-query"
import type { AgentJob } from "@/api/agentJobs"
/**
 * Turns the user's REAL agent jobs into gen_ui cards.
 *
 * This is what takes gen UI past "settings only" without waiting for a
 * backend: Ditto already holds the data, so it can build the card itself. The
 * result goes through the same bridge, renderer, rubric and action boundary as
 * anything the model authors — the only difference is who decided to show it.
 *
 * Nothing here fabricates. No jobs means no card, which is the correct answer
 * to "what's running?" when nothing is.
 */

import { msg, useT } from "@/i18n"
import { codeTaskTitle } from "@/components/code/codeTasks"
import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"
import {
  attentionCard,
  tasksCard,
  type TaskView,
  usageCard,
} from "@/a2ui/providers/tasks"
import { mentions, registerCardProvider } from "@/a2ui/providers/live"
import { getAgentJobArtifacts, listAgentJobEvents } from "@/api/agentJobs"
import { jobDetailCard } from "@/a2ui/providers/jobDetail"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAgentJobsList } from "@/hooks/useAgentJobs"
import { untrackedSettled } from "@/lib/untrackedQueryData"
import { useAuth } from "@/hooks/useAuth"

/** Longest a question about tasks waits for a fresh list. */
const REFRESH_WAIT_MS = 3_000

/** "2m ago" / "3h ago" / "5d ago" — coarse on purpose. */
function ago(iso: string | undefined): string {
  if (!iso) return ""
  const ms = Date.now() - Date.parse(iso)
  if (!Number.isFinite(ms) || ms < 0) return ""
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export function useTaskCards() {
  const t = useT()
  // Nothing here is on screen: these jobs are only read when a message asks
  // about them. Load once, then refresh at that moment (see refreshJobs)
  // instead of polling for as long as the composer is open.
  const jobs = useAgentJobsList(undefined, { poll: false })
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()

  const client = useQueryClient()
  const [cacheVersion, setCacheVersion] = createSignal(0, {
    // Bumped from query-cache events, which query-core can emit while a
    // query compute builds its cache entry, i.e. inside an owned scope.
    ownedWrite: true,
  })
  onCleanup(
    client.getQueryCache().subscribe(({ query }) => {
      const key = query.queryKey
      if (key[0] !== "agent-jobs" || key[1] !== "all") return
      // The graph scope can be resolving mid-switch; see untrackedSettled.
      const kgID = untrackedSettled(activeKgID)
      if (
        kgID !== undefined &&
        key[2] === kgID &&
        key[3] === untrack(() => user()?.uid)
      ) {
        setCacheVersion((v) => v + 1)
      }
    })
  )
  const [tasks, setTasks] = createSignal<TaskView[]>([])
  // Read the cache rather than the async query proxy so job refreshes never
  // enlist the focused composer in a loading transition. Cache notifications,
  // not timestamps, also cover multiple writes in the same millisecond.
  const cachedJobs = () =>
    client.getQueryData<{ jobs: AgentJob[] }>([
      "agent-jobs",
      "all",
      activeKgID(),
      user()?.uid,
    ])?.jobs ?? []
  const taskViews = (): TaskView[] =>
    cachedJobs().map((job) => ({
      id: job.id,
      title: codeTaskTitle(job, t(msg("Task"))),
      status: job.status,
      age: ago(job.createdAt),
      usage:
        job.modelCalls > 0 || job.totalTokens > 0
          ? {
              modelCalls: job.modelCalls,
              totalTokens: job.totalTokens,
              runtimeSeconds: job.runtimeSeconds,
              costMillicents: job.estimatedCostMillicents,
            }
          : undefined,
    }))
  createEffect(
    () => {
      cacheVersion()
      return taskViews()
    },
    (rows) => {
      setTasks(rows)
    }
  )

  // From the cache, not the signal: an answer built right after refreshJobs
  // must not wait for the effect above to flush.
  const currentTasks = () => untrack(taskViews)
  const statusCard = (): GenUICardValue | null => tasksCard(currentTasks())
  const needsMeCard = (): GenUICardValue | null => attentionCard(currentTasks())
  const costCard = (): GenUICardValue | null => usageCard(currentTasks())

  /**
   * Read the jobs again before answering a question about them. A slow or
   * paused request must not hold the message, so the last known jobs answer
   * once the wait is up.
   */
  const refreshJobs = async (): Promise<void> => {
    if (!untrack(() => user()?.uid) || untrack(activeKgID) === undefined) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      jobs.refetch({ cancelRefetch: false }).catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, REFRESH_WAIT_MS)
      }),
    ])
    clearTimeout(timer)
  }

  /** The job a message is asking about, matched on its title. */
  const findJob = (prompt: string) => {
    const text = prompt.toLowerCase()
    return untrack(cachedJobs).find((job) => {
      const title = (job.title?.trim() || job.prompt).toLowerCase()
      // Match on a distinctive chunk of the title rather than the whole
      // string, so "what happened with the billing webhook" finds it.
      const words = title.split(/\s+/).filter((w) => w.length > 4)
      return words.some((w) => text.includes(w))
    })
  }

  /**
   * The full card for one run: files (including the ones that were NOT saved
   * and why), activity, usage, and its controls. This fetches, which is why
   * providers are async.
   */
  const detailCardFor = async (
    jobId: string
  ): Promise<GenUICardValue | null> => {
    const uid = user()?.uid
    const job = untrack(cachedJobs).find((j) => j.id === jobId)
    if (!uid || !job) return null

    const kgID = activeKgID() ?? ""
    const [artifacts, events] = await Promise.all([
      getAgentJobArtifacts(uid, jobId, { manifestLimit: 50 }, kgID).catch(
        () => null
      ),
      listAgentJobEvents(uid, jobId, 0, kgID).catch(() => null),
    ])

    // The manifest is the whole point: it lists files that were NOT persisted,
    // with a reason. `artifacts` alone under-reports what a run produced.
    const files = (artifacts?.manifest ?? []).map((entry) => ({
      fileId: entry.artifactId || undefined,
      path: entry.artifactPath || entry.sourcePath,
      reason: entry.reason || undefined,
      saved: entry.disposition === "persisted",
    }))

    return jobDetailCard({
      id: job.id,
      title: codeTaskTitle(job, t(msg("Task"))),
      status: job.status,
      pipelineLabel: job.harness ?? "Ditto Code",
      paused: false,
      attempt: job.attempt ?? 1,
      maxAttempts: job.maxAttempts ?? 1,
      errorMessage: job.errorMessage,
      errorCode: job.errorCode,
      files,
      events: (events?.events ?? []).slice(-8).map((event) => ({
        id: String(event.id),
        label: event.eventType.replace(/_/g, " "),
        detail: "",
        status: "complete" as const,
      })),
      usage:
        job.modelCalls > 0 || job.totalTokens > 0
          ? {
              modelCalls: job.modelCalls,
              totalTokens: job.totalTokens,
              runtimeSeconds: job.runtimeSeconds,
              costMillicents: job.estimatedCostMillicents,
            }
          : undefined,
    })
  }

  // Answer task questions in the chat the user is already in, from their real
  // jobs. Returns null when there is nothing real to show, so the normal
  // response path is untouched.
  onCleanup(
    registerCardProvider(async (prompt) => {
      // A specific run, by name. Checked before the summary cards so
      // "what happened with the billing webhook" gets that run, not a list.
      if (
        mentions(
          prompt,
          "what happened with",
          "show me the",
          "details for",
          "how did",
          "why did"
        )
      ) {
        await refreshJobs()
        const job = findJob(prompt)
        if (job) {
          return detailCardFor(job.id).then((card) =>
            card ? { card, text: `Here's ${job.title || "that run"}.` } : null
          )
        }
      }

      if (mentions(prompt, "needs me", "need me", "waiting on me", "approve")) {
        await refreshJobs()
        const card = needsMeCard()
        return card ? { card, text: "Here's what's waiting on you." } : null
      }
      // Triggers must be specific phrases, not common words. A bare "usage"
      // matched "usage footer race" and hijacked an unrelated test path —
      // substring matching on one-word triggers is how a provider silently
      // eats someone else's message.
      if (
        mentions(
          prompt,
          "how much have",
          "how much did",
          "task usage",
          "tasks cost",
          "task cost",
          "how much did my",
          "what did that cost"
        )
      ) {
        await refreshJobs()
        const card = costCard()
        return card ? { card, text: "Here's what that has used." } : null
      }
      if (
        mentions(
          prompt,
          "my tasks",
          "tasks running",
          "what's running",
          "whats running",
          "task status",
          "running tasks"
        )
      ) {
        await refreshJobs()
        const card = statusCard()
        return card ? { card, text: "Here's what Ditto is working on." } : null
      }
      return null
    })
  )

  return { tasks, statusCard, attentionCard: needsMeCard, usageCard: costCard }
}
