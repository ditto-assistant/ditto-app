import {
  createComputed,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  splitProps,
  Switch as Branch,
} from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import { Portal } from "solid-js/web";
import { useQueryClient } from "@tanstack/solid-query";
import {
  createRetainedQuery,
  formatCreditsUsd,
  formatRelative,
  formatUsd,
  isSimulator,
  useAuth,
  useQuery,
  useWorkspace,
} from "@heyditto/console-core";
import {
  DITTO_CODE_INSTALL_URL,
  inferenceAPI,
  reviewAPI,
  type ReviewAbandonedRepair,
  type ReviewOverview,
  type ReviewPull,
  type ReviewRepository,
  type ReviewRun,
  type ReviewRunAttempt,
  type ReviewSeverity,
} from "@heyditto/api-client";
import {
  Chip,
  Dialog,
  EmptyState,
  Field,
  Input,
  LoadingRows,
  Notice,
  PageHeader,
  Pill,
  QueryView,
  Section,
  SearchSelect,
  Select,
  Switch,
  Checkbox,
  confirm,
  copyText,
  errorMessage,
  toast,
  guardedSwitch,
  KeyedFor,
  roleDropped,
  scrollBehavior,
} from "@heyditto/console-ui";
import { ArrowRight, Check, Download, GitPullRequest, Github, Plus, Search } from "lucide-solid";
import { useInvalidate } from "../hooks";
import {
  consumeRunsScroll,
  requestRunsScroll,
  runsScrollTick,
  ReviewWorkspaceBar,
  useOtherWorkspaces,
  useReviewAccess,
  WorkspaceButtons,
  useSwitchWorkspace,
  noteLinkSwitch,
} from "./context";
import { useGitHubConnect } from "./github";
import type { GitHubAccess } from "./githubAccess";
import { isPostPending, markPostPending, onPostSettled, sendPost } from "./pendingPosts";
import { saveRepositoryChange } from "./saveRepository";
import { useModelCatalog } from "../models/ModelPicker";
import { AddRepositoryError, addRepository, DEDICATED_ENDPOINT } from "./addRepository";
import { limitState, OverLimitNotice } from "./limits";
import {
  countsLine,
  draftFromRepository,
  earlierReviewOfHead,
  emptyRunFilters,
  filterRuns,
  formatDuration,
  inputFromDraft,
  isLive,
  MODE_LABEL,
  SEVERITY_LABEL,
  SEVERITIES,
  MAX_PR_NUMBER,
  parsePullRef,
  pullRequestUrl,
  RUN_STATUS_LABEL,
  RUN_TRIGGER_LABEL,
  type RunFilters,
  reviewKpis,
  runCostUsd,
  verdictLabel,
  runCounts,
  runDurationSeconds,
  runTrigger,
  TRIGGER_LABEL,
  UNFINISHED,
  isUnfinished,
  unresolvedFailures,
  formatSpendUsd,
  repositoryNames,
  spendCsv,
  sumUsd,
  usdChange,
  spendLines,
  type SpendLine,
  spendTruncation,
  STUCK,
  runsNeedingSettings,
  earlierCommentMarkers,
  displayStatus,
  REVIEW_LIST_LIMIT,
  previousWindow,
  spendWindow,
  type SpendRange,
  type SpendRangeKind,
  attemptCount,
  reviewEstimateFor,
  reviewBound,
  isPriced,
  reviewSaveProblem,
  formatEstimateUsd,
  stuckInfo,
  runLimits,
  findingAnchor,
  findingsView,
  findingsCsv,
  findingStanding,
  findingsWindow,
  skippedTests,
  repositoryHealth,
  healthLine,
  type FindingState,
  type WeekFinding,
  reviewUsd,
  fixCommandCost,
  PAUSED_SHORT,
  PAUSED_TEXT,
  needsAppPermission,
  columnMoney,
  spendByRepository,
  costLabel,
  disagreements,
  reviewDataAvailable,
  weekOverWeek,
  weekRows,
  weeklySummaryCsv,
  weeklySummaryMarkdown,
  repositoryNoise,
} from "./model";
import {
  AppLink,
  downloadText,
  ExternalLink,
  Figure,
  ReviewNavigation,
  Breakable,
  createSteps,
  StepButtons,
  reviewClockReady,
  reviewNow,
  reviewTime,
  reviewUtcTime,
  RunStatusChip,
  GlossaryTip,
  reviewRelative,
  SeverityBadge,
  useReviewNavigate,
  isPhone,
  PhoneFold,
} from "./ui";
import { cleanText } from "./FindingFeedback";
import "./review.css";

export const reviewKey = (uid: string, companyId: string) => ["review", uid, companyId] as const;

const INSTALLATIONS_URL = "https://github.com/settings/installations";

/**
 * A button that can be unavailable, and then always says why: the reason is
 * visible text next to it and the button's accessible description.
 */
export function GatedPill(
  props: Parameters<typeof Pill>[0] & { reason?: string | false; reasonId: string },
) {
  const [local, rest] = splitProps(props, ["reason", "reasonId", "disabled"]);
  return (
    <span class="rv-gated">
      <Pill
        {...rest}
        disabled={Boolean(local.reason) || local.disabled}
        aria-describedby={local.reason ? local.reasonId : undefined}
      />
      <Show when={local.reason}>
        <span class="rv-gated-why" id={local.reasonId}>
          {local.reason}
        </span>
      </Show>
    </span>
  );
}

/** `/review`: the Ditto Review overview. */
export function ReviewPage(props: {
  navigate?: (to: string) => void;
  /** Run-table filters from the URL; omit to keep them in component state. */
  filters?: RunFilters;
  onFiltersChange?: (filters: RunFilters) => void;
  /** The spend range from the URL (`spend`, `spendFrom`, `spendTo`). */
  spendRange?: SpendRange;
  onSpendRangeChange?: (range: SpendRange) => void;
  /** The overview findings list's view, from the URL (`fv`). */
  findingsView?: string;
  onFindingsViewChange?: (fv: string, options?: { replace?: boolean }) => void;
  /** The open tab, from the URL (`tab`); Reviews when omitted. */
  tab?: ReviewTab;
  onTabChange?: (tab: ReviewTab) => void;
}) {
  const auth = useAuth();
  const workspace = useWorkspace();
  const identity = () => `${auth.user()?.userID}:${workspace.companyId()}`;
  return (
    <ReviewNavigation value={props.navigate}>
      <div class="page rv-page">
        <Show when={identity()} keyed>
          {(_identity) => (
            <ReviewWorkspace
              companyId={workspace.companyId()}
              canManage={workspace.canManage()}
              uid={auth.user()?.userID ?? ""}
              filters={props.filters}
              onFiltersChange={props.onFiltersChange}
              spendRange={props.spendRange}
              onSpendRangeChange={props.onSpendRangeChange}
              findingsView={props.findingsView}
              onFindingsViewChange={props.onFindingsViewChange}
              tab={props.tab}
              onTabChange={props.onTabChange}
            />
          )}
        </Show>
      </div>
    </ReviewNavigation>
  );
}

function ReviewWorkspace(props: {
  companyId: string;
  canManage: boolean;
  uid: string;
  filters?: RunFilters;
  onFiltersChange?: (filters: RunFilters) => void;
  spendRange?: SpendRange;
  onSpendRangeChange?: (range: SpendRange) => void;
  findingsView?: string;
  onFindingsViewChange?: (fv: string, options?: { replace?: boolean }) => void;
  tab?: ReviewTab;
  onTabChange?: (tab: ReviewTab) => void;
}) {
  // The tab, range and filters live in the URL when the route passes them
  // (reload, a shared link, Back); otherwise in component state.
  const [localTab, setLocalTab] = createSignal<ReviewTab>("reviews");
  const tab = () => props.tab ?? localTab();
  const setTab = (next: ReviewTab) => {
    if (next === tab()) return;
    if (props.onTabChange) props.onTabChange(next);
    else setLocalTab(next);
  };
  // Links from before the tabs (#rv-recent, #rv-spend-title, …) open the tab
  // that now holds that section.
  // The panels stay mounted (only hidden), so the section is there to scroll to.
  onMount(() => {
    const legacy = legacyHashTab(location.hash);
    if (!legacy) return;
    // A ?tab= in the address wins over an older link's hash; the section is
    // still scrolled to once its tab is shown.
    if (!props.tab && legacy !== tab()) setTab(legacy);
    const id = location.hash.slice(1);
    let frames = 0;
    const land = () => {
      const target = document.getElementById(id);
      const shown = target && !target.closest("[hidden]");
      if (!shown) {
        if (frames++ < 120) requestAnimationFrame(land);
        return;
      }
      if (typeof target.scrollIntoView === "function")
        target.scrollIntoView({ block: "start", behavior: scrollBehavior() });
    };
    requestAnimationFrame(land);
  });
  const [localRange, setLocalRange] = createSignal<SpendRange>({ kind: "7" });
  const range = () => props.spendRange ?? localRange();
  const setRange = (next: SpendRange) =>
    props.onSpendRangeChange ? props.onSpendRangeChange(next) : setLocalRange(next);
  const [localFilters, setLocalFilters] = createSignal<RunFilters>(emptyRunFilters());
  const filters = () => props.filters ?? localFilters();
  const setFilters = (next: RunFilters) =>
    props.onFiltersChange ? props.onFiltersChange(next) : setLocalFilters(next);
  /** The scope bar's repository is the runs filter's: one choice for every tab. */
  const scopeRepository = () => filters().repositoryId;
  const setScopeRepository = (repositoryId: string) => setFilters({ ...filters(), repositoryId });
  const scope = createMemo((): ReviewScope => {
    const now = reviewNow();
    const span = spendWindow(range(), now);
    return {
      since: span.since,
      until: span.until,
      label: span.label,
      previous: previousWindow(range(), now),
      repositoryId: scopeRepository(),
    };
  });
  // Six cards, then "Show all": every card was a phone screen tall.
  const [allRepos, setAllRepos] = createSignal(false);
  // Three on a phone, where each card is most of a screen.
  const reposShown = () => (isPhone() ? 3 : REPOS_SHOWN);
  const invalidate = useInvalidate();
  const navigate = useReviewNavigate();
  const access = useReviewAccess();
  const queryClient = useQueryClient();
  const key = () => reviewKey(props.uid, props.companyId);
  const overview = useQuery(() => ({
    queryKey: key(),
    queryFn: () => reviewAPI.list(props.companyId),
    refetchInterval: 15000,
  }));
  const retained = createRetainedQuery({ query: overview, scope: () => props.companyId });
  /**
   * The overview as a store reconciled by id: a refetch that brings the same
   * runs and repositories keeps every row object, so the lists below keep
   * their DOM (and the keyboard focus inside them) instead of being rebuilt
   * every 15 seconds.
   */
  const [overviewStore, setOverviewStore] = createStore<{ value?: ReviewOverview }>({});
  // Each run's own settings, read from its detail where the list lacks them
  // (main: detail only), so "Findings on GitHub" and every overview list use
  // the same summary rule as the run page (round 13 copy D4).
  const detailSettings = useRunSettings(
    () => retained.data()?.runs ?? [],
    () => props.uid,
    () => props.companyId,
  );
  createComputed(() => {
    const next = retained.data();
    if (!next) return;
    const value = structuredClone(unwrap(next));
    const known = detailSettings();
    for (const run of value.runs ?? [])
      if (!run.settings && known[run.id]) run.settings = known[run.id];
    setOverviewStore("value", reconcile(value, { key: "id" }));
  });
  const ov = () => overviewStore.value ?? retained.data()!;
  const [error, setError] = createSignal("");
  const github = useGitHubConnect(() => props.uid, setError);
  // Per repository: pausing one card must not swallow a toggle on another.
  const [pausing, setPausing] = createSignal<ReadonlySet<string>>(new Set());
  const markPausing = (id: string, on: boolean) => {
    const next = new Set(pausing());
    if (on) next.add(id);
    else next.delete(id);
    setPausing(next);
  };
  const [adding, setAdding] = createSignal(false);
  const [manual, setManual] = createSignal<{ repositoryId: string; ref?: string } | null>(null);
  // The role dropped (or the workspace changed) while a manager-only dialog
  // was open: close it and say why, instead of leaving buttons that 403.
  createEffect(
    on(
      () => props.canManage,
      (can, was) => {
        if (!was || can) return;
        const open = Boolean(manual());
        if (open) setManual(null);
        roleDropped(open);
      },
      { defer: true },
    ),
  );
  let addAnchor: HTMLDivElement | undefined;
  let active = true;
  onCleanup(() => {
    active = false;
  });
  const refresh = () => invalidate(key(), ["review-endpoints", props.uid, props.companyId]);
  const repositories = () => overviewStore.value?.repositories ?? [];
  const runs = () => overviewStore.value?.runs ?? [];
  const names = createMemo(() => repositoryNames(overviewStore.value ?? {}));
  /**
   * The runs filters from the URL, in words, so a reload (or a shared link)
   * shows the list further down is filtered. Only when the page opened that
   * way: a filter changed on the page is already in view.
   */
  const landedFiltered =
    Boolean(props.filters) && JSON.stringify(props.filters) !== JSON.stringify(emptyRunFilters());
  const filterSummary = () => {
    const f = props.filters;
    if (!f || !landedFiltered) return "";
    const parts = [
      f.query.trim() ? `“${f.query.trim()}”` : "",
      f.repositoryId ? (names()[f.repositoryId] ?? "a removed repository") : "",
      f.status
        ? f.status === UNFINISHED
          ? "didn't finish"
          : (RUN_STATUS_LABEL[f.status] ?? f.status)
        : "",
      f.severity ? `severity ${f.severity}` : "",
      f.trigger
        ? (RUN_TRIGGER_LABEL[f.trigger as keyof typeof RUN_TRIGGER_LABEL] ?? f.trigger)
        : "",
      f.author ? `@${f.author}` : "",
    ].filter(Boolean);
    return parts.join(" · ");
  };
  const history = useAttemptHistory(
    runs,
    () => props.uid,
    () => props.companyId,
  );
  // The review endpoints' balances: a repository over its limit is said here.
  const endpoints = useQuery(() => ({
    queryKey: ["review-endpoints", props.uid, props.companyId],
    queryFn: () => inferenceAPI.list(props.companyId),
    enabled: repositories().length > 0,
    staleTime: 30_000,
  }));
  const endpointList = createRetainedQuery({
    query: endpoints,
    scope: () => `${props.uid}:${props.companyId}`,
  });
  const overLimit = createMemo(() =>
    repositories()
      .map((repo) => ({
        repo,
        state: limitState(
          repo,
          endpointList.data()?.endpoints.find((ep) => ep.id === repo.endpointId),
        ),
      }))
      .filter((entry) => entry.state?.reached),
  );
  const setupDone = () =>
    retained.isReady() && github.connected() && repositories().length > 0 && runs().length > 0;
  /** Add, optionally for a repository named elsewhere (a pasted link). */
  const [addPreset, setAddPreset] = createSignal("");
  const openAdd = (preset = "") => {
    setTab("repositories");
    setManual(null);
    setAddPreset(typeof preset === "string" ? preset : "");
    setAdding(true);
    // Into the form: its first field takes focus and stays in view.
    // The repository list loads after the form opens (its select is
    // disabled until then): focus the form's heading at once, so Escape and
    // Tab work inside it, then the first field as soon as it is enabled.
    let frames = 0;
    const land = () => {
      const form = document.getElementById("review-add-form");
      if (!form) {
        if (frames++ < 5) requestAnimationFrame(land);
        return;
      }
      // The first field (the repository), once it is enabled: never a later one.
      // The repository select itself, not the filter above it (a long list).
      const first = form.querySelector<HTMLSelectElement>("select");
      const field = first && !first.disabled ? first : null;
      const focusIn = form.contains(document.activeElement);
      const onButton =
        document.activeElement?.matches("[data-testid=review-add-repository]") ||
        document.activeElement === document.body;
      if (field && (onButton || document.activeElement === form.querySelector("h3"))) {
        field.focus({ preventScroll: true });
        return;
      }
      if (!focusIn && onButton)
        form.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
      // Keep waiting for the field only while focus is still ours to move:
      // up to about 10 s, since the list can take a while under load (a
      // reopened form waited 2 s, gave up, and left the keyboard on the heading).
      if (frames++ < 600 && (onButton || document.activeElement === form.querySelector("h3")))
        requestAnimationFrame(land);
    };
    requestAnimationFrame(() => {
      // jsdom has no scrollIntoView; the page still works without the scroll.
      if (typeof addAnchor?.scrollIntoView === "function")
        addAnchor.scrollIntoView({ block: "start", behavior: scrollBehavior() });
      land();
    });
  };
  const closeAdd = () => {
    setAdding(false);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("[data-testid=review-add-repository]")?.focus(),
    );
  };
  const addReason = () =>
    !github.ready()
      ? "Checking GitHub…"
      : github.access() === "reconnect"
        ? "Reconnect GitHub first."
        : !github.connected()
          ? "Connect GitHub first."
          : github.access() === "install"
            ? "Install Ditto Code first."
            : false;

  /**
   * The on/off switch asks first, and says what it does (a switch that
   * spends money or stops reviews never acts silently).
   */
  const askEnabled = (repo: ReviewRepository, enabled: boolean) => {
    if (pausing().has(repo.id) || !props.canManage) return;
    const running = runs().some(
      (run) =>
        run.repositoryId === repo.id && ["queued", "running", "publishing"].includes(run.status),
    );
    confirm({
      managerOnly: true,
      title: enabled ? `Resume reviews on ${repo.fullName}?` : `Pause reviews on ${repo.fullName}?`,
      body: () =>
        enabled ? (
          <div class="stack-sm">
            <p>
              {repo.trigger === "mention"
                ? "Ditto reviews a pull request when someone with write access comments @ditto review"
                : "Ditto reviews every new push"}
              , each review up to {formatUsd(repo.budgetCents / 100)} (the budget per run), billed
              to {access.workspaceName()}.
            </p>
            <Show when={needsAppPermission(repo)}>
              <p class="rv-warn" data-testid="resume-app-permission">
                Reviews still can't run: {repo.lastError} Resuming records your choice; reviews
                start once the app has its permissions again.
              </p>
            </Show>
          </div>
        ) : (
          <div class="stack-sm">
            <p>{PAUSED_TEXT}</p>
            <Show when={running}>
              <p>A review already queued or running on it still finishes and is billed.</p>
            </Show>
          </div>
        ),
      confirmLabel: enabled ? "Resume reviews" : "Pause reviews",
      // The dialog closes at once; the switch shows the save in flight.
      onConfirm: () => void setEnabled(repo, enabled),
    });
  };
  const setEnabled = async (repo: ReviewRepository, enabled: boolean) => {
    if (pausing().has(repo.id) || !props.canManage) return;
    markPausing(repo.id, true);
    setError("");
    try {
      // Only `enabled` changes, applied to the repository as it is now.
      const fresh = (await reviewAPI.list(props.companyId)).repositories.find(
        (r) => r.id === repo.id,
      );
      if (!fresh) {
        // Removed in another tab or by another manager: a save would add it back.
        if (active)
          setError(`${repo.fullName} was removed from Ditto Review, so nothing was changed.`);
        await refresh();
        return;
      }
      // Guarded by the settings revision; a save in between is the base.
      await saveRepositoryChange(props.companyId, fresh, { enabled });
      if (!active) return;
      // Confirmed first; the toast still offers an Undo (8 s), which puts it
      // back as it was.
      if (enabled) toast.success(`Reviews resumed on ${repo.fullName}`);
      else
        toast.action(`Paused ${repo.fullName}: new pushes aren't reviewed.`, {
          label: "Undo",
          run: () => void setEnabled(repo, true),
        });
      await refresh();
    } catch (cause) {
      // Resuming can meet the one-workspace-per-repository 409.
      if (active) setError(reviewSaveProblem(cause));
    } finally {
      if (active) markPausing(repo.id, false);
    }
  };

  return (
    <div class="stack">
      <PageHeader
        kicker={`${access.workspaceName()} · Review beta`}
        title="Ditto Review"
        description="A reviewer on every pull request: an independent verifier scores each finding, fixes come as one-click suggestions wherever the change fits in the diff, and nothing is dropped without a reason you can read."
        actions={
          <Show when={props.canManage && repositories().length > 0}>
            <Pill
              tone="coral"
              icon={<GitPullRequest aria-hidden="true" />}
              onClick={() => setManual({ repositoryId: "" })}
              data-testid="review-pull-request"
            >
              Review a pull request
            </Pill>
          </Show>
        }
      />
      <p class="tiny muted rv-live" data-testid="overview-live">
        {/* Round 13 evaluator D14: figures move on their own; say so. */}
        This page updates by itself every 15 seconds, so its figures change as reviews finish.{" "}
        <GlossaryTip />
      </p>
      <ReviewWorkspaceBar />
      <Show when={error()}>
        <Notice title="Could not finish" tone="coral">
          {error()}
        </Notice>
      </Show>

      <Show when={props.canManage && retained.isReady() && !setupDone()}>
        <SetupChecklist
          connected={github.connected()}
          connecting={github.busy() || github.verifyingConnect()}
          access={github.access()}
          installing={github.installing() || github.verifying()}
          onInstall={() => void github.install({ change: github.access() === "no-repos" })}
          repositories={repositories().length}
          runs={runs().length}
          onConnect={() => void github.connect()}
          onAdd={() => {
            setTab("repositories");
            openAdd();
          }}
          onReview={() => setManual({ repositoryId: "" })}
        />
      </Show>

      {/* Everything that needs a person, in one place: it was spread over
          the top notices, the repository cards and the runs table. */}
      <NeedsYou
        runs={runs()}
        repositories={repositories()}
        names={names()}
        canManage={props.canManage}
        ready={retained.isReady()}
        onOpenRepositories={() => setTab("repositories")}
        onShowFailed={() => {
          setFilters({
            ...emptyRunFilters(),
            repositoryId: filters().repositoryId,
            status: "failed",
          });
          setTab("reviews");
          // The routed tab can land a little later: wait for the panel to show.
          let frames = 0;
          const land = () => {
            const panel = document.getElementById("rv-panel-reviews");
            if (!panel || panel.closest("[hidden]")) {
              if (frames++ < 120) requestAnimationFrame(land);
              return;
            }
            if (typeof panel.scrollIntoView === "function")
              panel.scrollIntoView({ block: "start", behavior: scrollBehavior() });
          };
          requestAnimationFrame(land);
        }}
      >
        <For each={overLimit()}>
          {(entry) => (
            <OverLimitNotice
              state={entry.state}
              subject={`Every review of ${entry.repo.fullName}`}
              testid="overview-over-limit"
              canManage={props.canManage}
              budgetHref={`/review/repositories/${encodeURIComponent(entry.repo.id)}#review-monthly-budget`}
            />
          )}
        </For>
        <Show when={props.canManage && (retained.data()?.abandonedRepairs ?? []).length}>
          <AbandonedRepairs repairs={retained.data()?.abandonedRepairs ?? []} />
        </Show>
      </NeedsYou>

      <QueryView
        query={overview}
        scope={() => props.companyId}
        loading={<div class="skeleton skeleton-row rv-kpi-skeleton" />}
        errorTitle="Could not load Ditto Review"
      >
        {(_data) => (
          <Show when={ov().runs.length || ov().repositories.length}>
            <ScopeBar
              range={range()}
              onRangeChange={setRange}
              repositoryId={scopeRepository()}
              onRepositoryChange={setScopeRepository}
              repositories={ov().repositories}
              names={names()}
              runs={ov().runs}
            />
            <Show
              when={ov().runs.length && reviewClockReady()}
              fallback={
                <Show when={ov().runs.length}>
                  <div class="skeleton skeleton-row rv-kpi-skeleton" />
                </Show>
              }
            >
              <KpiStrip
                runs={ov().runs}
                attempts={history.byId()}
                settling={history.loading()}
                known={new Set(Object.keys(names()))}
                scope={scope()}
                onOpen={setTab}
              />
            </Show>
          </Show>
        )}
      </QueryView>

      <ReviewTabs
        tab={tab()}
        onTab={setTab}
        counts={{
          reviews: runs().length,
          repositories: repositories().length,
        }}
      />

      <div
        class="rv-panel"
        role="tabpanel"
        id="rv-panel-reviews"
        aria-labelledby="rv-tab-reviews"
        hidden={tab() !== "reviews"}
        data-testid="panel-reviews"
      >
        {/* A workspace with no reviews has nothing to filter: no banner there. */}
        <Show when={ov()?.runs?.length ? filterSummary() : undefined}>
          {(summary) => (
            <div class="rv-filtered-banner tiny" data-testid="filters-active">
              <span>
                Recent reviews are filtered: <strong>{summary()}</strong>.
              </span>{" "}
              <button
                type="button"
                class="text-link"
                onClick={() => props.onFiltersChange?.(emptyRunFilters())}
              >
                Clear filters
              </button>
            </div>
          )}
        </Show>
        <Section
          id="rv-recent"
          title="Recent reviews"
          description="Every run, including the ones that found nothing. A retry or a re-review of the same commit re-runs its row, and the run page lists its earlier attempts. Open a run for its findings, fixes and evidence."
        >
          <QueryView
            query={overview}
            scope={() => props.companyId}
            loading={<LoadingRows rows={5} />}
          >
            {(_data) => (
              <RunsTable
                runs={ov().runs}
                attempts={history.byId()}
                repositories={ov().repositories}
                names={names()}
                viewerLogin={github.login()}
                filters={filters()}
                onFiltersChange={setFilters}
                onReviewPr={
                  props.canManage ? (ref) => setManual({ repositoryId: "", ref }) : undefined
                }
              />
            )}
          </QueryView>
        </Section>
      </div>

      <div
        class="rv-panel"
        role="tabpanel"
        id="rv-panel-findings"
        aria-labelledby="rv-tab-findings"
        hidden={tab() !== "findings"}
        data-testid="panel-findings"
      >
        <QueryView
          query={overview}
          scope={() => props.companyId}
          loading={<LoadingRows rows={4} />}
        >
          {(_data) => (
            <Show
              when={ov().runs.length && reviewClockReady()}
              fallback={<p class="muted rv-none">No reviews yet, so no findings.</p>}
            >
              <WeekFindings
                runs={ov().runs}
                attempts={history.byId()}
                names={names()}
                urlView={props.findingsView}
                onUrlViewChange={props.onFindingsViewChange}
                companyId={props.companyId}
                canManage={props.canManage}
                onChanged={refresh}
                scope={scope()}
              />
              <Disagreements
                runs={ov().runs}
                names={names()}
                canManage={props.canManage}
                scope={scope()}
              />
            </Show>
          )}
        </QueryView>
      </div>

      <div
        class="rv-panel"
        role="tabpanel"
        id="rv-panel-spend"
        aria-labelledby="rv-tab-spend"
        hidden={tab() !== "spend"}
        data-testid="panel-spend"
      >
        <QueryView
          query={overview}
          scope={() => props.companyId}
          loading={<LoadingRows rows={4} />}
        >
          {(_data) => (
            <Show
              when={ov().runs.length && reviewClockReady()}
              fallback={<p class="muted rv-none">No reviews yet, so nothing has been spent.</p>}
            >
              <SpendByRepository
                runs={
                  scopeRepository()
                    ? ov().runs.filter((run) => run.repositoryId === scopeRepository())
                    : ov().runs
                }
                repositories={ov().repositories}
                names={names()}
                attempts={history.byId()}
                attemptsLoading={history.loading()}
                attemptsFailed={history.failed().length}
                onRetryAttempts={history.retry}
                range={range()}
                onRangeChange={setRange}
                scoped
                workspace={access.workspaceName()}
              />
              <WeekOverWeek
                runs={
                  scopeRepository()
                    ? ov().runs.filter((run) => run.repositoryId === scopeRepository())
                    : ov().runs
                }
                attempts={history.byId()}
                names={names()}
                workspace={access.workspaceName()}
              />
            </Show>
          )}
        </QueryView>
      </div>

      <div
        class="rv-panel"
        role="tabpanel"
        id="rv-panel-repositories"
        aria-labelledby="rv-tab-repositories"
        hidden={tab() !== "repositories"}
        data-testid="panel-repositories"
      >
        <Section
          id="rv-repositories"
          title="Repositories"
          description="Each repository reviews with its own thresholds, scope and budget."
          actions={
            <Show when={props.canManage}>
              <GatedPill
                size="sm"
                icon={<Plus aria-hidden="true" />}
                onClick={() => openAdd()}
                reason={addReason()}
                reasonId="review-add-why"
                aria-expanded={adding()}
                aria-controls="review-add-form"
                data-testid="review-add-repository"
              >
                Add repository
              </GatedPill>
            </Show>
          }
        >
          <div ref={(el) => (addAnchor = el)} />
          <Show when={adding()}>
            <AddRepository
              uid={props.uid}
              companyId={props.companyId}
              githubLogin={github.login()}
              configured={repositories().map((repo) => repo.fullName)}
              repositories={repositories()}
              onCancel={closeAdd}
              preset={addPreset()}
              onInstall={() =>
                void github.install({ change: github.installation.data()?.installed === true })
              }
              installing={github.installing() || github.verifying()}
              onSaved={async (saved) => {
                setAdding(false);
                await refresh();
                navigate(`/review/repositories/${encodeURIComponent(saved.id)}`);
              }}
            />
          </Show>
          <QueryView
            query={overview}
            scope={() => props.companyId}
            loading={<LoadingRows rows={3} />}
          >
            {(_data) => (
              <Show
                when={ov().repositories.length}
                fallback={
                  <Show
                    when={props.canManage}
                    fallback={
                      <EmptyState
                        icon={<GitPullRequest />}
                        title={`No repositories in ${access.workspaceName()} yet`}
                        description={`Owners and admins choose which repositories Ditto reviews. ${access.askWho()} to add one.`}
                      />
                    }
                  >
                    <Show when={!adding()}>
                      <p class="muted rv-none" data-testid="review-no-repos">
                        No repositories yet. Follow the steps above to add your first one.
                      </p>
                    </Show>
                  </Show>
                }
              >
                <div class="rv-repos">
                  <For
                    each={allRepos() ? ov().repositories : ov().repositories.slice(0, reposShown())}
                  >
                    {(repo) => (
                      <RepositoryCard
                        repo={repo}
                        runs={ov().runs.filter((run) => run.repositoryId === repo.id)}
                        dismissalsReported={reviewDataAvailable(ov().runs).dismissals}
                        attempts={history.byId()}
                        canManage={props.canManage}
                        why={access.why("change repositories")}
                        pausing={pausing().has(repo.id)}
                        onEnabled={(next) => askEnabled(repo, next)}
                        onReview={() => setManual({ repositoryId: repo.id })}
                      />
                    )}
                  </For>
                </div>
                <Show when={ov().repositories.length > reposShown()}>
                  <button
                    type="button"
                    class="text-link tiny"
                    aria-expanded={allRepos()}
                    onClick={() => setAllRepos(!allRepos())}
                    data-testid="repos-show-all"
                  >
                    {allRepos()
                      ? "Show fewer repositories"
                      : `Show all ${ov().repositories.length} repositories`}
                  </button>
                </Show>
                <Show when={ov().repositories.length > 1}>
                  <CompareSettings repositories={ov().repositories} />
                </Show>
              </Show>
            )}
          </QueryView>
        </Section>

        <Show when={props.canManage}>
          <Section id="rv-github" title="GitHub connection">
            <GitHubConnection github={github} />
          </Section>
        </Show>
      </div>

      {/* Phones: the actions a person takes on the go, at thumb reach above
          the app's tab bar. Exports and settings stay in their tabs. */}
      {/* On <body>: the page's enter animation leaves a transform on .page,
          which would pin a fixed dock to the page instead of the screen. */}
      <Show when={isPhone()}>
        <Portal>
          <PhoneDock
            tab={tab()}
            canReview={props.canManage && repositories().length > 0}
            onReview={() => setManual({ repositoryId: "" })}
            onSearch={() => {
              setTab("reviews");
              requestAnimationFrame(() =>
                document.querySelector<HTMLInputElement>("[data-testid=runs-search]")?.focus(),
              );
            }}
          />
        </Portal>
      </Show>

      <ManualReviewDialog
        open={manual() !== null}
        initialRepositoryId={manual()?.repositoryId ?? ""}
        initialRef={manual()?.ref ?? ""}
        repositories={repositories()}
        runs={runs()}
        names={names()}
        companyId={props.companyId}
        connected={github.connected()}
        onConnect={() => void github.connect()}
        onAddRepository={openAdd}
        onClose={() => setManual(null)}
        onStarted={async (runId) => {
          setManual(null);
          // A re-review of the same head restarts that run in place: its
          // cached page must not keep showing the finished attempt.
          markRunQueued(queryClient, ["review-run", props.uid, props.companyId, runId]);
          await refresh();
          navigate(`/review/runs/${encodeURIComponent(runId)}`);
        }}
      />
    </div>
  );
}

