import { Inbox, Megaphone, MessageSquareReply, Paperclip } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import {
  FEEDBACK_CATEGORY_LABELS,
  type FeedbackReport,
  isFeedbackOpen,
  ticketLabel,
} from "@/api/feedbackReports"
import {
  FeedbackEngineeringBadge,
  FeedbackReportDialog,
  FeedbackStatusBadge,
} from "@/components/chat-message/FeedbackReportDialog"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useFeedbackReport,
  useFeedbackReports,
  useFeedbackSummary,
} from "@/hooks/useFeedbackReports"
import { msg, T, useT, Var } from "@/i18n"
import { formatDateTime } from "@/lib/time"
import { cn } from "@/lib/utils"

type Filter = "all" | "open" | "draft" | "closed"

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: msg("All") },
  { id: "open", label: msg("Open") },
  { id: "draft", label: msg("Drafts") },
  { id: "closed", label: msg("Closed") },
]

function filterReports(reports: FeedbackReport[], filter: Filter) {
  switch (filter) {
    case "open":
      return reports.filter((r) => isFeedbackOpen(r.status))
    case "draft":
      return reports.filter((r) => r.status === "draft")
    case "closed":
      return reports.filter(
        (r) => r.status === "resolved" || r.status === "closed"
      )
    default:
      return reports
  }
}

/** Team replied after the user's last word (or the user never wrote). */
function hasUnreadTeamReply(r: FeedbackReport): boolean {
  if (!r.lastTeamReplyAt) return false
  if (!r.lastUserReplyAt) return true
  return new Date(r.lastTeamReplyAt) > new Date(r.lastUserReplyAt)
}

/**
 * Settings ▸ Feedback: every report the user has filed with the Ditto team
 * (and unsent drafts), its status, whether engineering is tracking or has
 * shipped it, and a detail view with the thread and follow-up files. Nothing
 * here exposes the team's private issue tracker.
 */
const FeedbackTabContent: Component = () => {
  const t = useT()
  const [filter, setFilter] = createSignal<Filter>("all")
  const [selectedId, setSelectedId] = createSignal<string | undefined>()
  const reports = useFeedbackReports()
  const summary = useFeedbackSummary()
  const selected = useFeedbackReport(selectedId)

  const visible = createMemo(() =>
    reports.isSuccess ? filterReports(reports.data ?? [], filter()) : []
  )
  const counts = () => (summary.isSuccess ? summary.data.counts : {})
  const openCount = () =>
    Object.entries(counts())
      .filter(([status]) => isFeedbackOpen(status))
      .reduce((sum, [, n]) => sum + n, 0)
  const selectedReport = () => (selected.isSuccess ? selected.data : undefined)

  return (
    <div class="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
      <div class="rounded-lg border bg-card/80 p-5 shadow-sm">
        <h2 class="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Megaphone class="h-5 w-5 text-primary" />
          <T>Feedback</T>
        </h2>
        <p class="mt-1 max-w-3xl text-sm text-muted-foreground">
          <T>
            Everything you've sent the Ditto team, with its ticket number and
            where it stands. Ask Ditto in chat to file feedback, revise a draft,
            or check on a ticket ("has the team looked at FB-3?").
          </T>
        </p>
        <Show when={summary.isSuccess}>
          <p class="mt-2 text-xs text-muted-foreground">
            <T>
              <Var>{openCount()}</Var> open · <Var>{counts().draft ?? 0}</Var>{" "}
              drafts · <Var>{counts().resolved ?? 0}</Var> resolved
            </T>
          </p>
        </Show>
      </div>

      <div
        class="flex flex-wrap gap-2"
        role="tablist"
        aria-label={t(msg("Filter feedback"))}
      >
        <For each={FILTERS}>
          {(f) => (
            <Button
              size="sm"
              role="tab"
              aria-selected={filter() === f.id}
              variant={filter() === f.id ? "default" : "outline"}
              onClick={() => setFilter(f.id)}
            >
              {t(f.label)}
            </Button>
          )}
        </For>
      </div>

      <Show when={reports.isPending}>
        <div class="space-y-2">
          <Skeleton class="h-16 w-full" />
          <Skeleton class="h-16 w-full" />
        </div>
      </Show>
      <Show when={reports.isError}>
        <ErrorState
          title={t(msg("Couldn't load your feedback"))}
          message={reports.error?.message ?? ""}
          onRetry={() => void reports.refetch()}
        />
      </Show>
      <Show when={reports.isSuccess && visible().length === 0}>
        <div class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <Inbox class="h-6 w-6" />
          <Show
            when={filter() === "all"}
            fallback={<T>Nothing here for this filter.</T>}
          >
            <T>
              No feedback yet. Tell Ditto about a bug or an idea and it will
              draft a report for the team.
            </T>
          </Show>
        </div>
      </Show>
      <Show when={reports.isSuccess && visible().length > 0}>
        <ul class="divide-y rounded-lg border bg-card">
          <For each={visible()}>
            {(r) => (
              <li>
                <button
                  type="button"
                  class={cn(
                    "flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    hasUnreadTeamReply(r) && "bg-primary/5"
                  )}
                  onClick={() => setSelectedId(r.id)}
                >
                  <div class="flex flex-wrap items-center gap-2">
                    <Show when={ticketLabel(r)}>
                      <span class="font-mono text-xs text-muted-foreground">
                        {ticketLabel(r)}
                      </span>
                    </Show>
                    <span class="text-xs text-muted-foreground">
                      {t(
                        FEEDBACK_CATEGORY_LABELS[r.category] ??
                          FEEDBACK_CATEGORY_LABELS.other
                      )}
                    </span>
                    <FeedbackStatusBadge status={r.status} />
                    <FeedbackEngineeringBadge state={r.engineering?.state} />
                    <Show when={hasUnreadTeamReply(r)}>
                      <span class="inline-flex items-center gap-1 text-xs text-primary">
                        <MessageSquareReply size={12} />
                        <T>Team replied</T>
                      </span>
                    </Show>
                  </div>
                  <span class="truncate font-medium">{r.title}</span>
                  <span class="line-clamp-1 text-sm text-muted-foreground">
                    {r.summary}
                  </span>
                  <span class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span>
                      {formatDateTime(
                        r.submittedAt ?? r.updatedAt ?? r.createdAt
                      )}
                    </span>
                    <Show when={r.attachments.length > 0}>
                      <span class="inline-flex items-center gap-1">
                        <Paperclip size={12} />
                        {r.attachments.length}
                      </span>
                    </Show>
                  </span>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <FeedbackReportDialog
        report={selectedReport()}
        open={!!selectedId()}
        onOpenChange={(open) => {
          if (!open) setSelectedId(undefined)
        }}
      />
    </div>
  )
}

export default FeedbackTabContent
