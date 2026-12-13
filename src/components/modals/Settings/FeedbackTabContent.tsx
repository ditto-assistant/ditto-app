import { queryData } from "@/lib/queryData"
import { Inbox, MessageSquareReply, Paperclip } from "lucide-solid"
import { useSearchParams } from "@solidjs/router"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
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
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import {
  useFeedbackReport,
  useFeedbackReports,
  useFeedbackSummary,
} from "@/hooks/useFeedbackReports"
import { useStartFeedbackReport } from "@/hooks/useStartFeedbackReport"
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

  // A feedback status notification links here as ?report=<id> (DITTO-3786).
  // Open that report, then consume the parameter so Back or a reload does not
  // reopen it after the person closed it.
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedReport = () => {
    const value = searchParams.report
    return typeof value === "string" ? value.trim() : ""
  }
  createEffect(requestedReport, (requested) => {
    if (!requested) return
    setSelectedId(requested)
    setSearchParams({ report: undefined }, { replace: true, scroll: false })
  })

  // The list, summary and detail poll while visible. A failed background
  // refetch keeps the last settled data on screen (queryData returns it on
  // isRefetchError) instead of swapping the list for an error state.
  const hasData = (q: { isSuccess: boolean; isRefetchError: boolean }) =>
    q.isSuccess || q.isRefetchError
  const visible = createMemo(() =>
    filterReports(queryData(reports) ?? [], filter())
  )
  const counts = () => queryData(summary)?.counts ?? {}
  const openCount = () =>
    Object.entries(counts())
      .filter(([status]) => isFeedbackOpen(status))
      .reduce((sum, [, n]) => sum + n, 0)
  const closedCount = () => (counts().resolved ?? 0) + (counts().closed ?? 0)
  const selectedReport = () => queryData(selected) ?? undefined
  const startReportInChat = useStartFeedbackReport()

  return (
    <SettingsPage>
      <SettingsIntro
        title={<T>Feedback</T>}
        description={
          <T>
            Track your reports and replies from the Ditto team. Ask Ditto in
            chat to report a problem or suggest an improvement.
          </T>
        }
      />
      <Show when={hasData(summary)}>
        <p class="mt-2 text-xs text-muted-foreground">
          <T>
            <Var>{openCount()}</Var> open · <Var>{counts().draft ?? 0}</Var>{" "}
            drafts · <Var>{closedCount()}</Var> closed
          </T>
        </p>
      </Show>
      <Show when={hasData(reports)}>
        <div
          class="grid min-w-0 grid-cols-4 gap-2 sm:flex sm:flex-wrap"
          role="group"
          aria-label={t(msg("Filter feedback"))}
        >
          <For each={FILTERS}>
            {(f) => (
              <Button
                size="sm"
                class="min-h-11 min-w-0 px-2"
                aria-pressed={filter() === f.id ? "true" : "false"}
                variant={filter() === f.id ? "default" : "outline"}
                onClick={() => setFilter(f.id)}
              >
                {t(f.label)}
              </Button>
            )}
          </For>
        </div>
      </Show>

      <Show when={reports.isPending}>
        <div class="space-y-2">
          <Skeleton class="h-16 w-full" />
          <Skeleton class="h-16 w-full" />
        </div>
      </Show>
      <Show when={reports.isLoadingError}>
        <ErrorState
          title={t(msg("Couldn't load your feedback"))}
          message={reports.error?.message ?? ""}
          onRetry={() => void reports.refetch()}
        />
      </Show>
      <Show when={hasData(reports) && visible().length === 0}>
        <div class="flex flex-col items-center gap-3 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          <Inbox class="h-6 w-6" />
          <Show
            when={filter() === "all"}
            fallback={
              <p>
                <T>Nothing here for this filter.</T>
              </p>
            }
          >
            <div class="space-y-1">
              <p class="font-medium text-foreground">
                <T>No feedback reports yet</T>
              </p>
              <p>
                <T>
                  Start in chat. Ditto will help prepare a draft, and nothing is
                  sent until you choose to send it.
                </T>
              </p>
              <Button class="mt-2 min-h-11" onClick={startReportInChat}>
                <MessageSquareReply class="mr-2 size-4" />
                <T>Start a report in chat</T>
              </Button>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={hasData(reports) && visible().length > 0}>
        <ul class="divide-y rounded-lg border bg-card">
          <For each={visible()}>
            {(r) => (
              <li>
                <button
                  type="button"
                  class={cn(
                    "flex w-full min-w-0 flex-col gap-1.5 px-4 py-3 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                    {/* A resolved report whose fix shipped would otherwise
                        read "Resolved Resolved". */}
                    <Show
                      when={
                        !(
                          r.status === "resolved" &&
                          r.engineering?.state === "shipped"
                        )
                      }
                    >
                      <FeedbackEngineeringBadge state={r.engineering?.state} />
                    </Show>
                    <Show when={hasUnreadTeamReply(r)}>
                      <span class="inline-flex items-center gap-1 text-xs text-primary">
                        <MessageSquareReply size={12} />
                        <T>Team replied</T>
                      </span>
                    </Show>
                  </div>
                  <span class="line-clamp-2 w-full break-words font-medium [overflow-wrap:anywhere]">
                    {r.title}
                  </span>
                  <span class="line-clamp-2 w-full break-words text-sm text-muted-foreground [overflow-wrap:anywhere]">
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
    </SettingsPage>
  )
}

export default FeedbackTabContent
