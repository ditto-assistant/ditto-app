import { ToolApprovalCard } from "@/components/chat-message/feedCards"
import { ChevronDown, ChevronRight, X } from "lucide-solid"
import { createMemo, createSignal, For, Loading, Show } from "solid-js"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { updateCachedTurn } from "@/lib/cachedChatTurn"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { cn } from "@/lib/utils"
import { msg, useAppLocale } from "@/i18n"

const actionSchema = z.object({
  kind: z.enum(["approval", "reply", "job"]),
  id: z.string().min(1),
  label: z.string().optional(),
  provider: z.string().optional(),
  failed: z.boolean().optional(),
  state: z.enum(["skipped", "opened"]).optional(),
})
const workflowSchema = z.object({
  recipeId: z.string().min(1),
  runId: z.string().optional(),
  name: z.string(),
  headline: z.string().optional(),
  runs: z.number().default(1),
  failures: z.number().optional(),
  failing: z.boolean().optional(),
})
export const digestSchema = z.object({
  awaySince: z.string().min(1),
  actions: z.array(actionSchema).max(61).default([]),
  // What ran while they were away. A list this build cannot read is left out
  // rather than taking the decisions down with it.
  workflows: z.array(workflowSchema).optional().catch(undefined),
  dismissed: z.boolean().default(false),
})
type Snapshot = z.infer<typeof digestSchema>
type Choice = "skip" | "restore" | "open" | "dismiss" | "expand"

