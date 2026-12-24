import {
  CheckCircle2,
  CircleDot,
  ExternalLink,
  GitPullRequest,
  RefreshCw,
} from "lucide-solid"
import { type Component, createMemo, For, Show } from "solid-js"
import {
  formatPRCILabel,
  formatPRReviewLabel,
  formatPRStateBadge,
  type TrackedPullRequest,
} from "@/api/codeThreadState"
import { FLAG_DITTO_CODE_T3_PARITY } from "@/api/features"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  useCodeThreadState,
  useRefreshCodeThreadPRs,
  useSettleCodeThread,
} from "@/hooks/useCodeThreadState"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"

const PullRequestPill: Component<{ pr: TrackedPullRequest }> = (props) => {
  const badge = () => formatPRStateBadge(props.pr)
  const reviewLabel = () => formatPRReviewLabel(props.pr.reviewStatus)
  const ciLabel = () => formatPRCILabel(props.pr.ciStatus)
  const shortSha = () => props.pr.headSha.slice(0, 7)

  return (
    <a
      href={props.pr.url}
      target="_blank"
      rel="noopener noreferrer"
      class="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card/70 px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-muted/70"
      title={props.pr.title || props.pr.url}
      data-testid={`code-thread-pr-${props.pr.number}`}
    >
      <GitPullRequest class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span class="font-medium">
        {props.pr.repository}#{props.pr.number}
      </span>
      <Badge variant={badge().tone} class="px-1.5 py-0 text-[10px]">
        {badge().label}
      </Badge>
      <Show when={shortSha()}>
        <code class="font-mono text-[10px] text-muted-foreground">
          {shortSha()}
        </code>
      </Show>
      <Show when={reviewLabel()}>
        <span class="text-[11px] text-muted-foreground">{reviewLabel()}</span>
      </Show>
      <Show when={ciLabel()}>
        <span class="text-[11px] text-muted-foreground">{ciLabel()}</span>
      </Show>
      <ExternalLink class="h-3 w-3 shrink-0 text-muted-foreground" />
    </a>
  )
}

/**
 * CodeThreadStatusBar displays settle/unsettle state and live tracked GitHub PR
 * badges for Ditto Code threads when `ditto_code_t3_parity` is enabled.
 */
export const CodeThreadStatusBar: Component<{ threadId: string }> = (props) => {
  const t = useT()
  const parityEnabled = useFeature(FLAG_DITTO_CODE_T3_PARITY)
  const stateQuery = useCodeThreadState(() => props.threadId)
  const settleMutation = useSettleCodeThread()
  const refreshPRsMutation = useRefreshCodeThreadPRs()

  const state = createMemo(() =>
    stateQuery.isSuccess ? stateQuery.data : undefined
  )
  const hasVisibleContent = createMemo(() => {
    const s = state()
    if (!s) return false
    return Boolean(
      s.settled || s.activeJobId || s.latestJobId || s.pullRequests.length > 0
    )
  })

  const toggleSettled = () => {
    const s = state()
    if (!s || settleMutation.isPending) return
    settleMutation.mutate({ threadId: props.threadId, settle: !s.settled })
  }

  return (
    <Show when={parityEnabled() && hasVisibleContent()}>
      <div
        class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-1.5 text-xs"
        data-testid="code-thread-status-bar"
      >
        <div class="flex flex-wrap items-center gap-2">
          <Show
            when={state()?.settled}
            fallback={
              <Badge
                variant="outline"
                class="gap-1 text-[11px]"
                data-testid="code-thread-active-badge"
              >
                <CircleDot class="h-3 w-3 text-emerald-500" />
                <T>Active</T>
              </Badge>
            }
          >
            <Badge
              variant="secondary"
              class="gap-1 text-[11px]"
              data-testid="code-thread-settled-badge"
            >
              <CheckCircle2 class="h-3 w-3 text-muted-foreground" />
              <T>Settled</T>
            </Badge>
          </Show>

          <For each={state()?.pullRequests ?? []}>
            {(pr) => <PullRequestPill pr={pr} />}
          </For>
        </div>

        <div class="flex items-center gap-1.5">
          <Show when={(state()?.pullRequests.length ?? 0) > 0}>
            <Button
              size="sm"
              variant="ghost"
              class="h-6 px-2 text-xs"
              disabled={refreshPRsMutation.isPending}
              onClick={() => refreshPRsMutation.mutate(props.threadId)}
              aria-label={t(msg("Refresh pull request status"))}
            >
              <RefreshCw class="h-3 w-3" />
              <T>Refresh PRs</T>
            </Button>
          </Show>
          <Button
            size="sm"
            variant="outline"
            class="h-6 px-2 text-xs"
            disabled={settleMutation.isPending}
            onClick={toggleSettled}
            data-testid="code-thread-settle-toggle"
          >
            <Show when={state()?.settled} fallback={<T>Settle</T>}>
              <T>Unsettle</T>
            </Show>
          </Button>
        </div>
      </div>
    </Show>
  )
}

export default CodeThreadStatusBar
