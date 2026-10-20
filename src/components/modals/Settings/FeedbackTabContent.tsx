import { Inbox, MessageSquareReply, Paperclip } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import {
  FEEDBACK_CATEGORY_LABELS,
  type FeedbackReport,
  isFeedbackOpen,
  ticketLabel,
} from "@/api/feedbackReports"
import { useComposeContext } from "@/contexts/ComposeContext"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import {
  FeedbackEngineeringBadge,
  FeedbackReportDialog,
  FeedbackStatusBadge,
} from "@/components/chat-message/FeedbackReportDialog"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import {
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import {
  useFeedbackReport,
  useFeedbackReports,
  useFeedbackSummary,
} from "@/hooks/useFeedbackReports"
import { requestNewChat } from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { useAuth } from "@/hooks/useAuth"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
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
  const compose = useComposeContext()
  const threads = useThreads()
  const { user } = useAuth()
  const [filter, setFilter] = createSignal<Filter>("all")
  const [selectedId, setSelectedId] = createSignal<string | undefined>()
  const reports = useFeedbackReports()
  const summary = useFeedbackSummary()
  const selected = useFeedbackReport(selectedId)

  const visible = createMemo(() =>
    reports.dataUpdatedAt > 0
      ? filterReports(untrack(() => reports.data) ?? [], filter())
      : []
  )
  const counts = () =>
    summary.dataUpdatedAt > 0 ? (untrack(() => summary.data)?.counts ?? {}) : {}
  const openCount = () =>
    Object.entries(counts())
      .filter(([status]) => isFeedbackOpen(status))
      .reduce((sum, [, n]) => sum + n, 0)
  const closedCount = () => (counts().resolved ?? 0) + (counts().closed ?? 0)
  const selectedReport = () =>
    selected.dataUpdatedAt > 0 ? untrack(() => selected.data) : undefined
  const startReportInChat = () => {
    if (!user()?.uid) return
    runAfterSurfaceLeave(() => {
      const uid = user()?.uid
      if (!uid) return
      const prompt = t(
        msg(
          "Help me draft a report about a problem or idea. Don't send it yet."
        )
      )
      const switchingFromThread = !!threads.activeThreadId()
      if (switchingFromThread) {
        queueComposerPrefill(uid, MAIN_SESSION_ID, prompt, {
          onBlocked: "discard",
        })
        threads.setActiveThreadId(null)
        requestNewChat()
      } else {
        requestNewChat()
        if (!compose.message().trim()) compose.setMessage(prompt)
      }
      requestAnimationFrame(() => compose.focusMainInput())
    })
  }

  return (
    <V2SettingsPage>
      <V2SettingsIntro
        title={<T>Feedback</T>}
        description={
          <T>
            Track your reports and replies from the Ditto team. Ask Ditto in
            chat to report a problem or suggest an improvement.
          </T>
        }
      />
      <Show when={summary.dataUpdatedAt > 0}>
        <p class="mt-2 text-xs text-muted-foreground">
          <T>
            <Var>{openCount()}</Var> open · <Var>{counts().draft ?? 0}</Var>{" "}
            drafts · <Var>{closedCount()}</Var> closed
          </T>
        </p>
      </Show>
      <Show when={reports.isSuccess}>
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
                aria-pressed={filter() === f.id}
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
      <Show when={reports.isError}>
        <ErrorState
          title={t(msg("Couldn't load your feedback"))}
          message={reports.error?.message ?? ""}
          onRetry={() => void reports.refetch()}
        />
      </Show>
      <Show when={reports.isSuccess && visible().length === 0}>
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
      <Show when={visible().length > 0}>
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
                    <FeedbackEngineeringBadge state={r.engineering?.state} />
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
    </V2SettingsPage>
  )
}

export default FeedbackTabContent
