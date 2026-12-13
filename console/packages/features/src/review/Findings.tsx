import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
  untrack,
} from "solid-js";
import {
  Bot,
  Check,
  ChevronDown,
  Clipboard,
  Download,
  ExternalLink as ExternalIcon,
  Link2,
  Search,
  Send,
  ShieldCheck,
} from "lucide-solid";
import type { ReviewFindingStatus, ReviewRepository, ReviewSeverity } from "@heyditto/api-client";
import {
  Chip,
  EmptyState,
  Input,
  Pill,
  Select,
  confirm,
  copyText,
  toast,
  scrollBehavior,
} from "@heyditto/console-ui";
import { HunkView, SuggestionDiff } from "./CodeViews";
import { FindingFeedback } from "./FindingFeedback";
import {
  agentPromptFor,
  blobUrl,
  buildPatch,
  copyableFix,
  findingAnchor,
  findingRange,
  hasExplanation,
  patchable,
  runLink,
  teammateBrief,
  categoryLabel,
  countBy,
  emptyFindingFilters,
  FINDING_PARAMS,
  findingStateFromSearch,
  findingStateToSearch,
  type FindingFilters,
  type FindingSort,
  filterFindings,
  type NormalizedFinding,
  SEVERITIES,
  SEVERITY_LABEL,
  severityRank,
  sortFindings,
  STATUS_LABEL,
  facetStatus,
  statusBucket,
  WITHHELD_SHORT,
  withheldExplanation,
  findingLife,
  memberAgentPrompt,
  notPostableReason,
  type PostContext,
  fixGuidance,
  importClaim,
  partialFix,
  withoutFence,
  SUPERSEDED_TEXT,
} from "./model";
import {
  Breakable,
  ConfidenceMeter,
  downloadText,
  ExternalLink,
  Markdown,
  SeverityBadge,
  sentenceEnd,
  isPhone,
  InlineCode,
  PhoneFold,
} from "./ui";

const STATUSES: ReviewFindingStatus[] = ["posted", "withheld", "duplicate"];

/**
 * What a refused post says and offers (CONTRACT.md "Post a withheld
 * finding"): the backend's reason, the existing comment, Retry for a
 * retryable GitHub refusal, Copy fix where GitHub will not take the comment,
 * and a review of the latest push for a stale head.
 */
