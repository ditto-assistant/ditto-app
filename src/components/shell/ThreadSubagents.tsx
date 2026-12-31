import { createMemo, createSignal, For, Show } from "solid-js"
import { AppWindow, Bot, Square } from "lucide-solid"
import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"
import { sessionAgentId } from "@/components/threads/agentFolders"
import { canPopOutThread, openThreadWindow } from "@/desktop/threadWindow"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAgentJobActions, useAgentJobsList } from "@/hooks/useAgentJobs"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  activeSubagentCount,
  canStopSubagent,
  subagentLabel,
  type SubagentNode,
  threadSubagentTree,
} from "./subagentTree"

/** Finished subagents kept below the running ones. */
const FINISHED_LIMIT = 5

/**
 * Chat details: the subagents this chat started (FB-143). Each row says what
 * the subagent is doing and lets the person open its thread (or the task, when
 * it has none), pop that thread out on desktop, or stop it. Subagents a
 * subagent started are nested under it. Hidden when the chat started none.
 */
export default function ThreadSubagents(props: { threadId: string }) {
  const t = useT()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const activeGraph = useActiveGraphState()
  const jobsQuery = useAgentJobsList()
  const { cancelJob } = useAgentJobActions()
  const [stopping, setStopping] = createSignal<ReadonlySet<string>>(new Set())

  const tree = createMemo(() => {
    const jobs = queryData(jobsQuery)?.jobs ?? []
    if (jobs.length === 0) return []
    const session = threads.sessions().find((row) => row.id === props.threadId)
    return threadSubagentTree(
      jobs,
      {
        threadId: props.threadId,
        agentId: session ? sessionAgentId(session) : null,
      },
      { limitFinished: FINISHED_LIMIT }
    )
  })
  const running = () => activeSubagentCount(tree())

  const statusLabel = (status: AgentJobStatus): string => {
    switch (status) {
      case "awaiting_approval":
        return t(msg("Waiting for approval"))
      case "pending":
        return t(msg("Starting"))
      case "running":
        return t(msg("Running"))
      case "completed":
        return t(msg("Done"))
      case "failed":
        return t(msg("Failed"))
      case "cancelled":
        return t(msg("Stopped"))
    }
  }

  const canStop = (job: AgentJob) => {
    const graph = activeGraph()
    return (
      canStopSubagent(job) &&
      graph.ready &&
      graph.canWrite &&
      job.kgId === graph.kgID &&
      !stopping().has(job.id)
    )
  }

  const open = (job: AgentJob) => {
    const threadId = job.threadId?.trim()
    if (threadId) surfaces.openThread(threadId)
    else surfaces.openAgentTasks()
  }

  const popOut = (threadId: string) => {
    void openThreadWindow(threadId).then((opened) => {
      if (!opened)
        toast.error(t(msg("Could not open the chat in a new window")))
    })
  }

  const stop = async (job: AgentJob) => {
    if (!canStop(job)) return
    setStopping((prev) => new Set(prev).add(job.id))
    try {
      await cancelJob(job.id)
      toast.success(t(msg("Subagent stopped")))
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't stop the subagent")) })
    } finally {
      setStopping((prev) => {
        const next = new Set(prev)
        next.delete(job.id)
        return next
      })
    }
  }

  const Row = (rowProps: { node: SubagentNode; parentLabel?: string }) => {
    const job = () => rowProps.node.job
    const label = () => subagentLabel(job()) || t(msg("Untitled subagent"))
    const threadId = () => job().threadId?.trim() ?? ""
    return (
      <li
        class="thread-subagents__item"
        data-status={job().status}
        data-testid="thread-subagent"
      >
        <div class="thread-subagents__row">
          <span class="thread-subagents__icon" aria-hidden="true">
            <Bot size={18} />
            <span class="thread-subagents__dot" />
          </span>
          <span class="thread-subagents__copy">
            <strong>{label()}</strong>
            <small>
              {statusLabel(job().status)}
              <Show when={rowProps.parentLabel}>
                {" · "}
                {t(msg("Started by {{parent}}"), {
                  parent: rowProps.parentLabel ?? "",
                })}
              </Show>
            </small>
          </span>
          <span class="thread-subagents__actions">
            <button
              type="button"
              class="thread-subagents__action"
              aria-label={t(msg("Open {{name}}"), { name: label() })}
              onClick={() => open(job())}
            >
              <span class="sr-only">
                <T>Open</T>
              </span>
            </button>
            <Show when={canPopOutThread(threadId())}>
              <button
                type="button"
                class="thread-subagents__icon-action"
                aria-label={t(msg("Open {{name}} in a new window"), {
                  name: label(),
                })}
                title={t(msg("Open in new window"))}
                onClick={() => popOut(threadId())}
              >
                <AppWindow size={15} aria-hidden="true" />
              </button>
            </Show>
            <Show when={canStopSubagent(job())}>
              <button
                type="button"
                class="thread-subagents__icon-action is-stop"
                aria-label={t(msg("Stop {{name}}"), { name: label() })}
                title={t(msg("Stop"))}
                disabled={!canStop(job())}
                onClick={() => void stop(job())}
              >
                <Square size={13} aria-hidden="true" />
              </button>
            </Show>
          </span>
        </div>
        <Show when={rowProps.node.children.length > 0}>
          <ul class="thread-subagents__children">
            <For each={rowProps.node.children} keyed={(child) => child.job.id}>
              {(child) => <Row node={child()} parentLabel={label()} />}
            </For>
          </ul>
        </Show>
      </li>
    )
  }

  return (
    <Show when={tree().length > 0}>
      <section
        class="thread-subagents"
        aria-label={t(msg("Subagents"))}
        data-testid="thread-subagents"
      >
        <header class="thread-subagents__header">
          <strong>
            <T>Subagents</T>
          </strong>
          <Show when={running() > 0}>
            <small role="status">
              {t(msg("{{count}} running"), { count: running() })}
            </small>
          </Show>
        </header>
        <ul class="thread-subagents__list">
          <For each={tree()} keyed={(node) => node.job.id}>
            {(node) => <Row node={node()} />}
          </For>
        </ul>
      </section>
    </Show>
  )
}
