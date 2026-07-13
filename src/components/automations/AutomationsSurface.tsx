import {
  CalendarClock,
  ChevronRight,
  Pause,
  Play,
  Plus,
  Play as Run,
  Trash2,
} from "lucide-solid"
import { useSearchParams } from "@solidjs/router"
import { Component, createEffect, createMemo, For, on, Show } from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useDraftFormRoute } from "@/hooks/useDraftFormRoute"
import {
  useAutomationsList,
  useAutomationTools,
  useDeleteAutomation,
  useRunAutomationNow,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { AutomationDetail } from "./AutomationDetail"
import { AutomationForm } from "./AutomationForm"
import { AutomationRunDetail } from "./AutomationRunDetail"
import { fmtCost, StatusBadge } from "./automationsShared"
import { formatCron } from "./cronFormat"

/**
 * AutomationsSurface is the top-level management surface for scheduled
 * automations (left-sidebar nav). Master→detail navigation: a list of
 * automations → one automation's full config + run history (AutomationDetail) →
 * one run's events, output, and parked actions (AutomationRunDetail). Creation
 * from natural language happens in chat (the create_automation proposal card).
 */
const AutomationsSurface: Component = () => {
  const query = useAutomationsList()
  const tools = useAutomationTools()
  const setEnabled = useSetAutomationEnabled()
  const runNow = useRunAutomationNow()
  const del = useDeleteAutomation()
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()

  // Hide write affordances (New, run-now, pause, delete) on a read-only
  // workspace — the backend rejects the write anyway, but the affordance
  // shouldn't show (parity with AgentJobsList's hidden "New Agent Task").
  const isWritable = useSelectedKgWritable()
  // A shared/company workspace lists every member's automations; only the
  // creator can manage (or open) one — others see it read-only. Run history and
  // lifecycle actions are creator-scoped server-side.
  const isOwn = (a: Automation) => a.userId === user()?.uid

  // Per-user cap from the backend, shown so the limit is visible before create
  // starts failing. 0 until the tools/limits fetch resolves.
  const cap = createMemo(() =>
    tools.isPending ? 0 : (tools.data?.limits?.maxAutomationsPerUser ?? 0)
  )
  // The cap counts YOUR live automations only — drafts don't consume a slot,
  // and other members' automations in a shared workspace count against THEIR
  // caps, not yours.
  const count = createMemo(() =>
    query.isPending
      ? 0
      : (query.data?.automations ?? []).filter(
          (a) => a.status === "active" && isOwn(a)
        ).length
  )

  // Selection lives in the URL (?a=<automationId>&run=<runId>) so a refresh or a
  // shared link reopens the same automation/run. Only the transient "creating"
  // state stays local. Uses replace so selection doesn't pollute history.
  const [params, setParams] = useSearchParams()
  const selectedId = () => (typeof params.a === "string" ? params.a : null)
  const selectedRunId = () =>
    typeof params.run === "string" ? params.run : null
  const setSelectedId = (id: string | null) =>
    setParams({ a: id ?? undefined, run: undefined }, { replace: true })
  const setSelectedRunId = (id: string | null) =>
    setParams({ run: id ?? undefined }, { replace: true })
  let lastSelected: Automation | null = null
  // The open form lives in the URL too (?aedit=new | <automationId>) so autosaved
  // draft progress survives a refresh. As autosave creates the draft row, the
  // form reflects its new id here without remounting (see useDraftFormRoute).
  const form = useDraftFormRoute<Automation>({
    paramKey: "aedit",
    clearParams: ["a", "run"],
    find: (id) =>
      query.isPending
        ? undefined
        : query.data?.automations.find(
            (x) => x.id === id && isOwn(x) && isWritable()
          ),
    listReady: () => !query.isPending,
  })
  const openNew = () => form.openNew()
  const closeForm = () => form.close()
  const formAutomation = (): Automation | undefined => {
    const t = form.target()
    return t && t !== "new" ? t : undefined
  }

  createEffect(() => {
    if (!isWritable()) form.close()
  })

  // Route selections belong to one workspace. Clear detail, run, edit, and the
  // retained refetch value together as soon as the URL switches aliases so a
  // row from the previous workspace can never remain visible while the new
  // workspace resolves or loads.
  createEffect(
    on(
      () => activeGraph().alias,
      (alias, previousAlias) => {
        if (previousAlias === undefined || alias === previousAlias) return
        lastSelected = null
        setParams(
          { a: undefined, run: undefined, aedit: undefined },
          { replace: true }
        )
      }
    )
  )

  // The blank-slate empty state carries its own "New automation" button, so the
  // header "New" is redundant there — hide it while the list is empty.
  const isEmpty = () =>
    !query.isError &&
    !query.isPending &&
    (query.data?.automations ?? []).length === 0

  // Resolve the selected automation from the live list, but hold the last known
  // value across refetch blips so the open detail/edit view never unmounts (and
  // loses in-progress edits) just because a background list refetch briefly has
  // no matching row.
  const selected = createMemo(() => {
    const id = selectedId()
    if (!id) {
      lastSelected = null
      return null
    }
    // Only the creator's own automations open in detail — another member's
    // run history / lifecycle endpoints are creator-scoped server-side, so a
    // deep link (?a=) to a foreign automation falls back to the list.
    const found = query.isPending
      ? undefined
      : query.data?.automations.find((x) => x.id === id && isOwn(x))
    if (found) lastSelected = found
    return lastSelected
  })

  const schedule = (a: Automation) =>
    a.triggerType === "once"
      ? `Once${a.runAt ? ` at ${new Date(a.runAt).toLocaleString()}` : ""}`
      : formatCron(a.cronExpr, a.timezone)

  const usage = (a: Automation): string => {
    const parts: string[] = []
    if (a.budgetMillicents > 0)
      parts.push(
        `${fmtCost(a.spentMillicents)} / ${fmtCost(a.budgetMillicents)} budget`
      )
    else if (a.spentMillicents > 0)
      parts.push(`${fmtCost(a.spentMillicents)} spent`)
    if (a.maxRuns > 0) parts.push(`${a.runCount} / ${a.maxRuns} runs`)
    else if (a.runCount > 0) parts.push(`${a.runCount} runs`)
    if (a.runCount > 0 && a.spentMillicents > 0)
      parts.push(`~${fmtCost(a.spentMillicents / a.runCount)}/run`)
    if (a.expiresAt)
      parts.push(`expires ${new Date(a.expiresAt).toLocaleDateString()}`)
    return parts.join(" · ")
  }

  // Run-detail view takes precedence, then automation-detail, then the list.
  return (
    <section
      class="main-surface-shell"
      aria-label="Automations"
      data-main-surface="automations"
    >
      <div class="main-surface-body">
        <div class="native-bottom-reachability-scroll h-full overflow-y-auto px-4 py-4 sm:px-6">
          <div class="mx-auto max-w-4xl">
            <Show
              when={!form.hasRoute()}
              fallback={
                <Show
                  when={!form.isResolving()}
                  fallback={
                    <p class="text-sm text-muted-foreground">Loading draft…</p>
                  }
                >
                  <AutomationForm
                    automation={formAutomation()}
                    onDone={closeForm}
                    onDraftId={form.reflectCreatedId}
                  />
                </Show>
              }
            >
              <Show
                when={!selectedRunId()}
                fallback={
                  <AutomationRunDetail
                    runId={selectedRunId() as string}
                    onBack={() => setSelectedRunId(null)}
                  />
                }
              >
                <Show
                  when={!selected()}
                  fallback={
                    <AutomationDetail
                      automation={selected() as Automation}
                      onBack={() => setSelectedId(null)}
                      onSelectRun={setSelectedRunId}
                      onDeleted={() => setSelectedId(null)}
                      writable={isWritable()}
                    />
                  }
                >
                  <div class="flex flex-col gap-4">
                    <div class="flex items-start justify-between gap-3">
                      <div class="min-w-0">
                        <p class="text-sm text-muted-foreground">
                          Tasks Ditto runs for you automatically, whether daily,
                          weekly, or just once. Ask in chat to "summarize my
                          memories every morning," or set one up here.
                          Destructive actions wait for your approval unless
                          you've pre-authorized them.
                        </p>
                        <Show when={cap() > 0 && count() > 0}>
                          <p class="mt-1 text-xs text-muted-foreground/70">
                            {count()} active in this workspace · {cap()} max
                            overall
                          </p>
                        </Show>
                      </div>
                      <Show when={!isEmpty() && isWritable()}>
                        <Button size="sm" class="shrink-0" onClick={openNew}>
                          <Plus size={15} /> New
                        </Button>
                      </Show>
                    </div>

                    <Show
                      when={!query.isError}
                      fallback={
                        <div class="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                          <span>Couldn't load automations.</span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => query.refetch()}
                          >
                            Retry
                          </Button>
                        </div>
                      }
                    >
                      <Show
                        when={!query.isPending}
                        fallback={
                          <p class="text-sm text-muted-foreground">Loading…</p>
                        }
                      >
                        <Show
                          when={(query.data?.automations ?? []).length > 0}
                          fallback={
                            <div class="flex flex-col items-center gap-3 rounded-md border border-dashed border-border p-8 text-center">
                              <CalendarClock class="h-7 w-7 text-muted-foreground" />
                              <Show
                                when={isWritable()}
                                fallback={
                                  <p class="text-sm text-muted-foreground">
                                    This workspace has no automations to show.
                                  </p>
                                }
                              >
                                <p class="text-sm text-muted-foreground">
                                  No automations yet. Create one here, or just
                                  ask Ditto in chat — e.g. "Every morning at
                                  9am, summarize the memories I saved
                                  yesterday."
                                </p>
                                <Button onClick={openNew}>
                                  <Plus size={15} /> New automation
                                </Button>
                              </Show>
                            </div>
                          }
                        >
                          <div class="flex flex-col gap-2">
                            <For each={query.data?.automations ?? []}>
                              {(a) => {
                                const own = () => isOwn(a)
                                const canOpen = () =>
                                  own() &&
                                  (a.status !== "draft" || isWritable())
                                // Row body shared by the interactive (own) and
                                // read-only (another member's) variants.
                                const body = () => (
                                  <>
                                    <div class="flex items-center gap-2">
                                      <CalendarClock
                                        size={15}
                                        class="text-muted-foreground"
                                      />
                                      <span class="truncate font-medium">
                                        {a.name || "Untitled draft"}
                                      </span>
                                      <Show when={a.status === "draft"}>
                                        <span class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
                                          Draft
                                        </span>
                                      </Show>
                                      <Show
                                        when={
                                          a.status !== "draft" && !a.enabled
                                        }
                                      >
                                        <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                                          paused
                                        </span>
                                      </Show>
                                      <Show when={canOpen()}>
                                        <ChevronRight
                                          size={14}
                                          class="text-muted-foreground"
                                        />
                                      </Show>
                                    </div>
                                    <Show when={a.description}>
                                      <p class="text-sm text-muted-foreground">
                                        {a.description}
                                      </p>
                                    </Show>
                                    <Show
                                      when={a.status === "draft"}
                                      fallback={
                                        <>
                                          <p class="mt-0.5 text-xs text-muted-foreground">
                                            {schedule(a)}
                                            <Show
                                              when={a.nextRunAt && a.enabled}
                                            >
                                              {" · next "}
                                              {new Date(
                                                a.nextRunAt as string
                                              ).toLocaleString()}
                                            </Show>
                                          </p>
                                          <Show when={a.lastRunStatus}>
                                            <div class="mt-1">
                                              <StatusBadge
                                                status={a.lastRunStatus}
                                              />
                                            </div>
                                          </Show>
                                          <Show when={usage(a)}>
                                            <p class="mt-0.5 text-xs text-muted-foreground">
                                              {usage(a)}
                                            </p>
                                          </Show>
                                        </>
                                      }
                                    >
                                      <p class="mt-0.5 text-xs text-muted-foreground">
                                        Continue editing
                                      </p>
                                    </Show>
                                    <Show when={!own()}>
                                      <p class="mt-0.5 text-xs text-muted-foreground/70">
                                        Managed by another workspace member
                                      </p>
                                    </Show>
                                    <Show when={own() && !isWritable()}>
                                      <p class="mt-0.5 text-xs text-muted-foreground/70">
                                        Read-only in this workspace
                                      </p>
                                    </Show>
                                  </>
                                )
                                return (
                                  <div class="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
                                    {/* Another member's automation is view-only:
                                        its detail (run history) and lifecycle
                                        endpoints are creator-scoped, so the row
                                        doesn't navigate and offers no actions. */}
                                    <Show
                                      when={canOpen()}
                                      fallback={
                                        <div class="min-w-0 flex-1 text-left">
                                          {body()}
                                        </div>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="min-w-0 flex-1 text-left"
                                        onClick={() =>
                                          a.status === "draft"
                                            ? form.openExisting(a)
                                            : setSelectedId(a.id)
                                        }
                                      >
                                        {body()}
                                      </button>
                                    </Show>
                                    <Show when={own() && isWritable()}>
                                      <div class="flex shrink-0 gap-1">
                                        {/* Drafts aren't scheduled — only offer Delete
                                        (resume/promote happens by opening it). */}
                                        <Show when={a.status !== "draft"}>
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            title="Run now"
                                            aria-label="Run now"
                                            onClick={() => runNow.mutate(a.id)}
                                          >
                                            <Run size={15} />
                                          </Button>
                                          {/* One-time automations fire a single
                                          occurrence, so pause/resume is
                                          meaningless — hide it (Delete cancels a
                                          not-yet-fired one-shot). */}
                                          <Show when={a.triggerType !== "once"}>
                                            <Button
                                              size="sm"
                                              variant="ghost"
                                              title={
                                                a.enabled ? "Pause" : "Resume"
                                              }
                                              aria-label={
                                                a.enabled
                                                  ? "Pause automation"
                                                  : "Resume automation"
                                              }
                                              onClick={() =>
                                                setEnabled.mutate({
                                                  id: a.id,
                                                  enabled: !a.enabled,
                                                })
                                              }
                                            >
                                              <Show
                                                when={a.enabled}
                                                fallback={<Play size={15} />}
                                              >
                                                <Pause size={15} />
                                              </Show>
                                            </Button>
                                          </Show>
                                        </Show>
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          title="Delete"
                                          aria-label={
                                            a.status === "draft"
                                              ? "Delete draft"
                                              : "Delete automation"
                                          }
                                          onClick={() => {
                                            const label =
                                              a.status === "draft"
                                                ? "this draft"
                                                : `automation "${a.name}"`
                                            if (confirm(`Delete ${label}?`))
                                              del.mutate(a.id)
                                          }}
                                        >
                                          <Trash2
                                            size={15}
                                            class="text-destructive"
                                          />
                                        </Button>
                                      </div>
                                    </Show>
                                  </div>
                                )
                              }}
                            </For>
                          </div>
                        </Show>
                      </Show>
                    </Show>
                  </div>
                </Show>
              </Show>
            </Show>
          </div>
        </div>
      </div>
    </section>
  )
}

export default AutomationsSurface