/** The overview's tabs, one per job; Reviews is the one people open the page for. */
export type ReviewTab = "reviews" | "findings" | "spend" | "repositories";
export const REVIEW_TABS: readonly ReviewTab[] = ["reviews", "findings", "spend", "repositories"];
const TAB_LABEL: Record<ReviewTab, string> = {
  reviews: "Reviews",
  findings: "Findings",
  spend: "Spend",
  repositories: "Repositories",
};

/** The tab that now holds a section an older link pointed at (`#rv-spend-title`, …). */
export function legacyHashTab(hash: string): ReviewTab | null {
  const id = hash.replace(/^#/, "");
  if (!id) return null;
  if (id.startsWith("rv-recent")) return "reviews";
  if (id.startsWith("rv-week") || id.startsWith("rv-disagree")) return "findings";
  if (id.startsWith("rv-spend") || id.startsWith("rv-wow")) return "spend";
  if (id.startsWith("rv-repositories") || id.startsWith("rv-github")) return "repositories";
  return null;
}

function ReviewTabs(props: {
  tab: ReviewTab;
  onTab: (tab: ReviewTab) => void;
  counts: { reviews: number; repositories: number };
}) {
  const buttons: Partial<Record<ReviewTab, HTMLButtonElement>> = {};
  // Arrow keys move between tabs (the ARIA tabs pattern); Tab leaves the list.
  const onKeyDown = (event: KeyboardEvent) => {
    const at = REVIEW_TABS.indexOf(props.tab);
    const next =
      event.key === "ArrowRight"
        ? REVIEW_TABS[(at + 1) % REVIEW_TABS.length]
        : event.key === "ArrowLeft"
          ? REVIEW_TABS[(at + REVIEW_TABS.length - 1) % REVIEW_TABS.length]
          : event.key === "Home"
            ? REVIEW_TABS[0]
            : event.key === "End"
              ? REVIEW_TABS[REVIEW_TABS.length - 1]
              : null;
    if (!next) return;
    event.preventDefault();
    props.onTab(next);
    buttons[next]?.focus();
  };
  const count = (tab: ReviewTab) =>
    tab === "reviews"
      ? props.counts.reviews
      : tab === "repositories"
        ? props.counts.repositories
        : 0;
  return (
    <div class="rv-tabs" role="tablist" aria-label="Ditto Review" onKeyDown={onKeyDown}>
      <For each={REVIEW_TABS}>
        {(tab) => (
          <button
            ref={(el) => (buttons[tab] = el)}
            type="button"
            role="tab"
            id={`rv-tab-${tab}`}
            aria-selected={props.tab === tab}
            aria-controls={`rv-panel-${tab}`}
            tabindex={props.tab === tab ? 0 : -1}
            class="rv-tab"
            onClick={() => props.onTab(tab)}
            data-testid={`tab-${tab}`}
          >
            {TAB_LABEL[tab]}
            <Show when={count(tab)}>
              <span class="rv-tab-count">{count(tab)}</span>
            </Show>
          </button>
        )}
      </For>
    </div>
  );
}

/**
 * The page's one time range and repository. Every tab reads them, so "how
 * did router-api do last month?" is two choices, not one per block.
 */
function ScopeBar(props: {
  range: SpendRange;
  onRangeChange: (range: SpendRange) => void;
  repositoryId: string;
  onRepositoryChange: (repositoryId: string) => void;
  repositories: ReviewRepository[];
  names: Record<string, string>;
  runs: ReviewRun[];
}) {
  const from = () => props.range.from ?? isoDay(reviewNow() - 6 * DAY);
  const to = () => props.range.to ?? isoDay(reviewNow());
  const span = createMemo(() => spendWindow(props.range, reviewNow()));
  const repoOptions = createMemo(() => {
    // Configured repositories, and removed ones that still have runs.
    const ids = [
      ...new Set([
        ...props.repositories.map((repo) => repo.id),
        ...props.runs.map((run) => run.repositoryId),
      ]),
    ];
    return [
      { value: "", label: "All repositories" },
      ...ids
        .map((id) => ({ value: id, label: props.names[id] ?? "Removed repository" }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  });
  return (
    <div class="rv-scope" data-testid="review-scope">
      <label class="rv-scope-field">
        <span class="rv-scope-k">Range</span>
        <Select
          aria-label="Range"
          value={props.range.kind}
          onChange={(event) =>
            props.onRangeChange({
              kind: event.currentTarget.value as SpendRangeKind,
              ...(event.currentTarget.value === "custom" ? { from: from(), to: to() } : {}),
            })
          }
          options={[
            { value: "7", label: "Last 7 days" },
            { value: "30", label: "Last 30 days" },
            { value: "this-month", label: "This month (UTC)" },
            { value: "last-month", label: "Last month (UTC)" },
            { value: "custom", label: "Custom range (UTC days)" },
            { value: "all", label: "Every loaded review" },
          ]}
          data-testid="spend-range"
        />
      </label>
      <Show when={props.range.kind === "custom"}>
        <label class="rv-date">
          <span class="tiny muted">From (UTC)</span>
          <Input
            type="date"
            value={from()}
            max={to()}
            onInput={(event) =>
              props.onRangeChange({ kind: "custom", from: event.currentTarget.value, to: to() })
            }
            data-testid="spend-from"
          />
        </label>
        <label class="rv-date">
          <span class="tiny muted">To (UTC)</span>
          <Input
            type="date"
            value={to()}
            min={from()}
            onInput={(event) =>
              props.onRangeChange({ kind: "custom", from: from(), to: event.currentTarget.value })
            }
            data-testid="spend-to"
          />
        </label>
      </Show>
      {/* Shown whenever a repository is chosen, even the only one, so the
          scope a link carried can always be read and cleared. */}
      <Show when={repoOptions().length > 2 || Boolean(props.repositoryId)}>
        <label class="rv-scope-field">
          <span class="rv-scope-k">Repository</span>
          <Select
            aria-label="Repository"
            value={props.repositoryId}
            onChange={(event) => props.onRepositoryChange(event.currentTarget.value)}
            options={repoOptions()}
            data-testid="scope-repository"
          />
        </label>
      </Show>
      <span class="tiny muted rv-scope-note" data-testid="scope-dates">
        <Show when={span().dates} fallback={<>Applies to every tab.</>}>
          {span().dates} · applies to every tab.
        </Show>
      </span>
      <Show when={span().swapped}>
        <p class="tiny muted" data-testid="spend-range-swapped">
          From was after To, so the range reads {span().label}.
        </p>
      </Show>
    </div>
  );
}

/**
 * What needs a person now: stuck reviews, repositories the GitHub App can't
 * post to, and (as children) budget limits and repair pull requests to
 * close. Each line goes where it is fixed. Nothing to do: nothing shown.
 */
function NeedsYou(props: {
  runs: ReviewRun[];
  repositories: ReviewRepository[];
  names: Record<string, string>;
  canManage: boolean;
  onOpenRepositories: () => void;
  /** Lists the failed reviews in the Reviews tab. */
  onShowFailed: () => void;
  /** The runs have loaded: before then, an empty list is not "nothing". */
  ready: boolean;
  children?: JSX.Element;
}) {
  const stuck = createMemo(() =>
    props.runs
      .map((run) => ({ run, stuck: stuckInfo(run, runLimits(run).maxMinutes, reviewNow()) }))
      .filter((entry): entry is { run: ReviewRun; stuck: NonNullable<typeof entry.stuck> } =>
        Boolean(entry.stuck),
      ),
  );
  const blocked = createMemo(() => props.repositories.filter((repo) => needsAppPermission(repo)));
  const failed = createMemo(() => unresolvedFailures(props.runs, reviewNow() - 7 * 86_400_000));
  const items = () => stuck().length + blocked().length + failed().length;
  // The children (notices) decide for themselves whether to render: counted
  // from the DOM they leave.
  let notices: HTMLDivElement | undefined;
  const hasNotices = () => noticeCount() > 0;
  const repoName = (id: string) => props.names[id]?.split("/").pop() ?? "removed repository";
  const [noticeCount, setNoticeCount] = createSignal(0);
  onMount(() => {
    const count = () => setNoticeCount(notices?.childElementCount ?? 0);
    count();
    const observer = new MutationObserver(count);
    if (notices) observer.observe(notices, { childList: true });
    onCleanup(() => observer.disconnect());
  });
  /** The phone's one-line summary: what is waiting, before the details. */
  const gist = () =>
    [
      blocked().length
        ? `${blocked().length} ${blocked().length === 1 ? "repository" : "repositories"} can't run`
        : "",
      stuck().length
        ? `${stuck().length} stuck ${stuck().length === 1 ? "review" : "reviews"}`
        : "",
      failed().length ? `${failed().length} failed` : "",
      noticeCount() ? `${noticeCount()} ${noticeCount() === 1 ? "notice" : "notices"}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  // A phone opens on the list: what needs you is one line, tapped for detail.
  const [open, setOpen] = createSignal(!isPhone());
  createEffect(on(isPhone, (phone) => setOpen(!phone), { defer: true }));
  const clear = () => !items() && !hasNotices();
  const allClear = () => clear() && props.ready && props.repositories.length > 0;
  return (
    <section
      class="rv-needs"
      classList={{ "rv-needs-empty": clear() }}
      aria-labelledby="rv-needs-title"
      data-testid="needs-you"
      hidden={clear() && !allClear()}
    >
      {/* "Nothing" is an answer too: without it, an empty strip and a page
          that has not loaded look the same. */}
      <Show when={allClear()}>
        <p class="rv-needs-clear" data-testid="needs-clear">
          <strong id="rv-needs-title">Nothing needs you</strong>{" "}
          <span class="muted">
            · no stuck reviews, blocked repositories, or failed reviews from the last 7 days still
            waiting on a rerun
          </span>
        </p>
      </Show>
      <Show when={isPhone() && !clear()}>
        <button
          type="button"
          class="rv-needs-gist"
          aria-expanded={open()}
          aria-controls="rv-needs-body"
          onClick={() => setOpen(!open())}
          data-testid="needs-toggle"
        >
          <strong>Needs you</strong>
          <span class="rv-needs-gist-text">{gist()}</span>
          <span aria-hidden="true">{open() ? "▴" : "▾"}</span>
        </button>
      </Show>
      <div class="rv-needs-body" id="rv-needs-body" hidden={!open()}>
        <Show when={items()}>
          <h2 id="rv-needs-title" class="rv-needs-title">
            Needs you <span class="rv-tab-count">{items()}</span>
          </h2>
          <ul class="rv-needs-list">
            <KeyedFor each={blocked()} by={(repo) => repo.id}>
              {(repo) => (
                <li data-testid="needs-blocked">
                  <strong class="mono">{repo().fullName.split("/").pop()}</strong> can't run
                  reviews: the GitHub App lacks a permission.{" "}
                  <Show
                    when={props.canManage}
                    fallback={<span class="muted">An owner or admin can reinstall it.</span>}
                  >
                    <ExternalLink href={INSTALLATIONS_URL} class="text-link">
                      Reinstall the app
                    </ExternalLink>
                  </Show>
                </li>
              )}
            </KeyedFor>
            <KeyedFor each={stuck()} by={(entry) => entry.run.id}>
              {(entry) => (
                <li data-testid="needs-stuck">
                  <AppLink
                    class="text-link"
                    href={`/review/runs/${encodeURIComponent(entry().run.id)}`}
                  >
                    <span class="mono">
                      {repoName(entry().run.repositoryId)} #{entry().run.prNumber}
                    </span>
                  </AppLink>{" "}
                  <span class="muted">{stuckRowText(entry().stuck)}</span>
                </li>
              )}
            </KeyedFor>
            <Show when={failed().length}>
              <li data-testid="needs-failed">
                {failed().length === 1 ? "1 review failed" : `${failed().length} reviews failed`} in
                the last 7 days and{" "}
                {failed().length === 1 ? "has not been run again" : "have not been run again"}.{" "}
                <button type="button" class="text-link" onClick={() => props.onShowFailed()}>
                  {failed().length === 1 ? "Show it" : "Show them"}
                </button>
              </li>
            </Show>
          </ul>
        </Show>
        <Show when={!items() && hasNotices()}>
          <h2 id="rv-needs-title" class="sr-only">
            Needs you
          </h2>
        </Show>
        <div class="rv-needs-notices" ref={(el) => (notices = el)}>
          {props.children}
        </div>
      </div>
    </section>
  );
}

/**
 * Phones: what someone does from a phone, pinned above the app's tab bar.
 * Checking a review and starting one are the common jobs; exports, settings
 * and comparisons stay in their tabs.
 */
function PhoneDock(props: {
  tab: ReviewTab;
  canReview: boolean;
  onReview: () => void;
  onSearch: () => void;
}) {
  return (
    <div class="rv-dock" data-testid="review-dock">
      {/* Repositories has its own Add button, which says why when it can't. */}
      <Show when={props.tab !== "repositories"}>
        <button
          type="button"
          class="rv-dock-btn"
          onClick={props.onSearch}
          data-testid="dock-search"
        >
          <Search aria-hidden="true" />
          Find a review
        </button>
      </Show>
      <Show when={props.canReview}>
        <button
          type="button"
          class="rv-dock-btn rv-dock-primary"
          onClick={props.onReview}
          data-testid="dock-review"
        >
          <GitPullRequest aria-hidden="true" />
          Review a PR
        </button>
      </Show>
    </div>
  );
}

/**
 * A run just (re)started: its cached detail reads "queued" at once, so the
 * page polls it, and the cache is refetched for the real state.
 */
export function markRunQueued(
  client: ReturnType<typeof useQueryClient>,
  key: readonly unknown[],
): void {
  client.setQueryData(key, (detail: { run?: ReviewRun } | undefined) =>
    detail?.run && !isLive(detail.run.status)
      ? {
          ...detail,
          run: {
            ...detail.run,
            status: "queued" as const,
            error: "",
            createdAt: new Date(reviewNow()).toISOString(),
            startedAt: null,
            finishedAt: null,
            cancelRequested: false,
          },
        }
      : detail,
  );
  void client.invalidateQueries({ queryKey: [...key] });
}

/**
 * Every repository's review settings side by side (read-only): the "is the
 * policy the same everywhere?" answer without opening each settings page.
 */
function CompareSettings(props: { repositories: ReviewRepository[] }) {
  const excludes = (repo: ReviewRepository) =>
    (repo.pathFilters ?? []).map((f) => f.trim()).filter(Boolean);
  const rows = () => [...props.repositories].sort((a, b) => a.fullName.localeCompare(b.fullName));
  /** A column whose value differs between repositories is marked. */
  const differs = (value: (repo: ReviewRepository) => string) =>
    new Set(props.repositories.map(value)).size > 1;
  const columns: { label: string; value: (repo: ReviewRepository) => string }[] = [
    { label: "Reviews", value: (r) => (r.enabled ? "on" : "paused") },
    { label: "Mode", value: (r) => MODE_LABEL[r.mode ?? "suggest"] },
    { label: "Trigger", value: (r) => TRIGGER_LABEL[r.trigger ?? "auto"] },
    { label: "@ditto fix", value: (r) => (r.allowFixCommand === false ? "off" : "on") },
    {
      label: "Minimum severity",
      value: (r) => `${SEVERITY_LABEL[(r.minSeverity ?? "medium") as ReviewSeverity]} and above`,
    },
    { label: "Confidence", value: (r) => `${r.minConfidence ?? 70}%` },
    { label: "Comments", value: (r) => String(r.maxComments ?? 15) },
    { label: "Budget / run", value: (r) => formatUsd(r.budgetCents / 100) },
    {
      label: "Time limit",
      value: (r) =>
        r.scaleReviewWindow ? `By PR size, up to ${r.maxMinutes} min` : `${r.maxMinutes} min`,
    },
    // Only where the backend has per-repository monthly budgets (#3075).
    ...(props.repositories.some((r) => "monthlyBudgetUsd" in r)
      ? [
          {
            label: "Monthly budget",
            value: (r: ReviewRepository) =>
              r.monthlyBudgetUsd == null ? "none set" : formatUsd(r.monthlyBudgetUsd),
          },
        ]
      : []),
    {
      label: "Path filters",
      value: (r) => (excludes(r).length ? excludes(r).join(", ") : "none"),
    },
    { label: "CI repair", value: (r) => (r.mode === "autofix" && r.autofixCi ? "on" : "off") },
  ];
  // Only what differs gets a column: thirteen columns ran far past the card
  // to show the same value in nearly every row. The rest is one line.
  const differing = () => columns.filter((column) => differs(column.value));
  const same = () => columns.filter((column) => !differs(column.value));
  return (
    <details class="rv-compare-settings" data-testid="compare-settings">
      <summary>Compare settings across these repositories</summary>
      <p class="tiny muted">
        Read-only. Open a repository's settings to change it (a monthly budget is under Budget);
        there is no workspace default yet.
      </p>
      <Show when={same().length && props.repositories.length}>
        <p class="tiny" data-testid="compare-same">
          <strong>The same everywhere:</strong>{" "}
          {same()
            .map((column) => `${column.label} ${column.value(props.repositories[0]!)}`)
            .join(" · ")}
        </p>
      </Show>
      <div class="table-wrap rv-compare-wrap">
        <table class="table rv-compare-table rv-stack-table">
          <thead>
            <tr>
              <th scope="col">Repository</th>
              <For each={differing()}>{(column) => <th scope="col">{column.label}</th>}</For>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(repo) => (
                <tr data-testid="compare-row">
                  <th scope="row">
                    <AppLink
                      class="mono"
                      href={`/review/repositories/${encodeURIComponent(repo.id)}`}
                    >
                      {repo.fullName}
                    </AppLink>
                  </th>
                  <For each={differing()}>
                    {(column) => (
                      <td class="tiny" data-label={column.label}>
                        {column.value(repo)}
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </details>
  );
}

/**
 * Repair pull requests Ditto opened and then could not close (the original
 * PR closed or moved on, a repository was removed): after 20 tries they are
 * left to a person, and listed here for 30 days.
 */
function AbandonedRepairs(props: { repairs: ReviewAbandonedRepair[] }) {
  // Acknowledged repairs stay hidden (this browser): the notice is for new ones.
  const ACK = "ditto:review:repairs-acknowledged";
  const acked = () => {
    try {
      return new Set<string>(JSON.parse(localStorage.getItem(ACK) ?? "[]"));
    } catch {
      return new Set<string>();
    }
  };
  const idOf = (r: ReviewAbandonedRepair) => `${r.fullName}#${r.pullNumber}:${r.branch}`;
  const [seen, setSeen] = createSignal(acked());
  const shown = () => props.repairs.filter((r) => !seen().has(idOf(r)));
  const store = (next: Set<string>) => {
    setSeen(next);
    try {
      localStorage.setItem(ACK, JSON.stringify([...next]));
    } catch {
      // storage unavailable: hidden for this visit only
    }
  };
  const acknowledge = () => {
    const before = seen();
    store(new Set([...before, ...props.repairs.map(idOf)]));
    // Say so, with a way back: a notice never vanishes silently.
    toast.action("Notice hidden. It comes back if Ditto can't close another repair.", {
      label: "Undo",
      run: () => store(before),
    });
  };
  const href = (repair: ReviewAbandonedRepair) =>
    repair.pullNumber > 0
      ? pullRequestUrl(repair.fullName, repair.pullNumber)
      : `https://github.com/${repair.fullName}/pulls?q=${encodeURIComponent(`is:pr is:open head:${repair.branch}`)}`;
  return (
    <Show when={shown().length}>
      <div class="notice coral" data-testid="abandoned-repairs">
        <div class="body stack-sm">
          <strong>
            Ditto couldn't close {shown().length} stale repair{" "}
            {shown().length === 1 ? "pull request" : "pull requests"}: close{" "}
            {shown().length === 1 ? "it" : "them"} on GitHub
          </strong>
          <p class="tiny muted">
            A repair pull request is one Ditto opened to fix a CI failure on its own commit. When
            the original pull request moved on, Ditto tries to close it; these it couldn't.
          </p>
          <ul class="rv-skipped-list">
            <For each={shown()}>
              {(repair) => (
                <li class="tiny" data-testid="abandoned-repair">
                  <ExternalLink href={href(repair)}>
                    {repair.fullName}
                    {repair.pullNumber > 0 ? `#${repair.pullNumber}` : ""}
                  </ExternalLink>{" "}
                  <span class="mono muted">{repair.branch}</span>{" "}
                  <span class="muted">
                    · gave up {formatRelative(repair.abandonedAt, "recently", reviewNow())}
                  </span>
                </li>
              )}
            </For>
          </ul>
          <button
            type="button"
            class="text-link tiny"
            onClick={acknowledge}
            data-testid="repairs-ack"
          >
            {shown().length === 1 ? "I've handled it" : "I've handled these"}: hide this notice
          </button>
        </div>
      </div>
    </Show>
  );
}

function SetupChecklist(props: {
  connected: boolean;
  connecting: boolean;
  access: GitHubAccess;
  installing: boolean;
  onInstall: () => void;
  repositories: number;
  runs: number;
  onConnect: () => void;
  onAdd: () => void;
  onReview: () => void;
}) {
  const steps = (): Array<{
    key: string;
    title: string;
    body: string;
    done: boolean;
    action: JSX.Element;
  }> => [
    props.connected && (props.access === "install" || props.access === "no-repos")
      ? {
          // Linked, but Ditto Code can't read a repository: connecting alone grants none.
          key: "connect",
          title: props.access === "install" ? "Install Ditto Code" : "Choose repositories",
          body:
            props.access === "install"
              ? "GitHub is connected. Install the Ditto Code GitHub App on the repositories you want reviewed. If you can't install it, request installation from your GitHub organization admin."
              : "Ditto Code is installed but can't read any repository yet. Choose at least one on GitHub, or ask your GitHub organization admin to grant Ditto Code access.",
          done: false,
          action: (
            <Pill
              tone="coral"
              size="sm"
              busy={props.installing}
              onClick={props.onInstall}
              data-testid="review-install-github"
            >
              {props.access === "install" ? "Install Ditto Code" : "Choose repositories"}
            </Pill>
          ),
        }
      : {
          key: "connect",
          title: props.access === "reconnect" ? "Reconnect GitHub" : "Connect GitHub",
          body:
            props.access === "reconnect"
              ? "GitHub revoked or expired Ditto's access. Reconnect to keep reviewing."
              : "Authorize the Ditto Code GitHub App on the repositories you want reviewed.",
          done: props.connected && props.access !== "reconnect",
          action: (
            <Pill
              tone="coral"
              size="sm"
              busy={props.connecting}
              onClick={props.onConnect}
              data-testid="review-connect-github"
            >
              {props.access === "reconnect" ? "Reconnect GitHub" : "Connect GitHub"}
            </Pill>
          ),
        },
    {
      key: "repository",
      title: "Add a repository",
      body: "Pick a repository and the endpoint that pays for it. Reviews start in Suggest mode.",
      done: props.repositories > 0,
      action: (
        <GatedPill
          tone={
            props.connected && props.access !== "install" && props.access !== "reconnect"
              ? "coral"
              : "paper"
          }
          size="sm"
          onClick={props.onAdd}
          reason={
            props.access === "reconnect"
              ? "Reconnect GitHub first."
              : !props.connected
                ? "Connect GitHub first."
                : props.access === "install" && "Install Ditto Code first."
          }
          reasonId="review-setup-add-why"
          data-testid="review-setup-add"
        >
          Add repository
        </GatedPill>
      ),
    },
    {
      key: "review",
      title: "Review a pull request",
      body: "Review one now, or let Ditto pick up the next push. Open pull requests are checked about once a minute.",
      done: props.runs > 0,
      action: (
        <GatedPill
          tone={props.repositories > 0 ? "coral" : "paper"}
          size="sm"
          onClick={props.onReview}
          reason={props.repositories === 0 && "Add a repository first."}
          reasonId="review-setup-review-why"
          data-testid="review-setup-review"
        >
          Review a pull request
        </GatedPill>
      ),
    },
  ];
  const current = () => steps().find((step) => !step.done)?.key;
  return (
    <section class="rv-setup" data-testid="review-setup" aria-labelledby="rv-setup-title">
      <h2 id="rv-setup-title">Set up Ditto Review</h2>
      <ol class="rv-setup-steps">
        <For each={steps()}>
          {(step, index) => (
            <li
              class="rv-setup-step"
              classList={{ done: step.done, current: current() === step.key }}
              data-step={step.key}
              data-state={step.done ? "done" : current() === step.key ? "current" : "todo"}
            >
              <span class="rv-setup-mark" aria-hidden="true">
                <Show when={step.done} fallback={index() + 1}>
                  <Check />
                </Show>
              </span>
              <div class="rv-setup-body">
                <strong>
                  {step.title}
                  <Show when={step.done}>
                    <span class="sr-only"> (done)</span>
                  </Show>
                </strong>
                <span class="tiny muted">{step.body}</span>
              </div>
              <Show when={!step.done}>{step.action}</Show>
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}

/**
 * This week against last week (lead D1), and the weekly summary to copy
 * (D5): every figure from the page's own functions, and a figure the list
 * can't give on this backend (dismissals, feedback) is left out, not zero.
 */
function WeekOverWeek(props: {
  runs: ReviewRun[];
  attempts: Record<string, ReviewRunAttempt[]>;
  names: Record<string, string>;
  workspace: string;
}) {
  const week = createMemo(() => weekOverWeek(props.runs, props.attempts, reviewNow()));
  const rows = createMemo(() => weekRows(week()));
  // Rolling 7-day windows, in UTC like every other window on this page (the
  // spend card, the CSVs): named as such, never "this week" (copy D18).
  const range = () => {
    const w = week();
    return {
      now: `${reviewUtcTime(new Date(w.since).toISOString())} – now`,
      before: `${reviewUtcTime(new Date(w.lastSince).toISOString())} – ${reviewUtcTime(new Date(w.since).toISOString())}`,
    };
  };
  const copy = async () => {
    const text = weeklySummaryMarkdown({
      workspace: props.workspace,
      week: week(),
      top: disagreements(props.runs, { since: week().since }),
      names: props.names,
    });
    if (await copyText(text)) toast.success("Weekly summary copied (Markdown)");
    else toast.error("Couldn't copy. Download the CSV instead.");
  };
  return (
    <section class="rv-spend" data-testid="week-over-week" aria-labelledby="rv-wow-title">
      <div class="rv-spend-head">
        <h2 id="rv-wow-title">Last 7 days vs the 7 days before</h2>
        <div class="rv-row-actions">
          <Pill size="sm" tone="ghost" onClick={() => void copy()} data-testid="wow-copy">
            Copy weekly summary
          </Pill>
          <Pill
            size="sm"
            tone="ghost"
            onClick={() =>
              downloadText(
                `ditto-review-week-${new Date(week().since).toISOString().slice(0, 10)}.csv`,
                weeklySummaryCsv(week()),
              )
            }
            data-testid="wow-csv"
          >
            Download CSV
          </Pill>
        </div>
      </div>
      {/* The windows go in one caption line: inside the headers they wrapped
          each header onto four lines. */}
      <p class="tiny muted rv-wow-range">
        Last 7 days: {range().now} · The 7 days before: {range().before}
      </p>
      <div class="table-wrap rv-compare-wrap">
        <table
          class="table rv-wow-table"
          classList={{ "rv-wow-no-change": week().incomplete.last || week().incomplete.this }}
        >
          <thead>
            <tr>
              <th scope="col" />
              {/* Short headings on a phone: the long ones clipped the table. */}
              <th scope="col">
                <span class="rv-wide">Last 7 days</span>
                <span class="rv-narrow">Last 7</span>
              </th>
              <th scope="col">
                <span class="rv-wide">The 7 days before</span>
                <span class="rv-narrow">Before</span>
                <Show when={week().incomplete.last}>
                  <span class="tiny rv-warn" data-testid="wow-last-incomplete">
                    {" "}
                    (incomplete)
                  </span>
                </Show>
              </th>
              {/* No change to give when either window is a floor: a column of
                  "incomplete" said nothing. Hidden by class, so the table never
                  re-renders when the history settles. */}
              <th scope="col" class="rv-wow-change">
                Change
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(row) => (
                <tr data-testid="wow-row" data-label={row.label}>
                  {/* "Fixed (fix committed, or not found again)": the gloss in
                      brackets drops on a phone, where it stacked five lines. */}
                  <th scope="row">
                    {row.label.split(" (")[0]}
                    <span class="rv-wide">
                      {row.label.includes(" (")
                        ? ` (${row.label.split(" (").slice(1).join(" (")}`
                        : ""}
                    </span>
                  </th>
                  <td class="num">{row.now}</td>
                  <td class="num">{row.before}</td>
                  <td class="num rv-wow-change">{row.delta}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <Show when={week().incomplete.last || week().incomplete.this}>
        <p class="tiny muted" data-testid="wow-incomplete">
          The overview loads the newest {REVIEW_LIST_LIMIT} reviews, and they don't reach back to
          the start of {week().incomplete.this ? "the last 7 days" : "the 7 days before"}, so its
          figures are a floor and no change is given.
        </p>
      </Show>
      <Show when={week().this.dismissed === null || week().this.feedback === null}>
        <p class="tiny muted" data-testid="wow-missing">
          {week().this.dismissed === null && week().this.feedback === null
            ? "Dismissals and feedback aren't counted: this backend doesn't report them yet."
            : week().this.feedback === null
              ? "Feedback isn't counted: the overview doesn't carry it on this backend; each run page shows it."
              : "Dismissals aren't counted: this backend doesn't report them yet."}
        </p>
      </Show>
    </section>
  );
}

/**
 * Findings people disagreed with (lead D2): dismissed (who, when, why) and
 * voted Wrong / Not useful, by repository and week, each linked to its run.
 */
function Disagreements(props: {
  runs: ReviewRun[];
  names: Record<string, string>;
  canManage?: boolean;
  /** The page's range and repository: they replace this list's own. */
  scope?: ReviewScope;
}) {
  const [ownRepositoryId, setRepositoryId] = createSignal("");
  const [days, setDays] = createSignal<7 | null>(7);
  const repositoryId = () => (props.scope ? props.scope.repositoryId : ownRepositoryId());
  const available = createMemo(() => reviewDataAvailable(props.runs));
  const list = createMemo(() =>
    disagreements(props.runs, {
      repositoryId: repositoryId(),
      ...(props.scope
        ? {
            since: Number.isFinite(props.scope.since) ? props.scope.since : undefined,
            until: Number.isFinite(props.scope.until) ? props.scope.until : undefined,
          }
        : { since: days() ? reviewNow() - days()! * 86_400_000 : undefined }),
    }),
  );
  const repos = createMemo(() => [
    { value: "", label: "All repositories" },
    ...[...new Set(props.runs.map((run) => run.repositoryId))].map((id) => ({
      value: id,
      label: props.names[id] ?? "Removed repository",
    })),
  ]);
  return (
    <Show when={available().dismissals || available().feedback}>
      <section class="rv-spend" data-testid="disagreements" aria-labelledby="rv-disagree-title">
        <div class="rv-spend-head">
          <h2 id="rv-disagree-title">
            Disagreements
            <Show when={props.scope}>
              {(scope) => <span class="tiny muted"> · {scope().label}</span>}
            </Show>
          </h2>
          <Show when={!props.scope}>
            <div class="rv-findings-controls">
              <Select
                aria-label="Disagreements from"
                value={days() ? "7" : "all"}
                onChange={(event) => setDays(event.currentTarget.value === "7" ? 7 : null)}
                options={[
                  { value: "7", label: "Last 7 days" },
                  { value: "all", label: "Every loaded review" },
                ]}
                data-testid="disagreements-range"
              />
              <Select
                aria-label="Disagreements in repository"
                value={repositoryId()}
                onChange={(event) => setRepositoryId(event.currentTarget.value)}
                options={repos()}
                data-testid="disagreements-repository"
              />
            </div>
          </Show>
        </div>
        <Show when={!available().feedback}>
          <p class="tiny muted" data-testid="disagreements-no-feedback">
            Wrong and Not useful votes aren't in the overview on this backend: open a run to see its
            feedback. Dismissals are listed here.
          </p>
        </Show>
        <Show
          when={list().length}
          fallback={
            <p class="tiny muted">No findings were dismissed or voted down in this range.</p>
          }
        >
          <ul class="rv-week-list">
            <For each={list()}>
              {(d) => (
                <li class="rv-week-item" data-testid="disagreement">
                  <SeverityBadge severity={d.finding.severity} />
                  <div class="rv-week-main">
                    <AppLink
                      class="rv-week-title"
                      href={`/review/runs/${encodeURIComponent(d.run.id)}#${findingAnchor(d.finding.id)}`}
                    >
                      {d.finding.title}
                    </AppLink>
                    <span class="tiny muted">
                      {props.names[d.run.repositoryId]?.split("/").pop() ?? "Removed repository"} #
                      {d.run.prNumber}
                      <Show when={d.dismissed}>
                        {(x) => (
                          <>
                            {" · dismissed by "}
                            {x().by}
                            {x().at ? `, ${reviewTime(x().at)}` : ""}
                            {x().reason ? ": " : ""}
                            <bdi class="rv-user-text" dir="auto">
                              {cleanText(x().reason)}
                            </bdi>
                          </>
                        )}
                      </Show>
                      {d.wrong ? ` · ${d.wrong} wrong` : ""}
                      {d.notUseful ? ` · ${d.notUseful} not useful` : ""}
                    </span>
                    <Show when={props.canManage && d.notes.some((n) => n.note)}>
                      <ul class="tiny">
                        <For each={d.notes.filter((n) => n.note)}>
                          {(n) => (
                            <li>
                              {n.name} ({n.verdict}):{" "}
                              <bdi class="rv-user-text" dir="auto">
                                {cleanText(n.note)}
                              </bdi>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </Show>
  );
}

/** The page's one time range and repository (the scope bar), as windows. */
export type ReviewScope = {
  since: number;
  until: number;
  /** "last 7 days", "every loaded review", … */
  label: string;
  /** The window before it, for the tiles' change; empty for "every loaded review". */
  previous: { since: number; until: number; label: string };
  /** One repository's id, or "" for all of them. */
  repositoryId: string;
};

function KpiStrip(props: {
  runs: ReviewRun[];
  attempts: Record<string, ReviewRunAttempt[]>;
  /** Repositories the spend table names; the rest share its "removed" row. */
  known?: ReadonlySet<string>;
  /** Retried runs' attempt history is still loading: spend is dated per attempt once it lands. */
  settling?: boolean;
  scope: ReviewScope;
  /** Open a tab of the page: the tiles are its index. */
  onOpen: (tab: ReviewTab) => void;
}) {
  const runs = createMemo(() =>
    props.scope.repositoryId
      ? props.runs.filter((run) => run.repositoryId === props.scope.repositoryId)
      : props.runs,
  );
  const window = () => ({ since: props.scope.since, until: props.scope.until });
  const kpis = createMemo(() => reviewKpis(runs(), reviewNow(), window(), props.attempts));
  /**
   * The same figures for the window before, when the loaded list reaches
   * back that far: otherwise no change is claimed (as the weekly report).
   */
  const before = createMemo(() => {
    const prev = props.scope.previous;
    if (prev.until < prev.since || spendTruncation(props.runs, prev.since)?.before) return null;
    return reviewKpis(runs(), reviewNow(), prev, props.attempts);
  });
  const criticalHigh = (range: { since: number; until: number }) =>
    findingsView(runs(), reviewNow(), {
      ...findingsWindow(range),
      minSeverity: "high",
      state: "all",
      attempts: props.attempts,
    }).length;
  const critical = createMemo(() => criticalHigh(window()));
  const change = (now: number, was: number | undefined, money = false) => {
    if (was === undefined) return "";
    const delta = now - was;
    if (money)
      return delta === 0
        ? "no change"
        : `${delta > 0 ? "+" : "−"}${formatSpendUsd(Math.abs(delta))}`;
    return delta === 0
      ? "no change"
      : `${delta > 0 ? "+" : "−"}${Math.abs(delta).toLocaleString()}`;
  };
  const vs = () => (before() ? ` vs ${props.scope.previous.label}` : "");
  /** This page's address with that tab: a new tab or a copied link keeps the workspace and filters. */
  const tabHref = (tab: ReviewTab) => {
    const url = new URL(location.href);
    if (tab === "reviews") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tab);
    return `${url.pathname}${url.search}`;
  };
  const open = (tab: ReviewTab) => (event: MouseEvent) => {
    event.preventDefault();
    props.onOpen(tab);
    // The tile is a link to that tab's content: bring it up to the top, as
    // the old in-page links did, with keyboard focus on the tab.
    requestAnimationFrame(() => {
      const tabs = document.querySelector<HTMLElement>(".rv-tabs");
      if (typeof tabs?.scrollIntoView === "function")
        tabs.scrollIntoView({ block: "start", behavior: scrollBehavior() });
      document.getElementById(`rv-tab-${tab}`)?.focus({ preventScroll: true });
    });
  };
  return (
    <div class="rv-kpis" data-testid="review-kpis" aria-label={props.scope.label}>
      <a
        class="rv-figure rv-figure-link"
        href={tabHref("reviews")}
        data-testid="kpi-reviews"
        onClick={open("reviews")}
      >
        <span class="k">Reviews</span>
        <span class="v">{kpis().reviews.toLocaleString()}</span>
        <span class="s" data-testid="kpi-reviews-change">
          {change(kpis().reviews, before()?.reviews) || props.scope.label}
          <span class="rv-wide">{vs()}</span>
        </span>
      </a>
      {/* The findings list's rows (findingsView): a dismissed one still
          counts, since its comment stays on GitHub, and is said apart. */}
      <a
        class="rv-figure rv-figure-link"
        href={tabHref("findings")}
        data-testid="kpi-posted"
        onClick={open("findings")}
      >
        <span class="k">Findings on GitHub</span>
        <span class="v">{kpis().posted.toLocaleString()}</span>
        <span class="s">
          {change(kpis().posted, before()?.posted) || "each issue once per PR"}
          <span class="rv-wide">
            {kpis().fixed
              ? ` · ${kpis().fixed} ${kpis().fixed === 1 ? "issue" : "issues"} fixed by autofix since`
              : ""}
            {kpis().dismissed ? ` · ${kpis().dismissed} dismissed` : ""}
          </span>
        </span>
      </a>
      <a
        class="rv-figure rv-figure-link"
        href={tabHref("findings")}
        data-testid="kpi-critical"
        onClick={open("findings")}
      >
        {/* The same set as the Findings tab with its defaults (findingLife):
            critical and high in the range, on the PR or fixed. */}
        <span class="k">Critical & high</span>
        <span class="v">{critical().toLocaleString()}</span>
        <span class="s">
          {before()
            ? change(critical(), criticalHigh(props.scope.previous))
            : critical()
              ? "on GitHub or fixed"
              : `none in ${props.scope.label}`}
        </span>
      </a>
      <Figure
        label="Fixes"
        value={
          // Two separate sets, never "3 of 7" (round 13 copy D19).
          <>
            {kpis().fixesApplied} committed{" "}
            {/* Its own line: wrapped mid-tile, the "·" was left dangling. */}
            <span class="rv-kpi-of">
              {props.runs.some((run) => run.codeHidden) ? "—" : kpis().fixesSuggested} suggested
            </span>
          </>
        }
        sub={
          props.runs.some((run) => run.codeHidden)
            ? "by autofix · suggestions hidden for members"
            : "by autofix · one-click suggestions on GitHub"
        }
        testid="kpi-fixes"
      />
      <a
        class="rv-figure rv-figure-link"
        href={tabHref("spend")}
        data-testid="kpi-spend"
        onClick={open("spend")}
      >
        <span class="k">Spend</span>
        {/* The Spend tab's total for the same range (its rows' sum as shown). */}
        <span class="v" data-testid="kpi-spend-usd">
          {(() => {
            const byRepo = spendByRepository(
              spendLines(
                runs(),
                {},
                props.attempts,
                props.scope.since,
                props.scope.until,
                reviewNow(),
              ),
              (id) => (!props.known || props.known.has(id) ? id : "removed"),
            );
            return columnMoney([...byRepo.values()], kpis().spendUsd).total;
          })()}
        </span>
        <span class="s">
          {props.settling
            ? "dating retried reviews' attempts…"
            : change(kpis().spendUsd, before()?.spendUsd, true) || "by repository"}
        </span>
      </a>
    </div>
  );
}

/**
 * This week's findings across every run in the workspace, worst first:
 * posted critical and high by default, everything (held back included) on
 * request. The answer to "what is the most serious thing Ditto found?".
 */
const FINDINGS_VIEW_KEY = "ditto:review:findings-view";

type FindingsViewState = {
  days: 7 | null;
  minSeverity: ReviewSeverity;
  state: FindingState;
  /** One repository's findings ("" = every repository). */
  repositoryId: string;
  /** Grouped under each repository's name. */
  byRepository: boolean;
};
/** The view as a short URL value: only what differs from the defaults ("state=open;sev=low"). */
function encodeView(view: FindingsViewState): string {
  const parts: string[] = [];
  if (view.days !== DEFAULT_VIEW.days) parts.push("days=all");
  if (view.minSeverity !== DEFAULT_VIEW.minSeverity) parts.push(`sev=${view.minSeverity}`);
  if (view.state !== DEFAULT_VIEW.state) parts.push(`state=${view.state}`);
  if (view.repositoryId) parts.push(`repo=${view.repositoryId}`);
  if (view.byRepository) parts.push("group=1");
  return parts.join(";");
}
function decodeView(fv: string): FindingsViewState {
  const out: FindingsViewState = { ...DEFAULT_VIEW };
  for (const part of fv.split(";")) {
    const [key, value = ""] = part.split("=");
    if (key === "days") out.days = null;
    if (key === "sev" && (SEVERITIES as readonly string[]).includes(value))
      out.minSeverity = value as ReviewSeverity;
    if (key === "state" && ["all", "open", "fixed", "held", "dismissed"].includes(value))
      out.state = value as FindingState;
    // Older links: "held=1" was the removed "kept off" switch.
    if (key === "held" && value === "1" && out.state === "all") out.state = "held";
    if (key === "repo") out.repositoryId = value;
    if (key === "group") out.byRepository = value === "1";
  }
  return out;
}

/**
 * The filters this list sets itself: grouping is a view option, not a
 * filter (round 13 flow D10), and under the scope bar the range and
 * repository are the page's.
 */
function ownFilters(view: FindingsViewState, scoped: boolean) {
  const own: Partial<FindingsViewState> = { ...view, byRepository: false };
  if (scoped) {
    delete own.days;
    delete own.repositoryId;
  }
  return own;
}

const DEFAULT_VIEW: FindingsViewState = {
  days: 7,
  minSeverity: "high",
  state: "all",
  repositoryId: "",
  byRepository: false,
};

/**
 * Findings across repositories: this week's critical and high by default,
 * or every loaded review, any severity, open or fixed, worst and most
 * confident first. Built from the overview list (no backend call).
 */
/** Repository cards shown before "Show all". */
const REPOS_SHOWN = 6;

/** Findings listed before "Show all": the list sat between the stats and the repositories. */
const FINDINGS_SHOWN = 5;
/** Three on a phone, where each is a tall card. */
const findingsShown = () => (isPhone() ? 3 : FINDINGS_SHOWN);

function WeekFindings(props: {
  runs: ReviewRun[];
  /** Earlier attempts by run id (their comments stand after a stricter re-review). */
  attempts?: Record<string, ReviewRunAttempt[]>;
  names: Record<string, string>;
  companyId?: string;
  workspace?: string;
  canManage?: boolean;
  onChanged?: () => Promise<unknown> | unknown;
  /** The view in the URL (`fv`): a shared link or Back restores it. */
  urlView?: string;
  onUrlViewChange?: (fv: string, options?: { replace?: boolean }) => void;
  /** The page's range and repository: they replace this list's own. */
  scope?: ReviewScope;
}) {
  // Kept for the tab (Back and reload), per workspace: another workspace's
  // filters never carry over. The URL (`fv`) wins when it has one.
  const storageKey = () => `${FINDINGS_VIEW_KEY}:${props.companyId ?? ""}`;
  const stored = (): FindingsViewState => {
    try {
      return { ...DEFAULT_VIEW, ...JSON.parse(sessionStorage.getItem(storageKey()) ?? "{}") };
    } catch {
      return DEFAULT_VIEW;
    }
  };
  const [view, setViewSignal] = createSignal<FindingsViewState>(
    props.urlView ? decodeView(props.urlView) : stored(),
  );
  // Posts settle in pendingPosts whether or not their run page is open: the
  // list refreshes when one does. A row the list shows pending with no post
  // from this tab (a reload, another tab) goes to the same checker.
  onCleanup(onPostSettled(() => void props.onChanged?.()));
  createEffect(() => {
    for (const run of props.runs)
      for (const f of run.result?.findings ?? [])
        if ((f as { postPending?: boolean }).postPending && f.id && !isPostPending(run.id, f.id))
          markPostPending(props.companyId ?? "", run.id, f.id, {
            flagged: true,
            fromView: true,
            prUrl: pullRequestUrl(props.names[run.repositoryId] ?? "", run.prNumber),
            title: f.title,
          });
  });
  // The URL is what the controls show. Filters kept from an earlier visit are
  // restored by writing them to the URL (replacing this entry), so Back and
  // Forward never leave the controls disagreeing with the address.
  onMount(() => {
    if (!props.urlView && JSON.stringify(view()) !== JSON.stringify(DEFAULT_VIEW))
      props.onUrlViewChange?.(encodeView(view()), { replace: true });
  });
  // Back / Forward (or a pasted link) changes the URL's view: follow it.
  createEffect(
    on(
      () => props.urlView ?? "",
      (fv) => {
        if (encodeView(view()) === fv) return;
        setViewSignal(fv ? decodeView(fv) : DEFAULT_VIEW);
      },
      { defer: true },
    ),
  );
  /** The filters came back from an earlier visit (not the defaults): said, with Clear. */
  const [restored, setRestored] = createSignal(
    JSON.stringify(stored()) !== JSON.stringify(DEFAULT_VIEW),
  );
  const setView = (next: Partial<FindingsViewState>) => {
    const merged = { ...view(), ...next };
    setViewSignal(merged);
    setRestored(false);
    props.onUrlViewChange?.(encodeView(merged));
    try {
      sessionStorage.setItem(storageKey(), JSON.stringify(merged));
    } catch {
      // storage unavailable: the controls still work for this view
    }
  };
  const resetView = () => {
    setViewSignal(DEFAULT_VIEW);
    setRestored(false);
    props.onUrlViewChange?.("");
    try {
      sessionStorage.removeItem(storageKey());
    } catch {
      // storage unavailable
    }
  };
  const [more, setMore] = createSignal(false);
  // The scope bar's range and repository win over the view's own (older
  // links still carry `days=all` and `repo=` in `fv`).
  const repositoryId = () => (props.scope ? props.scope.repositoryId : view().repositoryId);
  const window = () =>
    props.scope
      ? findingsWindow({ since: props.scope.since, until: props.scope.until })
      : { days: view().days };
  const rangeLabel = () =>
    props.scope ? props.scope.label : view().days ? "last 7 days" : "every loaded review";
  const list = createMemo(() => {
    const rows = findingsView(props.runs, reviewNow(), {
      ...window(),
      minSeverity: view().minSeverity,
      state: view().state,
      repositoryId: repositoryId(),
      attempts: props.attempts,
    });
    if (!view().byRepository) return rows;
    const name = (id: string) => props.names[id] ?? "";
    // Stable within a repository: the worst-first order stays.
    return rows
      .map((row, index) => ({ row, index }))
      .sort(
        (a, b) =>
          name(a.row.run.repositoryId).localeCompare(name(b.row.run.repositoryId)) ||
          a.index - b.index,
      )
      .map(({ row }) => row);
  });
  const repoOptions = createMemo(() => {
    const ids = [...new Set(props.runs.map((run) => run.repositoryId))];
    return [
      { value: "", label: "All repositories" },
      ...ids
        .map((id) => ({ value: id, label: props.names[id] ?? "Removed repository" }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  });
  /** A held row a manager may post from here: only when the list says `canPost`. */
  const [posting, setPosting] = createSignal("");
  const postHeld = (row: WeekFinding) =>
    confirm({
      managerOnly: true,
      title: `Post this finding to #${row.run.prNumber}?`,
      body: () => (
        <p>
          Ditto posts "{row.finding.title}" on the pull request as a review comment, marked as
          posted by you from Ditto.
        </p>
      ),
      confirmLabel: "Post to PR",
      onConfirm: async () => {
        setPosting(findingKey(row));
        try {
          // The run page's send: a 202 is pending (shown here and on the run
          // page), never "posted".
          const outcome = await sendPost(props.companyId ?? "", row.run.id, row.finding.id, {
            prUrl: pullRequestUrl(props.names[row.run.repositoryId] ?? "", row.run.prNumber),
            title: row.finding.title,
          });
          if (outcome.kind === "pending") toast.success(outcome.message);
          else toast.success(`Posted to #${row.run.prNumber}.`);
          await props.onChanged?.();
        } catch (cause) {
          throw new Error(reviewSaveProblem(cause));
        } finally {
          setPosting("");
        }
      },
    });
  const fileStem = () =>
    `${repositoryId() ? `-${(props.names[repositoryId()] ?? "repository").replace(/[^a-z0-9]+/gi, "-")}` : ""}-${new Date(reviewNow()).toISOString().slice(0, 10)}`;
  const exportCsv = () =>
    downloadText(
      `ditto-review-findings${fileStem()}.csv`,
      findingsCsv(list(), props.names, view().byRepository),
    );
  /**
   * Every open finding (on GitHub, not fixed by autofix, not dismissed), any
   * severity, in this range and repository: the list a lead works from.
   */
  const openFindings = createMemo(() =>
    findingsView(props.runs, reviewNow(), {
      ...window(),
      minSeverity: "low",
      state: "open",
      repositoryId: repositoryId(),
      attempts: props.attempts,
    }),
  );
  const exportOpenCsv = () =>
    downloadText(
      `ditto-review-open-findings${fileStem()}.csv`,
      findingsCsv(openFindings(), props.names, view().byRepository),
    );
  const findingKey = (item: { run: ReviewRun; finding: { id: string } }) =>
    `${item.run.id}:${item.finding.id}`;
  const byKey = createMemo(() => new Map(list().map((item) => [findingKey(item), item])));
  const heading = () =>
    `${view().minSeverity === "critical" ? "Critical findings" : view().minSeverity === "high" ? "Critical & high findings" : view().minSeverity === "medium" ? "Findings, medium and worse" : "Every finding"}${view().state === "open" ? ", on GitHub" : view().state === "fixed" ? ", fixed by autofix" : view().state === "held" ? ", not on GitHub" : view().state === "dismissed" ? ", dismissed" : ", on GitHub or fixed"}${repositoryId() ? ` in ${props.names[repositoryId()] ?? "one repository"}` : ""} · ${rangeLabel()}`;
  const repoName = (id: string) => props.names[id]?.split("/").pop() ?? "Removed repository";
  return (
    <section
      class="rv-spend rv-week"
      id="rv-week"
      tabindex="-1"
      aria-labelledby="rv-week-title"
      data-testid="week-findings"
    >
      <div class="between rv-week-head">
        <h2 id="rv-week-title" class="rv-spend-title">
          {heading()}
        </h2>
      </div>
      {/* Only for filters that differ from the defaults: grouping is a view
          option, not a filter, so it never counts (round 13 flow D10). */}
      <Show
        when={
          JSON.stringify(ownFilters(view(), Boolean(props.scope))) !==
          JSON.stringify(ownFilters(DEFAULT_VIEW, Boolean(props.scope)))
        }
      >
        <p class="tiny rv-active-filters" role="status" data-testid="findings-active-filters">
          {restored() ? "Your filters from earlier are on" : "Filters are on"}: {heading()}.{" "}
          <button type="button" class="text-link" onClick={resetView} data-testid="findings-clear">
            Clear
          </button>
        </p>
      </Show>
      <div class="rv-findings-controls" data-testid="findings-controls">
        <Show when={!props.scope}>
          <Select
            aria-label="Findings from"
            value={view().days ? "7" : "all"}
            onChange={(event) => setView({ days: event.currentTarget.value === "7" ? 7 : null })}
            options={[
              { value: "7", label: "Last 7 days" },
              { value: "all", label: "All loaded" },
            ]}
            data-testid="findings-range"
          />
        </Show>
        <Select
          aria-label="Minimum severity"
          value={view().minSeverity}
          onChange={(event) =>
            setView({ minSeverity: event.currentTarget.value as ReviewSeverity })
          }
          options={[
            { value: "critical", label: "Critical only" },
            { value: "high", label: "High and up" },
            { value: "medium", label: "Medium and up" },
            { value: "low", label: "All severities" },
          ]}
          data-testid="findings-severity"
        />
        <Select
          aria-label="Findings status"
          value={view().state}
          onChange={(event) => setView({ state: event.currentTarget.value as FindingState })}
          options={[
            // LIFE_LABEL's names: one vocabulary on every surface.
            { value: "all", label: "On GitHub, or fixed by autofix" },
            // Open: on GitHub and neither fixed nor dismissed since. The
            // "Findings on GitHub" tile counts those two as well, and says so.
            {
              value: "open",
              label: "Open on GitHub (inline, earlier comment, or in the PR summary)",
            },
            { value: "fixed", label: "Fixed by autofix" },
            { value: "held", label: "Not on GitHub" },
            // Only where the backend reports dismissals (#3084); on main
            // nothing can be dismissed, so the filter isn't offered.
            ...(reviewDataAvailable(props.runs).dismissals || view().state === "dismissed"
              ? [{ value: "dismissed", label: "Dismissed by an owner or admin" }]
              : []),
          ]}
          data-testid="findings-state"
        />
        <Show when={!props.scope && repoOptions().length > 2}>
          <Select
            aria-label="Repository"
            value={view().repositoryId}
            onChange={(event) => setView({ repositoryId: event.currentTarget.value })}
            options={repoOptions()}
            data-testid="findings-repository"
          />
        </Show>
        <Checkbox
          checked={view().byRepository}
          onChange={(byRepository) => setView({ byRepository })}
          label="Group by repository"
        />
        <Pill
          size="sm"
          tone="ghost"
          icon={<Download aria-hidden="true" />}
          disabled={!list().length}
          onClick={exportCsv}
          data-testid="findings-csv"
        >
          Download CSV
        </Pill>
        <Pill
          size="sm"
          tone="ghost"
          icon={<Download aria-hidden="true" />}
          disabled={!openFindings().length}
          onClick={exportOpenCsv}
          data-testid="findings-open-csv"
          title="Every open finding, any severity, in this range and repository: on GitHub, and not fixed by autofix or dismissed"
        >
          {/* Round 14 M2: its scope in the label, not only the tooltip (it is not this list). */}
          All open findings, any severity, CSV ({openFindings().length})
        </Pill>
        <span class="tiny muted">Worst first, then most confident.</span>
      </div>
      <Show
        when={list().length}
        fallback={
          <p class="muted tiny" data-testid="week-empty">
            {rangeLabel() === "every loaded review"
              ? "No findings match in the loaded reviews."
              : `No findings match in ${rangeLabel()}.`}
          </p>
        }
      >
        <ul class="rv-week-list">
          {/* Keyed by the finding, not the wrapper object: a refresh that
              rebuilds the list keeps each row's DOM, and focus in it. */}
          <For each={(more() ? list() : list().slice(0, findingsShown())).map(findingKey)}>
            {(key, index) => {
              const item = () => byKey().get(key)!;
              const shown = () => (more() ? list() : list().slice(0, findingsShown()));
              const groupStart = () =>
                view().byRepository &&
                (index() === 0 ||
                  shown()[index() - 1]?.run.repositoryId !== item().run.repositoryId);
              return (
                <li
                  class="rv-week-item"
                  classList={{ "rv-week-group-start": groupStart() }}
                  data-testid="week-finding"
                  data-status={item().finding.status}
                  data-life={item().life}
                  data-repository={props.names[item().run.repositoryId] ?? ""}
                >
                  <Show when={groupStart()}>
                    <h3 class="rv-week-group" data-testid="week-group">
                      {props.names[item().run.repositoryId] ?? "Removed repository"}
                    </h3>
                  </Show>
                  <SeverityBadge severity={item().finding.severity} />
                  <div class="rv-week-main">
                    <AppLink
                      href={`/review/runs/${encodeURIComponent(item().run.id)}#${findingAnchor(item().finding.id)}`}
                      class="rv-week-title"
                    >
                      {item().finding.title}
                    </AppLink>
                    <span class="tiny muted">
                      {repoName(item().run.repositoryId)} #{item().run.prNumber}
                      <span class="mono rv-week-path" title={item().finding.path}>
                        <span class="rv-path-dir">
                          {item().finding.path.slice(0, item().finding.path.lastIndexOf("/") + 1)}
                        </span>
                        <span class="rv-week-file">
                          {item().finding.path.slice(item().finding.path.lastIndexOf("/") + 1)}
                          {item().finding.anchor === "file"
                            ? ""
                            : item().finding.startLine &&
                                item().finding.startLine !== item().finding.line
                              ? `:${item().finding.startLine}–${item().finding.line}`
                              : `:${item().finding.line}`}
                        </span>
                      </span>
                      {item().life ? ` · ${findingStanding(item())}` : ""}
                      {item().finding.confidence !== null ? ` · ${item().finding.confidence}%` : ""}
                      {item().earlier
                        ? ` · also in ${item().earlier} earlier ${item().earlier === 1 ? "review" : "reviews"} of this PR`
                        : ""}
                    </span>
                  </div>
                  <Show when={isPostPending(item().run.id, item().finding.id)}>
                    <span class="tiny" role="status" data-testid="week-post-pending">
                      Posting… Ditto is still confirming the comment.{" "}
                      <AppLink
                        class="text-link"
                        href={`/review/runs/${encodeURIComponent(item().run.id)}#${findingAnchor(item().finding.id)}`}
                      >
                        Follow it on the review
                      </AppLink>
                    </span>
                  </Show>
                  <Show
                    when={
                      props.canManage &&
                      item().finding.status === "withheld" &&
                      item().finding.canPost &&
                      !item().finding.postPending &&
                      !isPostPending(item().run.id, item().finding.id)
                    }
                  >
                    <Pill
                      size="sm"
                      tone="coral"
                      busy={posting() === key}
                      onClick={() => postHeld(item())}
                      data-testid="week-post"
                    >
                      Post to PR
                    </Pill>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
        <Show when={list().length > findingsShown()}>
          <button type="button" class="text-link tiny" onClick={() => setMore(!more())}>
            {more() ? "Show fewer" : `Show all ${list().length}`}
          </button>
        </Show>
      </Show>
    </section>
  );
}

const REMOVED = "__removed__";

const DAY = 86_400_000;
const shortDay = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** yyyy-mm-dd in UTC, as spendWindow reads custom dates. */
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Review spend per repository over a chosen window: the "which repo costs
 * most" answer, with what did not finish counted per attempt (a failed
 * attempt stays wasted after its retry succeeds) and a CSV with one line per
 * attempt. Totals are exact sums, rounded once for display.
 */
/**
 * The attempt history of every retried run: the list carries a count of
 * earlier attempts, not their charges or dates, so spend needs the details
 * (shared with the run page's cache).
 */
/**
 * The settings of the runs the overview needs them for (runsNeedingSettings),
 * from their details (the run page's cache): run id → settings.
 */
function useRunSettings(
  runs: () => readonly ReviewRun[],
  uid: () => string,
  companyId: () => string,
): () => Record<string, NonNullable<ReviewRun["settings"]>> {
  const client = useQueryClient();
  const ids = createMemo(() => runsNeedingSettings(runs()).sort());
  const details = useQuery(() => ({
    queryKey: ["review-run-settings", uid(), companyId(), ids().join(",")],
    enabled: ids().length > 0,
    queryFn: async () => {
      const byId: Record<string, NonNullable<ReviewRun["settings"]>> = {};
      await Promise.all(
        ids().map(async (id) => {
          try {
            const detail = await client.fetchQuery({
              queryKey: ["review-run", uid(), companyId(), id],
              queryFn: () => reviewAPI.run(companyId(), id),
              staleTime: 60_000,
            });
            if (detail.run.settings) byId[id] = detail.run.settings;
          } catch {
            // Without it the finding stays "may be in the PR summary".
          }
        }),
      );
      return byId;
    },
    staleTime: 60_000,
  }));
  const retained = createRetainedQuery({ query: details, scope: () => companyId() });
  return () => retained.data() ?? {};
}

function useAttemptHistory(runs: () => ReviewRun[], uid: () => string, companyId: () => string) {
  const client = useQueryClient();
  const retried = createMemo(() =>
    runs()
      .filter((run) => attemptCount(run) > 0)
      .map((run) => run.id)
      .sort(),
  );
  const details = useQuery(() => ({
    queryKey: ["review-attempts", uid(), companyId(), retried().join(",")],
    enabled: retried().length > 0,
    queryFn: async () => {
      const byId: Record<string, ReviewRunAttempt[]> = {};
      const failed: string[] = [];
      await Promise.all(
        retried().map(async (id) => {
          try {
            const detail = await client.fetchQuery({
              queryKey: ["review-run", uid(), companyId(), id],
              queryFn: () => reviewAPI.run(companyId(), id),
              staleTime: 60_000,
            });
            byId[id] = detail.attempts ?? [];
          } catch {
            // Said on the page (with Retry); the run stays one approximate line.
            failed.push(id);
          }
        }),
      );
      return { byId, failed };
    },
    staleTime: 60_000,
  }));
  const retained = createRetainedQuery({ query: details, scope: () => companyId() });
  return {
    byId: () => retained.data()?.byId ?? {},
    loading: () => retried().length > 0 && !retained.isReady() && !retained.error(),
    /** Retried runs whose history did not load: their spend dates are approximate. */
    failed: () => (retained.error() ? retried() : (retained.data()?.failed ?? [])),
    retry: () => void retained.refetch(),
  };
}

/**
 * A comparison column heading: the period's name, then its dates on a line
 * of their own. On a phone the dates are left to the tooltip and the toggle
 * above, which already names them: "the 7 days before (Sep 19, 02:00 – Sep
 * 26, 02:00 UTC)" stacked eleven lines high (round 31, 390px).
 */
function PeriodHead(props: { label: string }) {
  const cut = () => props.label.indexOf(" (");
  return (
    <Show when={cut() > 0} fallback={props.label}>
      {props.label.slice(0, cut())}{" "}
      <span class="rv-period-range">{props.label.slice(cut() + 1)}</span>
    </Show>
  );
}

function SpendByRepository(props: {
  runs: ReviewRun[];
  repositories: ReviewRepository[];
  /** Repository names, removed ones included (`repositoryNames`). */
  names: Record<string, string>;
  attempts: Record<string, ReviewRunAttempt[]>;
  attemptsLoading: boolean;
  /** Retried runs whose attempt history failed to load. */
  attemptsFailed?: number;
  onRetryAttempts?: () => void;
  /** The range, when the page keeps it in the URL. */
  range?: SpendRange;
  onRangeChange?: (range: SpendRange) => void;
  /** The page's scope bar picks the range: no control of its own. */
  scoped?: boolean;
  /** The workspace, for the CSV's file name. */
  workspace: string;
}) {
  // The range lives in the URL when the page has one (reload, bookmark, Back).
  const [localRange, setLocalRange] = createSignal<SpendRange>({ kind: "7" });
  const range = () => props.range ?? localRange();
  const setRange = (next: SpendRange) =>
    props.onRangeChange ? props.onRangeChange(next) : setLocalRange(next);
  const from = () => range().from ?? isoDay(reviewNow() - 6 * DAY);
  const to = () => range().to ?? isoDay(reviewNow());
  const [showRuns, setShowRuns] = createSignal(false);
  // Twenty attempts at a time: all hundred were fifteen thousand pixels of
  // cards on a phone, and a box that scrolled inside the page elsewhere.
  const lineSteps = createSteps(20);
  const span = createMemo(() => spendWindow(range(), reviewNow()));
  const attemptsById = () => props.attempts;
  // Every figure comes from these lines: one per attempt, dated when it was
  // billed, so a January retry leaves December's attempt in December.
  const lines = createMemo(() =>
    spendLines(props.runs, props.names, attemptsById(), span().since, span().until, reviewNow()),
  );
  /** The period before this one (last month for this month), for the comparison. */
  const [comparing, setComparing] = createSignal(false);
  const previous = createMemo(() => previousWindow(range(), reviewNow()));
  const previousLines = createMemo(() =>
    comparing()
      ? spendLines(
          props.runs,
          props.names,
          attemptsById(),
          previous().since,
          previous().until,
          reviewNow(),
        )
      : [],
  );
  const comparedTotals = createMemo(() => ({
    now: sumUsd(lines()),
    before: sumUsd(previousLines()),
  }));
  const compared = createMemo(() => {
    if (!comparing()) return [];
    // Summed as the CSV writes each line (sumUsd), like the spend table.
    const sum = (list: SpendLine[]) => {
      const grouped = new Map<string, SpendLine[]>();
      for (const line of list)
        grouped.set(keyOf(line.repositoryId), [
          ...(grouped.get(keyOf(line.repositoryId)) ?? []),
          line,
        ]);
      return new Map(
        [...grouped].map(([id, group]) => [
          id,
          // Nothing recorded in that period: unknown, not $0.00.
          group.some((line) => line.costKnown) ? sumUsd(group) : null,
        ]),
      );
    };
    const now = sum(lines());
    const before = sum(previousLines());
    return [...new Set([...now.keys(), ...before.keys()])]
      .map((id) => ({
        id,
        name: id === REMOVED ? "Removed repositories" : (props.names[id] ?? "Removed repositories"),
        now: now.get(id) ?? 0,
        before: before.get(id) ?? 0,
        nowKnown: now.get(id) !== null,
        beforeKnown: before.get(id) !== null,
      }))
      .sort((a, b) => b.now - a.now || b.before - a.before);
  });
  const known = createMemo(() => new Set(Object.keys(props.names)));
  // Runs of repositories with no name to show (removed, and not listed) share a row.
  const keyOf = (id: string) => (known().has(id) ? id : REMOVED);
  const rows = createMemo(() => {
    const byRepo = new Map<
      string,
      { spend: number; known: boolean; reviews: Set<string>; failed: Set<string>; wasted: number }
    >();
    // Summed as the CSV writes each line (sumUsd), so rows add up to the total.
    const grouped = new Map<string, SpendLine[]>();
    for (const line of lines()) {
      const key = keyOf(line.repositoryId);
      grouped.set(key, [...(grouped.get(key) ?? []), line]);
    }
    for (const [key, group] of grouped) {
      const failed = new Set<string>();
      // Failed now: a failed attempt that a retry finished is waste, not a
      // failure; one whose retry was skipped or cancelled is still a failure
      // (round 13 evaluator D9), as the health line says.
      const earlierFailed = new Set(
        group.filter((line) => !line.current && line.status === "failed").map((l) => l.runId),
      );
      for (const line of group)
        if (
          line.current &&
          (line.status === "failed" ||
            (earlierFailed.has(line.runId) &&
              ["skipped", "cancelled", "superseded"].includes(line.status)))
        )
          failed.add(line.runId);
      byRepo.set(key, {
        spend: sumUsd(group),
        // Not one of its costs recorded: "not recorded", never $0.00.
        known: group.some((line) => line.costKnown),
        reviews: new Set(group.map((line) => line.runId)),
        failed,
        wasted: sumUsd(group.filter((line) => line.wasted)),
      });
    }
    const total = sumUsd(lines());
    return [...byRepo.entries()]
      .map(([id, row]) => ({
        id,
        name: id === REMOVED ? "Removed repositories" : (props.names[id] ?? "Removed repositories"),
        spend: row.spend,
        known: row.known,
        reviews: row.reviews.size,
        failed: row.failed.size,
        wasted: row.wasted,
        share: total ? row.spend / total : 0,
      }))
      .sort((a, b) => b.spend - a.spend);
  });
  // Round 25 phone: seven repositories took ~660px of a ~1,270px section; a
  // phone lists the four that spent most (the total still counts them all).
  const [allSpendRows, setAllSpendRows] = createSignal(false);
  const shownSpendRows = () =>
    isPhone() && !allSpendRows() ? rows().slice(0, SPEND_ROWS_PHONE) : rows();
  const rowById = createMemo(() => new Map(rows().map((row) => [row.id, row])));
  const lineKey = (line: SpendLine) =>
    `${line.runId}:${line.unsplit ? "all" : line.unitemized && !line.unitemized.withCurrent ? "earlier" : line.attempt}`;
  const lineByKey = createMemo(() => new Map(lines().map((line) => [lineKey(line), line])));
  // The CSV's exact sum, so its rows add up to the total shown.
  const total = createMemo(() => sumUsd(lines()));
  const reviewsInRange = createMemo(() => new Set(lines().map((line) => line.runId)).size);
  const wasted = createMemo(() => {
    const list = lines().filter((line) => line.wasted);
    return {
      usd: sumUsd(list),
      runs: new Set(list.map((l) => l.runId)).size,
    };
  });
  // Rows and total at the fewest places where the rows add up (columnMoney);
  // the total is always the CSV's exact sum.
  const shownSpend = createMemo(() =>
    columnMoney(
      rows().map((row) => row.spend),
      total(),
    ),
  );
  const shownWasted = createMemo(() =>
    columnMoney(
      rows()
        .filter((row) => row.wasted > 0)
        .map((row) => row.wasted),
      wasted().usd,
    ),
  );
  const runById = createMemo(() => new Map(props.runs.map((run) => [run.id, run])));
  const wastedRuns = createMemo(() => [
    ...new Set(
      lines()
        .filter((l) => l.wasted)
        .map((l) => l.runId),
    ),
  ]);
  /** Runs whose current attempt did not finish (the "didn't finish" filter's runs). */
  const unfinishedNow = createMemo(
    () => wastedRuns().filter((id) => isUnfinished(runById().get(id) ?? { status: "" })).length,
  );
  /** Finished runs whose earlier attempts were wasted. */
  const retriedWaste = createMemo(() => wastedRuns().length - unfinishedNow());
  /**
   * Stopped by the budget after posting findings: partial reviews, which
   * bought what they posted, so not "didn't finish" (`isUnfinished`), but
   * named beside it so a budget-stopped run is never missing from the story.
   */
  const budgetPartial = createMemo(() => {
    const ids = new Set<string>();
    let usd = 0;
    for (const line of lines()) {
      const run = runById().get(line.runId);
      if (!run || line.wasted || line.status !== "partial" || !/budget/i.test(run.error ?? ""))
        continue;
      ids.add(line.runId);
      usd += line.costUsd;
    }
    return { runs: ids.size, usd };
  });
  const truncated = createMemo(() => spendTruncation(props.runs, span().since));
  const truncationNote = () => {
    const t = truncated();
    return t
      ? `The overview loads the ${t.count} most recently started reviews (the backend's limit), back to ${shortDay(t.oldest)}. Spend is dated when it was billed, so a review started before then and retried or CI-repaired in this range is not included${t.before ? ", nor are reviews started in this range before that date" : ""}.`
      : "";
  };
  const spendMethod = () => (
    <>
      Every attempt is billed for the inference it used, finished or not; a run's cost is the sum of
      its attempts. Review spend is drawn from each repository's review endpoint.
      <Show when={truncationNote()}>
        {" "}
        <span data-testid="spend-coverage">{truncationNote()}</span>
      </Show>
    </>
  );
  /** Reviews whose cost the backend did not record: shown as such, and outside every total. */
  const unrecorded = createMemo(() => lines().filter((line) => !line.costKnown).length);
  const fileName = () =>
    `review-spend-${
      props.workspace
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "workspace"
    }-${span().file}.csv`;
  return (
    <section
      class="rv-spend"
      id="rv-spend"
      tabindex="-1"
      aria-labelledby="rv-spend-title"
      data-testid="spend-by-repo"
    >
      <div class="between rv-spend-head">
        <h2 id="rv-spend-title" class="rv-spend-title">
          Spend by repository · <span data-testid="spend-range-label">{span().label}</span>
          <Show when={span().dates}>{(dates) => <span class="tiny muted"> ({dates()})</span>}</Show>
        </h2>
        <Show when={!props.scoped}>
          <div class="cluster rv-spend-range">
            <label>
              <span class="sr-only">Spend range</span>
              <Select
                aria-label="Spend range"
                value={range().kind}
                onChange={(event) =>
                  setRange({
                    kind: event.currentTarget.value as SpendRangeKind,
                    ...(event.currentTarget.value === "custom" ? { from: from(), to: to() } : {}),
                  })
                }
                options={[
                  { value: "7", label: "Last 7 days" },
                  { value: "30", label: "Last 30 days" },
                  { value: "this-month", label: "This month (UTC)" },
                  { value: "last-month", label: "Last month (UTC)" },
                  { value: "custom", label: "Custom range (UTC days)" },
                ]}
                data-testid="spend-range"
              />
            </label>
            <Show when={range().kind === "custom"}>
              <label class="rv-date">
                <span class="tiny muted">From (UTC)</span>
                <Input
                  type="date"
                  value={from()}
                  max={to()}
                  onInput={(event) =>
                    setRange({ kind: "custom", from: event.currentTarget.value, to: to() })
                  }
                  data-testid="spend-from"
                />
              </label>
              <label class="rv-date">
                <span class="tiny muted">To (UTC)</span>
                <Input
                  type="date"
                  value={to()}
                  min={from()}
                  onInput={(event) =>
                    setRange({ kind: "custom", from: from(), to: event.currentTarget.value })
                  }
                  data-testid="spend-to"
                />
              </label>
            </Show>
          </div>
        </Show>
      </div>
      <Show when={!props.scoped && span().swapped}>
        <p class="tiny muted" data-testid="spend-range-swapped">
          From was after To, so the range reads {span().label}.
        </p>
      </Show>
      <Show when={rows().length} fallback={<p class="muted tiny">No reviews in {span().label}.</p>}>
        <table class="rv-spend-table">
          <thead class="sr-only">
            <tr>
              <th scope="col">Repository</th>
              <th scope="col">Reviews</th>
              <th scope="col">Share</th>
              <th scope="col">Spend</th>
            </tr>
          </thead>
          <tbody>
            <For each={shownSpendRows().map((r) => r.id)}>
              {(key) => {
                const row = () => rowById().get(key)!;
                return (
                  <tr data-testid="spend-row" data-repository-id={row().id}>
                    <td class="mono rv-spend-name" title={row().name}>
                      <Show
                        when={row().name.includes("/")}
                        fallback={<span class="rv-spend-repo">{row().name}</span>}
                      >
                        <span class="rv-spend-owner">{row().name.split("/")[0]}/</span>
                        <span class="rv-spend-repo">
                          {row().name.split("/").slice(1).join("/")}
                        </span>
                      </Show>
                    </td>
                    <td class="tiny muted num">
                      {row().reviews} {row().reviews === 1 ? "review" : "reviews"}
                      <Show when={row().failed}> · {row().failed} failed</Show>
                      <Show when={row().wasted > 0}>
                        {" · "}
                        <AppLink
                          class="text-link rv-waste-link"
                          href={`/review?repo=${encodeURIComponent(row().id)}&status=${UNFINISHED}`}
                          onClick={() => requestRunsScroll()}
                          data-testid="spend-waste-link"
                        >
                          {shownWasted().format(row().wasted)} didn't finish
                        </AppLink>
                      </Show>
                    </td>
                    <td class="rv-spend-bar" aria-hidden="true">
                      <i style={{ width: `${Math.max(2, Math.round(row().share * 100))}%` }} />
                    </td>
                    <td class="num rv-spend-usd">
                      {row().known ? shownSpend().format(row().spend) : "not recorded"}
                    </td>
                  </tr>
                );
              }}
            </For>
          </tbody>
          <tfoot>
            <tr data-testid="spend-total">
              <th scope="row" class="rv-spend-name">
                Total · {span().label}
              </th>
              <td class="tiny muted num">
                {reviewsInRange()} {reviewsInRange() === 1 ? "review" : "reviews"}
                <Show when={unrecorded()}>
                  {(n) => (
                    <span data-testid="spend-unrecorded">
                      {" "}
                      · {n()} without a recorded cost, not included
                    </span>
                  )}
                </Show>
              </td>
              <td />
              <td class="num rv-spend-usd" data-testid="spend-total-usd">
                {lines().some((line) => line.costKnown) ? shownSpend().total : "not recorded"}
              </td>
            </tr>
          </tfoot>
        </table>
        <Show when={isPhone() && rows().length > SPEND_ROWS_PHONE}>
          <Pill
            size="sm"
            tone="ghost"
            aria-expanded={allSpendRows()}
            onClick={() => setAllSpendRows(!allSpendRows())}
            data-testid="spend-show-all"
          >
            {allSpendRows() ? "Show the top four" : `Show all ${rows().length} repositories`}
          </Pill>
        </Show>
        <Show when={shownSpend().rounded || shownWasted().rounded}>
          <PhoneFold summary="Why a column can be a cent off">
            <p class="tiny muted" data-testid="spend-rounded">
              Amounts are rounded to the cent, so a column can differ from its total by a cent or
              two; the CSV has exact amounts.
            </p>
          </PhoneFold>
        </Show>
        <Show when={wasted().usd > 0}>
          <p class="rv-waste" data-testid="spend-waste">
            <strong>{shownWasted().total}</strong> of it bought no finished review:{" "}
            {unfinishedNow()} {unfinishedNow() === 1 ? "run" : "runs"} that didn't finish (failed,
            cancelled, superseded, or stopped by the budget before posting anything)
            <Show when={retriedWaste()}>
              {(n) => (
                <>
                  , and the unfinished attempts (failed, cancelled or stopped) of {n()}{" "}
                  {n() === 1 ? "run" : "runs"} a retry later finished
                </>
              )}
            </Show>
            .{" "}
            <Show when={unfinishedNow()}>
              <AppLink
                class="text-link"
                href={`/review?status=${UNFINISHED}`}
                onClick={() => requestRunsScroll()}
              >
                See the {unfinishedNow() === 1 ? "run" : `${unfinishedNow()} runs`}
              </AppLink>
            </Show>
            <Show when={retriedWaste()}>
              {" · "}
              <button
                type="button"
                class="text-link"
                onClick={() => setShowRuns(true)}
                data-testid="spend-waste-attempts"
              >
                every attempt
              </button>
            </Show>
          </p>
        </Show>
        <Show when={budgetPartial().runs}>
          <p class="tiny muted" data-testid="spend-budget-partial">
            {budgetPartial().runs} {budgetPartial().runs === 1 ? "review" : "reviews"} stopped on{" "}
            {budgetPartial().runs === 1 ? "its" : "their"} budget after posting findings (
            {formatSpendUsd(budgetPartial().usd)}): partial reviews, counted as spend that bought a
            review, not above.{" "}
            <AppLink
              class="text-link"
              href="/review?status=partial"
              onClick={() => requestRunsScroll()}
            >
              See {budgetPartial().runs === 1 ? "it" : "them"}
            </AppLink>
          </p>
        </Show>
        <Show when={props.attemptsFailed}>
          {(n) => (
            <p class="rv-warn tiny" role="alert" data-testid="spend-attempts-failed">
              Couldn't load the attempt history of {n()} retried {n() === 1 ? "run" : "runs"}:{" "}
              {n() === 1 ? "its" : "their"} spend is not split by attempt, and is dated
              approximately (≈, when the run was last queued).{" "}
              <button
                type="button"
                class="text-link"
                onClick={() => props.onRetryAttempts?.()}
                data-testid="spend-attempts-retry"
              >
                Retry
              </button>
            </p>
          )}
        </Show>
        <Show when={props.attemptsLoading}>
          <p class="tiny muted" data-testid="spend-attempts-loading">
            Loading the charges of retried runs…
          </p>
        </Show>
        {/* Nothing comes before every loaded review. */}
        <Show when={range().kind !== "all"}>
          <button
            type="button"
            class="text-link tiny"
            aria-expanded={comparing()}
            aria-controls="rv-spend-compare"
            onClick={() => setComparing(!comparing())}
            data-testid="spend-compare-toggle"
          >
            {comparing() ? "Hide the comparison" : `Compare with ${previous().label}`}
          </button>
        </Show>
        <Show when={comparing() && range().kind !== "all"}>
          <div class="table-wrap rv-compare-wrap">
            <table class="table rv-compare" id="rv-spend-compare" data-testid="spend-compare">
              <caption class="sr-only">
                Spend by repository, {span().label} compared with {previous().label}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Repository</th>
                  <th scope="col" class="num" title={previous().label}>
                    <PeriodHead label={previous().label} />
                  </th>
                  <th scope="col" class="num" title={span().label}>
                    <PeriodHead label={span().label} />
                  </th>
                  <th scope="col" class="num">
                    Change
                  </th>
                </tr>
              </thead>
              <tbody>
                <For each={compared()}>
                  {(row) => (
                    <tr data-testid="compare-row">
                      <th scope="row" class="mono tiny rv-compare-name" title={row.name}>
                        <Show when={row.name.includes("/")} fallback={row.name}>
                          <span class="rv-compare-owner">
                            {row.name.slice(0, row.name.indexOf("/") + 1)}
                          </span>
                          {row.name.slice(row.name.indexOf("/") + 1)}
                        </Show>
                      </th>
                      <td class="num tiny">
                        {row.beforeKnown
                          ? columnMoney(
                              compared().map((r) => r.before),
                              comparedTotals().before,
                            ).format(row.before)
                          : "not recorded"}
                      </td>
                      <td class="num tiny">
                        {row.nowKnown
                          ? columnMoney(
                              compared().map((r) => r.now),
                              comparedTotals().now,
                            ).format(row.now)
                          : "not recorded"}
                      </td>
                      <td class="num tiny">
                        {row.nowKnown && row.beforeKnown ? usdChange(row.now, row.before) : "—"}
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
              <tfoot>
                <tr data-testid="compare-total">
                  <th scope="row">Total</th>
                  <td class="num tiny">
                    {
                      columnMoney(
                        compared().map((r) => r.before),
                        comparedTotals().before,
                      ).total
                    }
                  </td>
                  <td class="num tiny">
                    {
                      columnMoney(
                        compared().map((r) => r.now),
                        comparedTotals().now,
                      ).total
                    }
                  </td>
                  <td class="num tiny">
                    {usdChange(comparedTotals().now, comparedTotals().before)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Show>
        <button
          type="button"
          class="text-link tiny"
          aria-expanded={showRuns()}
          onClick={() => setShowRuns(!showRuns())}
          data-testid="spend-lines-toggle"
        >
          {showRuns() ? "Hide the runs" : `Show every run and attempt (${lines().length})`}
        </button>
        <Show when={showRuns()}>
          <div class="rv-spend-lines" data-testid="spend-lines">
            <table class="rv-lines-table">
              <thead>
                <tr>
                  <th
                    scope="col"
                    title="When the attempt was billed, in UTC like the range: its finish, or its start while it runs"
                  >
                    Billed
                  </th>
                  <th scope="col">Pull request</th>
                  <th scope="col">Attempt</th>
                  <th scope="col">Started by</th>
                  <th scope="col">Status</th>
                  <th scope="col" class="num">
                    Cost
                  </th>
                </tr>
              </thead>
              <tbody>
                <For each={lines().slice(0, lineSteps.count()).map(lineKey)}>
                  {(key) => {
                    const line = () => lineByKey().get(key)!;
                    return (
                      <tr data-testid="spend-line" data-wasted={line().wasted ? "yes" : "no"}>
                        <td
                          class="tiny"
                          data-label="Billed"
                          title={line().approximate ? "Approximate date" : undefined}
                        >
                          {line().approximate ? "≈ " : ""}
                          <span title={reviewUtcTime(line().date)}>{reviewTime(line().date)}</span>
                        </td>
                        <td class="mono tiny" data-label="Pull request">
                          {line().repository.split("/").pop()} #{line().prNumber}
                        </td>
                        <td class="tiny" data-label="Attempt">
                          {line().unsplit
                            ? props.attemptsFailed
                              ? "all (history not loaded)"
                              : "all (history loading)"
                            : line().unitemized
                              ? line().unitemized!.withCurrent
                                ? `${line().attempt} · ${line().trigger}, with ${line().unitemized!.count} earlier (not itemized)`
                                : `${line().unitemized!.count} earlier (not itemized)`
                              : `${line().attempt} · ${line().trigger}`}
                          {line().includesRepairs ? " · includes CI repairs" : ""}
                        </td>
                        <td class="tiny" data-label="Started by">
                          {/* "GitHub user @example-person": the words wrap, the
                              handle never breaks at its hyphen. */}
                          <For
                            each={line()
                              .startedBy.split(/(@\S+)/)
                              .filter(Boolean)}
                          >
                            {(part) =>
                              part.startsWith("@") ? <span class="rv-nowrap">{part}</span> : part
                            }
                          </For>
                        </td>
                        <td class="tiny" data-label="Status">
                          {line().displayLabel ?? RUN_STATUS_LABEL[line().status] ?? line().status}
                          {line().wasted ? " · didn't finish" : ""}
                        </td>
                        <td class="num tiny" data-label="Cost">
                          {costLabel(line().costKnown ? line().costUsd : null, line().status)}
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
          <StepButtons total={lines().length} steps={lineSteps} noun="attempts" />
        </Show>
        {/* Round 19: on a phone the method note folds under a summary; on a
            wider screen it is a plain paragraph (no hidden disclosure to get
            stuck closed after a resize). */}
        <Show when={isPhone()} fallback={<p class="tiny muted rv-spend-method">{spendMethod()}</p>}>
          <details class="tiny muted rv-spend-method">
            <summary>How spend is counted</summary>
            {spendMethod()}
          </details>
        </Show>
        <p class="tiny muted">
          <button
            type="button"
            class="text-link"
            onClick={() =>
              downloadText(
                fileName(),
                spendCsv(lines(), `${props.workspace}, ${span().label}`, {
                  note: truncationNote() || undefined,
                }),
                "text/csv",
              )
            }
            data-testid="spend-csv"
          >
            Download CSV (one row per attempt)
          </button>
        </p>
      </Show>
    </section>
  );
}

/**
 * An absent optional fact, kept as an empty row so every repository card
 * has the same fact rows and they line up across a row of cards (round 29).
 */
function FactSlot() {
  return (
    <>
      <dt class="rv-fact-slot" aria-hidden="true" />
      <dd class="rv-fact-slot" aria-hidden="true" />
    </>
  );
}

function RepositoryCard(props: {
  repo: ReviewRepository;
  runs: ReviewRun[];
  /** The workspace's list says this backend reports dismissals. */
  dismissalsReported?: boolean;
  /** Earlier attempts by run id (loaded for retried runs). */
  attempts?: Record<string, ReviewRunAttempt[]>;
  canManage: boolean;
  why: string;
  pausing: boolean;
  onEnabled: (next: boolean) => void;
  onReview: () => void;
}) {
  const last = () =>
    [...props.runs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const health = createMemo(() =>
    repositoryHealth(props.runs, reviewNow(), 7, props.attempts ?? {}),
  );
  const mode = () => props.repo.mode ?? "suggest";
  const trigger = () => props.repo.trigger ?? "auto";
  const installationProblem = () => needsAppPermission(props.repo);
  const noise = createMemo(() => repositoryNoise(props.runs, reviewNow()));
  return (
    <article
      class="rv-repo"
      classList={{ paused: !props.repo.enabled }}
      data-testid="review-repository"
      data-repository-id={props.repo.id}
    >
      {/* Three slots (intro, facts, actions) that every card has, so cards in
          a row line their facts and actions up (round 28). */}
      <div class="rv-repo-intro">
        <header class="rv-repo-head">
          <Github aria-hidden="true" />
          <ExternalLink
            href={`https://github.com/${props.repo.fullName}`}
            class="mono rv-repo-name"
          >
            {/* Owner small above the name: "ditto-assistant/dittobench-" then
              "starter-kit" was the wrap otherwise. */}
            <span class="rv-repo-name-parts" title={props.repo.fullName}>
              <Show when={props.repo.fullName.includes("/")}>
                <span class="rv-repo-owner">{props.repo.fullName.split("/")[0]}/</span>
              </Show>
              <span class="rv-repo-short">{props.repo.fullName.split("/").pop()}</span>
            </span>
          </ExternalLink>
        </header>
        <div class="rv-repo-chips">
          {/* Never "Active" when reviews can't run. */}
          <Chip
            tone={props.repo.enabled && !installationProblem() ? "green" : "amber"}
            dot
            data-testid="repo-state"
          >
            {/* One capability check (needsAppPermission) for the card and the
              Review a pull request dialog (round 13 copy D14). */}
            {!props.repo.enabled
              ? installationProblem()
                ? "Paused · needs app permission"
                : "Paused"
              : installationProblem()
                ? "Needs app permission"
                : "Active"}
          </Chip>
          <Chip tone={mode() === "autofix" ? "blue" : "paper"}>{MODE_LABEL[mode()]}</Chip>
          <Chip>{TRIGGER_LABEL[trigger()]}</Chip>
          {/* Suggest mode still lets anyone with write access make Ditto push. */}
          {/* Paused: @ditto fix is ignored too, so never "on" here. */}
          <Show
            when={
              props.repo.enabled && mode() === "suggest" && props.repo.allowFixCommand !== false
            }
          >
            <span data-testid="repo-fix-command">
              <Chip
                tone="amber"
                title={`Anyone with write access can comment @ditto fix to make Ditto push the posted fixes. ${fixCommandCost(trigger(), `at most ${formatUsd(props.repo.budgetCents / 100)} (the budget per run)`)} Turn it off under the repository's Triggers.`}
              >
                @ditto fix on
              </Chip>
            </span>
          </Show>
        </div>
        <Show
          when={props.repo.enabled}
          fallback={
            <p class="rv-command tiny muted" data-testid="paused-note" title={PAUSED_TEXT}>
              {PAUSED_SHORT}
              {props.canManage && installationProblem()
                ? " Reviews can't run until the GitHub App is reinstalled with pull request write access; then resume it here."
                : ""}
            </p>
          }
        >
          <Show when={trigger() === "mention"}>
            <MentionCommand />
          </Show>
        </Show>
      </div>
      <div class="rv-repo-body">
        <dl class="rv-repo-facts">
          <dt>Health</dt>
          <dd data-testid="repo-health">
            <Show
              when={healthLine(health())}
              fallback={
                installationProblem() ? (
                  <span class="rv-warn-inline">
                    blocked: the GitHub App can't post here (see above)
                  </span>
                ) : (
                  <span class="muted">no failures in the last 7 days, nothing waiting</span>
                )
              }
            >
              {(line) => (
                <AppLink
                  class={health().failed || health().stuck ? "rv-warn-inline" : ""}
                  href={`/review?repo=${encodeURIComponent(props.repo.id)}${health().failed ? "&status=failed" : ""}`}
                  onClick={() => requestRunsScroll()}
                >
                  {line()}
                </AppLink>
              )}
            </Show>
          </dd>
          {/* Lead D6: how often people push back on this repository's findings. */}
          {/* On every repository where the backend reports dismissals, zero
            included (round 13 flow: "router-api has no such line"). */}
          <Show
            when={props.dismissalsReported || reviewDataAvailable(props.runs).dismissals}
            fallback={<FactSlot />}
          >
            <dt>Pushback</dt>
            <dd data-testid="repo-noise">
              <Show
                when={noise().onGitHub}
                fallback={<span class="muted">No findings on GitHub in the last 7 days</span>}
              >
                {noise().pushback} of {noise().onGitHub} findings on GitHub{" "}
                {noise().withFeedback ? "dismissed or voted wrong" : "dismissed"} in the last 7 days
                ({Math.round(noise().share * 100)}%)
              </Show>
              <Show when={noise().noisy}>
                {" "}
                <Chip
                  tone="amber"
                  title="A quarter or more of its findings were pushed back on: check its thresholds and instructions."
                >
                  Noisy
                </Chip>
              </Show>
            </dd>
          </Show>
          <dt>Last review</dt>
          <dd>
            <Show when={last()} fallback={<span class="muted">No reviews yet</span>}>
              {(run) => (
                <AppLink href={`/review/runs/${encodeURIComponent(run().id)}`}>
                  #{run().prNumber} · {reviewRelative(run().createdAt, "never", reviewNow())}
                </AppLink>
              )}
            </Show>
          </dd>
          <dt>Budget</dt>
          <dd>
            {formatUsd(props.repo.budgetCents / 100)} per run ·{" "}
            {props.repo.scaleReviewWindow
              ? `by PR size, up to ${props.repo.maxMinutes} min`
              : `${props.repo.maxMinutes} min`}
          </dd>
          <Show
            when={typeof props.repo.monthlyBudgetUsd === "number" ? props.repo : undefined}
            fallback={<FactSlot />}
          >
            {(repo) => (
              <>
                <dt>Monthly</dt>
                <dd data-testid="repo-monthly-budget">
                  {formatUsd(repo().monthlyBudgetUsd!)} budget
                  <Show when={typeof repo().spend?.monthSpentUsd === "number"}>
                    {" · "}
                    {reviewUsd(repo().spend!.monthSpentUsd!)} spent
                  </Show>
                  <Show when={repo().monthlyBudgetUsd! < repo().budgetCents / 100}>
                    <span class="rv-warn-inline" data-testid="repo-budget-blocks">
                      {" · "}below one review's budget: every review is skipped
                    </span>
                  </Show>
                  <Show
                    when={
                      repo().monthlyBudgetUsd! >= repo().budgetCents / 100 &&
                      repo().spend?.limitReached
                    }
                  >
                    <span class="rv-warn-inline" data-testid="repo-cap-reached">
                      {" · "}no room for another review: new reviews are skipped
                    </span>
                  </Show>
                </dd>
              </>
            )}
          </Show>
        </dl>
        <Show when={props.repo.lastError}>
          <div class="rv-repo-error" role="status" data-testid="repo-error">
            <p>{props.repo.lastError}</p>
            <Show when={installationProblem()}>
              <a href={INSTALLATIONS_URL} target="_blank" rel="noopener noreferrer">
                Reinstall the GitHub App
              </a>
            </Show>
          </div>
        </Show>
      </div>
      <footer class="rv-repo-foot">
        <Switch
          checked={props.repo.enabled}
          onChange={props.onEnabled}
          // Pausing and resuming ask first: the switch shows the saved state
          // until it changes, so Cancel leaves it as it was.
          requestOnly
          // Saving keeps the switch enabled (busy): disabling it would drop
          // keyboard focus to the page.
          disabled={!props.canManage}
          busy={props.pausing}
          label={props.repo.enabled ? "Reviews on" : "Reviews paused"}
          ariaLabel={`Reviews for ${props.repo.fullName}`}
          hint={props.canManage ? undefined : props.why}
          name={`enabled-${props.repo.id}`}
        />
        <div class="cluster">
          <Show when={props.canManage}>
            <Pill
              size="sm"
              tone="ghost"
              onClick={props.onReview}
              aria-label={`Review a pull request in ${props.repo.fullName}`}
            >
              Review a PR
            </Pill>
          </Show>
          <AppLink
            class="pill sm"
            href={`/review/repositories/${encodeURIComponent(props.repo.id)}`}
            data-testid="review-configure"
            aria-label={`${props.canManage ? "Configure" : "View settings for"} ${props.repo.fullName}`}
          >
            {props.canManage ? "Configure" : "View settings"}
          </AppLink>
        </div>
      </footer>
    </article>
  );
}

// Ten rows, then "Show more": a long table pushed everything after it screens away.
const PAGE = 10;
const PHONE_PAGE = 5;
const SPEND_ROWS_PHONE = 4;

/** Whether rows' costs rounded one by one add up to something other than their exact total. */
function centsDrift(runs: readonly ReviewRun[]): boolean {
  const costs = runs.map(runCostUsd).filter((c): c is number => typeof c === "number" && c > 0);
  const cents = (usd: number) => Math.round((usd + 1e-12) * 100);
  return (
    costs.length > 1 &&
    costs.reduce((sum, c) => sum + cents(c), 0) !== cents(costs.reduce((sum, c) => sum + c, 0))
  );
}

/** A stuck run's note in its row. */
function stuckRowText(stuck: NonNullable<ReturnType<typeof stuckInfo>>): string {
  if (stuck.kind === "queued") return `queued ${stuck.minutes} min: open it for what to do`;
  return stuck.limit === null
    ? `running ${stuck.minutes} min, past any time limit`
    : `running ${stuck.minutes} min, past its ${stuck.limit} min limit`;
}

function RunsTable(props: {
  runs: ReviewRun[];
  /** Earlier attempts by run id (their comments stand after a stricter re-review). */
  attempts?: Record<string, ReviewRunAttempt[]>;
  repositories: ReviewRepository[];
  /** Repository names, removed ones included (`repositoryNames`). */
  names?: Record<string, string>;
  filters?: RunFilters;
  onFiltersChange?: (filters: RunFilters) => void;
  /** Open Review a pull request at this number (a search that found no review). */
  onReviewPr?: (ref: string) => void;
  /** The viewer's GitHub login (backend GitHub status): offers "My pull requests". */
  viewerLogin?: string;
}) {
  let anchor: HTMLDivElement | undefined;
  /** Newest first, or by how many findings each review has (triage: the most first). */
  const [order, setOrder] = createSignal<"started" | "findings">("started");
  // Arrived from "found in another workspace", or "See those runs": show the
  // matches, not wherever the page happened to be.
  const scrollToTable = () => {
    if (!consumeRunsScroll()) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (typeof anchor?.scrollIntoView === "function")
          anchor.scrollIntoView({ block: "start", behavior: scrollBehavior() });
        // Focus follows: the next Tab continues in the filtered list.
        if (anchor) {
          if (!anchor.hasAttribute("tabindex")) anchor.setAttribute("tabindex", "-1");
          anchor.focus({ preventScroll: true });
        }
        // What sits above the tabs (Needs you, the figures) can land after
        // this, as a switched workspace loads: line the table up once more.
        // Wait for the page's own (smooth) scroll to come to rest; any scroll
        // after that is the reader's (wheel, keys, a scrollbar drag) or the
        // browser's scroll anchoring, and in both cases the table stays put.
        let moved = false;
        let settledY: number | undefined;
        let settledTop: number | undefined;
        let lastY = window.scrollY;
        let still = 0;
        let done = false;
        // Input during the settling counts too: a scrollbar drag cannot be
        // seen this way, but a wheel, key or touch can.
        const input = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
        const onInput = () => (moved = true);
        for (const type of input) window.addEventListener(type, onInput, { passive: true });
        const watch = () => {
          if (done) return;
          const y = window.scrollY;
          if (y !== lastY) {
            lastY = y;
            still = 0;
            if (settledY !== undefined) moved = true;
          } else if (settledY === undefined && ++still >= 5) {
            settledY = y;
            settledTop = anchor?.getBoundingClientRect().top;
          }
          requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
        setTimeout(() => {
          done = true;
          for (const type of input) window.removeEventListener(type, onInput);
          if (moved || settledTop === undefined) return;
          const now = anchor?.getBoundingClientRect().top;
          if (now === undefined || Math.abs(now - settledTop) < 24) return;
          if (typeof anchor?.scrollIntoView === "function")
            anchor.scrollIntoView({ block: "start", behavior: scrollBehavior() });
        }, 350);
      }),
    );
  };
  onMount(scrollToTable);
  createEffect(on(runsScrollTick, scrollToTable, { defer: true }));
  const enabled = () => props.repositories.filter((repo) => repo.enabled);
  const emptyDescription = () => {
    const live = enabled();
    if (!props.repositories.length)
      return "Reviews appear here once a repository is added. Open pull requests are checked about once a minute.";
    if (!live.length) {
      // A new repository starts paused (round 13 evaluator D1): say which,
      // and the one step that starts reviews.
      const paused = props.repositories.map((repo) => repo.fullName).join(", ");
      return `${paused} ${props.repositories.length === 1 ? "is" : "are"} set up and paused, so nothing is reviewed or posted yet. Turn reviews on in ${props.repositories.length === 1 ? "its" : "their"} settings when they look right: a paused repository isn't reviewed from here either.`;
    }
    const names = live.map((repo) => repo.fullName).join(", ");
    return live.every((repo) => repo.trigger === "mention")
      ? `${names} ${live.length === 1 ? "reviews" : "review"} only when mentioned: comment @ditto review on a pull request, or start one here with Review a pull request.`
      : `${names} ${live.length === 1 ? "is" : "are"} set up. Ditto checks open pull requests about once a minute; the first review appears after the next push to one, or start one now with Review a pull request.`;
  };
  const [local, setLocal] = createSignal<RunFilters>(emptyRunFilters());
  const filters = () => props.filters ?? local();
  // Round 24 phone: ten run cards took two and a half screens; five on a
  // phone, ten from tablet up.
  const page = () => (isPhone() ? PHONE_PAGE : PAGE);
  const [grown, setGrown] = createSignal<number | null>(null);
  const limit = () => grown() ?? page();
  const patch = (next: Partial<RunFilters>) => {
    const merged = { ...filters(), ...next };
    if (props.onFiltersChange) props.onFiltersChange(merged);
    else setLocal(merged);
    setGrown(null);
  };
  const sorted = createMemo(() =>
    [...props.runs].sort(
      (a, b) =>
        (order() === "findings" ? runCounts(b).findings - runCounts(a).findings : 0) ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt),
    ),
  );
  const repoNames = createMemo(() => ({
    ...Object.fromEntries(
      Object.entries(props.names ?? {}).map(([id, name]) => [
        id,
        name.replace(/ \(removed\)$/, ""),
      ]),
    ),
    ...Object.fromEntries(props.repositories.map((repo) => [repo.id, repo.fullName])),
  }));
  const visible = createMemo(() => filterRuns(sorted(), filters(), repoNames(), reviewNow()));
  const authors = createMemo(() =>
    [...new Set(props.runs.map((run) => run.prAuthor ?? "").filter(Boolean))].sort(),
  );
  const repoName = (id: string) =>
    props.names?.[id] ??
    props.repositories.find((repo) => repo.id === id)?.fullName ??
    "Removed repository";
  const active = () => JSON.stringify(filters()) !== JSON.stringify(emptyRunFilters());
  const activeCount = () =>
    Object.entries(filters()).filter(([key, value]) => key !== "query" && value).length;
  const [filtersOpen, setFiltersOpen] = createSignal(false);
  return (
    <Show
      when={props.runs.length}
      fallback={
        <EmptyState
          icon={<GitPullRequest />}
          title="No reviews yet"
          description={emptyDescription()}
        />
      }
    >
      <div class="stack-sm" ref={(el) => (anchor = el)} data-testid="runs-table">
        <div
          class="toolbar rv-run-filters"
          role="search"
          aria-label="Filter reviews"
          data-open={filtersOpen() ? "true" : undefined}
        >
          <label class="search">
            <Search aria-hidden="true" />
            <Input
              type="search"
              placeholder="repo#482, title, @author or commit"
              aria-label="Search reviews by pull request (482, repo#482, owner/repo#482), title, author or commit"
              value={filters().query}
              onInput={(event) => patch({ query: event.currentTarget.value })}
              data-testid="runs-search"
            />
          </label>
          <button
            type="button"
            class="rv-filters-toggle"
            aria-expanded={filtersOpen()}
            onClick={() => setFiltersOpen(!filtersOpen())}
            data-testid="runs-filters-toggle"
          >
            Filters
            <Show when={activeCount()}>
              <span class="rv-filters-count num" aria-label={`${activeCount()} active`}>
                {activeCount()}
              </span>
            </Show>
          </button>
          <div class="rv-filter-selects">
            <Select
              aria-label="Repository"
              value={filters().repositoryId}
              onChange={(event) => patch({ repositoryId: event.currentTarget.value })}
              options={[
                { value: "", label: "All repositories" },
                ...props.repositories.map((repo) => ({ value: repo.id, label: repo.fullName })),
                // Removed repositories whose runs are still listed: filterable too.
                ...[...new Set(props.runs.map((run) => run.repositoryId))]
                  .filter((id) => !props.repositories.some((repo) => repo.id === id))
                  .map((id) => ({ value: id, label: repoName(id) })),
              ]}
            />
            <Select
              aria-label="Status"
              value={filters().status}
              onChange={(event) => patch({ status: event.currentTarget.value })}
              options={[
                { value: "", label: "Any status" },
                ...Object.entries(RUN_STATUS_LABEL).map(([value, label]) => ({ value, label })),
                // The list row's "Stuck in queue" / "Probably stuck" (displayStatus):
                // a stuck run is here, not under Queued or Running.
                { value: STUCK, label: "Stuck (queued or running too long)" },
                { value: UNFINISHED, label: "Didn't finish (spend with no full review)" },
              ]}
            />
            <Select
              aria-label="Severity"
              value={filters().severity}
              onChange={(event) =>
                patch({ severity: event.currentTarget.value as RunFilters["severity"] })
              }
              options={[
                { value: "", label: "Any result" },
                { value: "critical", label: "Critical findings" },
                { value: "high", label: "High or worse" },
                { value: "medium", label: "Medium or worse" },
                { value: "any", label: "Any posted finding" },
                { value: "none", label: "Clean reviews" },
                { value: "withheld", label: "Has findings not on GitHub" },
              ]}
            />
            <Select
              aria-label="Trigger"
              value={filters().trigger}
              onChange={(event) => patch({ trigger: event.currentTarget.value })}
              options={[
                { value: "", label: "Any trigger" },
                ...Object.entries(RUN_TRIGGER_LABEL).map(([value, label]) => ({ value, label })),
              ]}
            />
            <Select
              aria-label="Author"
              value={filters().author}
              onChange={(event) => patch({ author: event.currentTarget.value })}
              options={[
                { value: "", label: "Any author" },
                // Only with the viewer's own login from the backend; never guessed.
                ...(props.viewerLogin
                  ? [
                      {
                        value: props.viewerLogin,
                        label: `My pull requests (@${props.viewerLogin})`,
                      },
                    ]
                  : []),
                ...authors()
                  .filter((author) => author !== props.viewerLogin)
                  .map((author) => ({ value: author, label: `@${author}` })),
              ]}
            />
            {/* The cards hide the table's heading, and its Findings sort with
                it (round 31, 390px): the same choice, as a select. */}
            <div class="rv-phone-sort">
              <Select
                aria-label="Sort"
                value={order()}
                onChange={(event) =>
                  setOrder(event.currentTarget.value === "findings" ? "findings" : "started")
                }
                options={[
                  { value: "started", label: "Newest first" },
                  { value: "findings", label: "Most findings first" },
                ]}
                data-testid="runs-sort"
              />
            </div>
          </div>
          {/* Round 14 M3: any date (the newest 100), not the 7 days the KPIs count. */}
          <span
            class="count"
            data-testid="runs-count"
            title="Every loaded review, newest first (up to 100)"
          >
            {visible().length} of {props.runs.length} · any date
          </span>
          <Show when={active()}>
            <button
              type="button"
              class="text-link rv-clear"
              onClick={() => patch(emptyRunFilters())}
            >
              Clear
            </button>
          </Show>
        </div>
        <Show
          when={visible().length}
          fallback={
            <NoMatch
              filters={filters()}
              repositories={props.repositories}
              onReviewPr={props.onReviewPr}
              viewerLogin={props.viewerLogin}
            />
          }
        >
          <div class="table-wrap rv-table-wrap">
            <table class="table rv-runs">
              <thead>
                <tr>
                  <th scope="col">Pull request</th>
                  <th scope="col">Status</th>
                  <th scope="col" aria-sort={order() === "findings" ? "descending" : "none"}>
                    <button
                      type="button"
                      class="rv-sort-head"
                      onClick={() => setOrder(order() === "findings" ? "started" : "findings")}
                      title={
                        order() === "findings"
                          ? "Sorted by findings, most first: select to sort by start again"
                          : "Sort by findings, most first"
                      }
                      data-testid="sort-by-findings"
                    >
                      Findings{order() === "findings" ? " ↓" : ""}
                    </button>
                  </th>
                  <th scope="col" class="rv-col-trigger">
                    Trigger
                  </th>
                  <th scope="col">Cost · time</th>
                  {/* When the review was requested (queued): the run page says
                      "Requested" for the same moment, and "Started" only for
                      when a runner picked it up. */}
                  <th scope="col" class="rv-col-requested" data-testid="runs-started-head">
                    Requested
                  </th>
                </tr>
              </thead>
              <tbody>
                <For each={visible().slice(0, limit())}>
                  {(run) => {
                    // The run page's counts: its own settings (read from the
                    // detail where the list lacks them) and the comments an
                    // earlier review of the PR left, so the row and the page agree.
                    const counts = () =>
                      runCounts(
                        run,
                        undefined,
                        undefined,
                        earlierCommentMarkers(props.runs, run, props.attempts),
                      );
                    const href = `/review/runs/${encodeURIComponent(run.id)}`;
                    return (
                      <tr data-testid="review-run-row" data-run-id={run.id}>
                        <td class="rv-run-pr">
                          <div class="rv-run-pr-grid">
                            <AppLink href={href} class="rv-run-link">
                              <span class="rv-run-repo-line">
                                <span class="mono rv-run-repo">
                                  {repoName(run.repositoryId).split("/").pop()} #{run.prNumber}
                                </span>
                                <span class="tiny rv-run-repo-sub">
                                  {run.prAuthor ? `@${run.prAuthor} · ` : ""}
                                  <span title="Head commit">{run.headSha.slice(0, 7)}</span>
                                </span>
                              </span>
                              <span class="rv-run-title" title={run.prTitle || undefined}>
                                {run.prTitle || `Pull request #${run.prNumber}`}
                              </span>
                            </AppLink>
                            <span class="tiny muted rv-run-sub">
                              <Show when={run.prAuthor}>@{run.prAuthor} · </Show>
                              <span class="mono" title="Head commit">
                                {run.headSha.slice(0, 7)}
                              </span>
                            </span>
                          </div>
                        </td>
                        <td data-label="Status">
                          <RunStatusChip display={displayStatus(run, reviewNow())} />
                          {/* backend#3118: the verdict in the run page's words. */}
                          <Show when={verdictLabel(run.result?.verdict)}>
                            {(v) => (
                              <span
                                class="tiny rv-run-verdict"
                                data-testid="run-row-verdict"
                                data-verdict={v().key}
                                title={v().detail}
                              >
                                {" "}
                                {v().short}
                              </span>
                            )}
                          </Show>
                          {/* At tablet width (and 175% zoom) the trigger column folds
                              in here, so Started stays in view without scrolling. */}
                          <span class="tiny muted rv-trigger-inline">
                            {RUN_TRIGGER_LABEL[runTrigger(run)]}
                            <span class="rv-requested-inline">
                              {" · "}
                              <time
                                datetime={run.createdAt}
                                title={`Requested ${reviewTime(run.createdAt)}`}
                              >
                                {reviewRelative(run.createdAt, "never", reviewNow())}
                              </time>
                            </span>
                          </span>
                          <Show when={skippedTests(run.result)}>
                            <span class="tiny muted" data-testid="run-row-large-pr">
                              {" "}
                              large PR · test files skipped
                            </span>
                          </Show>
                          <Show when={stuckInfo(run, runLimits(run).maxMinutes, reviewNow())}>
                            {(stuck) => (
                              <span
                                class="tiny rv-row-stuck"
                                data-testid="run-row-stuck"
                                title={stuckRowText(stuck())}
                              >
                                {stuckRowText(stuck())}
                              </span>
                            )}
                          </Show>
                        </td>
                        <td data-label="Findings">
                          <span class="rv-run-findings" data-findings={counts().findings}>
                            <SeverityBadge severity={counts().maxSeverity} />
                            <span class="tiny rv-run-counts">
                              <For each={countsLine(counts()).split(" · ")}>
                                {(part, i) => (
                                  <>
                                    {i() ? " · " : ""}
                                    <span class="rv-count-part">{part}</span>
                                  </>
                                )}
                              </For>
                            </span>
                          </span>
                        </td>
                        <td data-label="Trigger" class="tiny rv-col-trigger">
                          {RUN_TRIGGER_LABEL[runTrigger(run)]}
                          <Show when={attemptCount(run)}>
                            {(n) => <span class="muted"> · attempt {n() + 1}</span>}
                          </Show>
                        </td>
                        <td data-label="Cost · time" class="tiny num rv-run-cost">
                          {costLabel(runCostUsd(run), run.status)}
                          <Show when={runDurationSeconds(run) !== null}>
                            <span class="muted rv-run-time">
                              <span class="rv-run-sep"> · </span>
                              {formatDuration(runDurationSeconds(run))}
                            </span>
                          </Show>
                        </td>
                        <td data-label="Requested" class="tiny rv-run-started rv-col-requested">
                          <time
                            datetime={run.createdAt}
                            title={`${reviewTime(run.createdAt)} (${reviewUtcTime(run.createdAt)})`}
                          >
                            {reviewRelative(run.createdAt, "never", reviewNow())}
                          </time>
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
          <div class="cluster">
            <Show when={visible().length > limit()}>
              <Pill size="sm" tone="ghost" onClick={() => setGrown(limit() + page())}>
                Show {Math.min(page(), visible().length - limit())} more
              </Pill>
            </Show>
            {/* A way back: a long list otherwise left the next section far below. */}
            <Show when={grown() !== null && visible().length > page()}>
              <Pill
                size="sm"
                tone="ghost"
                onClick={() => {
                  setGrown(null);
                  anchor?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
                }}
                data-testid="runs-show-fewer"
              >
                Show fewer
              </Pill>
            </Show>
          </div>
          {/* Round 14 H2: each cost is rounded on its own, so a column of them
              can differ from a total (which adds the exact amounts) by a cent. */}
          <Show when={centsDrift(visible())}>
            <p class="tiny muted" data-testid="runs-cost-rounding">
              Each review's cost is rounded to the cent, so adding these can differ by a cent or two
              from a total, which adds the exact amounts. The spend CSV has six places.
            </p>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

type ManualProps = {
  initialRepositoryId: string;
  /** A pull request number or link to start from (a search that found no review). */
  initialRef?: string;
  repositories: ReviewRepository[];
  runs: ReviewRun[];
  /** Repository names, removed ones included (`repositoryNames`). */
  names: Record<string, string>;
  companyId: string;
  connected: boolean;
  onConnect: () => void;
  /** Open the Add form, with the repository a pasted link names when there is one. */
  onAddRepository: (fullName?: string) => void;
  onStarted: (runId: string) => Promise<void>;
};

function ManualReviewDialog(props: ManualProps & { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={props.open} onClose={props.onClose} title="Review a pull request" wide>
      <Show when={props.open}>
        <ManualReviewBody {...props} />
      </Show>
    </Dialog>
  );
}

function ManualReviewBody(props: ManualProps) {
  const auth = useAuth();
  const access = useReviewAccess();
  const [repositoryId, setRepositoryId] = createSignal(
    props.initialRepositoryId || (props.repositories.length === 1 ? props.repositories[0]!.id : ""),
  );
  const [query, setQuery] = createSignal("");
  const [ref, setRef] = createSignal(props.initialRef ?? "");
  const [starting, setStarting] = createSignal<number | null>(null);
  const [error, setError] = createSignal("");
  const pulls = useQuery(() => ({
    queryKey: ["review-pulls", props.companyId, repositoryId()],
    queryFn: () => reviewAPI.pulls(props.companyId, repositoryId()),
    enabled: Boolean(repositoryId()),
  }));
  // Retained: the typed-number warning reads the list outside the QueryView.
  const pullList = createRetainedQuery({
    query: pulls,
    scope: () => `${props.companyId}:${repositoryId()}`,
  });
  const repository = () => props.repositories.find((repo) => repo.id === repositoryId());
  /**
   * The chosen repository is paused. The backend refuses a manual review of
   * it (409 "Resume reviews for this repository first"), so nothing here
   * offers one.
   */
  const paused = () => repository()?.enabled === false;
  /** A finished review of this pull request at its current head, if one exists. */
  const reviewedAtHead = (number: number, headSha?: string) => {
    const head =
      headSha ?? (pullList.data()?.pulls ?? []).find((pull) => pull.number === number)?.headSha;
    return head
      ? earlierReviewOfHead(
          props.runs,
          { repositoryId: repositoryId(), prNumber: number, headSha: head },
          props.names,
        )
      : undefined;
  };
  /**
   * This repository was removed once and added again, but its earlier runs
   * are gone (the backend deletes them with the repository): nothing here can
   * show them, but Ditto's comments are still on GitHub and are not re-posted.
   */
  const historyRemoved = () => {
    const name = repository()?.fullName.toLowerCase();
    if (!name) return false;
    const removedIds = Object.entries(props.names)
      .filter(([, n]) => n.toLowerCase() === `${name} (removed)`)
      .map(([id]) => id);
    return (
      removedIds.length > 0 && !props.runs.some((run) => removedIds.includes(run.repositoryId))
    );
  };
  // What a review costs now, with the endpoint's current model: the earlier
  // review may have run on a much cheaper one.
  const endpoints = useQuery(() => ({
    queryKey: ["review-endpoints", auth.user()?.userID ?? "", props.companyId],
    queryFn: () => inferenceAPI.list(props.companyId),
  }));
  const endpointList = createRetainedQuery({ query: endpoints, scope: () => props.companyId });
  const catalog = useModelCatalog();
  /** The most a review started here can cost (`reviewBound`): its budget, on most routes. */
  const bound = () => {
    const repo = repository();
    const ep = (endpointList.data()?.endpoints ?? []).find((e) => e.id === repo?.endpointId);
    const row = ep?.model ? catalog.index().byId.get(ep.model) : undefined;
    return reviewBound((repo?.budgetCents ?? 100) / 100, {
      priced: isPriced({ ready: catalog.ready(), row: ep?.model ? row : undefined }),
      billingMode: ep?.billingMode,
    });
  };
  const nowCost = () => {
    const repo = repository();
    const model = (endpointList.data()?.endpoints ?? []).find(
      (ep) => ep.id === repo?.endpointId,
    )?.model;
    const row = model ? catalog.index().byId.get(model) : undefined;
    if (!repo || !row || row.inputPerMillion === null || row.outputPerMillion === null) return null;
    const e = reviewEstimateFor(
      props.runs.filter((run) => run.repositoryId === repo.id),
      { inputPerMillion: row.inputPerMillion, outputPerMillion: row.outputPerMillion },
      repo.budgetCents / 100,
      model!,
    );
    return {
      usd: e.perReviewUsd,
      // Where "about" comes from, in the same words as the settings page.
      basis:
        e.basis === "actual"
          ? e.samples === 1
            ? "what its last review on this model was billed"
            : `the median of what its last ${e.samples} reviews on this model were billed`
          : e.basis === "history"
            ? `its last ${e.samples} ${e.samples === 1 ? "review's" : "reviews'"} tokens at this model's prices`
            : "a typical review's tokens at this model's prices",
      model: row.name || model!,
      budget: repo.budgetCents / 100,
    };
  };
  const AlreadyReviewed = (p: { number: number; headSha?: string }) => (
    <Show when={reviewedAtHead(p.number, p.headSha)}>
      {(run) => (
        <span class="rv-reviewed tiny" data-testid="already-reviewed">
          Already reviewed at <span class="mono">{run().headSha.slice(0, 7)}</span> (
          {reviewRelative(run().createdAt, "earlier", reviewNow())},{" "}
          {costLabel(runCostUsd(run()), run().status)}).{" "}
          <AppLink href={`/review/runs/${encodeURIComponent(run().id)}`}>Open it</AppLink>.
          Reviewing again spends a new budget and won't re-post findings already on GitHub
          <Show when={nowCost()} fallback=".">
            {(now) => (
              <span data-testid="already-reviewed-now">
                : about {formatEstimateUsd(now().usd)} now with {now().model} (budget{" "}
                {formatUsd(now().budget)}).
              </span>
            )}
          </Show>
        </span>
      )}
    </Show>
  );
  /** A queued or running review of this pull request, if one exists. */
  const inFlight = (number: number) =>
    props.runs.find(
      (run) => run.repositoryId === repositoryId() && run.prNumber === number && isLive(run.status),
    );
  const filtered = (list: ReviewPull[]) => {
    const q = query().trim().toLowerCase().replace(/^#/, "");
    return q
      ? list.filter(
          (pull) =>
            String(pull.number).startsWith(q) ||
            pull.title.toLowerCase().includes(q) ||
            pull.author.toLowerCase().includes(q),
        )
      : list;
  };
  const parsed = createMemo(() => parsePullRef(ref()));
  const refProblem = () => {
    if (!ref().trim()) return "";
    const value = parsed();
    if (!value) {
      const digits = /(\d+)\D*$/.exec(ref().trim())?.[1] ?? "";
      if (digits && (digits.length > 10 || Number(digits) > MAX_PR_NUMBER || Number(digits) === 0))
        return `${digits.length > 16 ? `${digits.slice(0, 12)}…` : digits} is not a pull request number: GitHub numbers are whole numbers from 1 to ${MAX_PR_NUMBER.toLocaleString()}.`;
      return "Enter a PR number like 482, router-api#482 or owner/repo#482, or paste a github.com pull request link.";
    }
    if (value.fullName || value.repoName) {
      const match = byRef(value);
      if (!match)
        return `${value.fullName ?? value.repoName} is not set up for Ditto Review in this workspace.`;
    }
    return "";
  };
  /** The repository a typed reference names: owner/repo, or a repo name that is unique here. */
  const byRef = (value: { fullName?: string; repoName?: string }) => {
    if (value.fullName)
      return props.repositories.find(
        (repo) => repo.fullName.toLowerCase() === value.fullName!.toLowerCase(),
      );
    const named = props.repositories.filter(
      (repo) => repo.fullName.split("/").pop()?.toLowerCase() === value.repoName?.toLowerCase(),
    );
    return named.length === 1 ? named[0] : undefined;
  };
  const [linkSwitched, setLinkSwitched] = createSignal("");
  const onRef = (text: string) => {
    setRef(text);
    setError("");
    const value = parsePullRef(text);
    if (value?.fullName || value?.repoName) {
      const match = byRef(value);
      if (match && match.id !== repositoryId()) {
        // Say so: a pasted link silently changing the repository was confusing.
        setLinkSwitched(repository()?.fullName ?? "");
        setRepositoryId(match.id);
      }
    } else setLinkSwitched("");
  };
  const start = async (number: number) => {
    // A review that can't post is never started (or charged).
    if (starting() !== null || !repositoryId() || needsAppPermission(repository()) || paused())
      return;
    setStarting(number);
    setError("");
    try {
      const { runId, alreadyReviewed, status } = await reviewAPI.reviewPull(
        props.companyId,
        repositoryId(),
        number,
      );
      if (status === "skipped")
        // Refused by a spend cap before any model was called: say so, not "queued".
        toast.error(
          `The review of #${number} was skipped before any model was called: a spending limit has no room. Its page says which, and what to raise.`,
        );
      else
        toast.success(
          alreadyReviewed
            ? `Reviewing #${number} again${alreadyReviewed.attempt ? `: the earlier review is attempt ${alreadyReviewed.attempt}` : ""}. It spends a new budget.`
            : `Review queued for #${number}`,
        );
      await props.onStarted(runId);
    } catch (cause) {
      const status = (cause as { status?: number }).status;
      setError(
        status === 404
          ? `PR #${number} was not found in ${repository()?.fullName ?? "this repository"}, or it is not open. Check the number, or reopen the pull request.`
          : reviewSaveProblem(cause),
      );
    } finally {
      setStarting(null);
    }
  };
  const InFlight = (p: { number: number }) => (
    <Show when={inFlight(p.number)}>
      {(run) => (
        <span class="rv-inflight" data-testid="review-in-flight">
          Already {run().status === "queued" ? "queued" : "running"} ·{" "}
          <AppLink href={`/review/runs/${encodeURIComponent(run().id)}`}>View run</AppLink>
        </span>
      )}
    </Show>
  );
  return (
    <div class="stack" data-testid="manual-review">
      <Show
        when={props.repositories.length}
        fallback={
          <EmptyState
            icon={<GitPullRequest />}
            title={props.connected ? "Add a repository first" : "Connect GitHub first"}
            description={
              props.connected
                ? "A manual review runs with a repository's settings and budget, so add the repository first."
                : "Ditto needs the GitHub App on your repositories before it can review them."
            }
            action={
              props.connected ? (
                <Pill tone="coral" onClick={() => props.onAddRepository()}>
                  Add repository
                </Pill>
              ) : (
                <Pill tone="coral" onClick={props.onConnect}>
                  Connect GitHub
                </Pill>
              )
            }
          />
        }
      >
        <Field label="Repository">
          <Select
            value={repositoryId()}
            onChange={(event) => {
              setRepositoryId(event.currentTarget.value);
              setLinkSwitched("");
              setQuery("");
              setError("");
            }}
            placeholder="Choose a repository"
            options={props.repositories.map((repo) => ({
              value: repo.id,
              label: `${repo.fullName}${repo.enabled ? "" : " (paused)"}`,
            }))}
            data-testid="manual-review-repository"
          />
        </Field>
        <Show when={repository() && !needsAppPermission(repository())}>
          <p class="tiny rv-manual-cost" data-testid="manual-cost">
            <Show
              when={nowCost()}
              fallback={
                <>
                  Each review is billed to this repository's review endpoint:{" "}
                  {bound().capped ? `${bound().label}.` : bound().label}
                </>
              }
            >
              {(now) => (
                <>
                  Each review here costs about {formatEstimateUsd(now().usd)} with {now().model} (
                  {now().basis}), and{" "}
                  {bound().capped ? `${bound().label} (its budget)` : bound().text}, billed to{" "}
                  {access.workspaceName()}
                  {access.role() ? ` (your role: ${access.role()})` : ""}.
                </>
              )}
            </Show>
          </p>
        </Show>
        <OverLimitNotice
          state={limitState(
            repository(),
            (endpointList.data()?.endpoints ?? []).find((ep) => ep.id === repository()?.endpointId),
          )}
          subject="A review started here"
          testid="manual-over-limit"
          canManage={access.canManage()}
          budgetHref={
            repository()
              ? `/review/repositories/${encodeURIComponent(repository()!.id)}#review-monthly-budget`
              : undefined
          }
        />
        <Show when={historyRemoved()}>
          <p class="tiny rv-warn" data-testid="history-removed">
            Earlier reviews of {repository()?.fullName} were removed with the repository, so they
            are not listed here. Ditto still won't re-post comments that are already on GitHub.
          </p>
        </Show>
        <Show when={linkSwitched()}>
          {(from) => (
            <p class="tiny muted" data-testid="manual-link-switched">
              The link is for {repository()?.fullName}, so the repository changed from {from()}.
            </p>
          )}
        </Show>
        <Show when={needsAppPermission(repository())}>
          <div class="rv-warn tiny" role="alert" data-testid="manual-app-permission">
            <p>
              Ditto can't review {repository()?.fullName} now: {repository()?.lastError} Nothing is
              started or charged until the app has its permissions again.
            </p>
            <a href={INSTALLATIONS_URL} target="_blank" rel="noopener noreferrer">
              Reinstall the GitHub App
            </a>
          </div>
        </Show>
        <Show when={paused() && !needsAppPermission(repository())}>
          <p class="tiny rv-warn" data-testid="manual-paused">
            Reviews are paused on {repository()?.fullName}, so Ditto won't review it from here
            either. Resume reviews for this repository first
            {access.canManage() ? (
              <>
                {" "}
                in its{" "}
                <AppLink href={`/review/repositories/${encodeURIComponent(repository()!.id)}`}>
                  settings
                </AppLink>
                .
              </>
            ) : (
              "; a workspace manager can do that."
            )}
          </p>
        </Show>
        <form
          class="rv-ref"
          onSubmit={(event) => {
            event.preventDefault();
            const value = parsed();
            if (value && !refProblem()) void start(value.number);
          }}
        >
          <Field label="Pull request number or link">
            <Input
              value={ref()}
              onInput={(event) => onRef(event.currentTarget.value)}
              placeholder="482 or https://github.com/owner/repo/pull/482"
              aria-invalid={Boolean(refProblem() || error())}
              aria-describedby={
                refProblem() ? "manual-review-problem" : error() ? "manual-review-error" : undefined
              }
              data-testid="manual-review-ref"
            />
          </Field>
          <Pill
            type="submit"
            tone="dark"
            disabled={
              !repositoryId() ||
              needsAppPermission(repository()) ||
              paused() ||
              !parsed() ||
              Boolean(refProblem()) ||
              Boolean(parsed() && inFlight(parsed()!.number)) ||
              starting() !== null
            }
            busy={starting() !== null && starting() === parsed()?.number}
            data-testid="manual-review-ref-submit"
          >
            {parsed()
              ? reviewedAtHead(parsed()!.number)
                ? `Review #${parsed()!.number} again`
                : `Review #${parsed()!.number}`
              : "Review"}
          </Pill>
        </form>
        <p class="tiny muted rv-ref-hint">
          Any open pull request of the chosen repository, including ones its list doesn't show.
        </p>
        <Show when={refProblem()}>
          <p
            id="manual-review-problem"
            class="inline-error rv-error"
            role="alert"
            data-testid="manual-review-problem"
          >
            {refProblem()}
          </p>
          <Show when={parsed()?.fullName && props.connected ? parsed()?.fullName : undefined}>
            {(name) => (
              <div>
                <Pill
                  size="sm"
                  onClick={() => props.onAddRepository(name())}
                  data-testid="manual-add-repository"
                >
                  Add {name()} to Ditto Review
                </Pill>
              </div>
            )}
          </Show>
        </Show>
        <Show when={parsed() && !refProblem() && repositoryId() ? parsed() : undefined}>
          {(value) => (
            <>
              <InFlight number={value().number} />
              <AlreadyReviewed number={value().number} />
            </>
          )}
        </Show>
        <Show when={!repositoryId() && parsed() && !refProblem()}>
          <p class="tiny muted">Choose the repository this pull request belongs to.</p>
        </Show>
        <Show when={error()}>
          <p
            id="manual-review-error"
            class="inline-error rv-error"
            role="alert"
            data-testid="manual-review-error"
          >
            {error()}
          </p>
        </Show>
        <Show when={repositoryId()}>
          <QueryView
            query={pulls}
            scope={() => `${props.companyId}:${repositoryId()}`}
            loading={<LoadingRows rows={4} />}
            errorTitle="Could not list open pull requests"
          >
            {(data) => (
              <Show
                when={data().pulls.length}
                fallback={
                  <p class="muted rv-none" data-testid="manual-review-no-pulls">
                    GitHub lists no open pull requests in {repository()?.fullName}. Enter a number
                    above if you know one is open.
                  </p>
                }
              >
                <label class="search rv-search">
                  <Search aria-hidden="true" />
                  <Input
                    type="search"
                    placeholder="Filter by number, title or author"
                    aria-label="Filter open pull requests"
                    value={query()}
                    onInput={(event) => setQuery(event.currentTarget.value)}
                  />
                </label>
                <ul class="rv-pulls" aria-label="Open pull requests">
                  <For
                    each={filtered(data().pulls)}
                    fallback={<li class="muted rv-none">No open pull request matches.</li>}
                  >
                    {(pull) => (
                      <li class="rv-pull" data-testid="open-pull" data-pr={pull.number}>
                        <div class="rv-pull-main">
                          <span class="rv-pull-title">
                            <span class="mono muted">#{pull.number}</span> {pull.title}
                          </span>
                          <span class="tiny muted">
                            @{pull.author} · into <span class="mono">{pull.baseRef}</span> ·{" "}
                            <span class="mono">{pull.headSha.slice(0, 7)}</span> · updated{" "}
                            {formatRelative(pull.updatedAt, "never", reviewNow())}
                          </span>
                          <InFlight number={pull.number} />
                          <AlreadyReviewed number={pull.number} headSha={pull.headSha} />
                        </div>
                        <Show when={pull.draft}>
                          <Chip>Draft</Chip>
                        </Show>
                        <Pill
                          size="sm"
                          tone="dark"
                          busy={starting() === pull.number}
                          disabled={
                            starting() !== null ||
                            Boolean(inFlight(pull.number)) ||
                            needsAppPermission(repository()) ||
                            paused()
                          }
                          onClick={() => void start(pull.number)}
                          ic={<ArrowRight aria-hidden="true" />}
                          aria-label={
                            inFlight(pull.number)
                              ? `#${pull.number} is already being reviewed`
                              : reviewedAtHead(pull.number, pull.headSha)
                                ? `Review #${pull.number} again (a new budget)`
                                : `Review #${pull.number} now`
                          }
                        >
                          {reviewedAtHead(pull.number, pull.headSha)
                            ? "Review again"
                            : "Review now"}
                        </Pill>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            )}
          </QueryView>
        </Show>
      </Show>
    </div>
  );
}

function AddRepository(props: {
  uid: string;
  companyId: string;
  configured: string[];
  /** This workspace's repositories, to say who shares an endpoint. */
  repositories: ReviewRepository[];
  /** A repository to pick (from a pasted link), when the App can see it. */
  preset?: string;
  onCancel: () => void;
  onSaved: (saved: ReviewRepository) => Promise<void>;
  /** The viewer's GitHub login, to say when a repository is someone else's. */
  githubLogin?: string;
  /** Install Ditto Code, or choose more repositories for it, on GitHub. */
  onInstall?: () => void;
  installing?: boolean;
}) {
  const access = useReviewAccess();
  const githubLogin = () => props.githubLogin ?? "";
  const repos = useQuery(() => ({
    queryKey: ["review-github-repos", props.uid],
    queryFn: () => reviewAPI.repositories(props.uid),
  }));
  const endpoints = useQuery(() => ({
    queryKey: ["review-endpoints", props.uid, props.companyId],
    queryFn: () => inferenceAPI.list(props.companyId),
  }));
  // Retained, not `.data`: a tracked query read under Suspense detaches the form on refetch.
  const repoList = createRetainedQuery({ query: repos, scope: () => props.uid });
  const endpointList = createRetainedQuery({
    query: endpoints,
    scope: () => `${props.uid}:${props.companyId}`,
  });
  const [name, setName] = createSignal("");
  // The pasted link's repository, once the App's list says it is there.
  createEffect(
    on(
      () => [props.preset, repoList.data()] as const,
      ([preset, list]) => {
        if (!preset || !list || name()) return;
        const match = list.repos.find(
          (repo) => repo.fullName.toLowerCase() === preset.toLowerCase(),
        );
        if (match) setName(match.fullName);
      },
    ),
  );
  /** The pasted link's repository is not one the GitHub App can see: say why nothing is chosen. */
  const missingPreset = () =>
    props.preset &&
    repoList.isReady() &&
    !(repoList.data()?.repos ?? []).some(
      (repo) => repo.fullName.toLowerCase() === props.preset!.toLowerCase(),
    )
      ? props.preset
      : "";
  const [endpoint, setEndpoint] = createSignal("");
  const [trigger, setTrigger] = createSignal<"auto" | "mention">("auto");
  // Off for a new repository (backend #3080's new default): Ditto never
  // writes to a branch until someone turns it on. Existing repositories
  // keep what they have.
  const [allowFix, setAllowFix] = createSignal(false);
  // Round 13 evaluator D1: a new repository starts paused, so nothing is
  // posted before its settings are checked (main saves `enabled: false`).
  const [startPaused, setStartPaused] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  let active = true;
  onCleanup(() => {
    active = false;
  });
  const options = () =>
    (repoList.data()?.repos ?? []).filter((repo) => !props.configured.includes(repo.fullName));
  const endpointOptions = () =>
    (endpointList.data()?.endpoints ?? []).filter(
      (ep) => (ep.companyId || "") === props.companyId && (!ep.access || ep.access.manage),
    );
  /** This workspace's Ditto Review endpoint (the one `POST /review/endpoint` returns), if any. */
  const reviewEndpoint = () =>
    endpointOptions().find(
      (ep) => ep.slug === "ditto-review" || ep.slug.startsWith("ditto-review-"),
    );
  const sharers = (id: string) => props.repositories.filter((repo) => repo.endpointId === id);
  const limitText = (ep: { spendLimitTokens: number | null }) =>
    ep.spendLimitTokens ? `${formatCreditsUsd(ep.spendLimitTokens)} limit` : "no spend limit";
  const save = async (event: Event) => {
    event.preventDefault();
    if (busy() || !name() || !endpointList.isReady()) return;
    setBusy(true);
    setError("");
    try {
      const repo = name();
      const saved = await addRepository(
        {
          createReviewEndpoint: () => reviewAPI.createEndpoint(props.companyId),
          createEndpoint: (input) => inferenceAPI.create(input),
          removeEndpoint: (id) => inferenceAPI.remove(id),
          save: (endpointId) =>
            reviewAPI.save(
              props.companyId,
              inputFromDraft({
                ...draftFromRepository({ fullName: repo, endpointId }),
                scaleReviewWindow: true,
                maxMinutes: "45",
                trigger: trigger(),
                allowFixCommand: allowFix(),
                enabled: !startPaused(),
                // Verdicts on, as the Omni Aura repositories run: sent rather
                // than left to the backend's default, so an older backend
                // does not add the repository without them.
                reviewVerdicts: true,
                blockingSeverity: "high",
              }),
            ),
          verify: async (endpointId) =>
            (await reviewAPI.list(props.companyId)).repositories.find(
              (saved) => saved.fullName === repo && saved.endpointId === endpointId,
            ) ?? null,
          isActive: () => active,
        },
        endpoint(),
        repo,
        props.companyId,
      );
      if (!saved || !active) return;
      toast.success(
        startPaused()
          ? `${repo} added, paused: nothing is reviewed until you turn reviews on in its settings.`
          : `${repo} added: its open pull requests are reviewed from now. Tune its settings next.`,
      );
      await props.onSaved(saved);
    } catch (cause) {
      // Also when the form is gone: an endpoint left behind is never silent.
      const message =
        cause instanceof AddRepositoryError ? cause.message : reviewSaveProblem(cause);
      if (active) setError(message);
      else toast.error(message);
    } finally {
      if (active) setBusy(false);
    }
  };
  return (
    <form
      id="review-add-form"
      class="panel stack rv-add"
      aria-labelledby="review-add-title"
      onSubmit={(event) => void save(event)}
      onKeyDown={(event) => {
        // Escape closes the inline form, like a dialog, focus back on Add.
        if (event.key === "Escape" && !busy()) {
          event.preventDefault();
          props.onCancel();
        }
      }}
      data-testid="review-add-form"
    >
      <h3 id="review-add-title" tabindex="-1">
        Add a repository
      </h3>
      <Show when={missingPreset()}>
        {(repo) => (
          <p class="rv-warn tiny" data-testid="add-preset-missing">
            {repo()} isn't among the repositories the Ditto Code GitHub App can see. Install the app
            on it, or ask your GitHub organization admin to install Ditto Code and grant it access
            to this repository, then add it here.
          </p>
        )}
      </Show>
      <Show
        when={repoList.isReady() && (repoList.data()?.repos.length ?? 0) === 0 && props.onInstall}
      >
        <div class="rv-warn tiny" role="status" data-testid="add-no-github-repos">
          <p>
            The Ditto Code GitHub App can't read any of your repositories yet. Install it, or give
            it access to the repositories you want reviewed; they appear here when you come back.
          </p>
          <Pill size="sm" busy={props.installing} onClick={() => props.onInstall?.()}>
            Install Ditto Code or choose repositories
          </Pill>
        </div>
      </Show>
      <Show when={repos.error || endpoints.error}>
        <Notice title="Could not load options" tone="coral">
          {errorMessage(repos.error || endpoints.error)}
        </Notice>
      </Show>
      <div class="rv-add-grid">
        <Field label="Repositories you can access on GitHub">
          <SearchSelect
            id="review-repository"
            aria-label="Repositories you can access on GitHub"
            required
            disabled={!repoList.isReady() || busy()}
            value={name()}
            onChange={setName}
            searchPlaceholder="Filter repositories"
            placeholder={
              repoList.isReady() ? "Choose a GitHub repository" : "Loading repositories…"
            }
            options={options().map((repo) => ({
              value: repo.fullName,
              label: `${repo.fullName} · ${repo.private ? "private" : "public"}`,
            }))}
          />
        </Field>
        <Field
          label="Review endpoint"
          hint="Pays for review inference. The default is this workspace's Ditto Review endpoint, shared by its repositories, and its model reviews. Only if the workspace has none yet, Ditto creates one on GLM 5.3 Flash with a $20/month limit."
        >
          <Select
            disabled={!endpointList.isReady() || busy()}
            value={endpoint()}
            onChange={(event) => setEndpoint(event.currentTarget.value)}
            options={[
              {
                value: "",
                label: reviewEndpoint()
                  ? `Ditto Review: this workspace's review endpoint (${reviewEndpoint()!.model} · ${
                      sharers(reviewEndpoint()!.id).length
                        ? `shared with ${sharers(reviewEndpoint()!.id).length} ${sharers(reviewEndpoint()!.id).length === 1 ? "repository" : "repositories"}`
                        : "not used by a repository yet"
                    } · ${limitText(reviewEndpoint()!)})`
                  : "Ditto Review: a new review endpoint for this workspace (GLM 5.3 Flash, $20/month limit)",
              },
              {
                value: DEDICATED_ENDPOINT,
                label:
                  "Create a dedicated endpoint for this repository (GLM 5.3 Flash, $20/month limit)",
              },
              ...endpointOptions()
                .filter((ep) => ep.id !== reviewEndpoint()?.id)
                .map((ep) => ({
                  value: ep.id,
                  label: `${ep.name} · ${ep.model} · ${
                    sharers(ep.id).length
                      ? `shared with ${sharers(ep.id).length} ${sharers(ep.id).length === 1 ? "repository" : "repositories"}`
                      : "not used by a repository"
                  } · ${limitText(ep)}`,
                })),
            ]}
          />
        </Field>
      </div>
      <p class="tiny muted" data-testid="add-owner-hint">
        {name() &&
        props.companyId === "" &&
        githubLogin() &&
        !name().toLowerCase().startsWith(`${githubLogin().toLowerCase()}/`)
          ? `${name().split("/")[0]} owns this repository on GitHub, not you: its reviews would be billed to your personal workspace. If ${name().split("/")[0]} has a Ditto workspace, add it there instead.`
          : "One GitHub repository is reviewed by one Ditto workspace; Ditto refuses one that another workspace already reviews."}
      </p>
      <p class="tiny muted" data-testid="add-billing">
        Reviews of this repository are billed to {access.workspaceName()}, whoever owns it on
        GitHub.
      </p>
      <p class="tiny muted" data-testid="add-github-admin-help">
        If GitHub refuses access, ask your GitHub organization admin to install Ditto Code on this
        repository with pull request write access. A GitHub repository admin must link it here.{" "}
        <ExternalLink href={DITTO_CODE_INSTALL_URL}>Install or request Ditto Code</ExternalLink>
      </p>
      <fieldset class="rv-add-trigger" data-testid="add-trigger">
        <legend class="tiny">When Ditto reviews</legend>
        <label class="rv-radio">
          <input
            type="radio"
            name="add-trigger"
            value="auto"
            checked={trigger() === "auto"}
            disabled={busy()}
            onChange={() => setTrigger("auto")}
          />
          <span>
            <strong>Every push</strong>
            <span class="tiny muted"> · each new commit on an open pull request is reviewed</span>
          </span>
        </label>
        <label class="rv-radio">
          <input
            type="radio"
            name="add-trigger"
            value="mention"
            checked={trigger() === "mention"}
            disabled={busy()}
            onChange={() => setTrigger("mention")}
          />
          <span>
            <strong>Only when mentioned</strong>
            <span class="tiny muted">
              {" "}
              · a review runs when someone comments <code>@ditto review</code>
            </span>
          </span>
        </label>
      </fieldset>
      <Switch
        checked={allowFix()}
        onChange={setAllowFix}
        label="Let maintainers ask Ditto to push fixes with @ditto fix"
        hint={
          allowFix()
            ? `On: anyone with write access to the repository on GitHub can comment @ditto fix, and Ditto pushes the posted fixes as one commit without asking you. ${fixCommandCost(trigger(), "at most $1.00 (the budget per run) with a priced model on Ditto billing")} Turn it off and Ditto never writes to the branch.`
            : "Off for new repositories: @ditto fix comments are ignored, so Ditto never writes to the branch. Turn it on to let anyone with write access on GitHub ask Ditto to push its posted fixes."
        }
        name="add-allow-fix"
      />
      <Switch
        checked={startPaused()}
        onChange={setStartPaused}
        label="Start paused"
        hint={
          startPaused()
            ? "On: nothing is reviewed or posted until you turn reviews on in its settings, after checking them."
            : `Off: Ditto starts reviewing ${trigger() === "auto" ? "its open pull requests and every new push" : "when someone comments @ditto review"} as soon as it's added, and posts findings to GitHub.`
        }
        name="add-start-paused"
      />
      <p class="tiny muted">
        New repositories start in Suggest mode: findings are posted as GitHub suggested changes at
        medium severity or worse with at least 70% verifier confidence,{" "}
        {trigger() === "auto" ? "on every push" : "when mentioned"}, with a $1.00 budget and a time
        limit that scales with PR size, up to 45 minutes per review. Ditto approves a pull request
        with nothing blocking and requests changes on a high-severity finding. You can change all of
        it on the next screen.
      </p>
      <Show when={error()}>
        <p class="inline-error" role="alert">
          {error()}
        </p>
      </Show>
      <div class="actions">
        <Pill
          type="submit"
          tone="coral"
          busy={busy()}
          // The endpoint choice depends on what this workspace already has:
          // never guess it before the list has loaded.
          disabled={!name() || busy() || !endpointList.isReady()}
          title={endpointList.isReady() ? undefined : "Loading this workspace's endpoints…"}
        >
          Add and configure
        </Pill>
        <Pill type="button" tone="ghost" disabled={busy()} onClick={props.onCancel}>
          Cancel
        </Pill>
      </div>
    </form>
  );
}

function GitHubConnection(props: { github: ReturnType<typeof useGitHubConnect> }) {
  return (
    <div class="stack-sm">
      <QueryView
        query={props.github.status}
        scope={() => "github"}
        loading={<LoadingRows rows={1} />}
      >
        {(data) => (
          <div class="between rv-connection">
            <div>
              <strong>
                {data().reauthorizationRequired
                  ? "Reconnect GitHub to keep reviewing"
                  : data().connected
                    ? data().connection?.githubLogin
                      ? `Connected as @${data().connection?.githubLogin}`
                      : "GitHub connected"
                    : "Connect your repositories"}
              </strong>
              <p class="muted">
                Uses the Ditto Code GitHub App. Repository admin access is required to enable
                reviews. Autofix also needs Contents: write; CI repair needs Checks: read, Actions:
                read and Commit statuses: read. Ditto can't read the App's granted permissions from
                here: a missing one shows up as a reason on the run that needed it.
              </p>
            </div>
            <Show
              when={!data().connected || data().reauthorizationRequired}
              fallback={
                <Chip tone="green" dot>
                  <span data-testid="github-connected">
                    {data().connection?.githubLogin
                      ? `@${data().connection?.githubLogin}`
                      : "Connected"}
                  </span>
                </Chip>
              }
            >
              <Pill
                tone="coral"
                onClick={() => void props.github.connect()}
                busy={props.github.busy() || props.github.verifyingConnect()}
              >
                {data().reauthorizationRequired ? "Reconnect GitHub" : "Connect GitHub"}
              </Pill>
            </Show>
          </div>
        )}
      </QueryView>
      <Branch>
        <Match when={props.github.access() === "install"}>
          <div class="between" data-testid="github-install-needed">
            <p class="tiny">
              Ditto Code isn't installed where your GitHub account can reach it, so Ditto can't read
              a repository yet. If you can't install it, request that your GitHub organization admin
              install Ditto Code and grant it access to the repositories you want reviewed.
            </p>
            <Pill
              tone="coral"
              size="sm"
              busy={props.github.installing() || props.github.verifying()}
              onClick={() => void props.github.install()}
            >
              Install Ditto Code
            </Pill>
          </div>
          <Show when={props.github.unconfirmed()}>
            <p class="tiny muted" role="status" data-testid="github-install-unconfirmed">
              GitHub hasn't reported an installation yet. If an organization owner has to approve
              it, this updates once they do.{" "}
              <button type="button" class="text-link" onClick={() => void props.github.recheck()}>
                Check again
              </button>
            </p>
          </Show>
        </Match>
        <Match when={props.github.installation.data()?.installed}>
          <p class="tiny muted" data-testid="github-installed">
            Ditto Code is installed
            {props.github.installation.data()?.accountLogin
              ? ` on @${props.github.installation.data()?.accountLogin}`
              : ""}
            {props.github.repositories.isReady()
              ? ` and can read ${props.github.repositories.data()?.repos.length ?? 0} ${
                  props.github.repositories.data()?.repos.length === 1
                    ? "repository"
                    : "repositories"
                }`
              : ""}
            .{" "}
            <button
              type="button"
              class="text-link"
              onClick={() => void props.github.install({ change: true })}
            >
              Change repositories
            </button>
          </p>
        </Match>
      </Branch>
      <p class="tiny muted">
        Install the GitHub App on each repository with pull request write access.{" "}
        <a href={INSTALLATIONS_URL} target="_blank" rel="noopener noreferrer">
          Manage GitHub installations
        </a>
        .
      </p>
    </div>
  );
}

/** Shown by the run and settings pages when their record is missing from this workspace. */
export function ReviewNotFound(props: {
  what: string;
  /**
   * Whether another workspace has it: the settings page finds a repository's
   * owner the way the run page finds a run's, and opens it there (saying so).
   */
  lookup?: (companyId: string) => Promise<boolean>;
}) {
  const navigate = useReviewNavigate();
  const access = useReviewAccess();
  const others = useOtherWorkspaces();
  const switchTo = useSwitchWorkspace();
  const owner = useQuery(() => ({
    queryKey: [
      "review-owner",
      props.what,
      access.workspaceName(),
      others()
        .map((o) => o.companyId)
        .join(),
    ],
    enabled: Boolean(props.lookup),
    queryFn: async () => {
      for (const choice of others()) {
        try {
          if (await props.lookup!(choice.companyId)) return choice;
        } catch {
          // not readable there: not a match
        }
      }
      return null;
    },
    retry: false,
  }));
  const found = createRetainedQuery({ query: owner, scope: () => props.what });
  let switched = false;
  createEffect(() => {
    const choice = found.data();
    if (!choice || switched) return;
    switched = true;
    guardedSwitch(() => {
      noteLinkSwitch(choice.name);
      switchTo(choice.companyId);
    });
  });
  return (
    <section class="errbox rv-elsewhere" role="alert" data-testid="review-not-found">
      <div class="body">
        <h2>
          {props.what} not found in {access.workspaceName()}
        </h2>
        <p>
          It may have been removed, or it belongs to another workspace. Links open in the workspace
          that owns the repository.
        </p>
        {/* Round 17 manager H1: each browser has its own sample world, so
            what another browser added isn't in this one. Said, not guessed. */}
        <Show when={isSimulator()}>
          <p class="tiny muted" data-testid="simulator-not-found">
            In the simulator each browser has its own sample data: something added in another
            browser (or a private window) isn't in this one. Tabs of the same browser share it.
          </p>
        </Show>
        <Show when={others().length}>
          <p class="tiny">Look in another workspace:</p>
          <WorkspaceButtons choices={others()} />
        </Show>
        <div class="cluster">
          <Pill tone="ghost" onClick={() => navigate("/review")}>
            Back to Ditto Review
          </Pill>
        </div>
      </div>
    </section>
  );
}

/** "Comment `@ditto review`" with a copy button: how a mention-only repository is asked. */
export function MentionCommand(props: { withFix?: boolean }) {
  const copy = async (text: string) => {
    if (await copyText(text)) toast.success(`Copied ${text}`);
  };
  return (
    <p class="rv-command tiny" data-testid="mention-command">
      Comment{" "}
      <button type="button" class="rv-command-code" onClick={() => void copy("@ditto review")}>
        <code>@ditto review</code>
        <span class="sr-only"> (copy)</span>
      </button>{" "}
      on a pull request to review it.{" "}
      <span data-testid="mention-who">
        Anyone with write access to the repository can. Each comment starts a new review with its
        own budget per run (at most 3 a day per commit).
      </span>
      <Show when={props.withFix}>
        {" "}
        <button type="button" class="rv-command-code" onClick={() => void copy("@ditto fix")}>
          <code>@ditto fix</code>
          <span class="sr-only"> (copy)</span>
        </button>{" "}
        asks Ditto to push the posted fixes once, in Suggest mode too.
      </Show>
    </p>
  );
}

/**
 * No run matches. When the viewer is searching, look in their other
 * workspaces and say where matches are, with a button to switch there.
 */
/** A search for one pull request ("#1302", "repo#1302" or "1302"): its number, else null. */
const searchedPr = (query: string) => {
  const match = /^(?:[\w.-]+\/)?(?:[\w.-]+)?#?(\d{1,9})$/.exec(query.trim());
  return match ? Number(match[1]) : null;
};

function NoMatch(props: {
  filters: RunFilters;
  repositories?: ReviewRepository[];
  onReviewPr?: (ref: string) => void;
  viewerLogin?: string;
}) {
  const auth = useAuth();
  const access = useReviewAccess();
  const others = useOtherWorkspaces();
  const searching = () => Boolean(props.filters.query.trim());
  const elsewhere = useQuery(() => {
    // Read once, here: the query function runs later and must search for the
    // text this key names, not whatever the box holds by then.
    const query = props.filters.query;
    const choices = others();
    return {
      queryKey: [
        "review-search-elsewhere",
        auth.user()?.userID,
        query,
        choices.map((o) => o.companyId).join(),
      ],
      queryFn: async () => {
        const counts: Record<string, number> = {};
        for (const choice of choices) {
          try {
            const list = await reviewAPI.list(choice.companyId);
            // The same matcher as the search box: repo#N, owner/repo#N, title,
            // author and commit prefix all find a run in another workspace.
            const names = Object.fromEntries(list.repositories.map((r) => [r.id, r.fullName]));
            const n = filterRuns(list.runs, { ...emptyRunFilters(), query }, names).length;
            if (n) counts[choice.companyId] = n;
          } catch {
            // a workspace we cannot read is simply not a match
          }
        }
        return counts;
      },
      enabled: Boolean(query.trim()) && choices.length > 0,
      staleTime: 30_000,
    };
  });
  // Never read the query's data directly: a tracked query read under the
  // route's Suspense detaches the whole page on every refetch (AGENTS.md).
  const found = createRetainedQuery({
    query: elsewhere,
    scope: () =>
      `${props.filters.query}:${others()
        .map((o) => o.companyId)
        .join()}`,
  });
  const looking = () => !found.isReady() && found.isPending();
  const hits = () => others().filter((choice) => found.data()?.[choice.companyId]);
  const pr = () => searchedPr(props.filters.query);
  const everyPush = () =>
    (props.repositories ?? []).filter((r) => r.enabled && (r.trigger ?? "auto") === "auto");
  return (
    <div class="rv-none stack-sm" data-testid="runs-empty">
      <p class="muted">
        No reviews match{" "}
        {props.filters.query.trim() &&
        Object.values({ ...props.filters, query: "" }).every((v) => !v)
          ? `"${props.filters.query.trim()}"`
          : "these filters"}{" "}
        in {access.workspaceName()}.
      </p>
      <Show when={props.viewerLogin && props.filters.author === props.viewerLogin}>
        <p class="tiny" data-testid="runs-empty-mine">
          No reviews of pull requests authored by @{props.viewerLogin} in {access.workspaceName()}.
          Ditto matches the pull request's GitHub author to the account your GitHub connection uses.
          {others().length
            ? " Your pull requests may be reviewed in another workspace: switch in the top bar, or search @" +
              props.viewerLogin +
              " to look in each."
            : ""}
        </p>
      </Show>
      <Show when={pr()}>
        {(n) => (
          <div class="tiny stack-sm" data-testid="pr-not-reviewed">
            <p>
              Ditto reviews every open pull request on a repository set to review every push (
              {everyPush().length
                ? everyPush()
                    .map((r) => r.fullName.split("/").pop())
                    .join(", ")
                : "none here"}
              ) within a couple of minutes of its latest push. If #{n()} has no review, check:
            </p>
            <ul>
              <li>Is it open? Closed and merged pull requests are not reviewed.</li>
              <li>
                Is it a draft? Drafts are reviewed only where Review draft pull requests is on
                {(props.repositories ?? []).some((r) => r.reviewDrafts)
                  ? ""
                  : " (it is off on every repository here)"}
                .
              </li>
              <li>
                Is its repository mention-only? Then only an @ditto review comment starts one.
              </li>
              <li>Is its repository paused? Then nothing starts one until reviews are resumed.</li>
              <li>Does it change only files the repository's path filters exclude?</li>
              <li>
                Does its repository card show a GitHub error? The poll could not read it then.
              </li>
            </ul>
            <Show when={props.onReviewPr}>
              {(open) => (
                <p>
                  <button
                    type="button"
                    class="text-link"
                    onClick={() => open()(`${n()}`)}
                    data-testid="review-pr-now"
                  >
                    Review #{n()} now
                  </button>
                </p>
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show when={searching() && others().length}>
        <Show
          when={hits().length}
          fallback={
            <Show when={looking()}>
              <p class="tiny muted">Looking in your other workspaces…</p>
            </Show>
          }
        >
          <p class="tiny" data-testid="runs-elsewhere">
            Found in another workspace:{" "}
            <WorkspaceButtons choices={hits()} counts={found.data() ?? {}} />
          </p>
        </Show>
        <Show when={!looking() && !hits().length}>
          <p class="tiny muted">Not in your other workspaces either.</p>
        </Show>
      </Show>
    </div>
  );
}