export default function AwayActions(props: {
  snapshot: Snapshot
  pair: string
  owner: string
  onCollapse: (value: boolean) => void
}) {
  const { t } = useAppLocale()
  const auth = useAuth()
  const client = useQueryClient()
  const surfaces = useSurfaceCoordinator()
  const [index, setIndex] = createSignal(0)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal(false)
  const [local, setLocal] = createSignal<Snapshot>()
  const data = () => local() ?? props.snapshot
  const count = () => data().actions.length
  const current = createMemo(() => data().actions[index()])
  // The feed pins the bottom edge. Reserve the same space for receipts,
  // loading states and drafts so paging doesn't move the arrows.
  const hasPagedApproval = createMemo(
    () => count() > 1 && data().actions.some((item) => item.kind === "approval")
  )
  let lock = false
  let start: { x: number; y: number } | undefined
  function move(delta: number) {
    if (!lock) setIndex((i) => Math.max(0, Math.min(count() - 1, i + delta)))
  }
  async function choose(choice: Choice) {
    const owner = props.owner,
      pair = props.pair,
      i = index(),
      snapshot = data(),
      item = snapshot.actions[i]
    if (lock || !owner || owner !== auth.user()?.uid) return
    lock = true
    setBusy(true)
    setError(false)
    const whole = choice === "dismiss" || choice === "expand"
    try {
      const res = await fetchDittoAPI(
        "/api/v5/home/away-digest",
        z.object({ state: z.literal("saved") }),
        {
          method: "POST",
          expectedUserID: owner,
          body: {
            event: "choice",
            pairId: pair,
            awaySince: snapshot.awaySince,
            choice,
            index: whole ? undefined : i,
          },
        }
      )
      if (owner !== auth.user()?.uid || pair !== props.pair) return
      if (!res.ok) {
        setError(true)
        return
      }
      const next: Snapshot = { ...snapshot, actions: [...snapshot.actions] }
      if (whole) {
        next.dismissed = choice === "dismiss"
        props.onCollapse(next.dismissed)
      } else if (item) {
        next.actions[i] = {
          ...item,
          state:
            choice === "skip"
              ? "skipped"
              : choice === "open"
                ? "opened"
                : undefined,
        }
      }
      setLocal(next)
      updateCachedTurn(client, owner, pair, (turn) => ({
        ...turn,
        metadata: {
          ...turn.metadata,
          awayDigest: {
            ...(turn.metadata?.awayDigest as object | undefined),
            actions: next.actions,
            dismissed: next.dismissed,
          },
        },
      }))
      if (choice === "open" && item) {
        if (item.kind === "job")
          requestAgentTask({ userId: owner, kgID: "", jobId: item.id })
        if (item.kind === "reply") surfaces.openThread(item.id)
      }
    } catch {
      setError(true)
    } finally {
      lock = false
      setBusy(false)
    }
  }
  const button =
    "min-h-10 rounded-full px-3 text-sm font-medium hover:bg-muted disabled:opacity-40"
  const workflows = () => data().workflows ?? []
  // Nothing to page through: the summary is just the reply above, so show a
  // small toggle under it instead of an empty card.
  const bare = () =>
    data().dismissed || (count() === 0 && workflows().length === 0)
  const toggle = () => (
    <button
      type="button"
      data-away-summary-toggle
      class="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
      disabled={busy()}
      onClick={() => void choose(data().dismissed ? "expand" : "dismiss")}
    >
      <Show
        when={data().dismissed}
        fallback={<X class="size-3.5" aria-hidden="true" />}
      >
        <ChevronDown class="size-3.5" aria-hidden="true" />
      </Show>
      {data().dismissed ? t(msg("Show summary")) : t(msg("Hide summary"))}
    </button>
  )
  return (
    <section
      class={cn(
        "mx-auto w-full max-w-xl",
        bare()
          ? "-mt-1 mb-2"
          : "my-2 rounded-2xl border border-border bg-card p-3 text-card-foreground"
      )}
      aria-label={t(msg("While you were away"))}
      aria-busy={busy() ? "true" : "false"}
    >
      <div
        class={cn(
          "flex items-center gap-1",
          bare() || count() === 0 ? "justify-start" : "justify-between"
        )}
      >
        <Show when={!data().dismissed && count() > 0}>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class={button}
              aria-label={t(msg("Previous action"))}
              disabled={busy() || index() === 0}
              onClick={() => move(-1)}
            >
              ←
            </button>
            <span class="text-sm tabular-nums" aria-live="polite">
              {index() + 1} / {count()}
            </span>
            <button
              type="button"
              class={button}
              aria-label={t(msg("Next action"))}
              disabled={busy() || index() + 1 >= count()}
              onClick={() => move(1)}
            >
              →
            </button>
          </div>
        </Show>
        {toggle()}
      </div>
      <Show when={!data().dismissed && current()} keyed>
        {(item) => (
          <div
            class={cn(
              "min-w-0 touch-pan-y border-t border-border pt-3",
              hasPagedApproval() && "h-[min(22rem,45dvh)] overflow-y-auto"
            )}
            onTouchStart={(event) => {
              const point = event.touches[0]
              start =
                point && event.touches.length === 1
                  ? { x: point.clientX, y: point.clientY }
                  : undefined
            }}
            onTouchEnd={(event) => {
              const point = event.changedTouches[0],
                origin = start
              start = undefined
              if (!origin || !point) return
              const dx = point.clientX - origin.x
              if (
                Math.abs(dx) > 55 &&
                Math.abs(dx) > 1.5 * Math.abs(point.clientY - origin.y)
              )
                move(dx < 0 ? 1 : -1)
            }}
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-medium">
                {item.kind === "approval"
                  ? t(msg("Approval"))
                  : item.kind === "reply"
                    ? item.provider
                    : item.failed
                      ? t(msg("Job failed"))
                      : t(msg("Job completed"))}
              </span>
              <button
                type="button"
                class={button}
                disabled={busy()}
                onClick={() =>
                  void choose(item.state === "skipped" ? "restore" : "skip")
                }
              >
                {item.state === "skipped" ? t(msg("Restore")) : t(msg("Skip"))}
              </button>
            </div>
            <Show when={item.label}>
              <p class="mb-2 break-words font-medium">{item.label}</p>
            </Show>
            <Show
              when={item.state !== "skipped"}
              fallback={
                <p role="status">{t(msg("Skipped in this summary"))}</p>
              }
            >
              <Show
                when={item.kind === "approval"}
                fallback={
                  <div class="flex items-center gap-3">
                    <button
                      type="button"
                      class="min-h-11 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground"
                      disabled={busy()}
                      onClick={() => void choose("open")}
                    >
                      {item.kind === "reply"
                        ? t(msg("Open chat to reply"))
                        : t(msg("View job"))}
                    </button>
                    <Show when={item.state === "opened"}>
                      <span class="text-sm">{t(msg("Opened"))}</span>
                    </Show>
                  </div>
                }
              >
                <Loading fallback={<p>{t(msg("Checking approval…"))}</p>}>
                  <ToolApprovalCard
                    fromDigest
                    proposal={{
                      kind: "tool_approval_proposal",
                      spec: { approvalId: item.id, toolName: "" },
                    }}
                  />
                </Loading>
              </Show>
            </Show>
          </div>
        )}
      </Show>
      <Show when={!data().dismissed && workflows().length > 0}>
        <ul
          class="mt-2 border-t border-border pt-1"
          aria-label={t(msg("Workflows"))}
        >
          <For each={workflows()}>
            {(workflow) => (
              <li>
                <button
                  type="button"
                  class="flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-muted"
                  onClick={() =>
                    openWorkflowTarget({
                      recipeId: workflow.recipeId,
                      runId: workflow.runId,
                    })
                  }
                >
                  <span class="min-w-0 flex-1">
                    <span class="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span class="font-medium break-words">
                        {workflow.name}
                      </span>
                      <Show
                        when={workflow.failing}
                        fallback={
                          <Show when={workflow.runs > 1}>
                            <span class="text-xs text-muted-foreground">
                              {t(msg("{{count}} runs"), {
                                count: workflow.runs,
                              })}
                            </span>
                          </Show>
                        }
                      >
                        <span class="text-xs text-destructive">
                          {(workflow.failures ?? 1) > 1
                            ? t(msg("Failed {{count}} times in a row"), {
                                count: workflow.failures ?? 1,
                              })
                            : t(msg("Failed"))}
                        </span>
                      </Show>
                    </span>
                    <Show when={workflow.headline}>
                      <span class="block text-sm text-muted-foreground break-words">
                        {workflow.headline}
                      </span>
                    </Show>
                  </span>
                  <ChevronRight
                    class="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={error()}>
        <p role="alert">{t(msg("Couldn’t save your choice. Try again."))}</p>
      </Show>
    </section>
  )
}