function postProblemOf(cause: unknown): {
  message: string;
  retry?: boolean;
  copyFix?: boolean;
  reviewLatest?: boolean;
  commentUrl?: string;
} {
  const error = (cause ?? {}) as {
    status?: number;
    code?: string;
    message?: string;
    params?: Record<string, unknown>;
  };
  const message = error.message || "Ditto couldn't post this finding.";
  switch (error.code) {
    case "review_stale_head":
      return {
        message: "This review is for an older commit; review the latest push first.",
        reviewLatest: true,
      };
    case "review_finding_already_on_pr":
      return {
        message,
        commentUrl: typeof error.params?.commentUrl === "string" ? error.params.commentUrl : "",
      };
    case "review_github_refused":
    case "review_finding_posting":
      return { message, retry: true };
    case "review_finding_not_accepted":
      return {
        message:
          "GitHub wouldn't accept a comment at that location, so it was not posted. Copy the fix and apply it by hand.",
        copyFix: true,
      };
    default:
      return {
        message:
          error.status === 403
            ? "Only workspace managers (owners and admins) can post a finding."
            : message,
        retry: (error.status ?? 0) >= 500 && !error.code,
      };
  }
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

function FilterChip(props: {
  label: string;
  count: number;
  pressed: boolean;
  onToggle: () => void;
  group: string;
  severity?: ReviewSeverity;
}) {
  return (
    <button
      type="button"
      class="rv-filter"
      aria-pressed={props.pressed}
      // A chip that would show nothing can't be turned on (a pressed one can
      // always be turned off).
      disabled={props.count === 0 && !props.pressed}
      data-filter={`${props.group}:${props.label}`}
      data-severity={props.severity}
      onClick={() => props.onToggle()}
    >
      <Show when={props.severity}>
        <i class="rv-filter-dot" aria-hidden="true" />
      </Show>
      {props.label}
      <span class="n">{props.count}</span>
    </button>
  );
}

/**
 * A title the reviewer cut short ("…, external session,…") whose
 * explanation opens with the same words: an opened card shows the whole
 * first sentence (round 21 desktop: the heading stayed abbreviated).
 */
export function fullTitle(f: { title: string; body: string }): string {
  const title = f.title.trim();
  if (!/(…|\.\.\.)$/.test(title)) return f.title;
  const stem = title.replace(/(…|\.\.\.)$/, "").replace(/[\s,;:]+$/, "");
  const plain = (text: string) => text.replace(/`/g, "");
  const body = plain(f.body.trim());
  if (!stem || !body.startsWith(plain(stem))) return f.title;
  const end = sentenceEnd(body);
  // No sentence end: the body is not a title (it may be Markdown paragraphs).
  if (end < 0) return f.title;
  const sentence = body.slice(0, end + 1);
  return sentence.length > 400 || sentence.length < plain(stem).length ? f.title : sentence;
}

/** The URL's #fragment, tracked: a link to a finding further down a group opens it. */
const [locationHash, setLocationHash] = createSignal(
  typeof window === "undefined" ? "" : window.location.hash,
);
if (typeof window !== "undefined")
  window.addEventListener("hashchange", () => setLocationHash(window.location.hash));

/** Findings shown per group before "Show all". */
const GROUP_SHOWN = 6;
/** On a phone (round 17: fourteen cards ran four screens before GitHub). */
const GROUP_SHOWN_PHONE = 3;
const groupShown = () => (isPhone() ? GROUP_SHOWN_PHONE : GROUP_SHOWN);

export function FindingsPanel(props: {
  findings: NormalizedFinding[];
  repository?: Partial<ReviewRepository>;
  /** `repository` holds the run's own thresholds (its snapshot), not today's. */
  thresholdsAtRun?: boolean;
  /** The run was superseded before publishing: nothing of its own is on GitHub. */
  unpublished?: boolean;
  /** Markers an earlier review left on the PR (earlierCommentMarkers): still on GitHub. */
  earlierOnPr?: ReadonlySet<string>;
  /** For a manager's view: why a withheld finding can't be posted (`notPostableReason`). */
  postContext?: PostContext;
  /** What the newest review of the PR says about each finding (older reviews only). */
  recheck?: ReadonlyMap<string, string>;
  /** Feedback and dismissal controls (run page): refetch after a change. */
  feedback?: { readOnly?: boolean; onChanged?: () => Promise<unknown> | unknown };
  headSha: string;
  /** finding id → autofix commit sha that applied it. */
  appliedBy?: Record<string, string>;
  /** The autofix commit CI failed on, if any. */
  ciFailedOn?: string;
  /** The pushed commit whose CI result cannot be read. */
  ciUnavailableOn?: string;
  /** The pull request this run reviewed, for prompts that stand on their own. */
  prNumber?: number;
  /** The run and its workspace, for links to one finding. */
  runId?: string;
  companyId?: string;
  /** Code excerpts and fixes were removed for this viewer (members of an organization). */
  codeHidden?: boolean;
  /** The organization that owns the run; "" for a personal workspace. */
  workspace?: string;
  /** Called when the page's #finding-… link names a finding this run does not have. */
  /** Called with whether the page's #finding-… link names a finding this run lacks. */
  onMissing?: (missing: boolean) => void;
  /** A filter asked for from outside (the "Kept off the PR" figure); `at` makes a repeat count. */
  request?: { statuses: ReviewFindingStatus[]; at: number };
  /** Post a withheld finding to the PR, for findings the run view marks `canPost`. */
  onPost?: (finding: NormalizedFinding) => Promise<void>;
  onReviewLatest?: () => void;
  /** Findings whose post is waiting for Ditto's confirmation (a 202 pending). */
  pendingPosts?: ReadonlySet<string>;
  /** The backend's words for each pending post (its 202 `message`). */
  pendingMessages?: ReadonlyMap<string, string>;
  onAlreadyOnPr?: (finding: NormalizedFinding, commentUrl: string) => void;
}) {
  // A link to one finding (#finding-…) arrives before the findings render,
  // so the browser's own jump finds nothing: scroll once they are here.
  const [missing, setMissing] = createSignal(false);
  /** The linked finding is in this run, but the filters hide it. */
  const [hiddenByFilter, setHiddenByFilter] = createSignal("");
  // On load and on every later hash change on this page (one finding link,
  // then another): say whether the linked finding is here.
  const checkHash = (scroll: boolean) => {
    const hash = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    if (!hash.startsWith("finding-")) {
      setHiddenByFilter("");
      if (missing()) {
        setMissing(false);
        props.onMissing?.(false);
      }
      return;
    }
    requestAnimationFrame(() => {
      if (window.location.hash.slice(1) !== hash) return;
      const target = document.getElementById(hash);
      // In this run but hidden by the findings filters: show it, don't say "not found".
      // Your filters stay (they are in the URL and in history): say so, with
      // a way to show it, rather than dropping them.
      if (
        !target &&
        JSON.stringify(filters()) !== JSON.stringify(emptyFindingFilters()) &&
        props.findings.some((f) => findingAnchor(f.id) === hash)
      ) {
        setMissing(false);
        props.onMissing?.(false);
        setHiddenByFilter(hash);
        return;
      }
      setHiddenByFilter("");
      setMissing(!target);
      props.onMissing?.(!target);
      if (!target) return;
      if (scroll && typeof target.scrollIntoView === "function")
        target.scrollIntoView({ block: "start" });
      // Keyboard users continue from the linked finding, not the top of the page.
      target.focus({ preventScroll: true });
    });
  };
  onMount(() => {
    checkHash(true);
    // A finding behind "Show all" renders after the browser's jump (the
    // tracked hash opens its group), so scroll to it ourselves (round 31).
    const onHash = () => checkHash(true);
    window.addEventListener("hashchange", onHash);
    onCleanup(() => window.removeEventListener("hashchange", onHash));
  });
  // Filters and sort live in the URL (replaceState), so a reload or a shared
  // link keeps them.
  const initial = findingStateFromSearch(
    typeof window === "undefined" ? "" : window.location.search,
  );
  const [filters, setFiltersSignal] = createSignal<FindingFilters>(initial.filters);
  const [sort, setSortSignal] = createSignal<FindingSort>(initial.sort);
  let panel: HTMLDivElement | undefined;
  /**
   * A filter or sort change keeps the reader's place: the list above the
   * toolbar never moves, and a shorter list below it cannot pull the page
   * to the top (the browser clamps scrollY when the document shrinks).
   */
  const keepPlace = (change: () => void) => {
    if (typeof window === "undefined") return change();
    const y = window.scrollY;
    const height = panel?.offsetHeight ?? 0;
    if (panel) panel.style.minHeight = `${height}px`;
    change();
    queueMicrotask(() =>
      requestAnimationFrame(() => {
        if (panel) panel.style.minHeight = "";
        const max = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: Math.min(y, Math.max(0, max)) });
      }),
    );
  };
  // Filter and sort changes are history entries (Back undoes a filter), and
  // live in the URL, so a reload or a shared link keeps them.
  let fromHistory = false;
  let editingSearch = false;
  const setFilters = (next: FindingFilters) => keepPlace(() => setFiltersSignal(next));
  const setSort = (next: FindingSort) => keepPlace(() => setSortSignal(next));
  createEffect(
    on(
      [filters, sort],
      ([current, order]) => {
        if (typeof window === "undefined" || fromHistory) return;
        const url = new URL(window.location.href);
        for (const key of FINDING_PARAMS) url.searchParams.delete(key);
        for (const [key, value] of Object.entries(findingStateToSearch(current, order)))
          url.searchParams.set(key, value);
        // A filter or sort change is not "this finding": a copied link must
        // not jump to whichever finding was opened last (round 13 D16).
        if (url.hash.startsWith("#finding-")) url.hash = "";
        if (url.href !== window.location.href) {
          if (editingSearch) window.history.replaceState(window.history.state, "", url.href);
          else window.history.pushState(window.history.state, "", url.href);
        }
        editingSearch = false;
        setLocationHash(window.location.hash);
      },
      { defer: true },
    ),
  );
  onMount(() => {
    const onPop = () => {
      const state = findingStateFromSearch(window.location.search);
      fromHistory = true;
      setFiltersSignal(state.filters);
      setSortSignal(state.sort);
      fromHistory = false;
    };
    window.addEventListener("popstate", onPop);
    onCleanup(() => window.removeEventListener("popstate", onPop));
  });
  const patch = (next: Partial<FindingFilters>) => setFilters({ ...filters(), ...next });
  /** Findings autofix already fixed on the branch. */
  const fixedIds = createMemo(
    () =>
      new Set(
        Object.entries(props.appliedBy ?? {})
          .filter(([, sha]) => sha !== props.ciFailedOn && sha !== props.ciUnavailableOn)
          .map(([id]) => id),
      ),
  );
  createEffect(
    on(
      () => props.request,
      (request) => {
        if (!request) return;
        // Only statuses this review has: a filter nobody can see a chip for
        // must never be left on.
        const statuses = request.statuses.filter((status) =>
          props.findings.some((f) => f.status === status),
        );
        // Not through keepPlace: this is a jump to the list, so the page
        // must end at the findings, not where it was.
        setFiltersSignal({ ...emptyFindingFilters(), statuses });
        queueMicrotask(() =>
          requestAnimationFrame(() =>
            panel?.scrollIntoView?.({ block: "start", behavior: scrollBehavior() }),
          ),
        );
      },
      { defer: true },
    ),
  );
  /**
   * Sorted and filtered, with the order kept while only statuses change (a
   * post, a pending post confirming): the card being acted on stays where
   * the reader is instead of re-sorting out of view. A new filter, sort or
   * set of findings sorts afresh.
   */
  let lastOrder: string[] = [];
  let lastBasis = "";
  const visible = createMemo(() => {
    let next = sortFindings(filterFindings(props.findings, filters(), fixedIds()), sort());
    const basis = JSON.stringify([filters(), sort()]);
    const ids = next.map((f) => f.rowKey);
    const sameSet =
      basis === lastBasis &&
      ids.length === lastOrder.length &&
      ids.every((id) => lastOrder.includes(id));
    if (sameSet) {
      const at = new Map(lastOrder.map((id, index) => [id, index]));
      next = [...next].sort((a, b) => at.get(a.rowKey)! - at.get(b.rowKey)!);
    }
    lastOrder = next.map((f) => f.rowKey);
    lastBasis = basis;
    return next;
  });
  // By row, not id: a collapsed duplicate can share its primary's id, and an
  // id-keyed map then drew the duplicate on both cards (DITTO-694).
  const byRow = createMemo(() => new Map(props.findings.map((f) => [f.rowKey, f])));
  // Each facet counts what the other active filters leave: a chip says how
  // many it would show if pressed.
  const facet = (except: "severity" | "status" | "category" | "dismissed" | "fixed") =>
    filterFindings(props.findings, filters(), fixedIds(), except);
  const severityCounts = createMemo(() => countBy(facet("severity"), (f) => f.severity));
  // One bucket per finding (statusBucket): a dismissed one only under Dismissed.
  const statusCounts = createMemo(() => countBy(facet("status"), (f) => statusBucket(f)));
  const categoryCounts = createMemo(() => countBy(facet("category"), (f) => f.category));
  const allCategories = createMemo(() => countBy(props.findings, (f) => f.category));
  const reproduced = createMemo(
    () => visible().filter((f) => f.verification.kind === "reproduced").length,
  );
  const fixedCount = createMemo(() => props.findings.filter((f) => fixedIds().has(f.id)).length);
  // The dismissed and fixed chips follow the other filters too (round 13 D13).
  const dismissedFacet = createMemo(() => facet("dismissed"));
  const fixedFacet = createMemo(() => facet("fixed"));
  const active = () => {
    const f = filters();
    return (
      f.severities.length + f.categories.length + f.statuses.length > 0 ||
      f.reproducedOnly ||
      Boolean(f.fixed) ||
      f.query.trim() !== ""
    );
  };
  /**
   * Severity sort: a section per severity. File sort: a section per file,
   * with its count, collapsible. Keyed by name, so a filter change keeps the
   * sections that stay (and the reader's place).
   */
  const groups = createMemo(() => {
    const map = new Map<
      string,
      { key: string; severity: ReviewSeverity | ""; path: string; items: NormalizedFinding[] }
    >();
    for (const f of visible()) {
      const key = sort() === "severity" ? f.severity : sort() === "file" ? f.path : "all";
      const group = map.get(key) ?? {
        key,
        severity: sort() === "severity" ? f.severity : ("" as const),
        path: sort() === "file" ? f.path : "",
        items: [],
      };
      group.items.push(f);
      map.set(key, group);
    }
    const list = [...map.values()];
    if (sort() === "severity")
      list.sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
    return list;
  });
  const groupByKey = createMemo(() => new Map(groups().map((g) => [g.key, g])));
  const [collapse, setCollapse] = createSignal(0);
  // One card starts open: the first posted critical or high finding, and only
  // when no link names another. Every such card open put two screens of diff
  // before the rest of the list. Each card reads it once, when it is made, so
  // a card never folds or opens under you.
  const firstOpen = createMemo(() => {
    const items = groups().flatMap((g) => g.items);
    const hash = typeof window !== "undefined" ? window.location.hash : "";
    if (items.some((f) => hash === `#${findingAnchor(f.id)}`)) return undefined;
    // A phone opens on the list of titles: one open card was two screens.
    if (isPhone()) return undefined;
    return items.find(
      (f) => f.status === "posted" && (f.severity === "critical" || f.severity === "high"),
    )?.id;
  });
  return (
    <div class="stack" data-testid="findings-panel" ref={(el) => (panel = el)}>
      <Show when={missing() && !props.onMissing}>
        <p class="rv-warn" role="status" data-testid="finding-missing">
          Finding not found in this run. The link may be from another review of this pull request;
          this run's findings are below.
        </p>
      </Show>
      <Show when={hiddenByFilter()}>
        <p class="rv-warn tiny" role="status" data-testid="finding-hidden-by-filter">
          The linked finding is hidden by your filters.{" "}
          <button
            type="button"
            class="text-link"
            onClick={() => {
              setFilters(emptyFindingFilters());
              setHiddenByFilter("");
              requestAnimationFrame(() => requestAnimationFrame(() => checkHash(true)));
            }}
          >
            Clear the filters and show it
          </button>
        </p>
      </Show>
      <div class="rv-filters" role="toolbar" aria-label="Filter findings">
        <div class="rv-filter-row">
          <label class="search rv-search">
            <Search aria-hidden="true" />
            <Input
              type="search"
              placeholder="Search findings"
              aria-label="Search findings"
              value={filters().query}
              onInput={(event) => {
                editingSearch = true;
                patch({ query: event.currentTarget.value });
              }}
            />
          </label>
          <label class="rv-sort">
            <span class="sr-only">Sort findings</span>
            <Select
              aria-label="Sort findings"
              value={sort()}
              onChange={(event) => setSort(event.currentTarget.value as FindingSort)}
              options={[
                { value: "severity", label: "Sort: severity" },
                { value: "confidence", label: "Sort: confidence" },
                { value: "file", label: "Group by file" },
              ]}
            />
          </label>
        </div>
        {/* Round 25 phone: three rows of chips put ~620px between the Findings
            heading and the first finding; a phone folds them under one line. */}
        <PhoneFold summary="Filter by severity, status or category">
          <div class="rv-filter-row" role="group" aria-label="Severity">
            <span class="rv-filter-label">Severity</span>
            <For each={SEVERITIES.filter((s) => props.findings.some((f) => f.severity === s))}>
              {(severity) => (
                <FilterChip
                  group="severity"
                  label={SEVERITY_LABEL[severity]}
                  severity={severity}
                  count={severityCounts().get(severity) ?? 0}
                  pressed={filters().severities.includes(severity)}
                  onToggle={() => patch({ severities: toggle(filters().severities, severity) })}
                />
              )}
            </For>
          </div>
          <div class="rv-filter-row" role="group" aria-label="Status">
            <span class="rv-filter-label">Status</span>
            {/* A pressed status stays visible even with no findings in it, so no
              filter is ever active without a chip to turn it off. */}
            <For
              each={STATUSES.filter(
                (s) =>
                  props.findings.some((f) => statusBucket(f) === s) ||
                  filters().statuses.includes(s),
              )}
            >
              {(status) => (
                <FilterChip
                  group="status"
                  label={STATUS_LABEL[status]}
                  count={statusCounts().get(status) ?? 0}
                  pressed={filters().statuses.includes(status)}
                  onToggle={() => patch({ statuses: toggle(filters().statuses, status) })}
                />
              )}
            </For>
            <Show when={props.findings.some((f) => f.verification.kind === "reproduced")}>
              <FilterChip
                group="evidence"
                label="Reproduced"
                count={reproduced()}
                pressed={filters().reproducedOnly}
                onToggle={() => patch({ reproducedOnly: !filters().reproducedOnly })}
              />
            </Show>
            <Show when={props.findings.some((f) => f.dismissed)}>
              <FilterChip
                group="dismissed"
                label="Dismissed"
                count={dismissedFacet().filter((f) => f.dismissed).length}
                pressed={filters().dismissed === "only"}
                onToggle={() => patch({ dismissed: filters().dismissed === "only" ? "" : "only" })}
              />
              <FilterChip
                group="dismissed"
                label="Hide dismissed"
                count={dismissedFacet().filter((f) => !f.dismissed).length}
                pressed={filters().dismissed === "hide"}
                onToggle={() => patch({ dismissed: filters().dismissed === "hide" ? "" : "hide" })}
              />
            </Show>
            <Show when={fixedCount()}>
              <FilterChip
                group="fixed"
                label="Fixed by autofix"
                count={fixedFacet().filter((f) => fixedIds().has(f.id)).length}
                pressed={filters().fixed === "only"}
                onToggle={() => patch({ fixed: filters().fixed === "only" ? "" : "only" })}
              />
              <FilterChip
                group="fixed"
                label="Hide fixed"
                count={fixedFacet().filter((f) => !fixedIds().has(f.id)).length}
                pressed={filters().fixed === "hide"}
                onToggle={() => patch({ fixed: filters().fixed === "hide" ? "" : "hide" })}
              />
            </Show>
          </div>
          <Show when={allCategories().size > 1}>
            <div class="rv-filter-row" role="group" aria-label="Category">
              <span class="rv-filter-label">Category</span>
              <For each={[...allCategories().keys()].sort()}>
                {(category) => (
                  <FilterChip
                    group="category"
                    label={categoryLabel(category)}
                    count={categoryCounts().get(category) ?? 0}
                    pressed={filters().categories.includes(category)}
                    onToggle={() => patch({ categories: toggle(filters().categories, category) })}
                  />
                )}
              </For>
            </div>
          </Show>
        </PhoneFold>
        <div class="rv-filter-row rv-filter-foot">
          <span class="count" data-testid="findings-count" aria-live="polite">
            Showing {visible().length} of {props.findings.length}{" "}
            {props.findings.length === 1 ? "finding" : "findings"}
          </span>
          <Show when={active()}>
            <button
              type="button"
              class="text-link"
              onClick={() => setFilters(emptyFindingFilters())}
            >
              Clear filters
            </button>
          </Show>
          {/* Opened one by one, a run's findings were screens of diff each:
              one tap folds them back to titles. */}
          <button
            type="button"
            class="text-link"
            data-testid="findings-collapse-all"
            onClick={() => setCollapse(collapse() + 1)}
          >
            Collapse all
          </button>
        </div>
      </div>
      <Show
        when={visible().length}
        fallback={
          <EmptyState
            icon={<Search />}
            title="No findings match"
            description="Clear a filter to see the rest of this review."
            action={
              <Pill size="sm" onClick={() => setFilters(emptyFindingFilters())}>
                Clear filters
              </Pill>
            }
          />
        }
      >
        <For each={groups().map((g) => g.key)}>
          {(key) => {
            const group = () => groupByKey().get(key)!;
            // A long group shows its first few, then "Show all": fourteen
            // mediums pushed the lows and everything after them screens away.
            // A link to a finding further down opens the group.
            const linkedInside = () =>
              group().items.some(
                (f, i) =>
                  i >= groupShown() &&
                  (locationHash() === `#${findingAnchor(f.id)}` || f.id === untrack(firstOpen)),
              );
            const [all, setAll] = createSignal(false);
            const visible = () =>
              all() || linkedInside() ? group().items : group().items.slice(0, groupShown());
            const list = () => (
              <div class="rv-finding-list">
                {/* Keyed by row: a finding updated in place (posted) keeps its
                    card, and every card keeps its open state. */}
                <For each={visible().map((f) => f.rowKey)}>
                  {(row) => {
                    const finding = () => byRow().get(row)!;
                    const id = () => finding().id;
                    return (
                      <FindingCard
                        finding={finding()}
                        repository={props.repository}
                        thresholdsAtRun={props.thresholdsAtRun}
                        unpublished={props.unpublished}
                        earlierOnPr={props.earlierOnPr}
                        postContext={props.postContext}
                        feedback={props.feedback}
                        recheck={props.recheck}
                        headSha={props.headSha}
                        appliedIn={props.appliedBy?.[id()]}
                        ciFailedOn={props.ciFailedOn}
                        ciUnavailableOn={props.ciUnavailableOn}
                        prNumber={props.prNumber}
                        runId={props.runId}
                        startOpen={id() === untrack(firstOpen)}
                        collapse={collapse()}
                        companyId={props.companyId}
                        codeHidden={props.codeHidden}
                        workspace={props.workspace}
                        onPost={props.onPost}
                        onReviewLatest={props.onReviewLatest}
                        postPending={props.pendingPosts?.has(id())}
                        postPendingMessage={props.pendingMessages?.get(id())}
                        onAlreadyOnPr={props.onAlreadyOnPr}
                      />
                    );
                  }}
                </For>
                <Show when={group().items.length > groupShown() && !linkedInside()}>
                  <button
                    type="button"
                    class="text-link tiny rv-group-more"
                    aria-expanded={all()}
                    onClick={() => setAll(!all())}
                    data-testid="group-show-all"
                  >
                    {all() ? "Show fewer" : `Show all ${group().items.length}`}
                  </button>
                </Show>
              </div>
            );
            return (
              <Show
                when={group().path}
                fallback={
                  <section
                    class="rv-group"
                    id={group().severity ? `rv-sev-${group().severity}` : undefined}
                    aria-label={
                      group().severity
                        ? SEVERITY_LABEL[group().severity as ReviewSeverity]
                        : "Findings"
                    }
                  >
                    <Show when={group().severity}>
                      {(severity) => (
                        <h3 class="rv-group-head">
                          <SeverityBadge severity={severity() as ReviewSeverity} />
                          <span class="muted">{group().items.length}</span>
                        </h3>
                      )}
                    </Show>
                    {list()}
                  </section>
                }
              >
                {/* Grouped by file: a native disclosure, so Enter or Space on
                    the header folds the file, with its count. */}
                <details class="rv-group rv-file-group" open data-testid="file-group">
                  <summary class="rv-group-head rv-file-head">
                    <span class="mono rv-file-path">{group().path}</span>
                    <span class="muted">
                      {group().items.length} {group().items.length === 1 ? "finding" : "findings"}
                    </span>
                  </summary>
                  {list()}
                </details>
              </Show>
            );
          }}
        </For>
      </Show>
    </div>
  );
}

