import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  type JSX,
  on,
  onCleanup,
  Show,
  untrack,
} from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import {
  createRetainedQuery,
  formatNumber,
  formatRelative,
  formatUsd,
  useAuth,
  useQuery,
  useWorkspace,
} from "@heyditto/console-core";
import {
  inferenceAPI,
  reviewAPI,
  type ReviewAutofix,
  type ReviewFindingStatus,
  type ReviewRepository,
  type ReviewResult,
  type ReviewRun,
  type ReviewRunSettings,
  type ReviewRunAttempt,
  type ReviewRunTrigger,
  type ReviewSeverity,
} from "@heyditto/api-client";
import {
  Chip,
  CopyButton,
  EmptyState,
  KV,
  Notice,
  PageHeader,
  PageSkeleton,
  Pill,
  QueryView,
  Select,
  confirm,
  copyText,
  errorMessage,
  toast,
  guardedSwitch,
  roleDropped,
  scrollBehavior,
} from "@heyditto/console-ui";
import {
  Ban,
  Clipboard,
  Download,
  ExternalLink as ExternalIcon,
  FileSearch,
  GitPullRequest,
  Link2,
  Mail,
  RotateCcw,
  Settings2,
} from "lucide-solid";
import { useInvalidate } from "../hooks";
import {
  ReviewWorkspaceBar,
  useOtherWorkspaces,
  useReviewAccess,
  useSwitchWorkspace,
  noteLinkSwitch,
  LinkSwitchBanner,
} from "./context";
import { FindingsPanel } from "./Findings";
import { RecordedSwarm, ReviewSwarm } from "./Swarm";
import type { TraceState } from "./trace";
import { useRunTrace, type TraceConnection } from "./useRunTrace";
import {
  attemptCostUsd,
  attemptCount,
  attemptList,
  attemptsUsd,
  autofixFindingCount,
  autofixState,
  budgetEstimate,
  buildPatch,
  fixOffered,
  verdictLabel,
  STATUS_LABEL,
  facetStatus,
  statusBucket,
  worstCaption,
  OPEN_LIVES,
  earlierReviewOfHead,
  formatDuration,
  isLive,
  mailtoUrl,
  patchable,
  retryAdvice,
  retryRequest,
  repositoryNames,
  startedByLabel,
  runLink,
  stuckInfo,
  ranRepairs,
  republishRetry,
  retryKind,
  runLimits,
  reviewWindowText,
  isNetworkError,
  skippedTests,
  addingUpUsd,
  republishEntries,
  republishOf,
  runActivity,
  activityCsv,
  type ActivityEntry,
  runSettings,
  thresholdsLine,
  memberSafeResult,
  reviewSaveProblem,
  severityRank,
  unreviewedFiles,
  RUN_STATUS_LABEL,
  normalizeFindings,
  findingAnchor,
  whatChanged,
  type WhatChanged,
  type NormalizedFinding,
  pullRequestUrl,
  RUN_TRIGGER_LABEL,
  runCostUsd,
  runTotalCostUsd,
  runCounts,
  countsLine,
  runDurationSeconds,
  runTrigger,
  SEVERITIES,
  SEVERITY_LABEL,
  reviewUsd,
  HELD_LIVES,
  findingLife,
  runUnpublished,
  publicPreview,
  postedMarkers,
  summaryHeadline,
  SUMMARY_LIST_CAP,
  coverageFacts,
  earlierCommentMarkers,
  STUCK_LABEL,
  displayStatus,
  coverageLine,
  type PublicPreview,
  SUPERSEDED_TEXT,
  ciFailedCommit,
  ciUnconfirmedCommit,
  isRepairCommit,
  costLabel,
  reviewDataAvailable,
} from "./model";
import { useModelCatalog } from "../models/ModelPicker";
import { limitState, OverLimitNotice, SpendAgainstLimit } from "./limits";
import { markRunQueued, reviewKey, ReviewNotFound } from "./ReviewPage";
import {
  AppLink,
  ExternalLink,
  Figure,
  Markdown,
  downloadText,
  ReviewNavigation,
  reviewNow,
  reviewTime,
  reviewUtcTime,
  RunStatusChip,
  GlossaryTip,
  SeverityBadge,
  useReviewNavigate,
  InfoTip,
  PathList,
  PathParts,
  StepButtons,
  createSteps,
  isPhone,
  InlineCode,
  PhoneFold,
  sharedFolders,
} from "./ui";
import {
  hasPendingPost,
  isPostPending,
  markPostPending,
  onPostSettled,
  pendingPosts,
  pendingRetryMs,
  sendPost,
} from "./pendingPosts";
import { cleanText } from "./FindingFeedback";
import "./review.css";

const LIVE = new Set(["queued", "running", "publishing"]);

/** `/review/runs/$runId`: one review, its findings, fixes and evidence. */
export function ReviewRunPage(props: { runId: string; navigate?: (to: string) => void }) {
  const auth = useAuth();
  const workspace = useWorkspace();
  const uid = () => auth.user()?.userID ?? "";
  const access = useReviewAccess();
  /**
   * The workspace this page reads the run from. It follows the console's,
   * except when a person picks another workspace in the top bar: that means
   * "take me there", so the page opens that workspace's overview instead of
   * looking the run up where it does not live. The page's own switch (a run
   * link from another workspace) is expected and followed.
   */
  const queryClient = useQueryClient();
  const others = useOtherWorkspaces();
  const switchTo = useSwitchWorkspace();
  /**
   * The workspace this run was last read from. A revisit from another
   * workspace opens it there straight away (and switches the console, as the
   * first visit did) instead of a lookup that shows a skeleton each time.
   */
  const homeKey = () => ["review-run-home", uid(), props.runId];
  const home = queryClient.getQueryData<string>(homeKey());
  // Only a workspace the viewer still belongs to.
  const homeChoice =
    home !== undefined && home !== workspace.companyId()
      ? others().find((c) => c.companyId === home)
      : undefined;
  const start = homeChoice?.companyId;
  const [company, setCompany] = createSignal(start ?? workspace.companyId());
  let expected = start ?? workspace.companyId();
  let seen = workspace.selections?.() ?? 0;
  // Before the first render, so the page never shows the old workspace's
  // role and then swaps it (a remount the navigation audit catches).
  if (homeChoice)
    guardedSwitch(() => {
      noteLinkSwitch(homeChoice.name);
      switchTo(homeChoice.companyId);
    });
  createEffect(
    on(
      () => [workspace.companyId(), workspace.selections?.() ?? 0] as const,
      ([id, count]) => {
        const chosen = count !== seen;
        seen = count;
        if (id === company()) return;
        if (chosen && id !== expected) {
          (props.navigate ?? ((to: string) => window.location.assign(to)))("/review");
          return;
        }
        expected = id;
        setCompany(id);
      },
      { defer: true },
    ),
  );
  const detail = useQuery(() => ({
    queryKey: ["review-run", uid(), company(), props.runId],
    queryFn: () => reviewAPI.run(company(), props.runId),
    refetchInterval: (query) =>
      LIVE.has(query.state.data?.run.status ?? "") || query.state.data?.run.cancelRequested
        ? 4000
        : // A post Ditto is still confirming: read again after its retryAfterMs.
          hasPendingPost(props.runId)
          ? pendingRetryMs(props.runId)
          : false,
    retry: (count, error) => !isNotFound(error) && count < 2,
  }));
  createEffect(() => {
    if (detail.isSuccess && detail.data?.run)
      queryClient.setQueryData(["review-run-home", uid(), props.runId], company());
  });
  const list = useQuery(() => ({
    queryKey: reviewKey(uid(), company()),
    queryFn: () => reviewAPI.list(company()),
    enabled: detail.isSuccess,
  }));
  const siblings = createRetainedQuery({
    query: list,
    scope: () => `${uid()}:${company()}`,
  });
  // A link that chose another workspace than the one selected says so.
  let announced = false;
  createEffect(() => {
    if (announced || !workspace.linkedFrom?.()) return;
    if (workspace.companyId() && !workspace.activeCompany()) return;
    announced = true;
    toast.success(`Opened in ${access.workspaceName()}: the link names that workspace.`);
  });
  return (
    <ReviewNavigation value={props.navigate}>
      <div class="page rv-page rv-run-page">
        <Show
          when={!isNotFound(detail.error)}
          fallback={
            <RunElsewhere
              runId={props.runId}
              uid={uid()}
              onSwitch={(companyId) => (expected = companyId)}
            />
          }
        >
          <QueryView
            query={detail}
            scope={() => `${uid()}:${company()}:${props.runId}`}
            loading={<PageSkeleton rows={6} />}
            errorTitle="Could not load this review"
            errorLevel={1}
            errorBack={
              <nav class="crumbs" aria-label="Breadcrumb">
                <AppLink href="/review">Review</AppLink>
              </nav>
            }
          >
            {(data) => (
              <Show when={data().run} fallback={<ReviewNotFound what="Review" />}>
                <RunView
                  attempts={data().attempts}
                  siblings={siblings.data()?.runs}
                  names={repositoryNames(siblings.data() ?? {})}
                  removed={Boolean(
                    siblings.data() &&
                    !siblings.data()!.repositories.some((r) => r.id === data().run.repositoryId),
                  )}
                  run={data().run}
                  result={data().result ?? data().run.result ?? {}}
                  repository={data().repository}
                  canManage={workspace.canManage()}
                  companyId={company()}
                  uid={uid()}
                />
              </Show>
            )}
          </QueryView>
        </Show>
      </div>
    </ReviewNavigation>
  );
}

/**
 * A run link opened in the wrong workspace: look for the run in the viewer's
 * other workspaces and offer to switch, instead of a bare "not found".
 */
function RunElsewhere(props: {
  runId: string;
  uid: string;
  /** Called before the page switches workspace itself. */
  onSwitch: (companyId: string) => void;
}) {
  const access = useReviewAccess();
  const others = useOtherWorkspaces();
  const switchTo = useSwitchWorkspace();
  const navigate = useReviewNavigate();
  const owner = useQuery(() => ({
    queryKey: ["review-run-owner", props.uid, access.workspaceName(), props.runId],
    queryFn: async () => {
      let failed = false;
      for (const choice of others()) {
        try {
          await reviewAPI.run(choice.companyId, props.runId);
          return choice;
        } catch (cause) {
          if (!isNotFound(cause)) failed = true;
        }
      }
      if (failed) throw new Error("Some workspaces could not be checked.");
      return null;
    },
    retry: false,
  }));
  // Retained, not read directly: see NoMatch in ReviewPage.tsx.
  const lookup = createRetainedQuery({ query: owner, scope: () => props.runId });
  // A teammate's link opened in the wrong workspace: the viewer can open the
  // owning one, so go there (once) and say so, instead of asking for a tap.
  let switched = false;
  createEffect(() => {
    const found = lookup.data();
    if (!found || switched) return;
    switched = true;
    // A switch like any other: unsaved work elsewhere is asked about first.
    guardedSwitch(() => {
      noteLinkSwitch(found.name);
      props.onSwitch(found.companyId);
      switchTo(found.companyId);
    });
  });
  return (
    <section class="errbox rv-elsewhere" role="alert" data-testid="run-elsewhere">
      <div class="body">
        <h2>This review isn't in {access.workspaceName()}</h2>
        <Show
          when={lookup.data()}
          fallback={
            <p>
              {owner.isError
                ? "Some workspaces could not be checked. Try again."
                : !lookup.isReady()
                  ? "Looking in your other workspaces…"
                  : "It isn't in any workspace you can open. It may have been removed, or it belongs to an organization you're not a member of."}
            </p>
          }
        >
          {(found) => (
            <p>
              It belongs to <strong data-testid="run-owner-workspace">{found().name}</strong>.
              Review links open in the workspace that owns the repository.
            </p>
          )}
        </Show>
        <div class="cluster">
          <Show when={lookup.data()}>
            {(found) => (
              <Pill
                tone="coral"
                onClick={() => {
                  props.onSwitch(found().companyId);
                  switchTo(found().companyId);
                }}
                data-testid="switch-to-owner"
              >
                Switch to {found().name}
              </Pill>
            )}
          </Show>
          <Pill tone="ghost" onClick={() => navigate("/review")}>
            Back to Ditto Review
          </Pill>
        </div>
      </div>
    </section>
  );
}

/** An amount in whole credit units (1e-9 USD), the precision charges are billed in. */
const wholeCreditsUsd = (usd: number) => Math.round(usd * 1e9) / 1e9;

/**
 * A total and this attempt's part in the one money format. When they round
 * alike ($0.68 and $0.68) but differ, the part says what the earlier
 * attempts cost, so the two never read as the same amount.
 */
function distinctUsd(a: number, b: number): [string, string] {
  const total = reviewUsd(a);
  const part = reviewUsd(b);
  if (total !== part || Math.abs(a - b) < 1e-9) return [total, part];
  return [total, `${part} (earlier attempts ${reviewUsd(Math.max(0, a - b))})`];
}

/** Who did what on this run, for managers: from the run's own data, with a CSV. */
function ActivityCard(props: { entries: ActivityEntry[]; fileName: string }) {
  return (
    <details class="rv-card rv-activity" data-testid="run-activity">
      <summary>
        <strong>Activity</strong>{" "}
        <span class="tiny muted">
          {props.entries.length} {props.entries.length === 1 ? "entry" : "entries"}
        </span>
      </summary>
      <ol class="tiny rv-activity-list">
        <For each={props.entries}>
          {(entry) => (
            <li>
              <When at={entry.at || null} /> ·{" "}
              <Show when={entry.who}>
                <strong>{entry.who}</strong>:{" "}
              </Show>
              <bdi class="rv-user-text" dir="auto">
                {cleanText(entry.what)}
              </bdi>
            </li>
          )}
        </For>
      </ol>
      <p class="tiny muted">
        From this run's data; settings changes aren't logged yet.{" "}
        <button
          type="button"
          class="text-link"
          onClick={() => downloadText(props.fileName, activityCsv(props.entries))}
          data-testid="activity-csv"
        >
          Download CSV
        </button>
      </p>
    </details>
  );
}

/** One console republish, nested under the attempt whose review it posted again. */
function RepublishLine(props: { entry: ReviewRunAttempt }) {
  return (
    <span class="rv-republish tiny muted" data-testid="attempt-republish">
      <br />↳ posted again from the console (no new review, nothing charged)
      <Show when={props.entry.startedAt ?? props.entry.finishedAt}>
        {(at) => (
          <>
            {" "}
            · <When at={at()} />
          </>
        )}
      </Show>
      <Show when={props.entry.cancelledBy?.name}>
        {(who) => <> · the attempt had been cancelled by {who()}</>}
      </Show>
      <Show when={props.entry.error}>{(error) => <> · before it: {error()}</>}</Show>
    </span>
  );
}

/** A run's cost, or why there is no figure: never "$0.00" for spend nobody recorded. */

export const isNotFound = (error: unknown) =>
  Boolean(error && typeof error === "object" && (error as { status?: number }).status === 404);

type RunState = "live" | "v1" | "stopped" | "done";

