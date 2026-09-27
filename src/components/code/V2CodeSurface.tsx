import "./V2Code.css"
import { createEffect, createMemo, type JSX, on, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { AgentJob } from "@/api/agentJobs"
import { AgentJobDetail } from "@/components/agent-tasks/AgentJobDetail"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAgentJobActions } from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { clearCodeTask, codeTaskPrefs, selectedCodeTask } from "./codeModeState"
import { repoRefFromUrl } from "./codeTasks"
import { useCodeGate, V2CodeGateCard } from "./V2CodeGate"
import { V2CodeSidebarPanel } from "./V2CodeSidebarPanel"
import { V2CodeStartComposer } from "./V2CodeStartComposer"
import { useCodeTask, useCodeTaskList } from "./useCodeTasks"

/**
 * Ditto Code mode — the `/code` page.
 *
 * Start view: the GitHub gate (when something is missing), then the
 * start-a-task composer with its repository picker. Task view: the selected
 * task's run (the existing job transcript until Phase 2 moves it onto
 * ChatFeed, see docs/design/v2-code-mode.md).
 *
 * The task list is `V2CodeSidebarPanel`, which the icon rail's context pane
 * hosts on desktop. On narrow screens the page lists tasks under the composer.
 */
export function V2CodeSurface(props: {
  /**
   * Render the task panel as a desktop pane inside the page. Off by default:
   * the icon rail's context pane hosts it. Narrow screens always list tasks
   * under the composer, since the rail is a drawer there.
   */
  showInlinePanel?: boolean
}): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const gate = useCodeGate()
  const list = useCodeTaskList()
  const uid = () => user()?.uid ?? ""
  const selectedId = () =>
    graph().ready ? selectedCodeTask(uid(), graph().kgID) : undefined
  const job = useCodeTask(selectedId, list.jobs)
  const { approveJob, deleteJob, cancelJob } = useAgentJobActions()
  const { showConfirmationDialog } = useConfirmationDialog()
  const inlinePanel = () => props.showInlinePanel ?? false
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let mainScroller: HTMLDivElement | undefined

  // Opening a task starts at its top.
  createEffect(
    on(selectedId, () => mainScroller?.scrollTo({ top: 0 }), { defer: true })
  )

  const canMutate = (target: AgentJob | undefined) => {
    const current = graph()
    return (
      !!target &&
      current.ready &&
      current.canWrite &&
      target.kgId === current.kgID
    )
  }
  const back = () => clearCodeTask(uid(), graph().kgID)
  const onApprove = async (jobId: string) => {
    if (canMutate(job())) await approveJob(jobId)
  }
  const onCancel = async (jobId: string) => {
    if (canMutate(job())) await cancelJob(jobId)
  }
  const onDelete = async (jobId: string): Promise<void> => {
    const target = job()
    if (!canMutate(target)) return
    showConfirmationDialog({
      title: t(msg("Delete task?")),
      content: (
        <T>
          This permanently removes the task and its run history. You can't undo
          this.
        </T>
      ),
      confirmLabel: t(msg("Delete")),
      variant: "destructive",
      onConfirm: () => {
        void (async () => {
          if (!canMutate(job())) return
          try {
            await deleteJob(jobId)
            back()
          } catch (err) {
            toast.error(
              err instanceof Error
                ? err.message
                : t(msg("Failed to delete task"))
            )
          }
        })()
      },
    })
  }

  const pinned = createMemo(() =>
    codeTaskPrefs(uid()).pinned.map((key) => {
      const ref = repoRefFromUrl(key)
      return { key: ref.key, fullName: ref.fullName, url: ref.url }
    })
  )

  return (
    <section
      class="v2-code-surface"
      classList={{
        "has-inline-panel": inlinePanel() && isDesktop(),
      }}
      aria-label={t(msg("Code"))}
      data-main-surface="code"
    >
      <Show when={inlinePanel() && isDesktop()}>
        <aside class="v2-code-surface-panel" aria-label={t(msg("Code tasks"))}>
          <V2CodeSidebarPanel />
        </aside>
      </Show>
      <div
        ref={mainScroller}
        class="v2-code-surface-main native-bottom-reachability-scroll"
      >
        <Show
          when={selectedId() && job()}
          fallback={
            <div class="v2-code-start">
              <header class="v2-code-start-header">
                <h1>
                  <T>What should Ditto Code do?</T>
                </h1>
                <p>
                  <T>
                    Pick a repository and describe the change. Ditto Code works
                    in its own sandbox and opens a pull request when it's done.
                  </T>
                </p>
              </header>
              <V2CodeGateCard gate={gate} />
              <V2CodeStartComposer gateState={gate.state()} pinned={pinned()} />
              <Show when={!isDesktop()}>
                <div class="v2-code-start-list">
                  <V2CodeSidebarPanel title={t(msg("Your tasks"))} />
                </div>
              </Show>
            </div>
          }
        >
          <div class="v2-code-task-view">
            <AgentJobDetail
              job={job()!}
              canMutate={canMutate(job())}
              onBack={back}
              onApprove={onApprove}
              onDelete={onDelete}
              onCancel={onCancel}
            />
          </div>
        </Show>
      </div>
    </section>
  )
}