/** A path as directory and file name with its line, wrapping at its slashes. */
function LocationParts(props: { text: string }) {
  const cut = () => props.text.lastIndexOf("/") + 1;
  return (
    <span class="rv-path-row">
      <span class="rv-path-dir">
        <Breakable text={props.text.slice(0, cut())} />
      </span>
      <span class="rv-path-base">{props.text.slice(cut())}</span>
    </span>
  );
}

export function FindingCard(props: {
  finding: NormalizedFinding;
  /** The one card a run page opens on arrival (see Findings). */
  startOpen?: boolean;
  /** Bumped by "Collapse all": every card folds. */
  collapse?: number;
  repository?: Partial<ReviewRepository>;
  /** `repository` holds the run's own thresholds (its snapshot), not today's. */
  thresholdsAtRun?: boolean;
  /** The run was superseded before publishing: nothing of its own is on GitHub. */
  unpublished?: boolean;
  /** Markers an earlier review left on the PR (earlierCommentMarkers): still on GitHub. */
  earlierOnPr?: ReadonlySet<string>;
  /** For a manager's view: why a withheld finding can't be posted (`notPostableReason`). */
  postContext?: PostContext;
  /** What the newest review of the PR says about each finding (older reviews only). */
  recheck?: ReadonlyMap<string, string>;
  /** Feedback and dismissal controls (run page): refetch after a change. */
  feedback?: { readOnly?: boolean; onChanged?: () => Promise<unknown> | unknown };
  headSha: string;
  /** The autofix commit that applied this finding's fix, if any. */
  appliedIn?: string;
  /** The autofix commit CI failed on, if any: its fixes aren't called fixed. */
  ciFailedOn?: string;
  ciUnavailableOn?: string;
  prNumber?: number;
  runId?: string;
  companyId?: string;
  codeHidden?: boolean;
  /** The organization that owns the run; "" for a personal workspace. */
  workspace?: string;
  onPost?: (finding: NormalizedFinding) => Promise<void>;
  /** Start a review of the pull request's latest push (a post refused as stale). */
  onReviewLatest?: () => void;
  /** A post of this finding is waiting for Ditto's confirmation. */
  postPending?: boolean;
  postPendingMessage?: string;
  /** The finding turned out to be on the PR already (a post refused as such). */
  onAlreadyOnPr?: (finding: NormalizedFinding, commentUrl: string) => void;
}) {
  const f = () => props.finding;
  /**
   * The settings the review ran with, for explanations: none when the run
   * has no snapshot (then only the reason's category is said, never today's
   * thresholds as the run's).
   */
  const ranWith = () => (props.thresholdsAtRun === false ? undefined : props.repository);
  const anchor = findingAnchor(props.finding.id);
  const linked = () => typeof window !== "undefined" && window.location.hash === `#${anchor}`;
  // Only what most needs reading starts open: the one a link names, or the
  // run's first posted critical or high finding. A run with dozens of
  // findings was otherwise tens of screens of expanded cards.
  const [open, setOpen] = createSignal(linked() || props.startOpen === true);
  createEffect(
    on(
      () => props.collapse,
      () => setOpen(false),
      { defer: true },
    ),
  );
  // Another finding link opened on this same page: expand and show that card.
  onMount(() => {
    const onHash = () => {
      if (!linked()) return;
      setOpen(true);
      requestAnimationFrame(() => {
        const card = document.getElementById(anchor);
        if (typeof card?.scrollIntoView === "function") card.scrollIntoView({ block: "start" });
      });
    };
    window.addEventListener("hashchange", onHash);
    onCleanup(() => window.removeEventListener("hashchange", onHash));
  });
  const bodyId = `finding-body-${props.finding.rowKey.replace(/[^\w-]/g, "")}`;
  /**
   * The explanation to show. A v1 record's title is its body's first line, so
   * a one-line body is not repeated; a v2 row that only restates its title
   * falls back to the verifier's note.
   */
  const explained = () =>
    f().legacy ? Boolean(f().body.trim()) && f().title !== f().body.trim() : hasExplanation(f());
  const findingUrl = () =>
    props.runId ? runLink(window.location.origin, props.runId, props.companyId ?? "", f().id) : "";
  /**
   * What the last action did, said under the action row: a toast would sit
   * on top of the very buttons someone is working through.
   */
  const [note, setNote] = createSignal("");
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  let noteEl: HTMLParagraphElement | undefined;
  const say = (text: string) => {
    setNote(text);
    // On a phone the actions wrap onto several rows: bring the confirmation
    // into view wherever the button was.
    requestAnimationFrame(() => noteEl?.scrollIntoView?.({ block: "nearest" }));
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => setNote(""), 6000);
  };
  onCleanup(() => clearTimeout(noteTimer));
  /** The button opens the system share sheet (a phone) rather than copying. */
  const canShare = () =>
    typeof navigator !== "undefined" &&
    typeof (navigator as { share?: unknown }).share === "function" &&
    typeof matchMedia === "function" &&
    matchMedia("(pointer: coarse)").matches;
  const copyLink = async () => {
    if (await copyText(findingUrl()))
      say(
        props.workspace
          ? `Link copied. It opens for members of ${props.workspace}.`
          : "Link copied. It opens in your personal workspace, so only you can open it; share the GitHub comment with others.",
      );
    else toast.error("Copy failed");
  };
  const copyBrief = async () => {
    // On a phone, the system share sheet is the natural "send to a teammate",
    // in plain text: chat apps and mail show Markdown as raw symbols.
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    if (canShare()) {
      const text = teammateBrief(f(), {
        repository: fullName(),
        prNumber: props.prNumber ?? 0,
        headSha: props.headSha,
        findingUrl: findingUrl(),
        appliedIn: props.appliedIn,
        explanation: explained() ? f().body : f().verification.reason || f().title,
        workspace: props.workspace,
        repo: ranWith(),
        plain: true,
      });
      try {
        await nav.share!({ title: f().title, text });
        say("Shared.");
        return;
      } catch (cause) {
        if ((cause as { name?: string }).name === "AbortError") return;
      }
    }
    const ok = await copyText(
      teammateBrief(f(), {
        repository: fullName(),
        prNumber: props.prNumber ?? 0,
        headSha: props.headSha,
        findingUrl: findingUrl(),
        appliedIn: props.appliedIn,
        explanation: explained() ? f().body : f().verification.reason || f().title,
        workspace: props.workspace,
        repo: ranWith(),
      }),
    );
    if (ok)
      say(
        `Copied for a teammate${f().commentUrl ? ", with the GitHub comment link before the Ditto link" : ""}. ${
          props.workspace
            ? `The Ditto link opens for members of ${props.workspace}.`
            : "The Ditto link is to your personal workspace, so only you can open it."
        }`,
      );
    else toast.error("Copy failed");
  };
  const fullName = () => props.repository?.fullName ?? "";
  const fileLevel = () => f().anchor === "file";
  const location = () =>
    fileLevel()
      ? f().path
      : f().startLine && f().startLine !== f().line
        ? `${f().path}:${f().startLine}–${f().line}`
        : `${f().path}:${f().line}`;
  const locationUrl = () =>
    fileLevel()
      ? `https://github.com/${fullName()}/blob/${props.headSha}/${f().path}`
      : blobUrl(fullName(), props.headSha, f().path, f().startLine, f().line);
  // A file-level comment carries its fix as a fenced block in the body: it is
  // shown once, labelled (current code, then the fix), and not in the prose.
  const looseFix = () => fileLevel() && Boolean(f().suggestion.trim());
  const shownBody = () => (looseFix() ? withoutFence(f().body, f().suggestion) : f().body);
  /** What the suggestion leaves out ("also needs …"), or "". */
  const partial = () => partialFix(f());
  const copyFix = async () => {
    const ok = await copyText(
      copyableFix(f(), {
        repository: fullName(),
        prNumber: props.prNumber,
        headSha: props.headSha,
      }),
    );
    if (ok) say(`Fix copied, with ${f().path}:${findingRange(f())} on the first line.`);
    else toast.error("Copy failed");
  };
  const patchName = () =>
    `${fullName().split("/").pop() || "repo"}-${props.prNumber ?? "pr"}-${f().path.split("/").pop()}-${findingRange(f())}.patch`;
  const downloadPatch = () => {
    const patch = buildPatch([f()], {
      source: `${fullName()}#${props.prNumber ?? ""} at ${props.headSha.slice(0, 7)}`,
      filename: patchName(),
    });
    downloadText(patchName(), patch.text);
    say(`Saved ${patchName()}. Apply it from the repository root with: ${patch.command}`);
  };
  const [posting, setPosting] = createSignal(false);
  /** Sent, not confirmed: no Post, no retry, until Ditto confirms or the window ends. */
  const pending = () => Boolean(props.postPending || f().postPending);
  /** Why the last post did not go through, with what can be done about it. */
  const [postProblem, setPostProblem] = createSignal<ReturnType<typeof postProblemOf> | null>(null);
  /** One request per post, however many clicks or taps (the backend is idempotent too). */
  let inFlight: Promise<void> | null = null;
  const send = () => {
    if (inFlight || pending()) return inFlight ?? Promise.resolve();
    setPosting(true);
    setPostProblem(null);
    inFlight = props.onPost!(f())
      .catch((cause: unknown) => {
        const problem = postProblemOf(cause);
        setPostProblem(problem);
        // Already on the PR from an earlier commit: say so on the card now.
        if ((cause as { code?: string })?.code === "review_finding_already_on_pr")
          props.onAlreadyOnPr?.(f(), problem.commentUrl ?? "");
      })
      .finally(() => {
        setPosting(false);
        inFlight = null;
      });
    return inFlight;
  };
  /** Post this withheld finding to the pull request, after saying what that does. */
  const post = () => {
    if (posting()) return;
    confirm({
      managerOnly: true,
      title: `Post this finding to #${props.prNumber ?? ""}?`,
      body: () => (
        <div class="stack-sm">
          <p>
            Ditto posts "{f().title}" on the pull request as a review comment
            {f().suggestion.trim() && f().anchor === "line" ? ", with its suggested change" : ""},
            marked as posted by you from Ditto. It was kept off because:{" "}
            {withheldExplanation(f(), ranWith(), props.unpublished)}
          </p>
          <p data-testid="post-confirm-autofix">
            {f().withheldReason === "below_confidence"
              ? "Posting makes it visible on the PR. It stays below the confidence threshold, so @ditto fix and autofix never commit it."
              : f().suggestion.trim()
                ? "Posting makes it visible on the PR, and its fix then counts like any posted finding's: @ditto fix (and autofix, when on) can commit it."
                : "Posting makes it visible on the PR."}
          </p>
        </div>
      ),
      confirmLabel: "Post to PR",
      onConfirm: () => send(),
    });
  };
  const copyPrompt = async () => {
    const ok = await copyText(
      props.codeHidden
        ? memberAgentPrompt(f(), {
            repository: fullName(),
            prNumber: props.prNumber,
            headSha: props.headSha,
          })
        : agentPromptFor(f(), fullName(), {
            prNumber: props.prNumber,
            headSha: props.headSha,
            appliedIn: props.appliedIn,
          }),
    );
    if (ok) say("Prompt copied for your AI agent.");
    else toast.error("Copy failed");
  };
  const FixButtons = () => (
    <>
      <Pill
        size="sm"
        icon={<Clipboard aria-hidden="true" />}
        onClick={() => void copyFix()}
        data-testid="copy-fix"
        title="Copies code from the pull request, unredacted"
      >
        Copy fix
      </Pill>
      <Show when={patchable(f()) && findingLife(f()) !== "dismissed"}>
        <Pill
          size="sm"
          icon={<Download aria-hidden="true" />}
          onClick={downloadPatch}
          data-testid="download-patch"
        >
          Download .patch
        </Pill>
      </Show>
    </>
  );
  const hasEvidence = () =>
    Boolean(f().verification.reason || f().verification.evidence || f().verification.command);
  return (
    <article
      id={anchor}
      tabindex="-1"
      class="rv-finding"
      classList={{ open: open(), muted: f().status !== "posted" }}
      data-testid="finding"
      data-finding-id={f().id}
      data-path={f().path}
      data-severity={f().severity}
      data-status={f().status}
      data-category={f().category}
    >
      <header class="rv-finding-head">
        <Show when={props.recheck?.get(f().id)}>
          {(state) => (
            <p class="tiny rv-recheck" data-testid="finding-recheck">
              {state()}
            </p>
          )}
        </Show>
        <div class="rv-finding-badges">
          <SeverityBadge severity={f().severity} />
          <Chip>{categoryLabel(f().category)}</Chip>
          {/* One chip, from findingLife and LIFE_LABEL's vocabulary. */}
          {(() => {
            const life = findingLife(f(), {
              settings: ranWith(),
              unpublished: props.unpublished,
              earlierOnPr: props.earlierOnPr,
            });
            // Both reasons when both hold: a low score and no verification
            // (round 13 flow D15: the chip said one, the card the other).
            const reason = f().markerConflict
              ? "shares a thread"
              : `${WITHHELD_SHORT[f().withheldReason] ?? "not posted"}${
                  f().verification.kind === "unverified" &&
                  f().withheldReason !== "rejected_by_verifier"
                    ? ", unverified"
                    : ""
                }`;
            if (life === "dismissed")
              return (
                <span data-testid="finding-dismissed-chip">
                  <Chip tone="paper">Dismissed</Chip>
                </span>
              );
            if (life === "posted") return <Chip tone="green">Inline on the PR</Chip>;
            if (life === "in_body")
              return (
                <span data-testid="finding-in-body">
                  <Chip
                    tone="green"
                    title="GitHub didn't accept it as an inline comment, so Ditto wrote it into the summary review, with the full text in a follow-up comment."
                  >
                    In the PR summary (GitHub refused it inline)
                  </Chip>
                </span>
              );
            if (life === "merged")
              // DITTO-694: the same issue twice in this review, posted once.
              return (
                <span data-testid="finding-merged">
                  <Chip
                    tone="paper"
                    title="Ditto found this issue more than once in this review and posted it once, under another finding. That finding's comment covers this one."
                  >
                    Merged into another finding
                  </Chip>
                </span>
              );
            if (life === "on_pr")
              return f().alreadyOnPr ? (
                // Backend `already_on_pr`: its comment stands, counted as posted.
                <span data-testid="already-on-pr">
                  <Chip
                    tone="green"
                    title="A later review kept it off for a threshold, but Ditto's comment for it is still on the pull request, and it counts as posted."
                  >
                    Already on the PR
                  </Chip>
                </span>
              ) : f().status === "withheld" ? (
                // A stricter re-review kept it off, but an earlier review's
                // comment for it still stands (evaluator D2).
                <span data-testid="earlier-comment-stands">
                  <Chip
                    tone="green"
                    title={`This review kept it off (${reason}), but an earlier review's comment for it is still on the pull request: Ditto doesn't remove a comment for a threshold.`}
                  >
                    Already on the PR · earlier comment
                  </Chip>
                </span>
              ) : (
                <Chip
                  tone="green"
                  title="An earlier review's comment for this issue is on the pull request."
                >
                  {STATUS_LABEL.duplicate}
                </Chip>
              );
            if (life === "summary")
              return (
                <Chip tone="blue" title={withheldExplanation(f(), ranWith(), props.unpublished)}>
                  Listed in the PR summary · {reason}
                </Chip>
              );
            if (life === "would_post")
              return (
                <Chip tone="paper" title={SUPERSEDED_TEXT}>
                  Would have posted (superseded)
                </Chip>
              );
            return (
              <Chip tone="amber" title={withheldExplanation(f(), ranWith(), props.unpublished)}>
                {life === "summary_unknown"
                  ? `Not inline · ${reason} · may be in the PR summary`
                  : `Not on GitHub · ${reason}`}
              </Chip>
            );
          })()}
          <Show when={f().verification.kind === "reproduced"}>
            <Chip tone="blue">
              <ShieldCheck aria-hidden="true" /> Reproduced
            </Chip>
          </Show>
          <Show when={fileLevel()}>
            <Chip
              tone="ink"
              title="Posted on the file: no changed line in this pull request can carry it"
            >
              File-level comment
            </Chip>
          </Show>
          <Show when={props.appliedIn}>
            {(sha) => (
              <Chip
                tone={
                  props.ciFailedOn === sha() || props.ciUnavailableOn === sha() ? "amber" : "green"
                }
                title={
                  props.ciUnavailableOn === sha()
                    ? "Autofix committed this fix, but CI could not be confirmed. Check GitHub before merging."
                    : props.ciFailedOn === sha()
                      ? "Autofix committed this fix, and CI failed on that commit: it isn't confirmed fixed."
                      : "Autofix committed this fix to the pull request branch"
                }
              >
                <Check aria-hidden="true" />{" "}
                {props.ciUnavailableOn === sha()
                  ? "Fix committed, CI unavailable, in"
                  : props.ciFailedOn === sha()
                    ? "Fix committed, CI failed, in"
                    : "Fixed in"}{" "}
                <a
                  class="mono"
                  href={`https://github.com/${fullName()}/commit/${sha()}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {sha().slice(0, 7)}
                </a>
              </Chip>
            )}
          </Show>
          <Show when={f().legacy}>
            <Chip title="Recorded by the v1 engine, before severity and confidence existed">
              v1 record
            </Chip>
          </Show>
          <span class="rv-finding-meter">
            <ConfidenceMeter
              value={f().confidence}
              threshold={props.repository?.minConfidence}
              current={!props.thresholdsAtRun}
            />
          </span>
        </div>
        <button
          type="button"
          class="rv-finding-toggle"
          aria-expanded={open()}
          aria-controls={bodyId}
          onClick={() => {
            const next = !open();
            setOpen(next);
            // The expanded finding is the URL's #finding-…, so a reload keeps it.
            if (typeof window === "undefined") return;
            const url = new URL(window.location.href);
            if (next) url.hash = anchor;
            else if (url.hash === `#${anchor}`) url.hash = "";
            else return;
            window.history.replaceState(window.history.state, "", url.href);
            setLocationHash(window.location.hash);
          }}
        >
          <span class="rv-finding-title">
            <InlineCode text={open() ? fullTitle(f()) : f().title} />
          </span>
          <ChevronDown class="chev" aria-hidden="true" />
        </button>
        {/* The whole path, wrapping at its slashes: cut to one line, paths
            under a long shared directory all read the same. */}
        <div class="rv-finding-loc mono" title={location()}>
          <Show when={fullName() && props.headSha} fallback={<LocationParts text={location()} />}>
            <ExternalLink href={locationUrl()}>
              <LocationParts text={location()} />
            </ExternalLink>
          </Show>
        </div>
      </header>
      <Show when={open()}>
        <div class="rv-finding-body stack-sm" id={bodyId}>
          <Show when={f().markerConflict}>
            {/* #3082 marker_conflict: withheld, its thread is another finding's. */}
            <p class="rv-withheld" data-testid="marker-conflict">
              <strong>Shares a thread with a different issue.</strong> Ditto already has a thread
              for this issue key in this file, and it may be a different issue, so this one wasn't
              posted.{" "}
              <Show when={f().commentUrl}>
                {(url) => <ExternalLink href={url()}>Open that thread</ExternalLink>}
              </Show>
            </p>
          </Show>
          <Show when={f().unknownStatus}>
            <p class="rv-withheld tiny" data-testid="unknown-status">
              Ditto reported a status this page doesn't know, so it's shown as not posted. Check the
              pull request for its comment.
            </p>
          </Show>
          <Show when={withheldExplanation(f(), ranWith(), props.unpublished)}>
            {(why) => (
              <p class="rv-withheld" data-testid="withheld-reason">
                <strong>Why it was not posted:</strong> {why()}
              </p>
            )}
          </Show>
          <Show
            when={explained()}
            fallback={
              <div class="rv-thin" data-testid="thin-finding">
                <Show
                  when={f().verification.reason && !f().legacy}
                  fallback={
                    <p class="tiny muted">
                      {f().legacy
                        ? "Recorded by the first version of Ditto Review, which stored only this one-line description and the reproduction below."
                        : "Ditto recorded only a title for this finding, with no explanation."}
                    </p>
                  }
                >
                  <p class="tiny muted">
                    Ditto recorded only a title for this finding. The verifier's note:
                  </p>
                  <Markdown source={f().verification.reason} />
                </Show>
              </div>
            }
          >
            <Markdown source={shownBody()} />
          </Show>
          <Show when={props.codeHidden}>
            <p class="tiny muted" data-testid="code-hidden">
              {f().commentUrl
                ? "Code blocks are hidden for members: the code, the diff and the fix are visible to owners and admins. Descriptions may name functions and files. Ask an owner or admin, or open the GitHub comment if you can read the repository."
                : findingLife(f(), {
                      settings: ranWith(),
                      unpublished: props.unpublished,
                      earlierOnPr: props.earlierOnPr,
                    }) === "summary"
                  ? "Code blocks are hidden for members: code is visible to owners and admins. Descriptions may name functions and files. On GitHub it's a line in the summary review, not a comment of its own; ask an owner or admin for the code."
                  : "Code blocks are hidden for members: code is visible to owners and admins. Descriptions may name functions and files. It has no GitHub comment of its own; ask an owner or admin for the code."}
            </p>
          </Show>
          <Show when={f().diffHunk}>
            <HunkView
              hunk={f().diffHunk}
              path={f().path}
              startLine={fileLevel() ? 0 : f().startLine}
              line={fileLevel() ? -1 : f().line}
            />
          </Show>
          <Show when={f().suggestion && !fileLevel()}>
            <SuggestionDiff
              before={f().existingCode}
              after={f().suggestion}
              startLine={f().startLine}
              applicable={f().suggestionAnchored !== false}
              appliedIn={props.appliedIn}
              commentUrl={f().commentUrl}
              status={f().collapsed ? "merged" : f().status}
              inSummary={
                findingLife(f(), {
                  settings: ranWith(),
                  unpublished: props.unpublished,
                  earlierOnPr: props.earlierOnPr,
                }) === "summary"
              }
            />
          </Show>
          <Show when={looseFix()}>
            {/* A file-level finding: what is there now, then what Ditto proposes,
                each labelled, so the fix never reads as the current code. */}
            <Show when={f().existingCode.trim() && !props.codeHidden}>
              <figure class="rv-code" data-testid="file-level-current">
                <figcaption class="rv-code-head">
                  <span>Current code · {f().path} at this head</span>
                </figcaption>
                <pre class="rv-md-code">
                  <code>{f().existingCode}</code>
                </pre>
              </figure>
            </Show>
            <figure class="rv-code" data-testid="file-level-fix">
              <figcaption class="rv-code-head">
                <span>
                  {partial() ? "Partial fix" : "Proposed fix"} · in the comment body, not a
                  one-click suggestion
                </span>
              </figcaption>
              <pre class="rv-md-code">
                <code>{f().suggestion}</code>
              </pre>
            </figure>
          </Show>
          <Show when={partial()}>
            {(more) => (
              <p class="rv-warn tiny" role="note" data-testid="partial-fix">
                <strong>Partial fix:</strong> the suggested lines are not the whole fix. Also
                needed: {more()} Use the prompt or make the rest of the change by hand.
              </p>
            )}
          </Show>
          <Show when={importClaim(f()) && f().suggestion.trim() && !props.appliedIn}>
            <p class="tiny muted" data-testid="import-claim">
              The fix assumes the file already imports what it uses. Ditto doesn't show the import
              lines here: check them before applying it.
            </p>
          </Show>
          <Show when={hasEvidence()}>
            <details class="rv-evidence" data-testid="finding-evidence">
              <summary>
                {f().verification.kind === "reproduced"
                  ? "Reproduction evidence"
                  : f().withheldReason === "rejected_by_verifier"
                    ? "Why the verifier rejected this"
                    : "Why Ditto flagged this"}
                <Show when={f().confidence !== null}>
                  <span class="muted rv-evidence-meta">· confidence {f().confidence}%</span>
                </Show>
              </summary>
              <div class="stack-sm">
                <Show when={f().verification.reason}>
                  <Markdown source={f().verification.reason} />
                </Show>
                <Show when={f().verification.command}>
                  <p class="tiny muted">Command</p>
                  <pre class="rv-pre mono">{f().verification.command}</pre>
                </Show>
                <Show when={f().verification.evidence}>
                  <p class="tiny muted">Evidence</p>
                  <pre class="rv-pre mono">{f().verification.evidence}</pre>
                </Show>
              </div>
            </details>
            <Show
              when={
                props.postContext && f().withheldReason === "rejected_by_verifier"
                  ? notPostableReason(f(), props.postContext)
                  : ""
              }
            >
              {(why) => (
                <p class="tiny rv-not-postable" data-testid="rejected-not-postable">
                  {why()}
                </p>
              )}
            </Show>
          </Show>
          <Show when={props.appliedIn}>
            {(sha) => (
              <p class="rv-applied" role="note" data-testid="already-applied">
                <strong>Already applied in {sha().slice(0, 7)}.</strong> Autofix committed this fix
                to the pull request branch. Don't apply it again; the copy and patch are under "Fix
                details" if you need them.
              </p>
            )}
          </Show>
          <div class="rv-finding-actions">
            <Show
              when={f().suggestion.trim()}
              fallback={
                <Show when={!props.codeHidden}>
                  <Show
                    when={fixGuidance(f())}
                    fallback={
                      <span class="tiny muted" data-testid="no-local-fix">
                        {explained()
                          ? "No suggested code for this finding."
                          : "No fix was proposed for this finding."}
                      </span>
                    }
                  >
                    {(guidance) => (
                      <p class="tiny rv-guidance" data-testid="no-local-fix">
                        <strong>No suggested code. What to change:</strong>{" "}
                        <InlineCode text={guidance()} prose />
                      </p>
                    )}
                  </Show>
                </Show>
              }
            >
              <Show
                when={
                  // A dismissed finding offers no fix (findingLife, round 15 H1).
                  findingLife(f()) === "dismissed" ? false : !props.appliedIn && !partial()
                }
                fallback={
                  <Show
                    when={findingLife(f()) !== "dismissed" && props.appliedIn}
                    fallback={
                      <Show when={findingLife(f()) === "dismissed"}>
                        <span class="tiny muted" data-testid="dismissed-no-fix">
                          Dismissed: its fix is not offered. Undo the dismissal to get it back.
                        </span>
                      </Show>
                    }
                  >
                    <details class="rv-applied-fix" data-testid="applied-fix-details">
                      <summary>Fix details (already applied)</summary>
                      <div class="rv-finding-actions">
                        <FixButtons />
                      </div>
                    </details>
                  </Show>
                }
              >
                <FixButtons />
              </Show>
            </Show>
            <Show when={pending()}>
              <p class="tiny" role="status" data-testid="post-pending">
                Posting… Ditto is still confirming the comment.
              </p>
            </Show>
            {/* A withheld finding a manager can't post says why, in place of the button. */}
            <Show
              when={
                props.postContext &&
                !pending() &&
                !(props.onPost && f().canPost) &&
                // A rejection says so beside its evidence instead.
                !(f().withheldReason === "rejected_by_verifier" && hasEvidence())
                  ? notPostableReason(f(), props.postContext)
                  : ""
              }
            >
              {(why) => (
                <p class="tiny muted rv-not-postable" data-testid="not-postable">
                  {why()}
                </p>
              )}
            </Show>
            <Show when={props.onPost && f().canPost && f().status === "withheld" && !pending()}>
              <Pill
                size="sm"
                tone="coral"
                icon={<Send aria-hidden="true" />}
                busy={posting()}
                onClick={() => void post()}
                data-testid="post-finding"
              >
                Post to PR
              </Pill>
            </Show>
            <Show when={pending() ? null : postProblem()}>
              {(problem) => (
                <p class="rv-warn tiny" role="alert" data-testid="post-error">
                  {problem().message}{" "}
                  <Show when={problem().commentUrl}>
                    {(url) => (
                      <a class="text-link" href={url()} target="_blank" rel="noopener noreferrer">
                        Open the existing comment
                      </a>
                    )}
                  </Show>
                  <Show when={problem().retry}>
                    <button
                      type="button"
                      class="text-link"
                      disabled={posting()}
                      onClick={() => void send()}
                      data-testid="post-retry"
                    >
                      Try again
                    </button>
                  </Show>
                  <Show when={problem().copyFix && f().suggestion.trim()}>
                    <button type="button" class="text-link" onClick={() => void copyFix()}>
                      Copy the fix instead
                    </button>
                  </Show>
                  <Show when={problem().reviewLatest && props.onReviewLatest}>
                    <button
                      type="button"
                      class="text-link"
                      onClick={() => props.onReviewLatest!()}
                      data-testid="post-review-latest"
                    >
                      Review the latest push
                    </button>
                  </Show>
                </p>
              )}
            </Show>
            <Show when={f().postedBy}>
              <span class="tiny muted" data-testid="posted-by">
                Posted by {f().postedBy} from Ditto
              </span>
            </Show>
            {/* A member's prompt carries no code: the finding as returned (its
                code already hidden) and where it is; their agent reads the
                checkout. */}
            <Pill
              size="sm"
              icon={<Bot aria-hidden="true" />}
              onClick={() => void copyPrompt()}
              data-testid="copy-agent-prompt"
              title={
                props.codeHidden
                  ? "Copies the finding's title, location, severity, confidence and description: no code"
                  : "Copies code from the pull request (the finding's lines and fix), unredacted"
              }
            >
              Copy prompt for AI agent
            </Pill>
            <Show when={props.runId}>
              <Pill
                size="sm"
                icon={<Send aria-hidden="true" />}
                onClick={() => void copyBrief()}
                data-testid="copy-for-teammate"
              >
                {canShare() ? "Share" : "Copy for teammate"}
              </Pill>
              <Pill
                size="sm"
                tone="ghost"
                icon={<Link2 aria-hidden="true" />}
                onClick={() => void copyLink()}
                data-testid="copy-finding-link"
              >
                Copy link
              </Pill>
            </Show>
            <Show when={f().commentUrl}>
              <a
                class="pill sm ghost"
                href={f().commentUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {f().collapsed
                  ? "View the comment it merged into"
                  : f().status === "duplicate"
                    ? "View the original comment"
                    : "View comment on GitHub"}{" "}
                <ExternalIcon aria-hidden="true" />
              </a>
            </Show>
          </div>
          <p
            ref={(el) => (noteEl = el)}
            class="tiny rv-action-note"
            role="status"
            aria-live="polite"
            data-testid="finding-note"
          >
            {note()}
          </p>
          <Show when={props.runId && props.feedback}>
            <FindingFeedback
              finding={f()}
              runId={props.runId!}
              companyId={props.companyId ?? ""}
              readOnly={props.feedback!.readOnly}
              onChanged={props.feedback!.onChanged}
              repository={fullName()}
              prNumber={props.prNumber}
              findingUrl={findingUrl()}
            />
          </Show>
          {/* An open finding can be two screens tall: fold it from its end
              and land back on its title. */}
          <button
            type="button"
            class="text-link tiny rv-finding-fold"
            aria-controls={bodyId}
            onClick={(event) => {
              const card = event.currentTarget.closest<HTMLElement>(".rv-finding");
              setOpen(false);
              card?.scrollIntoView?.({ block: "nearest" });
            }}
          >
            Collapse this finding
          </button>
        </div>
      </Show>
    </article>
  );
}