function RunView(props: {
  run: ReviewRun;
  /** The detail's attempt history. */
  attempts?: ReviewRunAttempt[];
  /** Other runs in this workspace (the overview list), to find newer reviews of this PR. */
  siblings?: ReviewRun[];
  /** The repository was removed from Ditto Review: no settings to link to. */
  removed?: boolean;
  /** Repository names, removed ones included, to match a re-added repository's history. */
  names?: Record<string, string>;
  result: ReviewResult;
  repository: ReviewRepository;
  canManage: boolean;
  companyId: string;
  uid: string;
}) {
  const invalidate = useInvalidate();
  const navigate = useReviewNavigate();
  const access = useReviewAccess();
  const [retrying, setRetrying] = createSignal(false);
  /** Earlier attempts of this run (retries), as the API records them. */
  const attempts = () => attemptList(props.run, props.attempts);
  /** Console republishes of a failed publication: sub-entries of their attempt. */
  const republishes = () => republishEntries(props.attempts);
  const republishesOf = (n: number) => republishes().filter((r) => republishOf(r) === n);
  /** The attempt this page shows: after every replaced one. */
  const attemptNumber = () =>
    Math.max(attemptCount(props.run), ...attempts().map((a) => a.attempt ?? 0), attempts().length) +
    1;
  // The review's sub-agents: live while it runs, recorded once it is over.
  // Declared after the attempts: the trace reads which attempt is on view.
  const runTrace = useRunTrace({
    companyId: () => props.companyId,
    runId: () => props.run.id,
    live: () => isLive(props.run.status),
    result: () => props.result,
    attempt: () => attemptNumber(),
    // The stream heard about a status change before the next poll would.
    onStatus: (status) => {
      if (status !== props.run.status)
        void invalidate(["review-run", props.uid, props.companyId, props.run.id]);
    },
  });
  // A retry or cancel confirmation cannot act once the role drops to member.
  createEffect(
    on(
      () => props.canManage,
      (can, was) => {
        if (!was || can) return;
        roleDropped();
      },
      { defer: true },
    ),
  );
  // A #finding-… link to a finding this run does not have: said at the top.
  const [missingFinding, setMissingFinding] = createSignal(false);
  let missingNote: HTMLParagraphElement | undefined;
  createEffect(
    on(
      missingFinding,
      (missing) => {
        if (!missing) return;
        requestAnimationFrame(() => {
          if (typeof missingNote?.scrollIntoView === "function")
            missingNote.scrollIntoView({ block: "center" });
          missingNote?.focus({ preventScroll: true });
        });
      },
      { defer: true },
    ),
  );
  const [findingRequest, setFindingRequest] = createSignal<
    { statuses: ReviewFindingStatus[]; at: number } | undefined
  >();
  /**
   * An earlier attempt whose findings this page shows instead of the current
   * one's (attempt history → "View its findings"); null is the current one.
   */
  // The attempt on view is in the URL (?attempt=N, 1-based), so it can be linked.
  const attemptInUrl = () => {
    if (typeof window === "undefined") return null;
    const n = Number(new URL(window.location.href).searchParams.get("attempt"));
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const [viewing, setViewingSignal] = createSignal<number | null>(null);
  const setViewing = (index: number | null) => {
    setViewingSignal(index);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const attempt = index === null ? undefined : attempts()[index];
    if (attempt) url.searchParams.set("attempt", String(attempt.attempt ?? index! + 1));
    else url.searchParams.delete("attempt");
    window.history.replaceState(window.history.state, "", url.href);
  };
  createEffect(() => {
    const wanted = attemptInUrl();
    if (wanted === null || viewing() !== null) return;
    const index = attempts().findIndex((a, i) => (a.attempt ?? i + 1) === wanted);
    if (index >= 0) setViewingSignal(index);
  });
  const viewed = () => {
    const index = viewing();
    return index === null ? undefined : attempts()[index];
  };
  /**
   * The attempt on view, as a result: its own models, tokens, usage and
   * charge (the archived entry keeps them even without findings), never the
   * current attempt's. Unknown figures stay unknown.
   */
  const viewedResult = (): ReviewResult | undefined => {
    const a = viewed() as
      | (ReviewRunAttempt & {
          models?: ReviewResult["models"];
          inputTokens?: number;
          outputTokens?: number;
          usage?: ReviewResult["usage"];
        })
      | undefined;
    if (!a) return undefined;
    const base = a.result ?? {};
    return {
      ...base,
      models: base.models ?? a.models,
      inputTokens: base.inputTokens ?? a.inputTokens,
      outputTokens: base.outputTokens ?? a.outputTokens,
      usage: base.usage ?? a.usage,
      costUsd: attemptCostUsd(props.run, a) ?? undefined,
    };
  };
  // A member's view is code-hidden by the backend; the console applies the
  // same rule again, so a payload that still carried code (an older or buggy
  // backend) is never rendered or copied.
  const shown = (): ReviewResult => {
    const base = viewedResult() ?? props.result;
    return props.run.codeHidden ? memberSafeResult(base) : base;
  };
  // One source for every surface: the backend's statuses as normalized
  // (`already_on_pr` included); nothing is inferred from markers.
  const findings = createMemo(() => normalizeFindings(shown()));
  /**
   * The settings the attempt on view started with, or null when the backend
   * doesn't record them: then no threshold is shown as the run's.
   */
  const atTheTime = () => runSettings(viewed() ?? props.run);
  /** Comments earlier reviews of this PR left on it (they stand whatever this run's thresholds). */
  const earlierOnPr = createMemo(() =>
    earlierCommentMarkers(
      props.siblings ?? [],
      props.run,
      // This run's earlier attempts (a re-review of the same commit): only
      // those before the attempt on view.
      { [props.run.id]: viewing() === null ? attempts() : attempts().slice(0, viewing()!) },
    ),
  );
  // Counts, "in the summary" and every card from one status function
  // (findingLife), with the attempt's own settings.
  const counts = createMemo(() =>
    runCounts(
      {
        summary: viewed() ? viewed()!.summary : props.run.summary,
        result: shown(),
        // The status decides "would have posted" (a superseded run posted
        // nothing): the header, the chips and the list agree (round 13 D4).
        status: viewed() ? String(viewed()!.status ?? props.run.status) : props.run.status,
      },
      normalizeFindings(shown()).length ? findings() : undefined,
      atTheTime(),
      earlierOnPr(),
    ),
  );
  /** The repository as this attempt saw it: its snapshot over today's settings. */
  const runRepository = (): ReviewRepository => {
    const snapshot = atTheTime();
    return snapshot ? ({ ...props.repository, ...snapshot } as ReviewRepository) : props.repository;
  };
  /** Each finding's standing (findingLife), with this attempt's settings. */
  const unpublished = () => runUnpublished(props.run);
  const lives = createMemo(() =>
    findings().map((f) => ({
      f,
      life: findingLife(f, {
        settings: atTheTime(),
        unpublished: unpublished(),
        earlierOnPr: earlierOnPr(),
      }),
    })),
  );
  /** Worst severity among what this attempt posted inline and still stands (not dismissed). */
  const worstPosted = createMemo(
    () =>
      SEVERITIES.find((severity) =>
        lives().some((x) => x.life === "posted" && x.f.severity === severity),
      ) ?? "",
  );
  /** How many findings the list's status filter puts in this bucket (facetStatus). */
  const facetCount = (status: "posted" | "withheld" | "duplicate") =>
    findings().filter((f) => statusBucket(f) === status).length;
  /** The worst severity among findings not on GitHub, or "". */
  const worstKeptOff = (): ReviewSeverity | "" =>
    SEVERITIES.find((severity) =>
      lives().some((x) => HELD_LIVES.has(x.life) && x.f.severity === severity),
    ) ?? "";
  /** Withheld findings the summary review lists under Additional findings. */
  // Only with the run's own settings: today's say nothing about this summary.
  const summaryOnly = () => counts().summary ?? 0;
  const fullName = () => props.repository?.fullName ?? "";
  const shortName = () => fullName().split("/").pop() || "repository";
  const title = () =>
    props.run.prTitle || props.result.summary?.title || `Pull request #${props.run.prNumber}`;
  const cost = () => runTotalCostUsd({ ...props.run, result: props.result }, attempts());
  /** This attempt's own charge: the total less its earlier attempts. */
  /**
   * The backend itemizes only the last five attempts, while the run's charge
   * sums all of them: attempts beyond those five are "earlier, not itemized".
   */
  const hiddenAttempts = () => Math.max(0, attemptCount(props.run) - attempts().length);
  /** CI repair keys bill this run too, not itemized: said wherever their spend lands. */
  const repairs = () => ranRepairs(props.run);
  /**
   * This attempt's own charge, or null when it is not known: older attempts
   * are unitemized and this attempt reports no cost of its own (a v1 row).
   */
  const thisAttemptUsd = (): number | null => {
    // An unknown history total does not erase this attempt's own recorded cost.
    if (cost() === null)
      return typeof props.result.costUsd === "number" ? props.result.costUsd : null;
    // Whole credit units: total minus earlier attempts in floating point left
    // ~1e-18 for a skip that cost exactly nothing, shown as "<$0.0001"
    // (DITTO-798).
    const rest = Math.max(0, wholeCreditsUsd((cost() ?? 0) - attemptsUsd(props.run, attempts())));
    if (!hiddenAttempts()) return rest;
    // With older attempts unitemized, this attempt is what its own result reports.
    return typeof props.result.costUsd === "number" ? Math.min(rest, props.result.costUsd) : null;
  };
  /** Everything billed before this attempt: itemized attempts and the unitemized rest. */
  const earlierUsd = () => Math.max(0, (cost() ?? 0) - (thisAttemptUsd() ?? 0));
  const unitemizedUsd = () => Math.max(0, earlierUsd() - attemptsUsd(props.run, attempts()));
  /** The review and verifier models' parts, when the result carries them. */
  const split = () => {
    const usage = props.result.usage;
    return usage?.review && usage.verify ? { review: usage.review, verify: usage.verify } : null;
  };
  const state = (): RunState =>
    isLive(props.run.status)
      ? "live"
      : !props.result.engineVersion &&
          (props.result.findings ?? []).some((f) => typeof f.verification === "string")
        ? "v1"
        : props.run.status === "failed" ||
            props.run.status === "partial" ||
            props.run.status === "cancelled"
          ? "stopped"
          : "done";
  /** Held for contributor approval: Retry approves the commit. */
  const approvalHeld = () =>
    props.run.status === "skipped" && props.run.skipKind === "approval_required";
  const retryStatus = () =>
    (props.run.status === "failed" ||
      props.run.status === "partial" ||
      props.run.status === "cancelled" ||
      // Spend controls: a skipped run can be retried once there is room.
      props.run.status === "skipped") &&
    !prClosed();
  /**
   * Today's settings, not the run's snapshot: a paused repository runs nothing,
   * a retry included, and the backend refuses it (409, DITTO-798).
   */
  const paused = () => props.repository?.enabled === false;
  const retryable = () => retryStatus() && !paused();
  /**
   * The budget to suggest after a budget stop: the settings page's
   * recommendation (same formula, same history), priced at the model that ran.
   */
  const catalog = useModelCatalog();
  const recommendedBudget = createMemo(() => {
    const row = catalog.index().byId.get(props.result.models?.review ?? "");
    if (!row || row.inputPerMillion === null || row.outputPerMillion === null) return undefined;
    const runs = [
      { ...props.run, result: props.result },
      ...(props.siblings ?? []).filter(
        (run) => run.repositoryId === props.run.repositoryId && run.id !== props.run.id,
      ),
    ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return budgetEstimate(
      runs,
      { inputPerMillion: row.inputPerMillion, outputPerMillion: row.outputPerMillion },
      (props.repository?.budgetCents ?? 100) / 100,
      props.result.models?.review,
    ).recommendedUsd;
  });
  // Advice follows the current attempt's outcome: a skip's advice is its
  // skipKind (on the skip notice), never a budget or time-limit tip read from
  // its text; a bigger per-run budget makes a monthly-budget skip likelier.
  const advice = () =>
    props.run.status === "skipped"
      ? null
      : retryAdvice(props.run.error, props.repository, recommendedBudget());
  /** The review endpoint's balance against its limit (a retry past it is refused). */
  const endpoints = useQuery(() => ({
    queryKey: ["review-endpoints", props.uid, props.companyId],
    queryFn: () => inferenceAPI.list(props.companyId),
    staleTime: 30_000,
  }));
  const endpointList = createRetainedQuery({
    query: endpoints,
    scope: () => `${props.uid}:${props.companyId}`,
  });
  const limits = () =>
    limitState(
      props.repository,
      endpointList.data()?.endpoints.find((ep) => ep.id === props.repository?.endpointId),
    );
  /** For a budget stop: the 90% point, the budget, and what this attempt spent. */
  const budgetStop = () => {
    const match = /\$(\d+(?:\.\d+)?)\s+budget/i.exec(props.run.error);
    if (!match || !/budget/i.test(props.run.error)) return null;
    const budget = Number(match[1]);
    const spent = typeof props.result.costUsd === "number" ? props.result.costUsd : null;
    return {
      budget: formatUsd(budget),
      at: formatUsd(budget * 0.9),
      spent: reviewUsd(spent, "an unrecorded amount"),
    };
  };
  const settingsHref = (section: string): string | undefined =>
    props.removed ? undefined : settingsPath(section);
  const settingsPath = (section: string) =>
    `/review/repositories/${encodeURIComponent(props.run.repositoryId)}#review-${section}`;
  const link = () => runLink(window.location.origin, props.run.id, props.companyId);
  const copyLink = async () => {
    if (await copyText(link())) toast.success("Link to this review copied");
    else toast.error("Copy failed");
  };
  const [cancelling, setCancelling] = createSignal(false);
  /** Why the last cancel was refused (a 409), shown until the run moves on. */
  const [cancelError, setCancelError] = createSignal("");
  const cancel = () =>
    confirm({
      managerOnly: true,
      title: `Cancel the review of #${props.run.prNumber}?`,
      body: () => (
        <p data-testid="cancel-explained">
          A queued review stops at once. A running one stops within about a minute: Ditto ends the
          engine call and publishes nothing. If Ditto is already posting to GitHub, it can no longer
          be cancelled. Inference already used is still billed. You can retry it afterwards.
        </p>
      ),
      cancelLabel: "Keep it running",
      confirmLabel: "Cancel review",
      danger: true,
      onConfirm: async () => {
        setCancelling(true);
        setCancelError("");
        try {
          const { status } = await reviewAPI.cancel(props.companyId, props.run.id);
          toast.success(
            status === "cancelled"
              ? "Review cancelled"
              : "Cancelling: the review stops within about a minute",
          );
        } catch (cause) {
          // Never silent: the backend's reason (already posting, opening a
          // repair PR, finished) stays in the dialog and on the page.
          const message = errorMessage(cause, "The review could not be cancelled.");
          setCancelError(message);
          throw new Error(message);
        } finally {
          setCancelling(false);
          await invalidate(
            ["review-run", props.uid, props.companyId, props.run.id],
            reviewKey(props.uid, props.companyId),
          );
        }
      },
    });
  /** Autofix is babysitting CI on this finished run. */
  const watching = () =>
    !isLive(props.run.status) &&
    (autofix()?.state === "ci_pending" || autofix()?.state === "ci_fixing");
  const stopWatch = () =>
    confirm({
      managerOnly: true,
      title: `Stop watching CI on #${props.run.prNumber}?`,
      body: () => (
        <p>
          Ditto stops watching this pull request's checks: no repair pull request will be opened for
          a failure. Fixes already pushed stay on the branch.
        </p>
      ),
      cancelLabel: "Keep watching",
      confirmLabel: "Stop CI watch",
      danger: true,
      onConfirm: async () => {
        setCancelling(true);
        setCancelError("");
        try {
          const response = await reviewAPI.cancel(props.companyId, props.run.id);
          toast.success(response.watchCancelled ? "CI watch stopped" : "Nothing was running");
        } catch (cause) {
          const message = errorMessage(cause, "The CI watch could not be stopped.");
          setCancelError(message);
          throw new Error(message);
        } finally {
          setCancelling(false);
          await invalidate(
            ["review-run", props.uid, props.companyId, props.run.id],
            reviewKey(props.uid, props.companyId),
          );
        }
      },
    });
  /**
   * An earlier finished review of this same commit (a re-review spent a new
   * budget): an earlier attempt of this run (the backend re-runs the run of a
   * head), or, from older backends, another run of the same head.
   */
  const earlierAttempt = createMemo(() =>
    [...attempts()].reverse().find((a) => a.status === "completed" || a.status === "partial"),
  );
  const earlier = createMemo(() =>
    earlierReviewOfHead(props.siblings ?? [], props.run, props.names ?? {}),
  );
  const skippedFiles = createMemo(() =>
    props.run.status === "partial" ? unreviewedFiles(props.result) : [],
  );
  const autofix = () => autofixState(props.run);
  /** finding id → the autofix commit that applied it (when the commits name findings). */
  const appliedBy = createMemo(() => {
    const map: Record<string, string> = {};
    for (const commit of autofix()?.commits ?? [])
      if (!isRepairCommit(commit) && Array.isArray(commit.findings))
        for (const id of commit.findings) map[id] = commit.sha;
    return map;
  });
  /** The pushed autofix commit CI failed on (its state says so): its fixes aren't "fixed". */
  const ciFailedOn = () => ciFailedCommit(props.run);
  const ciUnavailableOn = () =>
    autofixState(props.run)?.state === "ci_unavailable"
      ? ciUnconfirmedCommit(props.run)
      : undefined;
  /**
   * Autofix pushed commits that say how many fixes they hold but not which
   * (older rows record a count): nothing can be called "not yet applied".
   */
  const appliedUnknown = () =>
    (autofix()?.commits ?? []).some(
      (commit) => !isRepairCommit(commit) && !Array.isArray(commit.findings),
    );
  /** "1 fix not yet applied · 3 already in cea676f": what the run patch holds. */
  const patchContents = () => {
    if (appliedUnknown())
      return "Autofix already pushed fixes to this pull request; check the branch before applying these";
    // The same split the Autofix card uses: this review's own posted fixes,
    // and fixes from earlier comments still on the PR (autofix applies only
    // the first; the .patch holds both).
    const pending = findings().filter((f) => fixOffered(f) && !appliedBy()[f.id]);
    const own = pending.filter((f) => f.status === "posted").length;
    const earlier = pending.length - own;
    const bySha = new Map<string, number>();
    for (const sha of Object.values(appliedBy())) bySha.set(sha, (bySha.get(sha) ?? 0) + 1);
    const parts = [
      earlier
        ? `${pending.length} ${pending.length === 1 ? "fix" : "fixes"} not yet applied (${earlier} from earlier comments still on the PR)`
        : `${pending.length} ${pending.length === 1 ? "fix" : "fixes"} not yet applied`,
    ];
    for (const [sha, n] of bySha) parts.push(`${n} already in ${sha.slice(0, 7)}`);
    return parts.join(" · ");
  };
  /** A newer review of the same pull request, for superseded and older runs. */
  /** Later reviews of this pull request, newest first. */
  const later = createMemo(() =>
    (props.siblings ?? [])
      .filter(
        (run) =>
          run.id !== props.run.id &&
          run.repositoryId === props.run.repositoryId &&
          run.prNumber === props.run.prNumber &&
          Date.parse(run.createdAt) > Date.parse(props.run.createdAt),
      )
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
  );
  /** The newest review of this PR (what it says now about these findings). */
  const newer = () => later()[0];
  /** The review right after this one (the push that superseded it). */
  const nextAfter = () => later().at(-1);
  /**
   * For an older review: what the newest review of this PR says about each of
   * its findings (the What changed rules, by marker): still found, not found
   * with its file re-read, not re-checked, or its fix committed.
   */
  const recheck = createMemo(() => {
    const later = newer();
    const out = new Map<string, string>();
    if (!later || !Array.isArray(later.result?.findings)) return out;
    const sha = later.headSha.slice(0, 7);
    const applied = new Set<string>();
    for (const commit of autofixState(props.run)?.commits ?? [])
      if (Array.isArray(commit.findings)) for (const id of commit.findings) applied.add(String(id));
    // The newer run as the list carries it: no settings on main, so a
    // summary-eligible finding is "maybe in the summary", never claimed.
    const d = whatChanged(
      normalizeFindings(later.result),
      findings(),
      applied,
      later.result,
      runSettings(later),
      runUnpublished(later),
    );
    for (const c of d.stillOpen) if (c.before) out.set(c.before.id, `Still found at ${sha}`);
    for (const c of d.stillKeptOff)
      if (c.before) out.set(c.before.id, `Still found at ${sha}, not on GitHub`);
    for (const c of d.dismissed) if (c.before) out.set(c.before.id, `Dismissed at ${sha}`);
    for (const c of d.notIssues) if (c.before) out.set(c.before.id, `Not an issue at ${sha}`);
    for (const c of d.notFound)
      out.set(c.finding.id, `Not found at ${sha} (its file was reviewed again)`);
    for (const c of d.notRechecked)
      out.set(c.finding.id, `Not re-checked at ${sha} (its file wasn't reviewed again)`);
    for (const c of d.fixCommitted) out.set(c.finding.id, "Fix committed by autofix");
    return out;
  });
  /**
   * The review of an earlier head of this pull request to compare with: the
   * latest COMPLETE one (it reviewed every file it selected, and published).
   * Only when there is none, the latest one, which the card then names as
   * incomplete (a superseded or partial review would make "New" overstate).
   */
  const earlierHead = createMemo(() => {
    const earlier = (props.siblings ?? [])
      .filter(
        (run) =>
          run.id !== props.run.id &&
          run.repositoryId === props.run.repositoryId &&
          run.prNumber === props.run.prNumber &&
          run.headSha !== props.run.headSha &&
          Date.parse(run.createdAt) < Date.parse(props.run.createdAt) &&
          Array.isArray(run.result?.findings),
      )
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return earlier.find((run) => baselineComplete(run)) ?? earlier[0];
  });
  /** The attempt this one replaced, when its result was kept. */
  const replacedAttempt = createMemo(() =>
    [...attempts()].reverse().find((a) => Array.isArray(a.result?.findings)),
  );
  /** A #finding-… link to a finding of another review of this PR (found there, not here). */
  const missingFrom = createMemo(() => {
    if (!missingFinding() || typeof window === "undefined") return undefined;
    const hash = window.location.hash.slice(1);
    for (const run of props.siblings ?? []) {
      if (run.id === props.run.id || run.prNumber !== props.run.prNumber) continue;
      const found = normalizeFindings(run.result).find((f) => findingAnchor(f.id) === hash);
      if (found) return { run, finding: found };
    }
    return undefined;
  });
  const client = useQueryClient();
  /**
   * Post a withheld finding (CONTRACT.md "Post a withheld finding"): the
   * finding is updated in place from the answer, then the detail refetches.
   * Errors go back to the card, which says what can be done.
   */
  const postFinding = async (finding: NormalizedFinding) => {
    // One send for every surface (pendingPosts.ts): a 202 is pending, never posted.
    const outcome = await sendPost(props.companyId, props.run.id, finding.id, {
      prUrl: prUrl(),
      title: finding.title,
    });
    if (outcome.kind === "pending") {
      toast.success(outcome.message);
      await invalidate(["review-run", props.uid, props.companyId, props.run.id]);
      return;
    }
    client.setQueryData(
      ["review-run", props.uid, props.companyId, props.run.id],
      (detail: { result?: ReviewResult } | undefined) =>
        detail?.result
          ? {
              ...detail,
              result: {
                ...detail.result,
                findings: (detail.result.findings ?? []).map((f) =>
                  f.id === finding.id
                    ? {
                        ...f,
                        status: "posted" as const,
                        withheldReason: "" as const,
                        commentUrl: outcome.commentUrl,
                        postedBy: outcome.postedBy,
                        postedAt: outcome.postedAt,
                        canPost: false,
                      }
                    : f,
                ),
              },
            }
          : detail,
    );
    toast.success(
      `${outcome.alreadyPosted ? "Already on" : "Posted to"} #${props.run.prNumber}: "${finding.title}"${
        outcome.summaryUpdated === false
          ? ". The PR summary wasn't updated; it will refresh on the next review."
          : ""
      }`,
    );
    await invalidate(
      ["review-run", props.uid, props.companyId, props.run.id],
      reviewKey(props.uid, props.companyId),
    );
  };
  /**
   * This run's pending posts, judged by the backend's run view:
   * - posted: confirmed;
   * - withheld and postable again (the backend says so): not posted;
   * - no longer pending, neither posted nor postable (a newer review owns
   *   the PR, say): unknown, so "check the PR";
   * - past the deadline (retryAfterMs × 24, at most 3 minutes, checked on a
   *   wall-clock tick): one last read, then the same verdicts.
   * Leaving the page stops the reads (the query has no observer).
   */
  /** What the backend said about each pending post (its 202 message). */
  const pendingMessages = createMemo(() => {
    const out = new Map<string, string>();
    for (const entry of Object.values(pendingPosts()))
      if (entry.runId === props.run.id && entry.message) out.set(entry.findingId, entry.message);
    return out;
  });
  const pendingPostIds = createMemo(() => {
    const ids = new Set<string>();
    for (const entry of Object.values(pendingPosts()))
      if (entry.runId === props.run.id) ids.add(entry.findingId);
    return ids;
  });
  const prUrl = () => pullRequestUrl(fullName(), props.run.prNumber);
  // Settling is pendingPosts' (one checker for every surface, reading the
  // run's current attempt by finding id): this page only shows it, and
  // refreshes its view when a post of this run settles.
  onCleanup(
    onPostSettled((runId) => {
      if (runId === props.run.id)
        void invalidate(["review-run", props.uid, props.companyId, props.run.id]);
    }),
  );
  // The current attempt's view says pending without a post from this tab (a
  // reload, another tab): the checker takes it, with the same deadline.
  createEffect(() => {
    if (viewed()) return;
    for (const f of normalizeFindings(props.result))
      if (f.postPending && !isPostPending(props.run.id, f.id))
        markPostPending(props.companyId, props.run.id, f.id, {
          flagged: true,
          fromView: true,
          prUrl: prUrl(),
          title: f.title,
        });
  });
  /** Review the pull request's latest push (a post refused because this head is old). */
  const reviewLatest = () =>
    confirm({
      managerOnly: true,
      title: `Review #${props.run.prNumber} at its latest push?`,
      body: () => (
        <p>
          This review is for an older commit, so its findings can't be posted. A review of the
          latest push spends a new budget; post from that review once it finishes.
        </p>
      ),
      confirmLabel: "Review the latest push",
      onConfirm: async () => {
        try {
          const started = await reviewAPI.reviewPull(
            props.companyId,
            props.run.repositoryId,
            props.run.prNumber,
          );
          markRunQueued(client, ["review-run", props.uid, props.companyId, started.runId]);
          navigate(`/review/runs/${encodeURIComponent(started.runId)}`);
        } catch (cause) {
          throw new Error(reviewSaveProblem(cause));
        }
      },
    });
  /** A failure GitHub caused by the pull request state: retrying cannot help. */
  const prClosed = () =>
    /pull request (was )?(closed|merged)/i.test(props.run.error) ||
    /closed before/i.test(props.run.error);
  const patchName = () => `${shortName()}-${props.run.prNumber}-ditto-fixes.patch`;
  const patch = createMemo(() =>
    buildPatch(
      // Posted now, or already on the PR from an earlier attempt: a re-review
      // keeps its patch.
      findings().filter((f) => fixOffered(f) && !appliedBy()[f.id]),
      {
        source: `${fullName()}#${props.run.prNumber} at ${props.run.headSha.slice(0, 7)}`,
        filename: patchName(),
      },
    ),
  );
  const retry = async () => {
    const answer = await reviewAPI.retry(props.companyId, props.run.id);
    // What the backend did decides the toast, not what the page guessed.
    const repost = answer?.reusedResult === true;
    if (answer?.status === "skipped")
      toast.error("The retry was skipped before any model was called. The reason is on this page.");
    else
      toast.success(
        repost
          ? "Posting the finished review again (no new charge)"
          : "Review queued again with a fresh budget",
      );
    await invalidate(
      ["review-run", props.uid, props.companyId, props.run.id],
      reviewKey(props.uid, props.companyId),
    );
    // The Retry button is gone: continue from the new state, not <body>.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const next =
          document.querySelector<HTMLElement>("[data-testid=cancel-run]") ??
          document.querySelector<HTMLElement>("[data-testid=run-waiting] h2") ??
          document.querySelector<HTMLElement>("#main h1");
        if (!next) return;
        if (!next.matches("button, a") && !next.hasAttribute("tabindex"))
          next.setAttribute("tabindex", "-1");
        if (document.activeElement === document.body || !document.activeElement?.isConnected)
          next.focus({ preventScroll: true });
      }),
    );
  };
  const confirmRetry = () => {
    // Plain values, read now: the dialog body is built outside this
    // component's owner, so it must not contain reactive reads.
    const sha = props.run.headSha.slice(0, 7);
    const budget = formatUsd((props.repository?.budgetCents ?? 100) / 100);
    const spent = reviewUsd(cost(), "cost");
    const partial = props.run.status === "partial";
    // Nothing billed: nothing to refund, so nothing to say about refunds.
    const refund =
      cost() === 0
        ? "The earlier attempt cost nothing."
        : `The earlier attempt's ${spent} is not refunded.`;
    const warning = advice()?.text ?? "";
    // Posting a finished review again calls no model: nothing a limit can refuse.
    const kind = retryKind(props.run, props.result);
    const repost = kind === "repost";
    const limitNow = repost ? null : limits();
    const canManage = props.canManage;
    const budgetHref = settingsHref("monthly-budget");
    const approval = approvalHeld();
    confirm({
      managerOnly: true,
      title: approval
        ? `Approve the review of #${props.run.prNumber}?`
        : repost
          ? `Post the review of #${props.run.prNumber} again?`
          : `Retry the review of #${props.run.prNumber}?`,
      body: () => (
        <div class="stack-sm">
          {approval ? (
            <p data-testid="retry-approval">
              #{props.run.prNumber} is from an outside contributor. Approving reviews commit{" "}
              <code>{sha}</code> (up to {budget}) and records your approval of it; a later push
              needs approval again.
            </p>
          ) : repost ? (
            <p data-testid="retry-repost">
              Ditto posts the finished review of <code>{sha}</code> to GitHub again. It reuses the
              stored result: no model is called and nothing more is charged.
            </p>
          ) : kind === "maybe" ? (
            <p data-testid="retry-maybe">
              Retry may re-post the finished review of <code>{sha}</code> at no cost (when posting
              it was what failed), or run a new review within the {budget} budget. {refund}
            </p>
          ) : (
            <p>
              Retry reviews the whole pull request again at <code>{sha}</code> (up to {budget}),
              {partial ? " not only the files it skipped," : ""} from the start. {refund}
            </p>
          )}
          {warning ? (
            <p class="rv-warn" data-testid="retry-warning">
              {warning}
            </p>
          ) : null}
          <p class="tiny muted" data-testid="retry-trigger">
            The retry is recorded as a Manual review started by you (the earlier attempts keep their
            trigger).
          </p>
          <OverLimitNotice
            state={limitNow}
            subject="This retry"
            testid="retry-over-limit"
            canManage={canManage}
            budgetHref={budgetHref}
          />
        </div>
      ),
      confirmLabel: approval ? "Approve and run" : repost ? "Post again" : "Retry review",
      onConfirm: async () => {
        const before = {
          status: props.run.status,
          createdAt: props.run.createdAt,
          id: props.run.id,
          companyId: props.companyId,
        };
        setRetrying(true);
        try {
          await retry();
        } catch (cause) {
          if (isNetworkError(cause)) {
            if (repost)
              throw new Error(
                "The post could not be confirmed. Check the pull request on GitHub before posting again.",
              );
            // No answer: read the run again before saying anything about it.
            const now = await reviewAPI.run(before.companyId, before.id).catch(() => null);
            if (!now)
              throw new Error(
                "Couldn't reach Ditto, so it can't tell whether the retry was queued. Reload this page to see the review's status.",
              );
            const went =
              now.run.status !== before.status ||
              (now.run.createdAt ?? "") !== (before.createdAt ?? "");
            await invalidate(
              ["review-run", props.uid, props.companyId, props.run.id],
              reviewKey(props.uid, props.companyId),
            );
            if (went) {
              toast.success("The retry went through: the review is queued again.");
              return;
            }
            throw new Error("Couldn't reach Ditto. Nothing was queued or charged. Try again.");
          }
          // Said in the dialog in words a person can act on (a 403: not a manager).
          throw new Error(reviewSaveProblem(cause));
        } finally {
          setRetrying(false);
        }
      },
    });
  };
  /** A ready-to-send request for an owner or admin: an email, or a message to paste anywhere. */
  const request = createMemo(() =>
    retryRequest({
      managers: access.contacts(),
      repository: fullName(),
      prNumber: props.run.prNumber,
      prTitle: props.run.prTitle,
      runUrl: link(),
      error: props.run.error,
      workspace: access.workspaceName(),
      suggestion: advice()?.suggestion,
      settingsUrl: `${window.location.origin}${settingsPath("budget").replace("#", `?company=${encodeURIComponent(props.companyId || "personal")}#`)}`,
    }),
  );
  const managerEmails = () =>
    access
      .contacts()
      .map((c) => c.email)
      .filter((email): email is string => Boolean(email));
  const askWhom = () => {
    const names = access.contacts().map((c) => c.name);
    return names.length === 0
      ? "an admin"
      : names.length === 1
        ? names[0]!
        : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
  };
  const copyRequest = async () => {
    if (await copyText(request().text)) toast.success(`Message copied. Send it to ${askWhom()}.`);
    else toast.error("Copy failed");
  };
  // Beside the findings the side column stays in view while they scroll: by
  // its top when it fits the window, by its bottom when it is taller (a
  // negative top), so none of it is ever out of reach.
  const pinAside = (aside: HTMLElement) => {
    if (typeof ResizeObserver === "undefined") return;
    const place = () => {
      aside.style.top = `${Math.min(64, window.innerHeight - aside.offsetHeight - 16)}px`;
    };
    const observer = new ResizeObserver(place);
    observer.observe(aside);
    window.addEventListener("resize", place);
    onCleanup(() => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    });
  };
  const jump = (id: string) => (event: MouseEvent) => {
    event.preventDefault();
    const target = document.getElementById(id);
    if (typeof target?.scrollIntoView === "function")
      target.scrollIntoView({ block: "start", behavior: scrollBehavior() });
    // Keyboard users continue from there, not from the top of the page.
    if (target) {
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    }
  };
  const severityCounts = createMemo(() => {
    const out: Array<{ severity: ReviewSeverity; count: number }> = [];
    for (const severity of SEVERITIES) {
      const count = findings().filter((f) => f.severity === severity).length;
      if (count) out.push({ severity, count });
    }
    return out;
  });
  return (
    <div
      class="stack"
      data-testid="review-run"
      data-run-status={props.run.status}
      data-page-title={`Review · ${shortName()} #${props.run.prNumber}`}
    >
      <PageHeader
        crumbs={[
          { label: "Review", to: "/review" },
          { label: props.removed ? `Removed: ${shortName()}` : shortName() },
          { label: `#${props.run.prNumber}` },
        ]}
        onNavigate={navigate}
        kicker={`${props.removed ? "Removed: " : ""}${fullName()} #${props.run.prNumber}`}
        title={title()}
        actions={
          <>
            <Show when={fullName()}>
              <a
                class="pill"
                href={pullRequestUrl(fullName(), props.run.prNumber)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-on-github"
              >
                {prClosed() ? "View PR" : "Open PR"} <ExternalIcon aria-hidden="true" />
              </a>
            </Show>
            <Show when={props.run.reviewUrl}>
              <a
                class="pill"
                href={props.run.reviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="view-github-review"
              >
                View GitHub review <ExternalIcon aria-hidden="true" />
              </a>
            </Show>
            <Pill
              tone="ghost"
              icon={<Link2 aria-hidden="true" />}
              onClick={() => void copyLink()}
              data-testid="copy-run-link"
            >
              Copy link
            </Pill>
            <Show
              when={
                (props.run.status === "queued" || props.run.status === "running") && props.canManage
              }
            >
              <Pill
                tone="danger"
                icon={<Ban aria-hidden="true" />}
                busy={cancelling()}
                disabled={Boolean(props.run.cancelRequested)}
                onClick={cancel}
                data-testid="cancel-run"
              >
                {props.run.cancelRequested ? "Cancelling…" : "Cancel review"}
              </Pill>
            </Show>
            <Show when={watching() && props.canManage}>
              <Pill
                tone="danger"
                icon={<Ban aria-hidden="true" />}
                busy={cancelling()}
                onClick={stopWatch}
                data-testid="stop-ci-watch"
              >
                Stop CI watch
              </Pill>
            </Show>
            <Show when={retryable() && props.canManage}>
              <Pill
                tone="coral"
                icon={<RotateCcw aria-hidden="true" />}
                busy={retrying()}
                onClick={confirmRetry}
                data-testid="retry-run"
              >
                {approvalHeld() ? "Approve and run" : "Retry"}
              </Pill>
            </Show>
          </>
        }
      />
      <ReviewWorkspaceBar />
      <LinkSwitchBanner />
      <Show when={retryStatus() && paused()}>
        <p class="tiny rv-warn" data-testid="retry-paused">
          Reviews are paused on {fullName() || "this repository"}, so this review can't be retried.
          Resume reviews for this repository first
          <Show
            when={props.canManage && settingsHref("settings")}
            fallback="; a workspace manager can do that."
          >
            {(href) => (
              <>
                {" "}
                in its <AppLink href={href()}>settings</AppLink>.
              </>
            )}
          </Show>
        </p>
      </Show>
      <Show when={cancelError()}>
        <p class="rv-warn" role="alert" data-testid="cancel-refused">
          Not cancelled: {cancelError()}
        </p>
      </Show>
      <Show when={missingFinding()}>
        <p
          ref={(el) => (missingNote = el)}
          class="rv-warn"
          role="alert"
          tabindex="-1"
          data-testid="finding-missing"
        >
          <Show
            when={missingFrom()}
            fallback={
              <>
                Finding not found in this run. The link may be from another review of this pull
                request; this run's findings are below.
              </>
            }
          >
            {(from) => (
              <>
                That finding ("{from().finding.title}") is from the review of{" "}
                <span class="mono">{from().run.headSha.slice(0, 7)}</span>, and this review of{" "}
                <span class="mono">{props.run.headSha.slice(0, 7)}</span> did not find it again
                {Date.parse(from().run.createdAt) < Date.parse(props.run.createdAt)
                  ? " (fixed, or no longer in the diff)"
                  : ""}
                .{" "}
                <AppLink
                  class="text-link"
                  href={`/review/runs/${encodeURIComponent(from().run.id)}#${findingAnchor(from().finding.id)}`}
                >
                  Open it in that review
                </AppLink>
              </>
            )}
          </Show>
        </p>
      </Show>
      <div class="rv-meta-line" data-testid="run-meta">
        <RunStatusChip display={displayStatus(props.run, reviewNow())} />
        <Chip>{RUN_TRIGGER_LABEL[runTrigger(props.run)]}</Chip>
        <Show when={attemptNumber() > 1}>
          <span data-testid="attempt-chip">
            <Chip tone="amber">Attempt {attemptNumber()}</Chip>
          </span>
        </Show>
        <Show when={skippedTests(props.result)}>
          {(n) => (
            <span
              data-testid="large-pr-chip"
              title={`A large pull request: Ditto skipped ${n()} test ${n() === 1 ? "file" : "files"} to stay within the review's limits. Findings in them weren't looked for.`}
            >
              <Chip tone="amber">large PR · test files skipped</Chip>
            </span>
          )}
        </Show>
        <Show when={props.run.prAuthor}>
          <span title="Pull request author">@{props.run.prAuthor}</span>
        </Show>
        <span data-testid="started-by">Started by: {startedByLabel(props.run)}</span>
        <span class="rv-sha">
          <span class="mono">{props.run.headSha.slice(0, 7)}</span>
          <CopyButton value={props.run.headSha} label="head commit" size="sm" />
        </span>
        <Show when={runDurationSeconds(props.run) !== null}>
          {/* Round 16 M: with earlier attempts, the duration is this attempt's
              and the cost all attempts': say so. */}
          <span title="Duration" data-testid="run-duration">
            {attempts().length ? "this attempt " : ""}
            {formatDuration(runDurationSeconds(props.run))}
          </span>
        </Show>
        <span title="Inference cost" data-testid="run-cost">
          {attempts().length ? "all attempts " : ""}
          {costLabel(cost(), props.run.status, attempts().length > 0)}
        </span>
        <Show when={props.result.models?.review}>
          {(model) => <span class="mono tiny">{model()}</span>}
        </Show>
        <Show
          when={
            props.result.models?.verify && props.result.models.verify !== props.result.models.review
          }
        >
          <span class="mono tiny">verify · {props.result.models?.verify}</span>
        </Show>
        {/* Passes only when something was reviewed (a failure before any
            verification ran reports none worth counting). */}
        <Show
          when={
            props.result.passes &&
            (props.result.findings?.length || props.result.verificationSeconds)
              ? props.result.passes
              : 0
          }
        >
          {(passes) => (
            <span title="Review passes">
              {passes()} {passes() === 1 ? "pass" : "passes"}
            </span>
          )}
        </Show>
        {/* Two moments, each named: requested (the overview's time), then
            started when a runner picked it up. */}
        <When at={props.run.createdAt} label="Requested" />
        <Show when={props.run.status !== "queued" && props.run.startedAt}>
          {(started) => (
            <span class="muted">
              {" "}
              · started {formatRelative(started(), "just now", reviewNow())}
            </span>
          )}
        </Show>
      </div>

      <Show when={props.run.error && !isLive(props.run.status) ? props.run.error : undefined}>
        <div
          class="notice"
          classList={{
            coral: props.run.status !== "cancelled" && props.run.status !== "superseded",
          }}
          role={
            props.run.status === "cancelled" || props.run.status === "superseded"
              ? undefined
              : "alert"
          }
        >
          <div class="body stack-sm" data-testid="run-error">
            <strong>
              {props.run.status === "partial"
                ? "Finished partially"
                : props.run.status === "cancelled"
                  ? "Cancelled"
                  : props.run.status === "superseded"
                    ? "Superseded"
                    : props.run.status === "skipped"
                      ? "Skipped: nothing was sent to the engine or charged"
                      : "Review failed"}
            </strong>
            <p>{props.run.error}</p>
            <Show
              when={
                props.run.status === "cancelled"
                  ? props.run.cancelledBy?.name?.trim() ||
                    (props.run.cancelledBy ? "a workspace manager" : undefined)
                  : undefined
              }
            >
              {(who) => (
                <p class="tiny" data-testid="cancelled-by">
                  Cancelled by {who()}.
                </p>
              )}
            </Show>
            <Show when={props.run.status === "cancelled" && !props.run.cancelledBy}>
              <p class="tiny muted" data-testid="cancelled-by-unknown">
                Canceller not recorded.
              </p>
            </Show>
            <Show when={approvalHeld()}>
              <p class="tiny" data-testid="approval-required">
                {props.run.prAuthor ? <>@{props.run.prAuthor}</> : "The author"} is an outside
                contributor, and this repository asks a maintainer to approve each commit before
                Ditto reviews it. Nothing was sent to a model or charged.{" "}
                {props.canManage ? (
                  <>
                    <strong>Approve and run</strong> reviews{" "}
                    <code>{props.run.headSha.slice(0, 7)}</code>; a maintainer with write access can
                    also approve it from the pull request's Ditto Review check, or by commenting{" "}
                    <code>/ditto review</code>.
                  </>
                ) : (
                  <>
                    A workspace manager can approve it here, or a maintainer with write access from
                    the pull request's Ditto Review check or a <code>/ditto review</code> comment.
                  </>
                )}{" "}
                A new push needs approval again.
              </p>
            </Show>
            <Show
              when={
                props.run.status === "skipped" && !approvalHeld() ? props.run.skipKind : undefined
              }
            >
              {(kind) => (
                <p class="tiny" data-testid="skip-action">
                  {kind() === "repository_budget" ? (
                    <Show
                      when={settingsHref("monthly-budget")}
                      fallback="The repository's monthly review budget has no room for another review."
                    >
                      {(href) => (
                        <AppLink class="text-link" href={href()}>
                          Raise the monthly review budget in settings
                        </AppLink>
                      )}
                    </Show>
                  ) : kind() === "spend_limit" ? (
                    <Show
                      when={props.repository?.endpointId}
                      fallback="The endpoint's spend limit has no room for another review."
                    >
                      {(id) => (
                        <a
                          class="text-link"
                          href={`/endpoints/${encodeURIComponent(id())}?tab=access&section=budget#endpoint-settings-budget`}
                        >
                          Raise the endpoint's spend limit
                        </a>
                      )}
                    </Show>
                  ) : null}{" "}
                  {kind() === "policy" ? (
                    <>
                      This PR matches an automatic skip rule. Retry or request Review now to
                      override it for this review. Automatic reviews re-check the policy on the next
                      poll.{" "}
                      <Show when={settingsHref("triggers")}>
                        {(href) => (
                          <AppLink class="text-link" href={href()}>
                            Edit PR skip rules
                          </AppLink>
                        )}
                      </Show>
                    </>
                  ) : (
                    <>
                      Ditto re-checks skipped reviews and starts them once there is room; a retry
                      does too.
                    </>
                  )}
                </p>
              )}
            </Show>
            <Show when={prClosed()}>
              <p data-testid="pr-closed">
                The pull request is closed, so a retry cannot succeed. If it is reopened,{" "}
                {props.repository?.trigger === "mention" ? (
                  <>
                    an <code>@ditto review</code> comment starts a fresh review (this repository is
                    reviewed only when mentioned).
                  </>
                ) : (
                  <>
                    the next push or an <code>@ditto review</code> comment starts a fresh review.
                  </>
                )}
              </p>
            </Show>
            <Show when={budgetStop()}>
              {(stop) => (
                <p class="tiny" data-testid="budget-stop">
                  Ditto stops starting new work at 90% of the budget ({stop().at} of {stop().budget}
                  ); the calls already running finish inside the budget, so this attempt spent{" "}
                  {stop().spent}.
                </p>
              )}
            </Show>
            <Show when={retryable()}>
              <OverLimitNotice
                state={republishRetry(props.run, props.result) ? null : limits()}
                subject="A retry"
                testid="run-over-limit"
                canManage={props.canManage}
                budgetHref={settingsHref("monthly-budget")}
              />
            </Show>
            <Show when={retryable() && advice()}>
              {(tip) => (
                <p data-testid="retry-advice">
                  {tip().text}{" "}
                  <Show when={settingsHref("budget")}>
                    {(href) => (
                      <AppLink class="text-link" href={href()}>
                        {!props.canManage || tip().raised
                          ? "See the repository's limits"
                          : tip().limit === "budget"
                            ? "Raise the budget in settings"
                            : "Change the time limit in settings"}
                      </AppLink>
                    )}
                  </Show>
                </p>
              )}
            </Show>
            <Show when={skippedFiles().length}>
              {/* Folds from its own heading: grown to ninety paths, it pushed
                  the summary screens down with no way back from the top. */}
              <details
                class="rv-unreviewed"
                data-testid="unreviewed-files"
                open={untrack(() => skippedFiles().length <= 6)}
              >
                <summary class="tiny">
                  Not reviewed ({skippedFiles().length}{" "}
                  {skippedFiles().length === 1 ? "file" : "files"})
                </summary>
                <PathList paths={skippedFiles()} />
              </details>
            </Show>
            <Show when={retryable() && !props.canManage}>
              <div class="rv-ask" data-testid="ask-admin">
                <p class="tiny">{access.why("retry reviews")}</p>
                <div class="cluster">
                  <Show
                    when={managerEmails().length}
                    fallback={
                      <Pill
                        tone="coral"
                        icon={<Clipboard aria-hidden="true" />}
                        onClick={() => void copyRequest()}
                        data-testid="ask-admin-retry"
                      >
                        Ask {askWhom()} to retry
                      </Pill>
                    }
                  >
                    <a
                      class="pill coral"
                      href={mailtoUrl(managerEmails(), request().subject, request().body)}
                      data-testid="ask-admin-retry"
                    >
                      <Mail aria-hidden="true" /> Ask {askWhom()} to retry
                    </a>
                    <Pill
                      icon={<Clipboard aria-hidden="true" />}
                      onClick={() => void copyRequest()}
                      data-testid="copy-retry-request"
                    >
                      Copy message
                    </Pill>
                  </Show>
                </div>
                <p class="tiny muted" data-testid="ask-admin-contacts">
                  <Show
                    when={access.contacts().length}
                    fallback="The message names this pull request, why it failed and the link to this run."
                  >
                    To{" "}
                    <Index each={access.contacts()}>
                      {(contact, index) => (
                        <>
                          {index ? ", " : ""}
                          {contact().name}
                          <Show when={contact().handle}> (@{contact().handle})</Show>
                          <Show when={contact().email}> · {contact().email}</Show>
                        </>
                      )}
                    </Index>
                    . The message names this pull request, why it failed
                    <Show when={advice()}>, what to change first</Show> and the link to this run.
                  </Show>
                </p>
              </div>
            </Show>
          </div>
        </div>
      </Show>
      <Show when={!earlier() && earlierAttempt()}>
        {(prior) => (
          <Notice title="This commit was already reviewed">
            <span data-testid="same-head">
              Already reviewed at <span class="mono">{props.run.headSha.slice(0, 7)}</span> in
              attempt {prior().attempt ?? attempts().indexOf(prior()) + 1} (
              <When at={prior().finishedAt ?? prior().startedAt} />,{" "}
              {reviewUsd(attemptCostUsd(props.run, prior()))}).{" "}
              {props.run.status === "skipped"
                ? // DITTO-694: a budget skip never started the engine.
                  "This attempt was skipped before Ditto reviewed anything; nothing was spent."
                : isLive(props.run.status)
                  ? `This attempt will spend a new budget (up to about ${formatUsd((props.repository?.budgetCents ?? 100) / 100)}); findings already on GitHub will be marked "already on the PR" instead of being posted again.`
                  : 'This attempt spent a new budget; findings already on GitHub were marked "already on the PR" instead of being posted again.'}
            </span>
          </Notice>
        )}
      </Show>
      <Show when={earlier()}>
        {(prior) => (
          <Notice title="This commit was already reviewed">
            <span data-testid="same-head">
              Already reviewed at <span class="mono">{prior().headSha.slice(0, 7)}</span> (
              <When at={prior().createdAt} />, {costLabel(runCostUsd(prior()), prior().status)}
              ).{" "}
              <AppLink href={`/review/runs/${encodeURIComponent(prior().id)}`}>
                Open that review
              </AppLink>
              .{" "}
              {props.run.status === "skipped"
                ? "This review was skipped before Ditto reviewed anything; nothing was spent."
                : isLive(props.run.status)
                  ? `This review will spend a new budget (up to about ${formatUsd((props.repository?.budgetCents ?? 100) / 100)}); findings already on GitHub will be marked "already on the PR" instead of being posted again.`
                  : 'This review spent a new budget; findings already on GitHub were marked "already on the PR" instead of being posted again.'}
            </span>
          </Notice>
        )}
      </Show>
      <Show when={nextAfter()}>
        {(next) => (
          <Notice
            title={
              props.run.status === "superseded"
                ? "Superseded by a newer review"
                : "A newer review of this pull request exists"
            }
          >
            Ditto reviewed #{props.run.prNumber} again at{" "}
            <span class="mono">{next().headSha.slice(0, 7)}</span> (
            {RUN_STATUS_LABEL[next().status] ?? next().status}).{" "}
            <AppLink
              href={`/review/runs/${encodeURIComponent(next().id)}`}
              data-testid="newer-run-link"
            >
              Open the next review
            </AppLink>
            <Show when={newer() && newer()!.id !== next().id ? newer() : undefined}>
              {(latest) => (
                <>
                  {" "}
                  · the latest is at <span class="mono">{latest().headSha.slice(0, 7)}</span> (
                  {RUN_STATUS_LABEL[latest().status] ?? latest().status}):{" "}
                  <AppLink
                    href={`/review/runs/${encodeURIComponent(latest().id)}`}
                    data-testid="latest-run-link"
                  >
                    open the latest review
                  </AppLink>
                </>
              )}
            </Show>
          </Notice>
        )}
      </Show>
      <Show when={republishesOf(attemptNumber()).length}>
        <p class="tiny" data-testid="current-republish">
          <strong>Attempt {attemptNumber()} (this one):</strong>
          <For each={republishesOf(attemptNumber())}>
            {(entry) => <RepublishLine entry={entry} />}
          </For>
        </p>
      </Show>
      <Show when={attempts().length}>
        <div class="rv-attempts" data-testid="previous-attempts">
          <For each={attempts()}>
            {(attempt, index) => (
              <p class="tiny" data-testid="attempt">
                <strong>
                  Attempt {attempt.attempt ?? index() + 1} ·{" "}
                  {RUN_STATUS_LABEL[String(attempt.status)] ?? attempt.status}:
                </strong>{" "}
                {attempt.error ||
                  (attempt.summary || attempt.result?.findings
                    ? // Split like the run's own figures: withheld and already on the PR.
                      countsLine(
                        runCounts({ summary: attempt.summary, result: attempt.result ?? {} }),
                      )
                    : "no reason recorded")}
                {" · "}
                {reviewUsd(attemptCostUsd(props.run, attempt))}{" "}
                {!(attempt.chargedCredits && attempt.chargedCredits > 0) &&
                typeof attempt.result?.costUsd === "number"
                  ? "reported inference cost"
                  : "billed"}
                <Show
                  when={attempt.cancelledBy?.name}
                  fallback={
                    <Show when={attempt.status === "cancelled"}>
                      <span data-testid="attempt-cancelled-by"> · canceller not recorded</span>
                    </Show>
                  }
                >
                  {(who) => <span data-testid="attempt-cancelled-by"> · cancelled by {who()}</span>}
                </Show>
                <Show when={attempt.trigger}>
                  {(trigger) => (
                    <> · {RUN_TRIGGER_LABEL[trigger() as ReviewRunTrigger] ?? trigger()}</>
                  )}
                </Show>{" "}
                · <When at={attempt.startedAt} /> · started by{" "}
                {startedByLabel({
                  requestedBy: attempt.requestedBy,
                  trigger: String(attempt.trigger ?? "poll"),
                })}
                <Show when={attempt.reviewUrl}>
                  {(url) => (
                    <>
                      {" · "}
                      <ExternalLink href={url()}>its GitHub review</ExternalLink>
                    </>
                  )}
                </Show>
                <For each={republishesOf(attempt.attempt ?? index() + 1)}>
                  {(entry) => <RepublishLine entry={entry} />}
                </For>
                <Show when={attempt.result?.findings?.length}>
                  {" · "}
                  <Show
                    when={viewing() !== index()}
                    fallback={<strong data-testid="attempt-viewing">shown below</strong>}
                  >
                    <button
                      type="button"
                      class="text-link"
                      data-testid="view-attempt"
                      onClick={() => {
                        setViewing(index());
                        document
                          .getElementById("rv-findings")
                          ?.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
                      }}
                    >
                      View its findings
                    </button>
                  </Show>
                </Show>
              </p>
            )}
          </For>
          <Show when={hiddenAttempts() && unitemizedUsd() > 0}>
            <p class="tiny" data-testid="attempts-unitemized">
              {thisAttemptUsd() === null
                ? `This attempt and ${hiddenAttempts()} earlier ${hiddenAttempts() === 1 ? "one are" : "ones are"} not itemized (Ditto keeps the last five, and this attempt reports no cost of its own): together ${reviewUsd(unitemizedUsd())}${repairs() ? ", CI repair spend included" : ""}, not counted as waste.`
                : `${hiddenAttempts()} earlier ${hiddenAttempts() === 1 ? "attempt is" : "attempts are"} not itemized (Ditto keeps the last five): together ${reviewUsd(unitemizedUsd())}${repairs() ? ", CI repair spend included, so not counted as waste" : ", counted as spend that didn't finish"}.`}
            </p>
          </Show>
          <p class="tiny muted" data-testid="attempt-note">
            <Show
              when={cost() !== null}
              fallback={
                <>
                  Attempt {attemptNumber()}{" "}
                  {isLive(props.run.status)
                    ? `is ${props.run.status === "queued" ? "queued" : "running"} and will be billed`
                    : thisAttemptUsd() === null
                      ? "has a cost that is not itemized"
                      : `reports ${reviewUsd(thisAttemptUsd())} in inference cost`}
                  .{" "}
                  <Show
                    when={
                      !hiddenAttempts() &&
                      attempts().every((attempt) => attemptCostUsd(props.run, attempt) !== null)
                    }
                  >
                    Earlier attempts have a recorded cost of{" "}
                    {reviewUsd(attemptsUsd(props.run, attempts()))}.{" "}
                  </Show>
                  The total for all attempts is unknown.
                </>
              }
            >
              <Show
                when={!isLive(props.run.status)}
                fallback={
                  <>
                    Attempt {attemptNumber()} is{" "}
                    {props.run.status === "queued" ? "queued" : "running"} and will be billed on top
                    of what the earlier attempts cost ({reviewUsd(earlierUsd())}).
                  </>
                }
              >
                <Show
                  when={thisAttemptUsd() !== 0}
                  fallback={
                    <>
                      Attempt {attemptNumber()}{" "}
                      {viewing() === null ? "is the one shown below and" : ""} was not billed
                      ($0.00)
                      {props.run.status === "skipped"
                        ? ": it was skipped before Ditto reviewed anything"
                        : ""}
                      . The cost above is what the earlier attempts cost ({reviewUsd(earlierUsd())}
                      ).
                    </>
                  }
                >
                  Attempt {attemptNumber()} {viewing() === null ? "is the one shown below and" : ""}{" "}
                  cost{" "}
                  {thisAttemptUsd() === null
                    ? "an amount that is not itemized"
                    : addingUpUsd(cost() ?? 0, [thisAttemptUsd()!, earlierUsd()])[1][0]}
                  {repairs() && !hiddenAttempts() ? " (CI repairs included)" : ""}. Every attempt is
                  billed; the cost above is the total (
                  {thisAttemptUsd() === null
                    ? reviewUsd(earlierUsd())
                    : addingUpUsd(cost() ?? 0, [thisAttemptUsd()!, earlierUsd()])[1][1]}{" "}
                  for earlier attempts).
                  {thisAttemptUsd() !== null &&
                  !addingUpUsd(cost() ?? 0, [thisAttemptUsd()!, earlierUsd()])[2]
                    ? " Each amount is rounded to the cent, so the parts may not add up exactly."
                    : ""}
                </Show>
              </Show>
            </Show>
          </p>
        </div>
      </Show>

      <Show when={viewed()}>
        {(attempt) => (
          <div class="notice" role="status" data-testid="viewing-attempt">
            <div class="body">
              <p>
                Showing attempt {attempt().attempt ?? (viewing() ?? 0) + 1}'s findings (
                {RUN_STATUS_LABEL[String(attempt().status)] ?? attempt().status}
                <Show when={attempt().startedAt}>
                  , <When at={attempt().startedAt} />
                </Show>
                ). The figures and the patch below are that attempt's.{" "}
                <button
                  type="button"
                  class="text-link"
                  data-testid="view-current-attempt"
                  onClick={() => setViewing(null)}
                >
                  Back to attempt {attemptNumber()}
                </button>
              </p>
            </div>
          </div>
        )}
      </Show>
      <Show
        when={state() !== "live"}
        fallback={
          <div class="rv-run-grid">
            <WaitingPanel
              trace={runTrace.trace()}
              connection={runTrace.connection()}
              run={props.run}
              repository={props.repository}
              canManage={props.canManage}
              askWho={access.askWho()}
            />
            <aside class="rv-run-aside stack">
              <RunFacts run={props.run} result={props.result} repository={props.repository} />
              <Show when={props.canManage && !props.removed}>
                <SpendAgainstLimit
                  repo={props.repository}
                  endpoint={endpointList
                    .data()
                    ?.endpoints.find((ep) => ep.id === props.repository?.endpointId)}
                />
              </Show>
            </aside>
          </div>
        }
      >
        <div class="rv-kpis rv-kpis-run" data-testid="run-figures">
          <Figure
            label={unpublished() ? "Would have posted" : "Posted"}
            value={unpublished() ? (counts().wouldPost ?? 0) : counts().posted}
            sub={
              unpublished()
                ? SUPERSEDED_TEXT
                : [
                    // Round 17: one model, the glossary's. A file-level comment
                    // is inline too (a comment of its own); the split nests.
                    counts().fileLevel
                      ? `${counts().inline + counts().fileLevel} inline (${counts().inline} on a line, ${counts().fileLevel} on the file)`
                      : `${counts().inline} inline ${counts().inline === 1 ? "comment" : "comments"}`,
                    // main publish.go: GitHub refused them inline, so they are
                    // in the summary review (and follow-up comments).
                    counts().inBody
                      ? `${counts().inBody} in the PR summary (GitHub refused inline comments)`
                      : "",
                    // Counted as posted, like the backend's summary: its comment stands.
                    findings().some((f) => f.alreadyOnPr)
                      ? `${findings().filter((f) => f.alreadyOnPr).length} already on the PR`
                      : "",
                    // A dismissal leaves the comment on GitHub: still counted, said here.
                    counts().postedDismissed
                      ? `${counts().postedDismissed} dismissed since (comments stay on GitHub)`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")
            }
            testid="figure-posted"
          />
          <Show
            when={facetCount("withheld") + facetCount("duplicate")}
            fallback={
              <Figure
                label="Not inline or already on the PR"
                value={0}
                sub={
                  !counts().findings
                    ? "no findings"
                    : unpublished()
                      ? "nothing else: this review was superseded before publishing"
                      : "every finding was posted"
                }
                testid="figure-withheld"
              />
            }
          >
            <button
              type="button"
              class="rv-figure rv-figure-link"
              data-testid="figure-withheld"
              onClick={() => {
                setFindingRequest({ statuses: ["withheld", "duplicate"], at: Date.now() });
                const target = document.getElementById("rv-findings");
                if (typeof target?.scrollIntoView === "function")
                  target.scrollIntoView({ block: "start", behavior: scrollBehavior() });
              }}
            >
              {/* LIFE_LABEL's names: some are on GitHub (an earlier comment, or
                  listed in the PR summary), just not inline from this review. */}
              {/* The list row's words (countsLine): in the PR summary and
                  already on the PR are on GitHub; only the rest isn't. */}
              {/* Round 15 manager: the same buckets as the list's status filters
                  (facetStatus), by their names, so 6 here is 5 + 1 there. */}
              <span class="k">Not inline or already on the PR</span>
              <span class="v">{facetCount("withheld") + facetCount("duplicate")}</span>
              <span class="s">
                {/* Round 16 L: two nested splits, written as such: the Not inline
                    ones by where they are, then Already on the PR. */}
                {(() => {
                  const inner = [
                    summaryOnly() ? `${summaryOnly()} in the PR summary` : "",
                    (() => {
                      const off = lives().filter((x) => HELD_LIVES.has(x.life)).length;
                      return off ? `${off} not on GitHub` : "";
                    })(),
                  ].filter(Boolean);
                  return (
                    [
                      facetCount("withheld")
                        ? `${facetCount("withheld")} ${STATUS_LABEL.withheld}${inner.length ? ` (${inner.join(", ")})` : ""}`
                        : "",
                      facetCount("duplicate")
                        ? `${facetCount("duplicate")} ${STATUS_LABEL.duplicate}${
                            counts().collapsed
                              ? ` (${counts().collapsed} of them merged into another finding in this review)`
                              : ""
                          }`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") || "each with its reason"
                  );
                })()}
                {" · show ↓"}
              </span>
            </button>
          </Show>
          <Figure
            label="Worst on the PR"
            value={<SeverityBadge severity={counts().maxSeverity} />}
            sub={`${
              !counts().maxSeverity
                ? unpublished()
                  ? "nothing from this review reached GitHub"
                  : "nothing posted or already on the PR"
                : worstCaption(
                    // The worst open finding itself: its life says where it is.
                    [...lives()]
                      .filter((x) => OPEN_LIVES.has(x.life))
                      .sort((a, b) => severityRank(a.f.severity) - severityRank(b.f.severity))[0]
                      ?.life ?? "",
                    worstPosted() === counts().maxSeverity
                      ? ""
                      : (worstPosted() as ReviewSeverity | ""),
                  )
            }${
              worstKeptOff() &&
              severityRank(worstKeptOff()) <
                severityRank(counts().maxSeverity || "low") + (counts().maxSeverity ? 0 : 1)
                ? ` · a ${SEVERITY_LABEL[worstKeptOff() as ReviewSeverity]} finding is not on GitHub`
                : ""
            }${counts().dismissed ? ` · ${counts().dismissed} dismissed, not counted` : ""}`}
            testid="figure-worst"
          />
          <Figure
            label="Reproduced"
            value={counts().reproduced}
            sub={
              counts().reproduced
                ? "reproduced by Ditto: a test it wrote passes on base and fails on head"
                : "none reproduced by Ditto (reproduction is optional)"
            }
          />
          <Figure
            label={
              viewed()
                ? `Cost · attempt ${viewed()!.attempt ?? (viewing() ?? 0) + 1}`
                : attempts().length
                  ? "Cost · all attempts"
                  : "Cost"
            }
            value={
              viewed()
                ? typeof shown().costUsd === "number"
                  ? reviewUsd(shown().costUsd)
                  : "not recorded for this attempt"
                : // A queued or running attempt has spent nothing of its own yet:
                  // never show the earlier attempts' charge as its cost.
                  isLive(props.run.status) && attempts().length
                  ? "no spend yet"
                  : attempts().length && cost() !== null && thisAttemptUsd() !== null
                    ? distinctUsd(cost()!, thisAttemptUsd()!)[0]
                    : costLabel(cost(), props.run.status)
            }
            sub={(viewed()
              ? [cost() !== null ? `${reviewUsd(cost())} for all attempts` : ""]
              : [
                  isLive(props.run.status) && attempts().length && cost() !== null
                    ? `${reviewUsd(earlierUsd())} for earlier attempts`
                    : "",
                  !isLive(props.run.status) &&
                  attempts().length &&
                  (cost() !== null || thisAttemptUsd() !== null)
                    ? thisAttemptUsd() === null
                      ? "this attempt not itemized"
                      : thisAttemptUsd() === 0
                        ? cost() === null
                          ? "$0.00 reported inference cost this attempt"
                          : "not billed this attempt ($0.00)"
                        : `${cost() === null ? reviewUsd(thisAttemptUsd()!) : distinctUsd(cost()!, thisAttemptUsd()!)[1]} this attempt${cost() !== null && repairs() && !hiddenAttempts() ? " (CI repairs included)" : ""}`
                    : "",
                  split()
                    ? `review ${reviewUsd(split()!.review.costUsd)} · verifier ${reviewUsd(split()!.verify.costUsd)}`
                    : "",
                  formatDuration(runDurationSeconds(props.run)),
                ]
            )
              .filter(Boolean)
              .join(" · ")}
            testid="figure-cost"
          />
        </div>

        <nav class="rv-jump" aria-label="Jump to" data-testid="run-jump">
          {/* On a phone the chips swipe inside this strip and "Run" stays
              beside it: pinned over the strip, it covered the last chip. */}
          <div class="rv-jump-strip">
            <a class="rv-jump-summary" href="#rv-summary" onClick={jump("rv-summary")}>
              Summary
            </a>
            <a href="#rv-findings" onClick={jump("rv-findings")}>
              Findings <span class="num">{findings().length}</span>
            </a>
            {/* The agent trace sits below every finding: on a phone it is a long
                scroll away, so it gets its own jump. */}
            <Show when={!viewed() && runTrace.trace().agentOrder.length > 0}>
              <a href="#rv-trace" onClick={jump("rv-trace")} data-testid="jump-agents">
                Agents <span class="num">{runTrace.trace().agentOrder.length}</span>
              </a>
            </Show>
            <For each={severityCounts()}>
              {(entry) => (
                <a
                  href={`#rv-sev-${entry.severity}`}
                  onClick={jump(`rv-sev-${entry.severity}`)}
                  class="rv-jump-sev"
                >
                  <SeverityBadge severity={entry.severity} />
                  <span class="num">{entry.count}</span>
                </a>
              )}
            </For>
            {/* The side column stacks under the findings on narrow screens: one
              tap reaches each of its cards instead of screens of scrolling. */}
            <a class="rv-jump-stacked" href="#rv-public-title" onClick={jump("rv-public-title")}>
              On GitHub
            </a>
            <a class="rv-jump-stacked" href="#rv-code-index" onClick={jump("rv-code-index")}>
              Code index
            </a>
          </div>
          <a class="rv-jump-run" href="#rv-run-facts" onClick={jump("rv-run-facts")}>
            <span class="rv-wide">Run details</span>
            <span class="rv-narrow">Run</span>
          </a>
        </nav>

        <div class="rv-run-grid">
          <div class="rv-run-main stack">
            {/* First in the column: on a phone the run's agents were below
                every finding, a long scroll from the top. */}
            <Show when={!viewed() && runTrace.trace().agentOrder.length > 0}>
              <Card title="How Ditto reviewed this" testid="run-trace" id="rv-trace">
                <p class="tiny muted">
                  {runTrace.trace().source === "timings"
                    ? "One agent per slice of the diff, per lens. From the engine's recorded timings."
                    : "One agent per slice of the diff, per lens: every read, candidate and verdict, as the engine reported it."}
                </p>
                <RecordedSwarm trace={runTrace.trace()} events={runTrace.events} compact />
              </Card>
            </Show>
            <SummaryCard
              worst={counts().maxSeverity}
              result={shown()}
              state={state()}
              status={props.run.status}
              postSummary={props.repository?.postSummary}
              head={props.run.headSha}
            />
            <section class="rv-card" id="rv-findings" aria-labelledby="rv-findings-title">
              <header class="rv-card-head">
                <h2 id="rv-findings-title">Findings</h2>
                <div class="cluster">
                  <GlossaryTip />
                  <Show when={patch().text || Object.keys(appliedBy()).length}>
                    <span class="tiny muted" data-testid="patch-contents">
                      {patchContents()}
                    </span>
                  </Show>
                  <Show when={patch().text}>
                    <Pill
                      size="sm"
                      icon={<Download aria-hidden="true" />}
                      onClick={() => downloadText(patchName(), patch().text)}
                      data-testid="download-all-patch"
                    >
                      Download fixes (.patch)
                    </Pill>
                    <PhoneFold summary="How to apply the patch">
                      <span class="tiny muted rv-apply-hint" data-testid="patch-command">
                        Apply from the repository root:{" "}
                        <code>
                          <For each={patch().command.split(" ")}>
                            {(token, i) => (
                              <>
                                {i() ? " " : ""}
                                <span class="rv-cmd-token">{token}</span>
                              </>
                            )}
                          </For>
                        </code>
                        . It holds every fix counted here; if you already applied one with its own
                        .patch, use the other findings' patches instead.
                      </span>
                    </PhoneFold>
                  </Show>
                  {/* The run's own thresholds, from its snapshot; today's settings
                      are never shown as the run's. */}
                  <PhoneFold summary="Settings this run used">
                    <span class="tiny muted" data-testid="run-thresholds">
                      <Show
                        when={atTheTime()}
                        fallback={
                          <span data-testid="thresholds-unrecorded">
                            Settings at the time weren't recorded
                          </span>
                        }
                      >
                        {(snapshot) => <>Ran with: {thresholdsLine(snapshot())}</>}
                      </Show>
                      <Show when={verdictLabel(props.result.verdict)}>
                        {(v) => (
                          <span
                            class="rv-verdict-line"
                            data-testid="run-verdict"
                            data-verdict={v().key}
                          >
                            {" · "}
                            <strong>{v().short}</strong>: {v().detail}
                            <Show when={props.result.verdict?.reviewUrl}>
                              {(url) => (
                                <>
                                  {" "}
                                  <ExternalLink href={url()}>Ditto's verdict review</ExternalLink>
                                </>
                              )}
                            </Show>
                          </span>
                        )}
                      </Show>
                      <Show
                        when={!props.removed}
                        fallback={<> · {fullName()} was removed from Ditto Review</>}
                      >
                        {" · "}
                        <AppLink
                          class="text-link"
                          href={`/review/repositories/${encodeURIComponent(props.run.repositoryId)}`}
                        >
                          Current settings
                        </AppLink>
                      </Show>
                    </span>
                  </PhoneFold>
                </div>
              </header>
              <Show
                when={findings().length}
                fallback={
                  <FindingsEmpty
                    run={props.run}
                    canManage={props.canManage}
                    prClosed={prClosed()}
                    raiseFirst={Boolean(advice() && !advice()!.raised)}
                    hasNewer={Boolean(nextAfter())}
                  />
                }
              >
                <FindingsPanel
                  onPost={
                    // Only a manager's view carries canPost (backend#3082); the
                    // current attempt only.
                    props.canManage && !viewed() ? postFinding : undefined
                  }
                  onReviewLatest={props.canManage ? reviewLatest : undefined}
                  pendingPosts={pendingPostIds()}
                  pendingMessages={pendingMessages()}
                  onAlreadyOnPr={(finding, commentUrl) =>
                    client.setQueryData(
                      ["review-run", props.uid, props.companyId, props.run.id],
                      (detail: { result?: ReviewResult } | undefined) =>
                        detail?.result
                          ? {
                              ...detail,
                              result: {
                                ...detail.result,
                                findings: (detail.result.findings ?? []).map((f) =>
                                  f.id === finding.id
                                    ? {
                                        ...f,
                                        status: "duplicate" as const,
                                        commentUrl: commentUrl || f.commentUrl,
                                        canPost: false,
                                      }
                                    : f,
                                ),
                              },
                            }
                          : detail,
                    )
                  }
                  onMissing={(missing) => setMissingFinding(missing)}
                  request={findingRequest()}
                  runId={props.run.id}
                  companyId={props.companyId}
                  codeHidden={props.run.codeHidden}
                  workspace={props.companyId ? access.workspaceName() : ""}
                  prNumber={props.run.prNumber}
                  findings={findings()}
                  repository={runRepository()}
                  thresholdsAtRun={Boolean(atTheTime())}
                  unpublished={unpublished()}
                  earlierOnPr={earlierOnPr()}
                  recheck={recheck()}
                  feedback={{
                    readOnly: Boolean(viewed()),
                    onChanged: () =>
                      invalidate(["review-run", props.uid, props.companyId, props.run.id]),
                  }}
                  postContext={
                    props.canManage
                      ? {
                          viewingEarlier: Boolean(viewed()),
                          stale: Boolean(newer()),
                          published:
                            props.run.status === "completed" || props.run.status === "partial",
                          // Only evidence counts: #3082 omits canPost when false.
                          available: findings().some(
                            (f) =>
                              f.canPost || Boolean(f.postedBy) || f.postPending || f.alreadyOnPr,
                          )
                            ? true
                            : undefined,
                        }
                      : undefined
                  }
                  headSha={props.run.headSha}
                  appliedBy={appliedBy()}
                  ciFailedOn={ciFailedOn()}
                  ciUnavailableOn={ciUnavailableOn()}
                />
              </Show>
            </section>
          </div>
          <aside class="rv-run-aside stack" id="rv-run-details" ref={pinAside}>
            <PublicCard
              preview={publicPreview(findings(), atTheTime(), unpublished(), earlierOnPr())}
              summary={
                // A summary review exists: the review published (a link, or a
                // completed or partial run), from an engine that writes one
                // (v2), and it wasn't skipped before anything ran.
                Boolean(shown().engineVersion) &&
                String((viewed() ?? props.run).status) !== "skipped" &&
                (Boolean((viewed() ?? props.run).reviewUrl) ||
                  ["completed", "partial"].includes(String((viewed() ?? props.run).status)))
              }
              v1={!shown().engineVersion && findings().length > 0}
              counted={summaryHeadline(
                findings(),
                // Every earlier attempt of this run is on this head, and so is
                // an older backend's other run of it.
                postedMarkers([...attempts().map((a) => a.result), earlier()?.result]),
              )}
              reviewUrl={props.run.reviewUrl}
              anchor={(f) => `#${findingAnchor(f.id)}`}
            />
            {/* Beside the findings, not above them: it loads with the other
                reviews of this PR, and must not push a linked finding down. */}
            <ChangesCard
              current={findings()}
              result={shown()}
              settings={atTheTime()}
              unpublished={unpublished()}
              earlierOnPr={earlierOnPr()}
              resolveFixed={props.repository?.resolveFixedThreads}
              attempt={
                viewed()
                  ? undefined
                  : replacedAttempt()
                    ? {
                        label: `attempt ${replacedAttempt()!.attempt ?? attempts().indexOf(replacedAttempt()!) + 1} (same head)`,
                        findings: normalizeFindings(replacedAttempt()!.result),
                      }
                    : undefined
              }
              head={
                viewed() || !earlierHead()
                  ? undefined
                  : {
                      label: `the review of ${earlierHead()!.headSha.slice(0, 7)} (the earlier head)`,
                      run: earlierHead()!,
                      incomplete: baselineComplete(earlierHead()!)
                        ? undefined
                        : earlierHead()!.status === "superseded"
                          ? "superseded before it published"
                          : "partial: it didn't review every file",
                      findings: normalizeFindings(earlierHead()!.result),
                      applied: new Set(
                        (autofixState(earlierHead()!)?.commits ?? []).flatMap((c) =>
                          Array.isArray(c.findings) ? c.findings : [],
                        ),
                      ),
                    }
              }
            />
            <Show
              when={autofix()}
              fallback={
                <Show when={props.repository?.mode === "autofix" && state() === "done"}>
                  <Card title="Autofix" testid="autofix-timeline">
                    <p class="tiny" data-testid="autofix-nothing">
                      {runTrigger(props.run) === "manual"
                        ? props.repository?.allowFixCommand === false
                          ? "Nothing pushed: a review started from the console never pushes fixes by itself, and @ditto fix is turned off for this repository."
                          : findings().some((f) => f.status === "posted" && f.suggestion.trim())
                            ? "Nothing pushed: a review started from the console never pushes fixes by itself. Comment @ditto fix on the pull request to push the posted fixes."
                            : "Nothing pushed: a review started from the console never pushes fixes by itself, and this one posted no fixes to push."
                        : findings().some(
                              (f) =>
                                f.status === "posted" &&
                                fixOffered(f) &&
                                f.suggestionAnchored !== false,
                            )
                          ? "Autofix has not pushed for this review yet."
                          : findings().some(
                                (f) =>
                                  f.status === "duplicate" && fixOffered(f) && !appliedBy()[f.id],
                              )
                            ? "Nothing for autofix to apply: this review posted no fix GitHub can apply to a changed line. Fixes from earlier comments still on the PR are in the .patch download."
                            : "Nothing to apply: no posted finding has a fix GitHub can apply to a changed line."}
                    </p>
                  </Card>
                </Show>
              }
            >
              {(current) => (
                <AutofixTimeline
                  autofix={current()}
                  ciRepair={Boolean(props.repository?.autofixCi)}
                  fullName={fullName()}
                  unapplied={
                    Object.keys(appliedBy()).length
                      ? findings().filter(
                          (f) => f.status === "posted" && f.suggestion.trim() && !appliedBy()[f.id],
                        ).length
                      : 0
                  }
                />
              )}
            </Show>
            <ContextCard result={shown()} state={state()} status={props.run.status} />
            <RunFacts
              windowText={reviewWindowText(viewed() ?? props.run)}
              run={props.run}
              result={shown()}
              repository={props.repository}
              removed={props.removed}
            />
            <Show when={props.canManage}>
              <ActivityCard
                entries={runActivity(
                  props.run,
                  attempts(),
                  findings(),
                  props.result.findings ?? [],
                )}
                fileName={`${shortName()}-${props.run.prNumber}-activity.csv`}
              />
            </Show>
            <Show when={props.canManage && !props.removed}>
              <SpendAgainstLimit
                repo={props.repository}
                endpoint={endpointList
                  .data()
                  ?.endpoints.find((ep) => ep.id === props.repository?.endpointId)}
              />
            </Show>
          </aside>
        </div>
      </Show>
    </div>
  );
}

/** One date format everywhere: absolute, then relative to the same clock. */
function When(props: { at: string | null | undefined; label?: string }) {
  return (
    <Show when={props.at}>
      {(at) => (
        <time
          datetime={at()}
          class="muted"
          title={reviewUtcTime(at())}
          data-testid={props.label ? "run-started" : undefined}
        >
          {props.label ? `${props.label} ` : ""}
          {reviewTime(at())} · {formatRelative(at(), "just now", reviewNow())}
        </time>
      )}
    </Show>
  );
}

const WAIT_STEPS = [
  { key: "queued", label: "Queued", detail: "Waiting for a review runner." },
  {
    key: "running",
    label: "Indexing and reviewing",
    detail: "Ditto indexes the changed code and its callers, then reviews the diff.",
  },
  {
    key: "verify",
    label: "Verifying",
    detail: "An independent verifier scores every candidate finding.",
  },
  {
    key: "publish",
    label: "Publishing",
    detail: "Findings above the thresholds are posted to the pull request.",
  },
] as const;

/** Where the trace says the review is: the WAIT_STEPS index. */
function tracedStep(run: ReviewRun, trace: TraceState) {
  if (run.status === "queued") return 0;
  if (run.status === "publishing") return 3;
  return trace.phase === "verify" || trace.phase === "summary" || trace.phase === "done" ? 2 : 1;
}

function WaitingPanel(props: {
  trace: TraceState;
  connection: TraceConnection;
  run: ReviewRun;
  repository: ReviewRepository;
  canManage: boolean;
  askWho: string;
}) {
  const [tick, setTick] = createSignal(0);
  const timer = setInterval(() => setTick(tick() + 1), 1000);
  onCleanup(() => clearInterval(timer));
  const elapsed = () => {
    tick();
    // One clock with the stuck check: queued since creation, running since start.
    const since = Date.parse(
      props.run.status === "queued"
        ? props.run.createdAt
        : props.run.startedAt || props.run.createdAt,
    );
    return Math.max(0, Math.round((reviewNow() - since) / 1000));
  };
  const current = () => tracedStep(props.run, props.trace);
  /** Agents have reported in: show them instead of the step list. */
  const swarming = () => props.run.status !== "queued" && props.trace.files.length > 0;
  const stuck = () => {
    tick();
    return stuckInfo(props.run, runLimits(props.run).maxMinutes, reviewNow());
  };
  const cancelHint = () =>
    props.canManage ? "Cancel it above if you no longer need it." : `${props.askWho} to cancel it.`;
  return (
    <section class="rv-card rv-waiting" data-testid="run-waiting">
      <header class="rv-card-head">
        {/* Only the state is announced (it changes a few times a run); the
            elapsed counter ticks every second and stays out of the live region. */}
        <h2 aria-live="polite" aria-atomic="true">
          {/* The list row's words for the same state (displayStatus). */}
          {stuck()
            ? STUCK_LABEL[stuck()!.kind === "queued" ? "stuck_queued" : "stuck_running"]
            : props.run.status === "queued"
              ? "Waiting to start"
              : props.run.status === "publishing"
                ? "Posting to GitHub…"
                : "Reviewing now"}
        </h2>
        <span class="num muted" data-testid="run-elapsed">
          {formatDuration(elapsed())} elapsed
        </span>
      </header>
      <Show
        when={swarming()}
        fallback={
          <ol class="rv-timeline">
            <For each={WAIT_STEPS}>
              {(step, index) => (
                <li
                  class={`rv-step ${index() < current() ? "done" : index() === current() ? "current" : "todo"}`}
                  data-step={step.key}
                >
                  <span class="rv-step-mark" aria-hidden="true" />
                  <div class="rv-step-body">
                    <span class="rv-step-label">{step.label}</span>
                    <span class="tiny muted">{step.detail}</span>
                  </div>
                </li>
              )}
            </For>
          </ol>
        }
      >
        <ol class="rv-rail" data-testid="run-rail">
          <For each={WAIT_STEPS}>
            {(step, index) => (
              <li
                class={index() < current() ? "done" : index() === current() ? "current" : "todo"}
                data-step={step.key}
                aria-current={index() === current() ? "step" : undefined}
              >
                {step.key === "running" ? "Reviewing" : step.label}
              </li>
            )}
          </For>
        </ol>
        <ReviewSwarm trace={props.trace} live connection={props.connection} />
      </Show>
      <Show when={props.run.cancelRequested}>
        <p class="rv-warn" data-testid="cancel-requested">
          Cancelling: the worker stops the engine call within about a minute and publishes nothing.
        </p>
      </Show>
      <Show when={!props.run.cancelRequested && stuck()}>
        {(info) => (
          <div class="rv-warn stack-sm" data-testid="run-stuck">
            <Show
              when={info().kind === "running"}
              fallback={
                <p>
                  <strong>
                    Queued for {formatDuration(info().minutes * 60)}, longer than usual.
                  </strong>{" "}
                  {props.run.error || "Waiting to start: Ditto's worker hasn't picked it up yet."}{" "}
                  It starts as soon as a runner is free and nothing is charged while it waits. If it
                  is still queued after the pull request's next push, the newer review supersedes
                  it. {cancelHint()}
                </p>
              }
            >
              <p>
                <strong>
                  Running for {formatDuration(info().minutes * 60)},{" "}
                  {info().limit === null
                    ? `longer than any review's time limit (${45} minutes at most)`
                    : `past its ${info().limit}-minute limit`}
                  .
                </strong>{" "}
                A review is stopped at its limit, so its worker has probably stopped without
                reporting back. When Ditto next picks the run up it marks it failed ("The worker was
                interrupted"), publishes nothing, and it can then be retried with a fresh budget.{" "}
                {cancelHint()}
              </p>
            </Show>
          </div>
        )}
      </Show>
      <p class="tiny muted" hidden={Boolean(stuck())}>
        This page updates by itself. Most reviews finish in a few minutes; this one stops at the
        time limit and budget it started with
        {runLimits(props.run).maxMinutes !== null
          ? ` (${runLimits(props.run).maxMinutes} minutes, ${formatUsd((runLimits(props.run).budgetCents ?? 100) / 100)})`
          : ". Settings at the time weren't recorded, so this page can't say what they were (later changes to the repository don't apply to it)"}
        . Ditto stops starting new work at 90% of the budget, and the Router refuses any call that
        would take it past the budget.
      </p>
    </section>
  );
}

function FindingsEmpty(props: {
  run: ReviewRun;
  canManage: boolean;
  prClosed: boolean;
  /** A retry at the same limit would stop the same way (retryAdvice, not yet acted on). */
  raiseFirst?: boolean;
  /** A newer review of this PR is loaded (the banner above links it). */
  hasNewer?: boolean;
}) {
  return (
    <Show
      when={props.run.status === "completed"}
      fallback={
        <EmptyState
          icon={<FileSearch />}
          level={3}
          title="No findings recorded"
          description={
            props.run.status === "superseded"
              ? // Only pointed to when it exists (round 13 copy D23).
                props.hasNewer
                ? `${SUPERSEDED_TEXT} The review of the newer commit is linked above.`
                : `${SUPERSEDED_TEXT} No review of the newer commit is listed here yet (a mention-only repository reviews it when someone asks).`
              : props.prClosed
                ? "The run stopped because the pull request was closed. There is nothing to retry."
                : props.raiseFirst
                  ? props.canManage
                    ? "The run stopped at its limit before the verifier produced findings. Raise the limit (see above), then retry or push a new commit."
                    : "The run stopped at its limit before the verifier produced findings. An owner or admin can raise the limit and retry it."
                  : props.canManage
                    ? "The run stopped before the verifier produced findings. Retry it, or push a new commit."
                    : "The run stopped before the verifier produced findings. An owner or admin can retry it, or a new commit starts a fresh review."
          }
        />
      }
    >
      <EmptyState
        icon={<FileSearch />}
        title="Nothing to flag"
        description="Ditto reviewed this revision and found nothing at or above this repository's thresholds."
      />
    </Show>
  );
}

/**
 * One group of "What's public on GitHub": six rows, then "Show all". Fifteen
 * open rows pushed the code index and run details screens down the column.
 * Rows past six are hidden, not dropped, so the group's text stays whole.
 */
function PublicList(props: {
  label: string;
  items: NormalizedFinding[];
  testid: string;
  anchor: (f: NormalizedFinding) => string;
}) {
  const [all, setAll] = createSignal(false);
  return (
    <details class="rv-change-list" data-testid={props.testid}>
      <summary>
        {props.label} ({props.items.length})
      </summary>
      <ul class="rv-public-list">
        <For each={props.items}>
          {(f, i) => (
            <li class="tiny" hidden={!all() && i() >= PUBLIC_SHOWN}>
              <SeverityBadge severity={f.severity} />
              <AppLink class="text-link rv-public-title" href={props.anchor(f)}>
                <InlineCode text={f.title} />
              </AppLink>
              {/* One line, cut in the middle: a hashed bundle name wrapped
                  with its hash hanging under it (round 31, 1440px). */}
              <span class="mono muted rv-public-path" title={f.path}>
                <span class="rv-public-head">{fileName(f.path).slice(0, -PUBLIC_TAIL)}</span>
                <span class="rv-public-tail">
                  {fileName(f.path).slice(-PUBLIC_TAIL)}
                  {f.dismissed ? " · dismissed since" : ""}
                </span>
              </span>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.items.length > PUBLIC_SHOWN}>
        <button
          type="button"
          class="text-link tiny"
          aria-expanded={all()}
          onClick={() => setAll(!all())}
        >
          {all() ? "Show fewer" : `Show all ${props.items.length}`}
        </button>
      </Show>
    </details>
  );
}
const PUBLIC_SHOWN = 6;
/** Characters kept at the end of a cut file name: the extension and a bit. */
const PUBLIC_TAIL = 10;
const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * "What's public on GitHub": what this review's summary review and comments
 * show, by backend main's rules (publicPreview), so a reader can check what
 * a teammate sees on the pull request.
 */
function PublicCard(props: {
  preview: PublicPreview;
  /** The ids render.go's headline counts (summaryHeadline). */
  counted: ReadonlySet<string>;
  /** A summary review exists for this review (published, from a v2 engine). */
  summary: boolean;
  /** Recorded by the first engine, which wrote no summary review. */
  v1: boolean;
  reviewUrl?: string;
  anchor: (f: NormalizedFinding) => string;
}) {
  const list = (label: string, items: NormalizedFinding[], testid: string) => (
    <Show when={items.length}>
      <PublicList label={label} items={items} testid={testid} anchor={props.anchor} />
    </Show>
  );
  const p = () => props.preview;
  const anyPublic = () => p().inline.length + p().inBody.length + p().earlier.length > 0;
  return (
    <section class="rv-card" data-testid="public-preview" aria-labelledby="rv-public-title">
      <header class="rv-card-head">
        <h2 id="rv-public-title">What's public on GitHub</h2>
        <Show when={props.reviewUrl && !p().unpublished}>
          <ExternalLink href={props.reviewUrl!} class="tiny">
            Open the summary review
          </ExternalLink>
        </Show>
      </header>
      <Show
        when={!p().unpublished}
        fallback={
          <p class="tiny" data-testid="public-none">
            {SUPERSEDED_TEXT}
          </p>
        }
      >
        <Show
          when={props.summary}
          fallback={
            <p class="tiny" data-testid="public-no-summary">
              {props.v1
                ? "The first version of Ditto Review wrote no summary review: only its inline comments are on the pull request."
                : anyPublic()
                  ? "No summary review was written for this review."
                  : "Nothing from this review is on GitHub: it published no summary review and no comments."}
            </p>
          }
        >
          <p class="tiny muted" data-testid="public-headline" data-count={props.counted.size}>
            {props.counted.size
              ? `The summary review headline counts ${props.counted.size} ${props.counted.size === 1 ? "issue" : "issues"}: the ones marked "Counted" below`
              : "The summary review headline says no blocking issues were found"}
            {p().walkthrough === false
              ? "; the walkthrough is off for this repository."
              : p().walkthrough
                ? ", with a walkthrough of each file."
                : "."}
          </p>
        </Show>
        {/* Counted in the headline: exactly render.go's rows. */}
        {list(
          props.summary ? "Counted: inline comments" : "Inline comments",
          p().inline.filter((f) => !f.postedBy),
          "public-inline",
        )}
        {list(
          "Counted: in the summary, GitHub refused them inline (full text in follow-up comments)",
          p().inBody.filter((f) => !f.postedBy),
          "public-in-body",
        )}
        {list(
          "Counted: earlier comments still on the PR",
          p().earlier.filter((f) => props.counted.has(f.id)),
          "public-earlier",
        )}
        {/* On the PR, and not counted in the headline. */}
        {list(
          "Not counted: posted from Ditto after the review published",
          [...p().inline, ...p().inBody].filter((f) => f.postedBy),
          "public-posted-since",
        )}
        {list(
          "Not counted: earlier comments still on the PR (counted by an earlier review of this commit, a second finding for one thread, or kept off by this review's thresholds)",
          p().earlier.filter((f) => !props.counted.has(f.id)),
          "public-earlier-uncounted",
        )}
        {list(
          "Not counted: merged into another finding in this review (found twice, posted once)",
          p().merged,
          "public-merged",
        )}
        {list(
          "Not counted: in the summary, over the comment limit",
          p().overLimit,
          "public-over-limit",
        )}
        <Show when={p().overLimitMore}>
          <p class="tiny muted" data-testid="public-over-limit-more">
            +{p().overLimitMore} more over the comment limit not listed (the summary names at most{" "}
            {SUMMARY_LIST_CAP}, and says "…and {p().overLimitMore} more in the console").
          </p>
        </Show>
        {list(
          "Not counted: in the summary, additional findings not on changed lines",
          p().additional,
          "public-additional",
        )}
        <Show when={p().additionalMore}>
          <p class="tiny muted" data-testid="public-additional-more">
            +{p().additionalMore} more additional findings not listed (the summary names at most{" "}
            {SUMMARY_LIST_CAP}, the more severe first).
          </p>
        </Show>
        <Show when={p().overLimit.length > 10 || p().additional.length > 10}>
          <p class="tiny muted" data-testid="public-shortened">
            When a summary is too long for GitHub, Ditto shortens it: it then names the first 10
            over the comment limit, and 10 additional findings or none. The findings above are all
            in the console.
          </p>
        </Show>
        {list(
          "Maybe in the summary (this run's confidence threshold wasn't recorded)",
          p().maybeAdditional,
          "public-maybe",
        )}
        {list("Not on GitHub", p().notOnGitHub, "public-not")}
      </Show>
    </section>
  );
}

function Card(props: {
  title: string;
  aside?: JSX.Element;
  children: JSX.Element;
  testid?: string;
  id?: string;
}) {
  return (
    <section class="rv-card" data-testid={props.testid} id={props.id}>
      <header class="rv-card-head">
        <h2>{props.title}</h2>
        {props.aside}
      </header>
      {props.children}
    </section>
  );
}

const RISK_TONE = { low: "green", medium: "amber", high: "coral" } as const;

/** Why a run has no summary, from what the run itself says. */
type ChangeBasis = {
  label: string;
  findings: NormalizedFinding[];
  run?: ReviewRun;
  applied?: ReadonlySet<string>;
  /** Why the baseline is not a complete review (no complete one exists). */
  incomplete?: string;
};

/** A review to measure against: completed, and complete by its own result. */
const baselineComplete = (run: ReviewRun) =>
  run.status === "completed" && run.result?.complete !== false;

/**
 * What changed since an earlier review of this pull request: the attempt this
 * one replaced (same head) or the review of the earlier head, matched by each
 * finding's marker. New, fixed, resolved by Ditto, moved to "already on the
 * PR", and still open.
 */
/** Resolve-on-fix (#3066) in words: what this review did to Ditto's threads. */
function threadsLine(resolved: number, reopened: number): string {
  const n = (count: number) => `${count} of Ditto's review thread${count === 1 ? "" : "s"}`;
  return [
    resolved
      ? `This review resolved ${n(resolved)} on GitHub: the recheck found the issue fixed.`
      : "",
    reopened ? `It reopened ${n(reopened)}: the issue is back.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function ChangesCard(props: {
  current: NormalizedFinding[];
  /** The newer review's result: what it finished reviewing (coverage). */
  result?: ReviewResult;
  /** The newer run's own settings snapshot (the detail's), for "in the summary". */
  settings?: ReviewRunSettings | null;
  /** This run was superseded before publishing (runUnpublished). */
  unpublished?: boolean;
  /** Markers an earlier review left on the PR (earlierCommentMarkers). */
  earlierOnPr?: ReadonlySet<string>;
  attempt?: ChangeBasis;
  head?: ChangeBasis;
  /**
   * The repository's resolveFixedThreads (backend#3066): true/false where the
   * backend has it, undefined where it doesn't.
   */
  resolveFixed?: boolean;
}) {
  const options = () => [props.head, props.attempt].filter((o): o is ChangeBasis => Boolean(o));
  const [pick, setPick] = createSignal(0);
  const basis = () => options()[Math.min(pick(), options().length - 1)];
  const diff = createMemo((): WhatChanged | null => {
    const b = basis();
    return b
      ? whatChanged(
          props.current,
          b.findings,
          b.applied,
          props.result,
          props.settings,
          props.unpublished,
          props.earlierOnPr,
        )
      : null;
  });
  const rows = (): { key: keyof WhatChanged; label: string; hint: string }[] => [
    {
      key: "stillOpen",
      label: "Still open",
      hint: "found again at this head, and on the PR (posted, or in the summary review)",
    },
    {
      key: "stillKeptOff",
      label: "Still not on GitHub",
      hint: "found again at this head, and still not on the PR",
    },
    { key: "added", label: "New", hint: "found now, not before" },
    {
      key: "notFound",
      label: "Not found (fixed?)",
      hint: "this review finished reviewing its file and did not find it",
    },
    {
      key: "notRechecked",
      label: "Not re-checked",
      hint: "nothing shows this review finished its file (unchanged since, not reached, or failed): still open as far as anyone knows",
    },
    {
      key: "fixCommitted",
      label: "Fix committed by autofix",
      hint: "Ditto's autofix commit applied its fix (a commit, not a re-check)",
    },
    // Only where the backend reports dismissals (#3084): never a "0 Dismissed" it can't know.
    ...(reviewDataAvailable([{ result: props.result ?? {} }]).dismissals
      ? [
          {
            key: "dismissed" as const,
            label: "Dismissed",
            hint: "a manager dismissed it on the PR",
          },
        ]
      : []),
    {
      key: "notIssues",
      label: "Not issues",
      hint: "rejected by the verifier, or on a filtered path",
    },
  ];
  const link = (b: ChangeBasis, f: NormalizedFinding) =>
    b.run ? `/review/runs/${encodeURIComponent(b.run.id)}#${findingAnchor(f.id)}` : "";
  return (
    <Show when={diff()}>
      {(d) => (
        <section
          class="rv-card rv-changes"
          data-testid="what-changed"
          aria-labelledby="rv-changes-title"
        >
          <header class="rv-card-head">
            <h2 id="rv-changes-title">What changed</h2>
            <Show
              when={options().length > 1}
              fallback={<span class="tiny muted">since {basis()!.label}</span>}
            >
              <label class="tiny">
                <span class="sr-only">Compare with</span>
                <Select
                  aria-label="Compare with"
                  value={String(pick())}
                  onChange={(event) => setPick(Number(event.currentTarget.value))}
                  options={options().map((o, i) => ({
                    value: String(i),
                    label: `since ${o.label}`,
                  }))}
                  data-testid="changes-basis"
                />
              </label>
            </Show>
          </header>
          <div class="rv-changes-counts">
            <For each={rows()}>
              {(row) => (
                <span class="rv-change-count" data-testid={`change-${row.key}`} title={row.hint}>
                  <strong>{d()[row.key].length}</strong> {row.label}
                </span>
              )}
            </For>
          </div>
          <For each={rows().filter((row) => d()[row.key].length)}>
            {(row) => (
              <details class="rv-change-list">
                <summary>
                  {row.label} ({d()[row.key].length}) · {row.hint}
                </summary>
                <ul>
                  <For each={d()[row.key]}>
                    {(change) => (
                      <li class="tiny">
                        <SeverityBadge severity={change.finding.severity} />{" "}
                        <Show
                          when={
                            // Found now: on this page. Gone now: on the earlier review.
                            row.key === "added" ||
                            row.key === "stillOpen" ||
                            row.key === "stillKeptOff" ||
                            row.key === "dismissed" ||
                            row.key === "notIssues"
                              ? `#${findingAnchor(change.finding.id)}`
                              : link(basis()!, change.finding)
                          }
                          fallback={<span>{change.finding.title}</span>}
                        >
                          {(href) => (
                            <AppLink class="text-link" href={href()}>
                              {change.finding.title}
                            </AppLink>
                          )}
                        </Show>{" "}
                        <span class="mono muted">{change.finding.path}</span>
                        <Show when={(change as { tag?: string }).tag}>
                          {(tag) => (
                            <span class="muted" data-testid="change-tag">
                              {" "}
                              · {tag()}
                            </span>
                          )}
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </details>
            )}
          </For>
          <p class="tiny muted" data-testid="thread-status-untracked">
            {/* One claim, from the backend's capability (resolveFixedThreads,
                #3066): never "resolves" and "isn't tracked" at once. */}
            {(props.result?.resolvedThreads ?? 0) + (props.result?.reopenedThreads ?? 0) > 0
              ? threadsLine(props.result?.resolvedThreads ?? 0, props.result?.reopenedThreads ?? 0)
              : props.resolveFixed === true
                ? "Ditto resolves its own GitHub thread once a full review no longer finds the issue in changed code (the summary review counts those). This page doesn't list which threads yet."
                : props.resolveFixed === false
                  ? "Ditto doesn't resolve threads for this repository (Resolve fixed threads is off): a fixed finding's thread stays open until someone resolves it on GitHub."
                  : "Ditto doesn't resolve or track GitHub threads on this backend: a fixed finding's thread stays open until someone resolves it on GitHub."}
          </p>
          <Show when={basis()!.incomplete}>
            {(why) => (
              <p class="tiny rv-warn" data-testid="changes-baseline-incomplete">
                Compared with the review of {basis()!.run?.headSha.slice(0, 7)}, which was {why()},
                the only earlier review of this pull request. "New" may include findings it never
                reached.
              </p>
            )}
          </Show>
          <Show when={basis()!.run}>
            {(run) => (
              <p class="tiny">
                <AppLink class="text-link" href={`/review/runs/${encodeURIComponent(run().id)}`}>
                  Open the review of {run().headSha.slice(0, 7)}
                </AppLink>
              </p>
            )}
          </Show>
        </section>
      )}
    </Show>
  );
}

function noSummary(props: {
  state: RunState;
  status: string;
  result: ReviewResult;
  postSummary?: boolean;
}): string {
  if (props.state === "live") return "The summary appears when the review finishes.";
  if (props.status === "skipped")
    return "Nothing was sent to the engine: this review was skipped before it started, so there is no summary.";
  if (props.state === "v1")
    return "This run was recorded by the first version of Ditto Review, which did not write summaries.";
  if (props.status === "superseded") return `${SUPERSEDED_TEXT} Its summary wasn't written.`;
  if (props.status === "cancelled")
    return "The review was cancelled before its summary was written.";
  if (props.state === "stopped") return "The run stopped before the walkthrough was written.";
  if (props.result.error) return `The summary step did not finish: ${props.result.error}.`;
  if (props.postSummary === false)
    // main's render.go: postSummary only drops the walkthrough; the summary
    // review (headline and lists) is written either way (round 13 copy).
    return "The walkthrough is turned off for this repository (Publishing), so none was written; the summary review itself still lists the findings.";
  return "The engine returned findings but no summary for this review.";
}

function noIndex(props: { state: RunState; status: string; result: ReviewResult }): string {
  if (props.state === "live") return "The code index appears when the review finishes.";
  if (props.status === "skipped")
    return "Nothing was sent to the engine: this review was skipped before it started.";
  if (props.state === "v1") return "The first version of Ditto Review did not build a code index.";
  if (props.status === "superseded") return `${SUPERSEDED_TEXT} Its code index wasn't recorded.`;
  if (props.state === "stopped")
    return /budget/i.test(props.result.error ?? "") || props.status === "partial"
      ? "The review stopped (its budget or time ran out) before it recorded the code index; the findings on this page come from the files it reached."
      : "The run stopped before the code index was recorded.";
  return "The engine did not report a code index for this review.";
}

/** The PR's risk: the walkthrough's rating, never below the worst finding on the PR. */
function riskOf(
  rated: "low" | "medium" | "high" | undefined,
  worst: ReviewSeverity | "",
): "low" | "medium" | "high" | undefined {
  const floor =
    worst === "critical" || worst === "high" ? "high" : worst === "medium" ? "medium" : undefined;
  const order = ["low", "medium", "high"] as const;
  if (!rated) return floor;
  if (!floor) return rated;
  return order.indexOf(floor) > order.indexOf(rated) ? floor : rated;
}

function SummaryCard(props: {
  /** Worst severity on the pull request, which the risk never goes below. */
  worst: ReviewSeverity | "";
  result: ReviewResult;
  state: RunState;
  status: string;
  postSummary?: boolean;
  /** The head the walkthrough was written at. */
  head?: string;
}) {
  const summary = () => props.result.summary;
  // Three files on a phone, where the summary already sits under a tall header.
  const steps = createSteps(() => (isPhone() ? 3 : 6), 10);
  const walkthrough = () => summary()?.walkthrough ?? [];
  const shown = () => walkthrough().slice(0, steps.count());
  return (
    <Card
      title="Summary"
      testid="run-summary"
      id="rv-summary"
      aside={
        <Show when={riskOf(summary()?.risk, props.worst)}>
          {(risk) => (
            <>
              <Chip
                tone={RISK_TONE[risk()] ?? "paper"}
                dot
                title={
                  risk() !== summary()?.risk
                    ? summary()?.risk
                      ? `The walkthrough rated the PR ${summary()!.risk}; a ${props.worst} finding on the PR raises it to ${risk()} (the highest risk level).`
                      : `No walkthrough rated this PR; a ${props.worst} finding on the PR puts it at ${risk()}.`
                    : "How risky this kind of change is (auth, billing, data migration, concurrency, public API, deleted behaviour), rated from the pull request's diff at this head: not a count of open issues"
                }
              >
                Change risk: {risk()}
              </Chip>
              <InfoTip
                label="change risk"
                text="How risky this kind of change is (auth, billing, data migration, concurrency, public API, deleted behaviour), rated from the pull request's diff at this head: not a count of open issues."
              />
            </>
          )}
        </Show>
      }
    >
      <Show
        when={summary() && (summary()?.overview || summary()?.title || walkthrough().length)}
        fallback={
          <p class="muted rv-none" data-testid="no-summary">
            {noSummary(props)}
          </p>
        }
      >
        <div class="stack-sm">
          <Show when={summary()?.title}>
            <p class="rv-summary-title">{summary()?.title}</p>
          </Show>
          <Show when={summary()?.overview}>
            <Markdown source={summary()?.overview ?? ""} />
          </Show>
          <p class="tiny muted" data-testid="summary-basis">
            Written from the pull request's whole diff at this head
            {props.head ? ` (${props.head.slice(0, 7)})` : ""}: it describes the change, not which
            findings are still open. The findings below are the review.
          </p>
          <Show when={walkthrough().length}>
            {/* A list, not a table: an unbreakable path column stretched the
                table past its card and squeezed "Change" into tall rows. */}
            <ul class="rv-walkthrough" aria-label="Walkthrough">
              <For each={shown()}>
                {(row, i) => (
                  <li>
                    <PathParts
                      path={row.path}
                      class="mono tiny"
                      shared={i() > 0 ? sharedFolders(shown()[i() - 1]!.path, row.path) : ""}
                    />
                    <div class="tiny">{row.change}</div>
                  </li>
                )}
              </For>
            </ul>
            <StepButtons total={walkthrough().length} steps={steps} noun="files" />
          </Show>
        </div>
      </Show>
    </Card>
  );
}

const SKIP_LABEL: Record<string, [string, string]> = {
  generated: ["generated file", "generated files"],
  large_pr_tests: ["test file", "test files"],
};

/** "Not reviewed: 3 generated files · 12 test files — PR too large for one review". */
function SkippedFiles(props: { skipped: NonNullable<ReviewResult["skipped"]> }) {
  const groups = () => {
    const map = new Map<string, string[]>();
    for (const item of props.skipped)
      map.set(item.reason, [...(map.get(item.reason) ?? []), item.path]);
    return [...map.entries()];
  };
  const label = (reason: string, n: number) => {
    const [one, many] = SKIP_LABEL[reason] ?? ["file", "files"];
    return `${n} ${n === 1 ? one : many}`;
  };
  const line = () => {
    const parts = groups().map(([reason, paths]) => label(reason, paths.length));
    const why = groups().some(([reason]) => reason === "large_pr_tests")
      ? " — the PR's test files skipped because it is too large for one review"
      : "";
    return `Not reviewed: ${parts.join(" · ")}${why}`;
  };
  return (
    <details class="rv-skipped" data-testid="run-skipped">
      <summary>{line()}</summary>
      <For each={groups()}>
        {([reason, paths]) => (
          <div class="stack-sm">
            <p class="tiny muted">
              {reason === "generated"
                ? "Generated (detected from linguist-generated or a generated-code header):"
                : reason === "large_pr_tests"
                  ? "Test files, skipped so the change itself fit in one review:"
                  : `Skipped (${reason}):`}
            </p>
            <PathList paths={paths} />
          </div>
        )}
      </For>
    </details>
  );
}

function ContextCard(props: { result: ReviewResult; state: RunState; status: string }) {
  const context = () => props.result.context;
  const steps = createSteps(8, 8);
  const symbols = () => [...(context()?.symbols ?? [])].sort((a, b) => b.references - a.references);
  return (
    <Card title="Code index" testid="run-context" id="rv-code-index">
      <Show when={props.result.skipped?.length}>
        <SkippedFiles skipped={props.result.skipped ?? []} />
      </Show>
      <Show
        when={context()}
        fallback={
          <p class="muted rv-none" data-testid="no-index">
            {noIndex(props)}
          </p>
        }
      >
        <div class="rv-index-figures">
          <Figure label="Files indexed" value={formatNumber(context()?.filesIndexed ?? 0)} />
          <Figure
            label="Changed symbols"
            value={formatNumber(context()?.changedSymbols ?? 0)}
            sub={
              symbols().length && symbols().length < (context()?.changedSymbols ?? 0)
                ? `${symbols().length} listed below`
                : undefined
            }
          />
          <Figure label="References" value={formatNumber(context()?.references ?? 0)} />
        </div>
        <Show when={symbols().length}>
          <ul class="rv-symbols" aria-label="Changed symbols">
            <For each={symbols().slice(0, steps.count())}>
              {(symbol) => (
                <li>
                  <span class="rv-symbol-kind">{symbol.kind}</span>
                  <span class="mono rv-symbol-name">{symbol.name}</span>
                  {/* One line: the directory elides, the file name and line
                      stay whole; the full path is the title. */}
                  <PathParts
                    path={`${symbol.path}:${symbol.line}`}
                    class="mono tiny muted rv-symbol-path"
                  />
                  <span class="tiny num rv-symbol-refs" title="References at head">
                    {symbol.references} {symbol.references === 1 ? "ref" : "refs"}
                  </span>
                </li>
              )}
            </For>
          </ul>
          <StepButtons total={symbols().length} steps={steps} noun="symbols" />
        </Show>
      </Show>
    </Card>
  );
}

type Step = {
  key: string;
  label: string;
  detail?: JSX.Element;
  state: "done" | "current" | "failed" | "unavailable" | "todo";
};

const AUTOFIX_ORDER = ["pushed", "ci_pending", "ci_fixing", "ci_green"] as const;

function autofixSteps(autofix: ReviewAutofix, fullName: string, ciRepair: boolean): Step[] {
  const reached = AUTOFIX_ORDER.indexOf(autofix.state as (typeof AUTOFIX_ORDER)[number]);
  const all = autofix.commits ?? [];
  // Fixes already shown on GitHub are pushed; CI repairs arrive as stacked PRs.
  const commits = all.filter((commit) => !isRepairCommit(commit));
  const repairs = all.filter(isRepairCommit);
  const at = (index: number): Step["state"] =>
    reached > index ? "done" : reached === index ? "current" : "todo";
  const steps: Step[] = [{ key: "review", label: "Review published", state: "done" }];
  if (autofix.state === "blocked") {
    steps.push({
      key: "blocked",
      label: commits.length ? "Stopped" : "Autofix did not push",
      detail: autofix.blockedReason || "Autofix was blocked.",
      state: "failed",
    });
    if (commits.length) steps.splice(1, 0, commitStep(commits, fullName, "done"));
    return steps;
  }
  if (commits.length || autofix.state !== "ci_unavailable")
    steps.push(commitStep(commits, fullName, "done"));
  // Without CI watching (autofixCi off) the lineage ends at the push.
  if (autofix.state === "pushed") return steps;
  const check = autofix.failedCheck ? `${autofix.failedCheck} failed` : "a check failed";
  // A repair PR, or a failed watch, means CI ran on the fix and failed.
  const ciFailed =
    autofix.state === "ci_failed" || autofix.state === "ci_repair_proposed" || repairs.length > 0;
  steps.push(
    autofix.state === "ci_unavailable"
      ? {
          key: "ci_unavailable",
          label: "CI result unavailable",
          detail: autofix.blockedReason || "Check the pull request's CI on GitHub before merging.",
          state: "unavailable",
        }
      : ciFailed
        ? {
            key: "ci_pending",
            label: "CI failed on the fix",
            detail: `On Ditto's commit, ${check}.`,
            state: "failed",
          }
        : { key: "ci_pending", label: "CI running on the fix", state: at(1) },
  );
  for (const repair of repairs)
    steps.push({
      key: "repair",
      label: repair.pullNumber ? `Opened repair PR #${repair.pullNumber}` : "Opened a repair PR",
      state: "done",
      detail: (
        <span>
          <Show
            when={repair.url || repair.pullUrl}
            fallback={<span class="mono">{repair.sha.slice(0, 7)}</span>}
          >
            {(url) => (
              <ExternalLink href={url()} data-testid="repair-pr-link">
                {repair.pullNumber ? `#${repair.pullNumber}` : "the repair PR"}
              </ExternalLink>
            )}
          </Show>{" "}
          · {repair.reason || "a proposed CI repair"} · waits for a person to review and merge it
        </span>
      ),
    });
  if (autofix.state === "ci_repair_proposed" || autofix.state === "ci_unavailable") return steps;
  if (autofix.state === "ci_failed") {
    steps.push({
      key: "ci",
      label: "CI still failing",
      detail:
        autofix.blockedReason ||
        (repairs.length
          ? "The repair PR is open for review; the pull request's own checks are still red."
          : ciRepair
            ? "Ditto did not repair it (its push limit was reached, or the check is not a GitHub Actions check); a person needs to take it from here."
            : "CI repair is off for this repository, so Ditto does nothing more; a person needs to take it from here."),
      state: "failed",
    });
    return steps;
  }
  if (!repairs.length && autofix.state === "ci_fixing")
    steps.push({ key: "ci_fixing", label: "Opening a repair PR", state: at(2) });
  steps.push({
    key: "ci_green",
    label: "CI green",
    state: autofix.state === "ci_green" ? "done" : "todo",
  });
  return steps;
}

function commitStep(
  commits: NonNullable<ReviewAutofix["commits"]>,
  fullName: string,
  state: Step["state"],
): Step {
  return {
    key: "pushed",
    label: commits.length > 1 ? `Pushed ${commits.length} fix commits` : "Pushed fixes",
    state,
    detail: (
      <ul class="rv-commits">
        <For each={commits}>
          {(commit) => (
            <li>
              <ExternalLink
                href={`https://github.com/${fullName}/commit/${commit.sha}`}
                class="mono"
              >
                {commit.sha.slice(0, 7)}
              </ExternalLink>{" "}
              <span class="tiny">
                {autofixFindingCount(commit.findings)}{" "}
                {autofixFindingCount(commit.findings) === 1 ? "finding" : "findings"}
                <Show when={commit.reason}> · {commit.reason}</Show>
              </span>
            </li>
          )}
        </For>
      </ul>
    ),
  };
}

const AUTOFIX_STATE_LABEL: Record<string, string> = {
  pushed: "Pushed",
  ci_pending: "CI pending",
  ci_fixing: "Fixing CI",
  ci_green: "CI green",
  ci_failed: "CI failed",
  ci_unavailable: "CI unavailable",
  ci_repair_proposed: "Repair PR open",
  blocked: "Blocked",
};

function AutofixTimeline(props: {
  autofix: ReviewAutofix;
  fullName: string;
  unapplied: number;
  ciRepair: boolean;
}) {
  const steps = createMemo(() => autofixSteps(props.autofix, props.fullName, props.ciRepair));
  return (
    <Card
      title="Autofix"
      testid="autofix-timeline"
      aside={
        <Chip
          tone={
            props.autofix.state === "ci_green"
              ? "green"
              : props.autofix.state === "blocked" || props.autofix.state === "ci_failed"
                ? "coral"
                : props.autofix.state === "ci_repair_proposed" ||
                    props.autofix.state === "ci_unavailable"
                  ? "amber"
                  : "blue"
          }
          dot
          live={props.autofix.state === "ci_pending" || props.autofix.state === "ci_fixing"}
        >
          {AUTOFIX_STATE_LABEL[props.autofix.state] ?? props.autofix.state}
        </Chip>
      }
    >
      <ol class="rv-timeline">
        {/* By position: a refetch builds new step objects, and a keyed <For>
            would replace every row (its nodes, and anything a reader had
            selected or scrolled) for the same steps. */}
        <Index each={steps()}>
          {(step) => (
            <li class={`rv-step ${step().state}`} data-step={step().key} data-state={step().state}>
              <span class="rv-step-mark" aria-hidden="true" />
              <div class="rv-step-body">
                <span class="rv-step-label">
                  {step().label}
                  <span class="sr-only">
                    {" "}
                    (
                    {step().state === "current"
                      ? "in progress"
                      : step().state === "todo"
                        ? "not reached"
                        : step().state}
                    )
                  </span>
                </span>
                <Show when={step().detail}>
                  <div class="tiny muted">{step().detail}</div>
                </Show>
              </div>
            </li>
          )}
        </Index>
      </ol>
      <Show when={props.unapplied}>
        <p class="tiny" data-testid="autofix-unapplied">
          {props.unapplied} posted {props.unapplied === 1 ? "fix was" : "fixes were"} not applied:
          autofix only commits suggestions GitHub can apply to changed lines. The rest are in the
          review comments.
        </p>
      </Show>
      <p class="tiny muted">
        Fixes already shown on GitHub are pushed to the pull request; CI repairs are opened as a
        separate pull request against its branch for a person to review and merge. Commits come from
        the Ditto Code GitHub App's bot account and follow branch protection: a protected branch
        rejects the push and Ditto never bypasses it. It never pushes to forks, never force-pushes,
        and stops if the head moved. Its commit is a new push: with reviews on every push Ditto
        reviews it like any other; with reviews only when mentioned, only when someone asks. To undo
        one, revert the commit.
      </p>
    </Card>
  );
}

function RunFacts(props: {
  windowText?: string;
  run: ReviewRun;
  result: ReviewResult;
  repository: ReviewRepository;
  removed?: boolean;
}) {
  const items = () => {
    const r = props.result;
    const rows: Array<{ k: string; v: JSX.Element; mono?: boolean }> = [];
    if (r.engineVersion) rows.push({ k: "Engine", v: r.engineVersion, mono: true });
    if (r.models?.review) rows.push({ k: "Review model", v: r.models.review, mono: true });
    if (r.models?.verify) rows.push({ k: "Verify model", v: r.models.verify, mono: true });
    if (r.passes) rows.push({ k: "Passes", v: String(r.passes) });
    // Twelve characters (a whole hash broke mid-token in the side column);
    // the full one on hover and through its copy button, which touch can use.
    const sha = (full: string, label: string) => (
      <span class="rv-sha">
        <span title={full}>{full.slice(0, 12)}</span>
        <CopyButton value={full} label={label} size="sm" />
      </span>
    );
    rows.push({ k: "Head", v: sha(props.run.headSha, "head commit"), mono: true });
    if (props.run.baseSha)
      rows.push({ k: "Base", v: sha(props.run.baseSha, "base commit"), mono: true });
    if (r.incrementalFrom)
      rows.push({
        k: "Incremental from",
        v: sha(r.incrementalFrom, "incremental base commit"),
        mono: true,
      });
    if (r.usage?.review && r.usage.verify) {
      // Each part is its model's tokens at its price, so the charge can be checked.
      for (const [k, part, model] of [
        ["Review cost", r.usage.review, r.models?.review],
        ["Verifier cost", r.usage.verify, r.models?.verify],
      ] as const)
        rows.push({
          k,
          v: `${reviewUsd(part.costUsd)} · ${formatNumber(part.inputTokens)} in · ${formatNumber(part.outputTokens)} out${part.model || model ? ` (${part.model || model})` : ""}`,
        });
    } else if (r.inputTokens)
      rows.push({
        k: "Tokens",
        // Two models at two prices (round 13 evaluator D12): this total
        // times one model's list price is not the charge.
        // The numbers lead; the explanation is a note under them, not a
        // paragraph the counts are buried in.
        v: (
          <>
            {formatNumber(r.inputTokens)} in · {formatNumber(r.outputTokens ?? 0)} out
            <span
              class="tiny muted rv-kv-note"
              title={
                r.models?.verify && r.models.verify !== r.models.review
                  ? `${r.models.review ?? "review"} and ${r.models.verify}`
                  : undefined
              }
            >
              review and verifier models together
              {r.models?.verify && r.models.verify !== r.models.review
                ? ", each billed at its own price"
                : ""}
            </span>
          </>
        ),
      });
    if (r.verificationSeconds)
      rows.push({ k: "Verification", v: formatDuration(Math.round(r.verificationSeconds)) });
    const facts = coverageFacts(r);
    // "0 of 0 files reviewed" says nothing (round 13 copy D24): no row.
    if (facts && facts.selected.length)
      rows.push({
        k: "Coverage",
        // One reading of the manifest and the skipped list (coverageFacts):
        // reviewed + not reviewed + skipped on purpose = selected.
        v: (
          <span
            data-testid="run-coverage"
            data-selected={facts.selected.length}
            data-reviewed={facts.reviewed.length}
            data-not-reviewed={facts.notReviewed.length}
            data-skipped={
              facts.skipped.generated.length +
              facts.skipped.tests.length +
              facts.skipped.other.length
            }
            data-skipped-generated={facts.skipped.generated.length}
            data-skipped-tests={facts.skipped.tests.length}
          >
            {coverageLine(facts, props.run.status === "partial")}
            {facts.pathFilteredFindings
              ? ` · ${facts.pathFilteredFindings} ${facts.pathFilteredFindings === 1 ? "finding" : "findings"} kept off by path filters (path filters apply to findings, so those files were reviewed)`
              : ""}
          </span>
        ),
      });
    return rows;
  };
  return (
    <Card title="Run" testid="run-facts" id="rv-run-facts">
      <KV items={items()} />
      <p class="tiny muted" data-testid="run-window">
        {props.windowText ?? reviewWindowText(props.run)}
      </p>
      <Show when={props.run.reviewUrl}>
        <a
          class="text-link tiny"
          href={props.run.reviewUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <GitPullRequest aria-hidden="true" /> View the GitHub review
        </a>
      </Show>
      <Show when={!props.removed && props.repository?.endpointId}>
        {(endpointId) => (
          <p class="tiny muted">
            <a
              class="text-link"
              href={`/endpoints/${encodeURIComponent(endpointId())}?tab=activity&view=providers`}
            >
              Current endpoint provider performance
            </a>{" "}
            (all endpoint traffic)
          </p>
        )}
      </Show>
      <Show
        when={!props.removed}
        fallback={
          <p class="tiny muted" data-testid="removed-repository">
            Removed: {props.repository?.fullName ?? "this repository"}. Its settings are gone; its
            reviews and their cost stay here.
          </p>
        }
      >
        <AppLink
          class="text-link tiny"
          href={`/review/repositories/${encodeURIComponent(props.run.repositoryId)}`}
        >
          <Settings2 aria-hidden="true" /> Repository settings
        </AppLink>
      </Show>
    </Card>
  );
}
