/**
 * Ditto Review: everything the review screens compute, as plain functions.
 *
 * Kept out of the components so it can be unit tested without rendering, and
 * kept in `.ts` because the dev source locator rewrites tag-like text inside
 * `.tsx` string literals and regexes (see AGENTS.md, "Model picker").
 */
import type {
  ReviewAutofix,
  ReviewContributorApproval,
  ReviewFeedbackVerdict,
  ReviewFinding,
  ReviewFindingStatus,
  ReviewMode,
  ReviewPathInstruction,
  ReviewRepository,
  ReviewRepositoryInput,
  ReviewSkipRules,
  ReviewResult,
  ReviewRun,
  ReviewRunAttempt,
  ReviewRunSettings,
  ReviewRunTrigger,
  ReviewSeverity,
  ReviewTrigger,
  ReviewVerificationKind,
} from "@heyditto/api-client";
// The money module alone: model.ts stays importable by the Bun probes, which
// cannot load the package index's JSX.
import { formatUsd } from "@heyditto/console-core/money";

// ---------------------------------------------------------------------------
// Vocabulary

export const SEVERITIES: readonly ReviewSeverity[] = ["critical", "high", "medium", "low"];

/** Contributor approval's values, most permissive last. */
export const CONTRIBUTOR_APPROVALS: readonly ReviewContributorApproval[] = [
  "auto",
  "first_time_contributors",
  "all_outside_collaborators",
  "off",
];

export const CONTRIBUTOR_APPROVAL_LABEL: Record<ReviewContributorApproval, string> = {
  auto: "Default (first-time contributors on public repositories)",
  first_time_contributors: "First-time contributors",
  all_outside_collaborators: "All outside collaborators",
  off: "Off: review every pull request",
};

/** What each value holds, as the settings page explains it. */
export const CONTRIBUTOR_APPROVAL_HELP: Record<ReviewContributorApproval, string> = {
  auto: "Public repository: like First-time contributors. Private repository: every pull request is reviewed.",
  first_time_contributors:
    "Pull requests from authors with no merged contribution to this repository wait for a maintainer's approval.",
  all_outside_collaborators:
    "Pull requests from anyone who is not an owner, member or collaborator of this repository wait for a maintainer's approval.",
  off: "Ditto reviews every pull request automatically, whoever opened it.",
};
export const severityRank = (severity: string | undefined): number => {
  const index = SEVERITIES.indexOf(severity as ReviewSeverity);
  return index < 0 ? SEVERITIES.length : index;
};
export const SEVERITY_LABEL: Record<ReviewSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const CATEGORY_LABEL: Record<string, string> = {
  bug: "Bug",
  security: "Security",
  performance: "Performance",
  concurrency: "Concurrency",
  data: "Data",
  api: "API",
  test: "Tests",
  maintainability: "Maintainability",
  other: "Other",
};
export const categoryLabel = (category: string) =>
  CATEGORY_LABEL[category] ?? category.replace(/_/g, " ");

export const STATUS_LABEL: Record<ReviewFindingStatus, string> = {
  // By the backend status: posted inline, or not (a summary listing included).
  posted: "Inline",
  withheld: "Not inline",
  // One term everywhere: an earlier review's comment that is still on the PR.
  duplicate: "Already on the PR",
};

/**
 * Superseded, one definition everywhere (backend main codereview/service.go
 * finishes a run "superseded" when a newer commit, a closed or changed pull
 * request, or changed access came before publication; its error says which).
 */
export const SUPERSEDED_TEXT =
  "Superseded before it published (a newer commit, a closed or changed pull request, or changed access), so it posted nothing to GitHub.";

export const RUN_STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  publishing: "Publishing",
  completed: "Completed",
  partial: "Partial",
  failed: "Failed",
  superseded: "Superseded",
  cancelled: "Cancelled",
  /** Not started: a spend limit was reached (backend "Spend controls", coming). */
  skipped: "Skipped",
};

/**
 * What each run status means: one definition, shown wherever the status is
 * (chip tooltips, the status filter's legend).
 */
export const RUN_STATUS_HELP: Record<string, string> = {
  queued: "Waiting for a review runner to pick it up.",
  running: "The engine is reviewing the pull request.",
  publishing: "The review finished; Ditto is posting it to GitHub.",
  // Published: its summary review, and any comments (0 is a clean review).
  completed:
    "The review finished and published its summary review to GitHub, with a comment for each finding it posted (none on a clean review).",
  partial:
    "The review stopped before every file (its budget or time limit) and posted what it found in the files it reached.",
  failed: "The review stopped with an error before posting.",
  superseded: SUPERSEDED_TEXT,
  cancelled: "Someone cancelled it; nothing was posted.",
  skipped:
    "Not started, so nothing was sent to a model or charged: a spend limit had no room (Ditto starts it once there is room), or the pull request is from an outside contributor and waits for a maintainer to approve the commit.",
};

export const RUN_TRIGGER_LABEL: Record<ReviewRunTrigger, string> = {
  poll: "Push",
  // Not led by "@": the screen and the CSV read the same (no formula guard).
  mention: "Mention (@ditto)",
  manual: "Manual",
  autofix: "Autofix follow-up",
};
export const runTrigger = (run: Pick<ReviewRun, "trigger">): ReviewRunTrigger =>
  run.trigger && run.trigger in RUN_TRIGGER_LABEL ? run.trigger : "poll";

export const MODE_LABEL: Record<ReviewMode, string> = {
  suggest: "Suggest",
  autofix: "Autofix",
};
export const TRIGGER_LABEL: Record<ReviewTrigger, string> = {
  auto: "Every push",
  // Not led by "@": the screen and the CSV read the same (no formula guard).
  mention: "Mention (@ditto)",
};

// ---------------------------------------------------------------------------
// Findings

export interface NormalizedVerification {
  kind: ReviewVerificationKind;
  reason: string;
  command: string;
  evidence: string;
  /** True when the row predates v2 and `verification` was a bare string. */
  legacy: boolean;
}

export interface NormalizedFinding {
  id: string;
  /**
   * Unique per row of one result. A finding's id is not: a duplicate the
   * engine collapsed can carry its primary's id (DITTO-694, run df7bfdee),
   * so rows are keyed by this and the id stays the API identity.
   */
  rowKey: string;
  path: string;
  line: number;
  startLine: number;
  severity: ReviewSeverity;
  category: string;
  /** Null for legacy rows, which carried no confidence score. */
  confidence: number | null;
  title: string;
  body: string;
  suggestion: string;
  existingCode: string;
  diffHunk: string;
  agentPrompt: string;
  verification: NormalizedVerification;
  status: ReviewFindingStatus;
  withheldReason: string;
  commentUrl: string;
  /** `file` findings are posted as file-level comments: no line range, no applicable suggestion. */
  anchor: "line" | "file";
  /**
   * Whether GitHub can apply the suggestion with one click. False means the
   * fix was posted as a plain code block; null means the engine did not say
   * (pre-contract rows), which is treated as applicable.
   */
  suggestionAnchored: boolean | null;
  /** Present on v1 rows only: the v1 engine stored nothing but path, line and body. */
  legacy: boolean;
  /** The engine's root-cause key: the same issue found again keeps it. */
  issueKey: string;
  /** Identity across reviews of the PR, by the backend's marker rule (`markerOf`). */
  marker: string;
  /** A manager may post this withheld finding now (the backend says so). */
  canPost: boolean;
  /** A post was sent and Ditto is confirming it (a 202 pending). */
  postPending: boolean;
  /** Posted from the console by this person ("" when the review posted it). */
  postedBy: string;
  postedAt: string;
  /**
   * The backend marked it `already_on_pr` (#3082, "Findings already on the
   * PR"): withheld by a threshold, but its comment still stands. Only ever
   * from the backend's status: the console never infers it (a marker match
   * alone is not the backend's same-issue rule).
   */
  alreadyOnPr: boolean;
  /**
   * DITTO-694: a duplicate the backend collapsed into another finding of the
   * same review pass (`collapsed: true`): the same issue found twice in this
   * review, posted once. Not an earlier comment, not counted in the headline,
   * and its fix is the other finding's. False for every other finding.
   */
  collapsed: boolean;
  /**
   * `marker_conflict` (#3082): withheld because Ditto's thread for this
   * issue key in this file is another finding's, which may be a different
   * issue. `commentUrl` links that thread.
   */
  markerConflict: boolean;
  /** The backend sent a status this console doesn't know: shown as withheld. */
  unknownStatus: boolean;
  /**
   * Feedback on this finding (backend "Finding feedback and dismissal",
   * feature-detected): null when this backend has none, so the page offers
   * the honest route instead (reply on GitHub, or ask a manager).
   */
  feedback: NormalizedFeedback | null;
  /** A manager may dismiss it (the backend says so). */
  canDismiss: boolean;
  /**
   * Dismissed on the pull request by a manager: who, when and why. Read from
   * the detail's overlay (`dismissed`), or from #3084's `dismissal` link that
   * publication stores on a later run's finding (withheld, `dismissed`), so
   * a list view keeps the dismissal after the PR is reviewed again.
   */
  dismissed: { by: string; at: string; reason: string } | null;
  /**
   * Posted, but written into the summary review (and follow-up comments)
   * because GitHub refused it inline (main publish.go: `publishMode:
   * "summary_only"`, or a refused file-level comment): not an inline comment.
   */
  inBody: boolean;
  /** Main: GitHub refused the suggestion anchor; a plain fenced fix, never a one-click one. */
  downgraded: boolean;
  /**
   * render.go's order among the findings the summary could list, from the
   * whole result (normalizeFindings): the rank among comment-limit findings,
   * and, for an off-diff finding, the confidences of those listed before it
   * (its rank depends on the run's confidence threshold). Absent for a
   * finding normalized on its own.
   */
  limitRank?: number;
  additionalAhead?: number[];
}

export interface NormalizedFeedback {
  mine: ReviewFeedbackVerdict | null;
  counts: Record<ReviewFeedbackVerdict, number>;
  /** Managers only: each person's verdict and note. */
  entries: { name: string; verdict: ReviewFeedbackVerdict; note: string; at: string }[];
}

export const FEEDBACK_VERDICTS: ReviewFeedbackVerdict[] = ["wrong", "not_useful", "useful"];
export const FEEDBACK_LABEL: Record<ReviewFeedbackVerdict, string> = {
  wrong: "Wrong",
  not_useful: "Not useful",
  useful: "Useful",
};
const verdictOf = (value: unknown): ReviewFeedbackVerdict | null =>
  FEEDBACK_VERDICTS.includes(value as ReviewFeedbackVerdict)
    ? (value as ReviewFeedbackVerdict)
    : null;

function normalizeFeedback(raw: Partial<ReviewFinding>): NormalizedFeedback | null {
  if (raw.canFeedback !== true && (raw.feedback === undefined || raw.feedback === null))
    return null;
  const counts = raw.feedback?.counts ?? {};
  const count = (key: ReviewFeedbackVerdict) => {
    const n = Number(counts[key] ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  return {
    mine: verdictOf(raw.feedback?.mine),
    counts: { wrong: count("wrong"), not_useful: count("not_useful"), useful: count("useful") },
    entries: (raw.feedback?.entries ?? []).flatMap((e) => {
      const verdict = verdictOf(e.verdict);
      return verdict
        ? [
            {
              name: e.name?.trim() || "A workspace member",
              verdict,
              note: e.note?.trim() ?? "",
              at: e.updatedAt ?? e.createdAt ?? "",
            },
          ]
        : [];
    }),
  };
}

/** Finding statuses this console reads; any other is withheld (fail closed). */
const KNOWN_WIRE_STATUSES = new Set([
  "posted",
  "withheld",
  "duplicate",
  "already_on_pr",
  "marker_conflict",
]);

const LEGACY_REPRODUCED = /passed on (the )?base[\s\S]*failed on (the )?head/i;

function firstLine(text: string, limit = 90) {
  const line =
    text
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
      .find(Boolean) ?? "";
  return line.length > limit ? `${line.slice(0, limit - 1).trimEnd()}…` : line;
}

/**
 * Accept any stored finding — v2, v1 with a string `verification`, or a row
 * with missing fields — and return one shape the UI can render without
 * guarding every property.
 */
export function normalizeFinding(raw: Partial<ReviewFinding>, index: number): NormalizedFinding {
  const line = Number.isFinite(raw.line) ? Number(raw.line) : 0;
  const startLine =
    Number.isFinite(raw.startLine) && Number(raw.startLine) > 0 && Number(raw.startLine) <= line
      ? Number(raw.startLine)
      : line;
  const body = typeof raw.body === "string" ? raw.body : "";
  const legacy = typeof raw.verification === "string" || raw.severity === undefined;
  let verification: NormalizedVerification;
  if (typeof raw.verification === "string") {
    // v1 posted only findings a focused command reproduced, and stored that
    // command's evidence as prose.
    verification = {
      kind: LEGACY_REPRODUCED.test(raw.verification) ? "reproduced" : "unverified",
      reason: "",
      command: "",
      evidence: raw.verification,
      legacy: true,
    };
  } else if (raw.verification && typeof raw.verification === "object") {
    const kind = raw.verification.kind;
    verification = {
      kind: kind === "reproduced" || kind === "verified" ? kind : "unverified",
      reason: raw.verification.reason ?? "",
      command: raw.verification.command ?? "",
      evidence: raw.verification.evidence ?? "",
      legacy: false,
    };
  } else {
    verification = { kind: "unverified", reason: "", command: "", evidence: "", legacy: false };
  }
  // "Already on the PR" (backend #3082): a re-found issue whose earlier
  // comment stands. Rendered like a duplicate, which links that comment.
  const rawStatus = String(raw.status ?? "");
  const alreadyOnPr =
    rawStatus === "already_on_pr" || String(raw.withheldReason ?? "") === "already_on_pr";
  // #3082: shares its thread with an issue that may differ. Withheld: not
  // posted, not in the headline (CONTRACT.md "marker_conflict").
  const markerConflict = rawStatus === "marker_conflict";
  // Fail closed: only an explicit "posted" is posted. A status this console
  // doesn't know (a future one) is withheld, never counted as on the PR.
  // No status at all is a v1 row, read as backend main reads it
  // (codereview/result.go): posted only when it was reproduced.
  const status: ReviewFindingStatus = alreadyOnPr
    ? "duplicate"
    : rawStatus === "posted" || rawStatus === "withheld" || rawStatus === "duplicate"
      ? (rawStatus as ReviewFindingStatus)
      : rawStatus === "" && verification.kind === "reproduced"
        ? "posted"
        : "withheld";
  const severity = SEVERITIES.includes(raw.severity as ReviewSeverity)
    ? (raw.severity as ReviewSeverity)
    : "medium";
  // #3084: publication withholds a covered re-find as `dismissed` and links
  // the dismissal; the list carries that, not the detail's overlay.
  const link = raw.dismissal && typeof raw.dismissal === "object" ? raw.dismissal : null;
  const dismissedNow =
    raw.dismissed === true ||
    link !== null ||
    (status === "withheld" && String(raw.withheldReason ?? "") === "dismissed");
  const confidence =
    typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
      ? Math.max(0, Math.min(100, Math.round(raw.confidence)))
      : null;
  return {
    id: raw.id || `finding-${index}-${raw.path ?? ""}-${line}`,
    rowKey: raw.id || `finding-${index}-${raw.path ?? ""}-${line}`,
    path: raw.path ?? "",
    line,
    startLine,
    severity,
    category: raw.category || "other",
    confidence,
    title: raw.title?.trim() || firstLine(body) || `${raw.path ?? "Finding"}:${line}`,
    body,
    suggestion: raw.suggestion ?? "",
    existingCode: raw.existingCode ?? "",
    diffHunk: raw.diffHunk ?? "",
    agentPrompt: raw.agentPrompt ?? "",
    verification,
    status,
    withheldReason: status === "withheld" ? (raw.withheldReason ?? "") : "",
    markerConflict,
    unknownStatus: rawStatus !== "" && !KNOWN_WIRE_STATUSES.has(rawStatus),
    commentUrl: raw.commentUrl ?? "",
    anchor: raw.anchor === "file" ? "file" : "line",
    suggestionAnchored: typeof raw.suggestionAnchored === "boolean" ? raw.suggestionAnchored : null,
    legacy,
    issueKey: raw.issueKey ?? "",
    marker: markerOf(raw),
    // Backend "Post a withheld finding": only ever true for a manager's view.
    canPost: raw.canPost === true,
    postPending: raw.postPending === true,
    postedBy: raw.postedBy?.name?.trim() || (raw.postedBy ? "a workspace manager" : ""),
    postedAt: raw.postedAt ?? "",
    alreadyOnPr,
    collapsed: status === "duplicate" && !alreadyOnPr && raw.collapsed === true,
    feedback: normalizeFeedback(raw),
    canDismiss: raw.canDismiss === true && !dismissedNow,
    dismissed: dismissedNow
      ? {
          by:
            raw.dismissedBy?.name?.trim() ||
            link?.dismissedBy?.name?.trim() ||
            "a workspace manager",
          at: raw.dismissedAt ?? link?.dismissedAt ?? "",
          reason: raw.dismissReason?.trim() || link?.reason?.trim() || "",
        }
      : null,
    // A comment link to the summary review or a follow-up comment is not an
    // inline thread; normalizeFindings adds summary_only's line findings.
    inBody:
      status === "posted" && /#(issuecomment|pullrequestreview)-\d+/.test(raw.commentUrl ?? ""),
    downgraded: raw.downgraded === true,
  };
}

/** Test files the engine skipped because the pull request was large (`result.skipped`). */
export function skippedTests(result: ReviewResult | undefined | null): number {
  return (result?.skipped ?? []).filter((s) => s?.reason === "large_pr_tests").length;
}

/** One repository's health at a glance: failures this week, and runs waiting or stuck. */
export interface RepositoryHealth {
  /** Reviews that failed in the last 7 days (their current attempt). */
  failed: number;
  queued: number;
  /** Queued past the usual pickup, or running past a time limit (`stuckInfo`). */
  stuck: number;
  /** Of `stuck`, the queued ones. */
  stuckQueued: number;
  running: number;
  /** Runs a retry finished whose earlier attempt failed this week (its attempts loaded). */
  failedThenRetried: number;
  /** Runs whose earlier attempt failed this week and whose retry is queued or running. */
  failedRetrying: number;
}

const LIVE_RUN = new Set(["queued", "running", "publishing"]);

export function repositoryHealth(
  runs: readonly ReviewRun[],
  now: number,
  days = 7,
  /** Earlier attempts by run id: a failure a retry fixed still happened this week. */
  attempts: Record<string, readonly ReviewRunAttempt[]> = {},
): RepositoryHealth {
  const since = now - days * 86_400_000;
  const out: RepositoryHealth = {
    failed: 0,
    queued: 0,
    stuck: 0,
    stuckQueued: 0,
    running: 0,
    failedThenRetried: 0,
    failedRetrying: 0,
  };
  for (const run of runs) {
    const failedBefore = (attempts[run.id] ?? []).some(
      (a) => a.status === "failed" && Date.parse(a.finishedAt ?? a.startedAt ?? "") >= since,
    );
    if (run.status === "failed" && Date.parse(run.createdAt) >= since) out.failed += 1;
    // An earlier attempt failed: "then a retry finished" only once it has
    // (completed or partial); a retry queued or running is still retrying.
    else if (failedBefore && (run.status === "completed" || run.status === "partial"))
      out.failedThenRetried += 1;
    else if (failedBefore && LIVE_RUN.has(run.status)) out.failedRetrying += 1;
    // A retry that was skipped (or cancelled) never erases the failure it
    // retried (round 13 evaluator D9).
    else if (failedBefore) out.failed += 1;
    if (run.status === "queued") out.queued += 1;
    if (run.status === "running" || run.status === "publishing") out.running += 1;
    const stuck = stuckInfo(run, runLimits(run).maxMinutes, now);
    if (stuck) {
      out.stuck += 1;
      if (stuck.kind === "queued") out.stuckQueued += 1;
    }
  }
  return out;
}

/** "2 failed in the last 7 days · 1 stuck", or "" when nothing needs a look. */
export function healthLine(health: RepositoryHealth): string {
  const parts: string[] = [];
  if (health.failed) parts.push(`${health.failed} failed in the last 7 days`);
  if (health.failedThenRetried)
    parts.push(
      `${health.failedThenRetried} failed in the last 7 days, then ${health.failedThenRetried === 1 ? "a retry" : "retries"} finished`,
    );
  if (health.failedRetrying)
    parts.push(`${health.failedRetrying} failed in the last 7 days, retrying now`);
  if (health.stuck) parts.push(`${health.stuck} stuck`);
  // Each run once: a stuck one is "stuck", not also waiting or running.
  const waiting = health.queued - health.stuckQueued;
  if (waiting > 0) parts.push(`${waiting} waiting to start`);
  const running = health.running - (health.stuck - health.stuckQueued);
  if (running > 0) parts.push(`${running} running`);
  return parts.join(" · ");
}

/**
 * Path filters that leave a repository almost nothing to review: judged on
 * the files its recent reviews saw (their coverage and findings), else on
 * patterns that exclude everything. "" when they leave enough.
 */
export function filterCoverageWarning(
  filters: readonly string[],
  knownPaths: readonly string[],
): string {
  const rules = filters.map((f) => f.trim()).filter(Boolean);
  if (!rules.length) return "";
  if (rules.some((r) => /^!(\*\*|\*\*\/\*|\*)$/.test(r)))
    return "One exclude matches every file, so Ditto has nothing to review here.";
  const unique = [...new Set(knownPaths.filter(Boolean))];
  if (unique.length < 2) return "";
  const kept = unique.filter((path) => pathIncluded(path, rules));
  // Every file seen excluded, or (with enough to judge) nine in ten.
  if (kept.length && (unique.length < 5 || kept.length / unique.length > 0.1)) return "";
  return kept.length
    ? `These filters exclude ${unique.length - kept.length} of the ${unique.length} files this repository's recent reviews looked at: only ${kept.length} would still be reviewed.`
    : `These filters exclude all ${unique.length} files this repository's recent reviews looked at, so Ditto would have almost nothing to review.`;
}

/** Files this repository's recent reviews looked at (coverage, findings, skips). */
export function recentReviewedPaths(runs: readonly ReviewRun[]): string[] {
  const out = new Set<string>();
  for (const run of runs) {
    for (const path of reviewedFiles(run.result) ?? []) out.add(path);
    for (const f of run.result?.findings ?? []) if (f?.path) out.add(f.path);
    for (const s of run.result?.skipped ?? []) if (s?.path) out.add(s.path);
  }
  return [...out];
}

/** One thing someone did on a run: for a manager's audit (who, what, when). */
export interface ActivityEntry {
  at: string;
  who: string;
  what: string;
}

/**
 * A run's activity from what its view carries (no separate log exists yet):
 * who started each attempt and who cancelled it, who posted or dismissed a
 * finding (and undid a dismissal), and feedback entries (managers see them).
 * Oldest first; an entry without a time sorts last.
 */
export function runActivity(
  run: Pick<
    ReviewRun,
    "createdAt" | "startedAt" | "finishedAt" | "trigger" | "requestedBy" | "cancelledBy" | "status"
  >,
  attempts: readonly ReviewRunAttempt[],
  findings: readonly NormalizedFinding[],
  raw: readonly Partial<ReviewFinding>[] = [],
): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  attempts.forEach((a, index) => {
    const n = a.attempt ?? index + 1;
    out.push({
      at: a.startedAt ?? "",
      who: startedByLabel({ requestedBy: a.requestedBy, trigger: String(a.trigger ?? "poll") }),
      what: `Started attempt ${n}`,
    });
    if (a.cancelledBy?.name)
      out.push({ at: a.finishedAt ?? "", who: a.cancelledBy.name, what: `Cancelled attempt ${n}` });
  });
  out.push({
    at: run.startedAt ?? run.createdAt,
    who: startedByLabel({ requestedBy: run.requestedBy, trigger: run.trigger ?? "poll" }),
    what: `Started attempt ${attempts.length + 1}`,
  });
  if (run.cancelledBy?.name)
    out.push({ at: run.finishedAt ?? "", who: run.cancelledBy.name, what: "Cancelled the review" });
  for (const f of findings) {
    if (f.postedBy)
      out.push({ at: f.postedAt, who: f.postedBy, what: `Posted "${f.title}" to the PR` });
    // Each dismissal and each undo main reports is its own entry. Main keeps
    // who dismissed only while the dismissal is active; after an undo only
    // `undismissedAt` is sent (dismiss.go:471), and never who undid it.
    const wire = raw.find((r) => r.id === f.id);
    if (f.dismissed)
      out.push({
        at: f.dismissed.at,
        who: f.dismissed.by,
        what: `Dismissed "${f.title}"${f.dismissed.reason ? `: ${f.dismissed.reason}` : ""}`,
      });
    // Main keeps who undid it in its table but sends no field for it
    // (codereview/dismiss.go:471; review_finding_feedback.go:696-705): the
    // entry names no one rather than a placeholder that reads like a person.
    if (wire?.undismissedAt)
      out.push({
        at: wire.undismissedAt,
        who: "",
        what: `A dismissal of "${f.title}" was undone (Ditto doesn't record who undid it)`,
      });
    for (const e of f.feedback?.entries ?? [])
      out.push({
        at: e.at,
        who: e.name,
        what: `Said "${f.title}" was ${FEEDBACK_LABEL[e.verdict].toLowerCase()}${e.note ? `: ${e.note}` : ""}`,
      });
  }
  const time = (entry: ActivityEntry) => Date.parse(entry.at) || Number.POSITIVE_INFINITY;
  return out.sort((a, b) => time(a) - time(b));
}

/** Who did something, when this backend didn't record it. */
const NOT_RECORDED = "Not recorded";

/** The activity as a CSV: when (UTC), who, what. */
export function activityCsv(entries: readonly ActivityEntry[]): string {
  return (
    [
      "at_utc,who,what",
      ...entries.map((e) => [csvCell(e.at), csvCell(e.who), csvCell(e.what)].join(",")),
    ].join("\n") + "\n"
  );
}

/** What decides whether a manager could post a withheld finding from this page. */
export interface PostContext {
  /** An earlier attempt is on view: posting is from the current one only. */
  viewingEarlier: boolean;
  /** A newer review of this pull request exists. */
  stale: boolean;
  /** The review finished and was posted (completed or partial). */
  published: boolean;
  /**
   * Whether this backend can post withheld findings. true: some finding here
   * shows it (`canPost`, `postedBy`, `postPending`, `already_on_pr`). false:
   * known not to. undefined: can't tell (#3082 omits `canPost` when false,
   * so its absence proves nothing), and nothing is claimed.
   */
  available?: boolean;
}

/** An unverified finding is never postable (CONTRACT.md "Never postable"). */
export const UNVERIFIED_NOT_POSTABLE = "Ditto couldn't verify this finding, so it can't be posted.";

/** The verifier's refusal, next to its evidence (never a bare disabled button). */
export const REJECTED_NOT_POSTABLE =
  "Ditto's verifier rejected this. Posting rejected findings isn't available yet.";

/**
 * Why a withheld finding has no Post to PR for a manager, in the backend's
 * own terms (CONTRACT.md "Post a withheld finding", never postable), or ""
 * when it has one.
 */
export function notPostableReason(
  f: Pick<
    NormalizedFinding,
    "status" | "withheldReason" | "canPost" | "verification" | "path" | "confidence"
  >,
  context: PostContext,
): string {
  if (f.status !== "withheld" || f.canPost) return "";
  if (f.withheldReason === "rejected_by_verifier") return REJECTED_NOT_POSTABLE;
  if (context.viewingEarlier) return "This is an earlier attempt: post from the current one.";
  if (!context.published)
    return "This review hasn't been posted to the pull request, so nothing can be posted from it.";
  if (context.stale)
    return "A newer review of this pull request exists: post from that one, for the latest commit.";
  if (f.withheldReason === "path_filtered")
    return "The repository's path filters exclude this file, so Ditto doesn't post findings on it.";
  if (f.withheldReason === "not_on_changed_line")
    return "It isn't on a line this pull request changed, so it can't be posted as a review comment.";
  // CONTRACT.md "Never postable": a threshold reason on an unverified
  // finding (the verifier said so, or never answered) is not postable.
  if (
    f.verification.kind === "unverified" &&
    (f.withheldReason === "below_confidence" ||
      f.withheldReason === "below_severity" ||
      f.withheldReason === "comment_limit")
  )
    return `${UNVERIFIED_NOT_POSTABLE} ${
      f.confidence !== null && f.confidence > 0
        ? `The verifier scored it ${f.confidence}% but couldn't confirm it.`
        : "The verifier didn't confirm it, or didn't answer."
    } Review the latest push again to verify it.`;
  if (/(^|\/)(docs?|documentation)\/|\.(md|mdx|rst|txt)$/i.test(f.path))
    return "Ditto doesn't post findings on documentation files.";
  if (
    /(^|\/)(vendor|node_modules|dist|build|generated|__snapshots__)\/|\.min\.|_gen\.|\.pb\.go$|(^|\/)go\.sum$|\.lock$|lock\.(json|yaml)$/i.test(
      f.path,
    )
  )
    return "Ditto doesn't post findings on generated or vendored files.";
  if (context.available === false)
    return "Posting a withheld finding from the console isn't available yet. Copy its fix, or lower the threshold and review again.";
  if (context.available === undefined)
    return "Ditto isn't offering to post this finding. Copy its fix, or lower the threshold and review again.";
  return "Ditto can't post this finding.";
}

/**
 * The settings a run or attempt started with (`settings`, coming), or null
 * when the backend doesn't record them (main): then the page says so rather
 * than show today's settings as the run's.
 */
export function runSettings(entry: object | undefined | null): ReviewRunSettings | null {
  const settings = (entry as { settings?: unknown } | null | undefined)?.settings;
  if (!settings || typeof settings !== "object") return null;
  return Object.keys(settings).length ? (settings as ReviewRunSettings) : null;
}

/** "high+ · 75% confidence · 3 comments" from a settings snapshot. */
export function thresholdsLine(settings: ReviewRunSettings): string {
  const parts: string[] = [];
  if (settings.minSeverity) parts.push(`${SEVERITY_LABEL[settings.minSeverity]} and above`);
  if (typeof settings.minConfidence === "number")
    parts.push(`${settings.minConfidence}% confidence`);
  if (typeof settings.maxComments === "number")
    parts.push(`${settings.maxComments} ${settings.maxComments === 1 ? "comment" : "comments"}`);
  // backend#3118: older snapshots have no verdict setting; they read as off.
  parts.push(
    settings.reviewVerdicts
      ? `verdicts on (${SEVERITY_LABEL[settings.blockingSeverity ?? "high"]} and above blocks)`
      : "verdicts off",
  );
  return parts.join(" · ");
}

/** Why a verdict is "no verdict", in words (codereview/verdict.go:49-66). */
const VERDICT_REASON: Record<string, string> = {
  incomplete_review: "the review wasn't complete, so Ditto doesn't approve",
  blocking_finding_open:
    "a finding at or above the blocking severity is open on the pull request (already on it, or held back)",
  blocking_thread_open:
    "one of Ditto's threads at or above the blocking severity is still unresolved",
  threads_unknown: "Ditto couldn't read which of its threads are resolved",
};
/** Why an approval or change request wasn't submitted (verdict.go:68-78). */
const VERDICT_SKIPPED: Record<string, string> = {
  unchanged: "it is the same as Ditto's last verdict on this commit",
  in_progress: "another review was submitting a verdict on this pull request",
  not_current: "the pull request moved on (a newer commit, closed, or Ditto's own)",
};

/**
 * A run's verdict in words, one spelling for the list, the run page and the
 * pull request's reviews (backend#3118). Null when the run had none (the
 * setting was off).
 */
/** The verdict as one line: "Approved: a complete review …" (short, then why). */
export const verdictLine = (verdict: ReviewResult["verdict"] | undefined): string => {
  const v = verdictLabel(verdict);
  return v ? `${v.short}: ${v.detail}` : "";
};

export function verdictLabel(
  verdict: ReviewResult["verdict"] | undefined,
): { key: "approved" | "changes" | "none"; short: string; detail: string } | null {
  if (!verdict) return null;
  const threshold = `${SEVERITY_LABEL[verdict.blockingSeverity] ?? verdict.blockingSeverity} and above`;
  const notSent = verdict.error
    ? ` It wasn't submitted: ${verdict.error}`
    : verdict.skipped
      ? ` Not submitted again: ${VERDICT_SKIPPED[verdict.skipped] ?? verdict.skipped}.`
      : "";
  if (verdict.event === "APPROVE")
    return {
      key: "approved",
      short: "Approved",
      detail: `a complete review with nothing ${threshold} open.${notSent}`,
    };
  if (verdict.event === "REQUEST_CHANGES")
    return {
      key: "changes",
      short: `Changes requested (${verdict.blockingFindings} blocking)`,
      detail: `it posted ${verdict.blockingFindings} ${verdict.blockingFindings === 1 ? "finding" : "findings"} ${threshold}.${notSent}`,
    };
  return {
    key: "none",
    short: "No verdict",
    detail: `${VERDICT_REASON[verdict.reason ?? ""] ?? "Ditto left a comment only"}. An earlier verdict stands.${notSent}`,
  };
}

export function normalizeFindings(result: ReviewResult | undefined | null): NormalizedFinding[] {
  const list = Array.isArray(result?.findings) ? result.findings : [];
  const out = list.map((finding, index) => normalizeFinding(finding ?? {}, index));
  const seen = new Map<string, number>();
  for (const f of out) {
    const n = seen.get(f.rowKey) ?? 0;
    seen.set(f.rowKey, n + 1);
    if (n > 0) f.rowKey = `${f.rowKey}~${n}`;
  }
  // main publish.go: GitHub refused the review's inline comments, so this
  // run's new line findings went into the summary body. A posted thread from
  // an earlier attempt on this head keeps its inline link.
  if (result?.publishMode === "summary_only")
    for (const f of out)
      if (f.status === "posted" && f.anchor === "line" && !/#discussion_r\d+/.test(f.commentUrl))
        f.inBody = true;
  rankSummaryLists(out);
  return out;
}

/** render.go names at most this many in each summary list (full detail). */
export const SUMMARY_LIST_CAP = 30;

/** Records render.go's order in the summary's two lists (see `limitRank`). */
function rankSummaryLists(findings: NormalizedFinding[]) {
  const listable = (f: NormalizedFinding) =>
    f.status === "withheld" && !f.markerConflict && !f.unknownStatus && summaryPath(f.path);
  let rank = 0;
  for (const f of findings)
    if (listable(f) && f.withheldReason === "comment_limit") f.limitRank = rank++;
  // Additional findings: sorted by severity, most severe first (stable).
  const additional = findings
    .filter(
      (f) =>
        listable(f) &&
        (f.withheldReason === "not_on_changed_line" || f.withheldReason === "below_severity") &&
        f.confidence !== null &&
        f.confidence > 0,
    )
    .map((f, index) => ({ f, index }))
    .sort((a, b) => severityRank(a.f.severity) - severityRank(b.f.severity) || a.index - b.index);
  const ahead: number[] = [];
  for (const { f } of additional) {
    f.additionalAhead = [...ahead];
    ahead.push(f.confidence ?? 0);
  }
}

/**
 * Why a finding stayed off the pull request, in words a repository owner can
 * act on. Thresholds are the repository's current ones, per path (a path
 * instruction's severity override wins), and when the current setting would
 * have posted the finding the text says the setting changed after the run,
 * instead of claiming "Low is below Low".
 */
/**
 * Whether a path is one backend main writes into the summary
 * (codereview/result.go `validRepoPath`): relative, clean, no control or
 * backtick characters.
 */
export function summaryPath(path: string): boolean {
  if (!path || path.length > 1024 || path.startsWith("/") || path.startsWith("../")) return false;
  if (path === "." || path === ".." || /[\0\n\r`\\]/.test(path)) return false;
  // filepath.Clean(p) == p: no empty, "." or ".." segments, no trailing slash.
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/**
 * Whether the PR summary review lists a withheld finding by name (backend
 * main codereview/render.go renderSummaryWith, whatever postSummary says;
 * that switch only drops the walkthrough):
 * - "More findings over this repository's comment limit": every
 *   `comment_limit` finding;
 * - "Additional findings not on changed lines": `not_on_changed_line` and
 *   `below_severity` findings with a confidence above 0 and at or above the
 *   run's minConfidence.
 * Below-confidence, rejected, filtered and unverified findings are never
 * listed. `repo` is the run's own settings (only minConfidence matters).
 */
export function inSummaryOnly(
  finding: Pick<NormalizedFinding, "status" | "withheldReason" | "confidence"> & {
    path?: string;
  },
  repo?: Partial<Pick<ReviewRepository, "minConfidence" | "postSummary">>,
): boolean {
  if (finding.status !== "withheld") return false;
  if (finding.path !== undefined && !summaryPath(finding.path)) return false;
  if (finding.withheldReason === "comment_limit") return true;
  return (
    (finding.withheldReason === "not_on_changed_line" ||
      finding.withheldReason === "below_severity") &&
    finding.confidence !== null &&
    finding.confidence > 0 &&
    finding.confidence >= (repo?.minConfidence ?? 70)
  );
}

export function withheldExplanation(
  finding: Pick<NormalizedFinding, "status" | "withheldReason" | "confidence" | "severity"> & {
    path?: string;
    collapsed?: boolean;
  },
  repo?: Partial<
    Pick<
      ReviewRepository,
      | "minConfidence"
      | "minSeverity"
      | "maxComments"
      | "pathInstructions"
      | "pathFilters"
      | "postSummary"
    >
  >,
  /** The run was superseded before publishing: nothing of it is on GitHub. */
  unpublished = false,
): string {
  const text = withheldReasonText(finding, repo, unpublished);
  return unpublished && text ? `${text} ${SUPERSEDED_NOTE}` : text;
}

const SUPERSEDED_NOTE =
  "This review was superseded before it published, so none of it is on the pull request.";

function withheldReasonText(
  finding: Parameters<typeof withheldExplanation>[0],
  repo: Parameters<typeof withheldExplanation>[1],
  unpublished: boolean,
): string {
  if (finding.status === "duplicate")
    return finding.collapsed
      ? "Ditto found this issue more than once in this review and posted it once, under another finding."
      : "Ditto already raised this issue on this pull request, so it was not posted twice.";
  if (finding.status !== "withheld") return "";
  // No settings for the run (`repo` omitted: no snapshot): the reason's
  // category only. Today's thresholds are not the run's, so no numbers.
  if (!repo) {
    switch (finding.withheldReason) {
      case "below_confidence":
        return `The verifier was ${finding.confidence ?? "—"}% confident, below the confidence threshold this review ran with.`;
      case "below_severity":
        return `Rated ${SEVERITY_LABEL[finding.severity]}, below the minimum severity this review ran with (the repository's, or a path instruction's).`;
      case "comment_limit":
        return "The review had already used its inline comment limit on higher-ranked findings (ranked by severity, then confidence). Issues found again count toward the limit even when their comment is already on the PR.";
      case "path_filtered":
        return "The file was excluded by the path filters this review ran with.";
      case "not_on_changed_line":
        return "It points at a line this pull request did not change, so it cannot be an inline comment, and it was not tied to a changed file closely enough to post as a file-level one.";
    }
  }
  const listed =
    findingLife(finding as NormalizedFinding, { settings: repo, unpublished }) === "summary"
      ? " It is listed under Additional findings in the summary review, so it is on the pull request, just not as an inline comment."
      : "";
  const threshold = repo?.minConfidence ?? 70;
  // Why the summary doesn't list it (render.go): confidence, or its cap.
  const notListed = unpublished
    ? ""
    : finding.confidence !== null && finding.confidence > 0 && finding.confidence >= threshold
      ? ` It is not in the summary review either: the summary names at most ${SUMMARY_LIST_CAP} additional findings, the more severe first.`
      : " It is not in the summary review either (below the confidence threshold).";
  switch (finding.withheldReason) {
    case "below_confidence":
      if (finding.confidence !== null && finding.confidence >= threshold)
        return `The verifier was ${finding.confidence}% confident, below the threshold this repository had when the review ran. The threshold is now ${threshold}%, so a new review would post it.`;
      return `The verifier was ${finding.confidence ?? "—"}% confident, below this repository's ${threshold}% threshold for inline comments.`;
    case "below_severity": {
      const instructions = repo?.pathInstructions ?? [];
      const repoMin = SEVERITIES.includes(repo?.minSeverity as ReviewSeverity)
        ? (repo!.minSeverity as ReviewSeverity)
        : "medium";
      const rule = severityForPath(finding.path ?? "", instructions, repoMin);
      const where =
        rule.rule === null
          ? "this repository's minimum severity"
          : `the minimum for ${instructions[rule.rule]!.path.trim()} (path instruction ${rule.rule + 1})`;
      const rated = SEVERITY_LABEL[finding.severity];
      if (severityRank(finding.severity) > severityRank(rule.severity))
        return `Rated ${rated}, below ${where}: ${postsFrom(rule.severity)}.${listed}`;
      return `Rated ${rated}, which was below the minimum severity when this review ran. ${where[0]!.toUpperCase()}${where.slice(1)} is now ${postsFrom(rule.severity)}, so a new review would post it.${listed}`;
    }
    case "not_on_changed_line":
      return `It points at a line this pull request did not change, so it cannot be an inline comment, and it was not tied to a changed file closely enough to post as a file-level one.${listed || notListed}`;
    case "comment_limit":
      return `The review had already used its ${repo?.maxComments ?? 15} inline comments on higher-ranked findings (ranked by severity, then confidence). Issues found again count toward the limit even when their comment is already on the PR.`;
    case "path_filtered": {
      const verdict = explainPath(finding.path ?? "", repo?.pathFilters ?? []);
      if (verdict.included)
        return "The file was excluded by this repository's path filters when the review ran; under the current filters it would be reviewed.";
      return `The file is excluded by this repository's path filters: ${verdict.reason.replace(/^Skipped: /, "")}`;
    }
    case "rejected_by_verifier":
      return "An independent verifier re-read the code and concluded this is not a real problem.";
    case "documentation":
      return "It is on a documentation file, and Ditto doesn't post findings there (security findings excepted).";
    case "dismissed":
      return "A workspace manager dismissed this issue on the pull request, so later reviews keep it off.";
    case "undismissed":
      return "The review would have posted it, but a workspace manager's dismissal kept it off the pull request. That dismissal was undone, so a manager can post it now, and the next review of this pull request may post it.";
    default:
      return "Ditto kept this finding off the pull request.";
  }
}

/**
 * Whether the body explains anything beyond the title. Some rows (early v2,
 * first-pass candidates the verifier dropped) carry only the title again.
 */
export function hasExplanation(f: Pick<NormalizedFinding, "body" | "title">): boolean {
  const flat = (text: string) =>
    text
      .toLowerCase()
      .replace(/[`*_.]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const body = flat(f.body);
  return Boolean(body) && body !== flat(f.title);
}

export const WITHHELD_SHORT: Record<string, string> = {
  below_confidence: "Low confidence",
  below_severity: "Below minimum severity",
  not_on_changed_line: "Not on a changed line",
  comment_limit: "Comment limit",
  path_filtered: "Path filtered",
  rejected_by_verifier: "Rejected by verifier",
  dismissed: "Dismissed by a manager",
  // backend#3094: publication would have posted it, but withheld it for a
  // dismissal since undone; a manager may post it (post_finding.go:74).
  undismissed: "Dismissal undone",
  documentation: "Documentation file",
};

export type FindingSort = "severity" | "confidence" | "file";

export interface FindingFilters {
  severities: ReviewSeverity[];
  categories: string[];
  statuses: ReviewFindingStatus[];
  reproducedOnly: boolean;
  query: string;
  /**
   * Findings autofix already fixed: `hide` them (triage: "hide what's
   * fixed"), show `only` them, or "" for both.
   */
  fixed: "" | "hide" | "only";
  /** Findings a manager dismissed: `hide` them, show `only` them, or "" for both. */
  dismissed: "" | "hide" | "only";
}

export const emptyFindingFilters = (): FindingFilters => ({
  severities: [],
  categories: [],
  statuses: [],
  reproducedOnly: false,
  query: "",
  fixed: "",
  dismissed: "",
});

/**
 * Where a finding stands, one answer for every surface (run page, KPIs,
 * findings list, CSV):
 * - dismissed: a manager dismissed it (never open);
 * - fixed: autofix committed its fix;
 * - posted: this review posted it;
 * - on_pr: already on the PR (a duplicate, or the backend's already_on_pr);
 * - merged: a duplicate collapsed into another finding of the same review
 *   (`collapsed`): that finding's comment covers it, so it is neither open
 *   nor held on its own;
 * - summary: withheld from inline comments, but listed in the summary review
 *   (so on the PR);
 * - not_issue: the verifier rejected it, or the path filters exclude its file;
 * - held: kept off the PR for a threshold or another reason.
 * Open means on the PR and not fixed or dismissed: posted, on_pr, summary.
 */
export type FindingLife =
  | "dismissed"
  | "fixed"
  /** Inline on the PR: a comment of its own. */
  | "posted"
  /** Posted into the summary review (and a follow-up comment): GitHub refused it inline. */
  | "in_body"
  /** An earlier review's comment for it stands on the PR. */
  | "on_pr"
  /** Found twice in this review and posted once: merged into another finding (`collapsed`). */
  | "merged"
  /** Listed by name in the PR summary review (not an inline comment). */
  | "summary"
  /** Could be listed in the PR summary, but this view lacks the run's settings to say. */
  | "summary_unknown"
  /** The review would have posted it, but it was superseded before publishing: not on GitHub. */
  | "would_post"
  /** Not on GitHub, and not an issue: rejected by the verifier, or on a filtered path. */
  | "not_issue"
  /** Not on GitHub: below the confidence threshold, unverified, or otherwise kept off. */
  | "held";

export const OPEN_LIVES: ReadonlySet<FindingLife> = new Set([
  "posted",
  "in_body",
  "on_pr",
  "summary",
]);
/** Not on GitHub as far as this view knows (the "held" lists). */
export const HELD_LIVES: ReadonlySet<FindingLife> = new Set([
  "held",
  "summary_unknown",
  "would_post",
  "not_issue",
]);

/**
 * The one set of names for where a finding is, used by every surface (run
 * page, overview list and toggle, tiles, tooltips, CSV).
 */
export const LIFE_LABEL: Record<FindingLife, string> = {
  dismissed: "dismissed",
  fixed: "fixed by autofix",
  posted: "inline on the PR",
  in_body: "in the PR summary (GitHub refused it inline)",
  on_pr: "already on the PR (an earlier comment)",
  merged: "merged into another finding in this review",
  summary: "listed in the PR summary",
  summary_unknown: "not inline; may be listed in the PR summary",
  would_post: "would have posted (superseded)",
  not_issue: "not on GitHub (not an issue)",
  held: "not on GitHub",
};

/**
 * Listed in the summary review: its link is the summary review (the
 * backend links a finding it writes into the summary), or, with the run's
 * own settings, the summary rule says so (`inSummaryOnly`).
 */
/**
 * Whether the summary review lists this withheld finding under Additional
 * findings: true or false with the run's own settings (or a link to the
 * summary review); null when this view can't say, because the finding could
 * be listed but the run's settings aren't here (backend main sends them on
 * the run detail only, never the list).
 */
export function summaryListed(
  f: NormalizedFinding,
  settings?: Partial<Pick<ReviewRepository, "minConfidence" | "postSummary">> | null,
): boolean | null {
  if (f.status !== "withheld" || f.markerConflict || f.unknownStatus) return false;
  if (/#pullrequestreview-\d+/.test(f.commentUrl)) return true;
  // Over the comment limit: listed whatever the settings, up to render.go's
  // cap ("…and N more in the console" after it).
  if (f.withheldReason === "comment_limit")
    return inSummaryOnly(f) && (f.limitRank ?? 0) < SUMMARY_LIST_CAP;
  if (settings)
    return (
      inSummaryOnly(f, settings) &&
      additionalRank(f, settings.minConfidence ?? 70) < SUMMARY_LIST_CAP
    );
  // Without settings, only a finding the confidence rule could list is
  // unknown: at the strictest threshold that still lists it (its own
  // confidence) it must fall within the cap.
  return inSummaryOnly(f, { minConfidence: 0 }) &&
    additionalRank(f, f.confidence ?? 0) < SUMMARY_LIST_CAP
    ? null
    : false;
}

/**
 * The status facet a finding counts under: "Inline" means an inline comment,
 * so a posted finding GitHub refused inline (written into the summary) is
 * "Not inline".
 */
export const facetStatus = (f: Pick<NormalizedFinding, "status" | "inBody">): ReviewFindingStatus =>
  f.status === "posted" && f.inBody ? "withheld" : f.status;

/**
 * The one status bucket a finding counts in, for the list's status chips,
 * their filter and the run header (round 16 evaluator H1): a dismissed
 * finding is only in "dismissed" (findingLife says so), never also in the
 * bucket it had, so the buckets sum to the findings shown.
 */
export type StatusBucket = ReviewFindingStatus | "dismissed";
export const statusBucket = (f: NormalizedFinding): StatusBucket =>
  findingLife(f) === "dismissed" ? "dismissed" : facetStatus(f);

/** Its place in "Additional findings" at this confidence threshold. */
const additionalRank = (f: NormalizedFinding, minConfidence: number) =>
  (f.additionalAhead ?? []).filter((c) => c >= minConfidence).length;

/**
 * The worst open finding's place, in the words of "Worst on the PR"
 * (round 15 evaluator H2): from what that finding actually is, never
 * assumed from what it isn't.
 */
export function worstCaption(life: FindingLife | "", alsoPostedWorst: ReviewSeverity | ""): string {
  const posted = alsoPostedWorst
    ? `; the worst this review posted is ${SEVERITY_LABEL[alsoPostedWorst]}`
    : "; nothing of this review's own is inline";
  switch (life) {
    case "posted":
      return "posted by this review";
    case "in_body":
      return "in the PR summary (GitHub refused it inline)";
    case "summary":
      return `listed in the PR summary, not inline${posted}`;
    case "on_pr":
      return `already on the PR from an earlier review${posted}`;
    case "fixed":
      return "posted; autofix has committed its fix";
    default:
      return "nothing posted or already on the PR";
  }
}

/**
 * Where a finding stands: one answer for every surface (run page counts and
 * cards, overview KPIs and lists, What changed, CSV). `settings` is the run's
 * own snapshot (`runSettings(run)`, on the detail); without it a finding the
 * summary could list is `summary_unknown`, never claimed either way.
 */
export function findingLife(
  f: NormalizedFinding,
  context: {
    fixed?: boolean;
    settings?: Partial<Pick<ReviewRepository, "minConfidence" | "postSummary">> | null;
    /** The run was superseded before publishing: nothing of its own reached GitHub. */
    unpublished?: boolean;
    /**
     * Markers whose comment an earlier review of this pull request left on
     * it (earlierCommentMarkers). A re-review with stricter thresholds that
     * withholds the issue doesn't remove that comment: main never resolves a
     * thread for a threshold, and its summary lists it under "Earlier
     * findings still open" (round 13 evaluator D2).
     */
    earlierOnPr?: ReadonlySet<string>;
  } = {},
): FindingLife {
  if (f.dismissed) return "dismissed";
  if (context.fixed) return "fixed";
  if (
    context.earlierOnPr?.has(f.marker) &&
    sameIssueByMarker(f) &&
    f.status === "withheld" &&
    !f.markerConflict &&
    !f.unknownStatus &&
    THRESHOLD_REASONS.has(f.withheldReason)
  )
    return "on_pr";
  if (context.unpublished && (f.status === "posted" || f.status === "withheld"))
    return f.status === "posted" ? "would_post" : isNotIssue(f) ? "not_issue" : "held";
  if (f.status === "posted") return f.inBody ? "in_body" : "posted";
  if (f.status === "duplicate") return f.collapsed ? "merged" : "on_pr";
  const listed = summaryListed(f, context.settings);
  if (listed) return "summary";
  if (isNotIssue(f)) return "not_issue";
  if (listed === null) return "summary_unknown";
  return "held";
}

/**
 * Runs whose findings the summary may list but whose settings the list
 * doesn't carry (backend main sends them on the run detail only): the
 * overview reads these runs' details, so a summary-listed finding counts as
 * on GitHub there as on the run page (round 13 copy D4). Newest first.
 */
export function runsNeedingSettings(runs: readonly ReviewRun[], limit = 40): string[] {
  return [...runs]
    .filter(
      (run) =>
        !runSettings(run) &&
        !runUnpublished(run) &&
        normalizeFindings(run.result).some((f) => summaryListed(f, null) === null),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit)
    .map((run) => run.id);
}

/**
 * Keys too generic to name one issue (backend codereview/same_issue.go
 * isGenericIssueKey): two findings sharing one are not the same issue by
 * marker alone.
 */
const GENERIC_ISSUE_KEYS: ReadonlySet<string> = new Set([
  "bug",
  "issue",
  "error",
  "problem",
  "todo",
  "style",
  "naming",
  "typo",
  "missing_check",
  "missing_error_check",
  "nil_check",
  "null_check",
  "validation",
  "error_handling",
  "cleanup",
]);

/**
 * Whether a marker match means the same issue: a specific issue key, or no
 * key (the marker is then the path and the explanation itself). A generic
 * key needs the backend's own rule, which the console doesn't infer.
 */
const sameIssueByMarker = (f: Pick<NormalizedFinding, "issueKey">) => {
  const key = normalizedIssueKey(f.issueKey);
  return !key || !GENERIC_ISSUE_KEYS.has(key);
};

/** Withheld for a threshold (not a verdict on the issue): an earlier comment still stands. */
const THRESHOLD_REASONS: ReadonlySet<string> = new Set([
  "below_severity",
  "below_confidence",
  "comment_limit",
]);

/**
 * The markers of comments earlier reviews of `run`'s pull request left on
 * it: posted (inline or into the summary) or already there, by a review
 * that published (not superseded), created before `run`.
 */
export function earlierCommentMarkers(
  runs: readonly ReviewRun[],
  run: Pick<ReviewRun, "id" | "repositoryId" | "prNumber" | "createdAt">,
  /**
   * Earlier attempts by run id (the details' history): a re-review of the
   * same commit is a new attempt of the same run, and its first attempt's
   * comments stand too (round 13 evaluator D2).
   */
  attempts: Record<string, readonly ReviewRunAttempt[]> = {},
): Set<string> {
  const out = new Set<string>();
  const at = Date.parse(run.createdAt);
  for (const attempt of attempts[run.id] ?? [])
    if (attempt.status !== "superseded")
      for (const f of normalizeFindings(attempt.result))
        if (f.status === "posted" || f.status === "duplicate") out.add(f.marker);
  for (const other of runs) {
    if (
      other.id === run.id ||
      other.repositoryId !== run.repositoryId ||
      other.prNumber !== run.prNumber ||
      runUnpublished(other) ||
      !(Date.parse(other.createdAt) < at)
    )
      continue;
    for (const f of normalizeFindings(other.result))
      if (f.status === "posted" || f.status === "duplicate") out.add(f.marker);
  }
  return out;
}

const isNotIssue = (f: Pick<NormalizedFinding, "withheldReason">) =>
  f.withheldReason === "rejected_by_verifier" || f.withheldReason === "path_filtered";

/** A superseded run published nothing of its own (a newer commit came first). */
export const runUnpublished = (run: Pick<ReviewRun, "status"> | undefined | null) =>
  run?.status === "superseded";

/**
 * What this review put on GitHub, by backend main's rules
 * (codereview/render.go renderSummaryWith): the inline comments, earlier
 * comments it counted, and the summary review's two lists, "More findings
 * over this repository's comment limit" and "Additional findings not on
 * changed lines". Everything else is not on GitHub. Built from findingLife,
 * so the preview, the chips, the counts and the lists never disagree.
 */
export interface PublicPreview {
  /** The review was superseded before publishing: nothing below is on GitHub. */
  unpublished: boolean;
  inline: NormalizedFinding[];
  /** Posted into the summary review: GitHub refused them inline. */
  inBody: NormalizedFinding[];
  earlier: NormalizedFinding[];
  /** Duplicates collapsed into another finding of this review (`collapsed`): one comment covers both. */
  merged: NormalizedFinding[];
  overLimit: NormalizedFinding[];
  /** Over the comment limit beyond render.go's cap: "…and N more in the console". */
  overLimitMore: number;
  additional: NormalizedFinding[];
  additionalMore: number;
  /** Could be in "Additional findings", but the run's settings aren't known here. */
  maybeAdditional: NormalizedFinding[];
  notOnGitHub: NormalizedFinding[];
  /** Whether the summary carries the walkthrough (postSummary). */
  walkthrough: boolean | null;
}

export function publicPreview(
  findings: readonly NormalizedFinding[],
  settings: Partial<Pick<ReviewRepository, "minConfidence" | "postSummary">> | null | undefined,
  unpublished = false,
  /** Markers an earlier review left on the PR (earlierCommentMarkers). */
  earlierOnPr?: ReadonlySet<string>,
): PublicPreview {
  const out: PublicPreview = {
    unpublished,
    inline: [],
    inBody: [],
    earlier: [],
    merged: [],
    overLimit: [],
    overLimitMore: 0,
    additional: [],
    additionalMore: 0,
    maybeAdditional: [],
    notOnGitHub: [],
    walkthrough: settings ? settings.postSummary !== false : null,
  };
  for (const f of findings) {
    // Where it was published, apart from a later dismissal (the comment stays).
    const life = findingLife({ ...f, dismissed: null }, { settings, unpublished, earlierOnPr });
    if (life === "posted") out.inline.push(f);
    else if (life === "in_body") out.inBody.push(f);
    else if (life === "on_pr") out.earlier.push(f);
    else if (life === "merged") out.merged.push(f);
    else if (life === "summary")
      (f.withheldReason === "comment_limit" ? out.overLimit : out.additional).push(f);
    else if (life === "summary_unknown") out.maybeAdditional.push(f);
    else {
      out.notOnGitHub.push(f);
      // Listable but past the cap: counted in the summary's "…and N more".
      const listable = !unpublished && !f.markerConflict && !f.unknownStatus;
      if (listable && f.withheldReason === "comment_limit" && inSummaryOnly(f)) out.overLimitMore++;
      else if (listable && settings && inSummaryOnly(f, settings)) out.additionalMore++;
    }
  }
  return out;
}

/**
 * The summary review's headline count ("N issues worth fixing before
 * merge"), by render.go: this review's posted findings (inline or written
 * into the summary), plus duplicates of a thread from an EARLIER commit that
 * no other finding of this review took first (publish.go `reported[i]`). A
 * duplicate of a thread an earlier review of this same commit opened, or a
 * second finding for one thread, is only counted in Review details.
 * `sameHeadMarkers` are the markers earlier reviews of this head posted.
 */
export function summaryHeadlineCount(
  findings: readonly NormalizedFinding[],
  sameHeadMarkers: ReadonlySet<string> = new Set(),
): number {
  return summaryHeadline(findings, sameHeadMarkers).size;
}

/** The ids the headline counts (summaryHeadlineCount), so the card lists exactly those. */
export function summaryHeadline(
  findings: readonly NormalizedFinding[],
  sameHeadMarkers: ReadonlySet<string> = new Set(),
): Set<string> {
  const claimed = new Set<string>();
  const counted = new Set<string>();
  for (const f of findings) {
    // Collapsed into another finding of this review (DITTO-694): the backend
    // counts the issue once, under the finding it merged into.
    if (f.collapsed) continue;
    const first = !claimed.has(f.marker);
    if (f.status === "posted" || f.status === "duplicate") claimed.add(f.marker);
    // Posted from the console after publication: a comment of its own; the
    // summary was written when the review published.
    if (f.status === "posted" && f.postedBy) continue;
    if (f.status === "posted") counted.add(f.id);
    else if (
      f.status === "duplicate" &&
      (f.alreadyOnPr || (first && !sameHeadMarkers.has(f.marker)))
    )
      counted.add(f.id);
  }
  return counted;
}

/** Markers of the findings a review posted (for `summaryHeadlineCount`). */
export function postedMarkers(results: readonly (ReviewResult | undefined | null)[]): Set<string> {
  const out = new Set<string>();
  for (const result of results)
    for (const f of normalizeFindings(result)) if (f.status === "posted") out.add(f.marker);
  return out;
}

/** The run page's search params for its findings filters and sort. */
export const FINDING_PARAMS = [
  "fsev",
  "fstatus",
  "fcat",
  "frepro",
  "fq",
  "fsort",
  "ffix",
  "fdis",
] as const;

export function findingStateToSearch(
  filters: FindingFilters,
  sort: FindingSort,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (filters.severities.length) out.fsev = filters.severities.join(",");
  if (filters.statuses.length) out.fstatus = filters.statuses.join(",");
  if (filters.categories.length) out.fcat = filters.categories.join(",");
  if (filters.reproducedOnly) out.frepro = "1";
  if (filters.query.trim()) out.fq = filters.query;
  if (filters.fixed) out.ffix = filters.fixed;
  if (filters.dismissed) out.fdis = filters.dismissed;
  if (sort !== "severity") out.fsort = sort;
  return out;
}

export function findingStateFromSearch(search: string): {
  filters: FindingFilters;
  sort: FindingSort;
} {
  const params = new URLSearchParams(search);
  const list = (key: string) => (params.get(key) ?? "").split(",").filter(Boolean);
  const sort = params.get("fsort");
  return {
    filters: {
      severities: list("fsev").filter((s): s is ReviewSeverity =>
        (SEVERITIES as readonly string[]).includes(s),
      ),
      statuses: list("fstatus").filter((s): s is ReviewFindingStatus =>
        ["posted", "withheld", "duplicate"].includes(s),
      ),
      categories: list("fcat"),
      reproducedOnly: params.get("frepro") === "1",
      query: params.get("fq") ?? "",
      fixed:
        params.get("ffix") === "hide" || params.get("ffix") === "only"
          ? (params.get("ffix") as "hide" | "only")
          : "",
      dismissed:
        params.get("fdis") === "hide" || params.get("fdis") === "only"
          ? (params.get("fdis") as "hide" | "only")
          : "",
    },
    sort: sort === "confidence" || sort === "file" ? sort : "severity",
  };
}

export function filterFindings(
  findings: readonly NormalizedFinding[],
  filters: FindingFilters,
  /** Ids of findings autofix fixed (their commit), for the `fixed` filter. */
  fixedIds: ReadonlySet<string> = new Set(),
  /** A facet to leave out, for its own chip counts (the others still apply). */
  except?: "severity" | "status" | "category" | "dismissed" | "fixed",
): NormalizedFinding[] {
  // Every word must match somewhere (title, path, location or body), in any order.
  const words = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (f: NormalizedFinding) => {
    const haystack = [
      f.title,
      f.path,
      `${f.path}:${f.startLine}-${f.line}`,
      `${f.path}:${f.line}`,
      f.body,
    ]
      .join("\n")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  };
  return findings.filter(
    (f) =>
      (except === "fixed" || filters.fixed !== "hide" || !fixedIds.has(f.id)) &&
      (except === "fixed" || filters.fixed !== "only" || fixedIds.has(f.id)) &&
      (except === "dismissed" || filters.dismissed !== "hide" || !f.dismissed) &&
      (except === "dismissed" || filters.dismissed !== "only" || f.dismissed) &&
      (except === "severity" ||
        !filters.severities.length ||
        filters.severities.includes(f.severity)) &&
      (except === "category" ||
        !filters.categories.length ||
        filters.categories.includes(f.category)) &&
      (except === "status" ||
        !filters.statuses.length ||
        (filters.statuses as StatusBucket[]).includes(statusBucket(f))) &&
      (!filters.reproducedOnly || f.verification.kind === "reproduced") &&
      (!words.length || matches(f)),
  );
}

/** The marker a finding keeps across reviews of a pull request. */
/**
 * The backend's issue key rule (codereview publish.go normalizedFindingIssueKey):
 * lowercased and trimmed, 3 to 80 characters of a-z, 0-9 and _, starting with
 * a letter; anything else is no key.
 */
export function normalizedIssueKey(raw: string | undefined): string {
  const key = (raw ?? "").trim().toLowerCase();
  if (key.length < 3 || key.length > 80 || key[0]! < "a" || key[0]! > "z") return "";
  return /^[a-z0-9_]+$/.test(key) ? key : "";
}

/**
 * A finding's identity across reviews of a pull request, by the backend's
 * rule (codereview result.go findingDigest, the marker in Ditto's comments):
 * path plus the normalized issue key, or path plus body, lowercased with
 * whitespace collapsed. Same issue key in two files is two findings. A
 * `marker` the backend sends wins.
 */
export function markerOf(raw: {
  marker?: string;
  path?: string;
  issueKey?: string;
  body?: string;
}): string {
  if (typeof raw.marker === "string" && raw.marker) return raw.marker;
  const collapse = (text: string) => text.split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  const key = normalizedIssueKey(raw.issueKey);
  return key
    ? collapse(`${raw.path ?? ""}\nissue:${key}`)
    : collapse(`${raw.path ?? ""}\n${raw.body ?? ""}`);
}

/** The marker a finding keeps across reviews of a pull request (`markerOf`). */
export const findingMarker = (f: Pick<NormalizedFinding, "marker">) => f.marker;

export interface FindingChange {
  finding: NormalizedFinding;
  /** The earlier review's copy, when the marker matched. */
  before?: NormalizedFinding;
}

/** The files a result's coverage says the engine reviewed (selected or completed). */
export function reviewedFiles(result: ReviewResult | undefined): Set<string> | null {
  const coverage = result?.coverage?.coverage;
  if (!coverage) return null;
  const name = (entry: unknown) =>
    typeof entry === "string"
      ? entry
      : entry && typeof entry === "object" && "path" in entry
        ? String((entry as { path: unknown }).path)
        : "";
  return new Set(
    [...(coverage.completed ?? []), ...(coverage.selected ?? [])].map(name).filter(Boolean),
  );
}

export interface WhatChanged {
  /** Found now, not by the earlier review (open or kept off; tagged). */
  added: (FindingChange & { tag: ChangeTag })[];
  /**
   * Found by both (the backend's marker, path-aware) and open now
   * (OPEN_LIVES: posted, on the PR, in the summary review). `tag` says where.
   */
  stillOpen: (FindingChange & { tag: ChangeTag })[];
  /**
   * Found by both, and kept off the PR now (withheld, or maybe in the summary
   * when the run's settings aren't known): found again, but not open.
   */
  stillKeptOff: (FindingChange & { tag: ChangeTag })[];
  /**
   * In the earlier review, not now, and this review finished reviewing its
   * file (`coverage.completed`, and not `failed`): fixed?
   */
  notFound: FindingChange[];
  /**
   * In the earlier review, not reported now, and nothing shows this review
   * finished its file (incremental and unchanged, a partial run that never
   * reached it, a failed file, or no coverage recorded): unknown, not fixed.
   */
  notRechecked: FindingChange[];
  /**
   * In the earlier review, and Ditto's autofix commit applied its fix
   * (autofix.commits). Committing a fix is not a re-check.
   */
  fixCommitted: FindingChange[];
  /** A manager dismissed it on the PR. */
  dismissed: FindingChange[];
  /** Rejected by the verifier, or on a filtered path: not open issues. */
  notIssues: FindingChange[];
}

export type ChangeTag =
  | "posted"
  | "would have been posted (superseded)"
  | "on the PR"
  | "merged into another finding"
  | "in the summary"
  | "maybe in the summary"
  | "withheld";

const CHANGE_TAG: Partial<Record<FindingLife, ChangeTag>> = {
  posted: "posted",
  in_body: "in the summary",
  would_post: "would have been posted (superseded)",
  on_pr: "on the PR",
  merged: "merged into another finding",
  summary: "in the summary",
  summary_unknown: "maybe in the summary",
  held: "withheld",
};

/**
 * The files a review finished: `coverage.completed`, less any `failed` (a
 * file the engine selected but could not review is no evidence). Null when
 * the result records no coverage.
 */
export function finishedFiles(result: ReviewResult | undefined): Set<string> | null {
  const facts = coverageFacts(result);
  return facts ? new Set(facts.reviewed) : null;
}

/**
 * A result's coverage, from ONE reading of the engine's RunManifest
 * (ditto-review internal/session/manifest.go: selected is the disjoint union
 * of completed, reused, failed and waived) and its `skipped` list (generated
 * files and a large PR's tests, which the engine excludes and waives). A file
 * the result lists as skipped is never "reviewed", whatever else it says.
 * Path filters apply to findings (engine triage), so a path-filtered file
 * was reviewed and its findings were kept off. Null without coverage.
 */
export interface CoverageFacts {
  selected: string[];
  /** Completed or reused, and not failed or skipped. */
  reviewed: string[];
  /** Failed, or selected with no outcome recorded. */
  notReviewed: string[];
  /** Skipped on purpose (waived), by reason. */
  skipped: { generated: string[]; tests: string[]; other: string[] };
  /** Findings kept off because their file is excluded by the path filters. */
  pathFilteredFindings: number;
}

export function coverageFacts(result: ReviewResult | undefined | null): CoverageFacts | null {
  const coverage = result?.coverage?.coverage;
  if (!coverage) return null;
  const name = (entry: unknown) =>
    typeof entry === "string"
      ? entry
      : entry && typeof entry === "object" && "path" in entry
        ? String((entry as { path: unknown }).path)
        : "";
  const list = (entries: unknown[] | undefined) => [
    ...new Set((entries ?? []).map(name).filter(Boolean)),
  ];
  const skippedBy = (reason: string) =>
    list((result?.skipped ?? []).filter((s) => s?.reason === reason).map((s) => s.path));
  const generated = skippedBy("generated");
  const tests = skippedBy("large_pr_tests");
  const skippedSet = new Set([...generated, ...tests]);
  const failed = new Set(list(coverage.failed));
  const reused = list((coverage as { reused?: unknown[] }).reused);
  const reviewed = [...new Set([...list(coverage.completed), ...reused])].filter(
    (p) => !failed.has(p) && !skippedSet.has(p),
  );
  const reviewedSet = new Set(reviewed);
  const other = list(coverage.waived).filter(
    (p) => !skippedSet.has(p) && !reviewedSet.has(p) && !failed.has(p),
  );
  const selected = [
    ...new Set([...list(coverage.selected), ...reviewed, ...failed, ...skippedSet, ...other]),
  ];
  const accounted = new Set([...reviewed, ...skippedSet, ...other]);
  return {
    selected,
    reviewed,
    notReviewed: selected.filter((p) => !accounted.has(p)),
    skipped: { generated, tests, other },
    pathFilteredFindings: (result?.findings ?? []).filter(
      (f) => f?.withheldReason === "path_filtered",
    ).length,
  };
}

/** "5 of 12 files reviewed · 0 not reviewed · 7 skipped on purpose (3 generated, 4 tests)". */
export function coverageLine(facts: CoverageFacts, partial = false): string {
  const { generated, tests, other } = facts.skipped;
  const skipped = generated.length + tests.length + other.length;
  const parts = [
    generated.length ? `${generated.length} generated` : "",
    tests.length ? `${tests.length} ${tests.length === 1 ? "test" : "tests"} (large PR)` : "",
    other.length ? `${other.length} other` : "",
  ].filter(Boolean);
  return [
    `${facts.reviewed.length} of ${facts.selected.length} files reviewed`,
    `${facts.notReviewed.length} not reviewed${partial && facts.notReviewed.length ? " (the run stopped at its limit)" : ""}`,
    `${skipped} skipped on purpose${parts.length ? ` (${parts.join(", ")})` : ""}`,
  ].join(" · ");
}

/**
 * What changed between an earlier review of this pull request (an earlier
 * attempt, or the review of an earlier head) and this one, matched by the
 * backend's marker (path + issue key, or path + body). Every standing is
 * `findingLife` with the newer run's own settings (`settings`, from the run
 * detail); without them a summary-eligible finding is "maybe in the summary".
 * - in both → Still open if open now (OPEN_LIVES), else Still kept off;
 *   dismissed and not-an-issue (rejected, path filtered) apart;
 * - only now → New (tagged), or dismissed / not an issue;
 * - only before → Fix committed by autofix; else Not found (fixed?) only when
 *   this review finished that file (`coverage.completed`, not `failed`), for
 *   any run, full or incremental; else Not re-checked. Backend main never
 *   lets an incremental review make a finding look resolved (publish.go
 *   earlierFindings), and a partial run may never have reached the file.
 * Nothing here says "resolved by Ditto": no backend field reports that yet.
 */
export function whatChanged(
  current: readonly NormalizedFinding[],
  earlier: readonly NormalizedFinding[],
  /** Ids of the earlier review's findings its autofix commits applied. */
  appliedEarlier: ReadonlySet<string> = new Set(),
  /** The newer review's result: its coverage. */
  currentResult?: ReviewResult,
  /** The newer run's settings snapshot (`runSettings(run)`), when the detail has one. */
  settings?: Partial<Pick<ReviewRepository, "minConfidence" | "postSummary">> | null,
  /** The newer run was superseded before publishing: nothing of it is on GitHub. */
  unpublished = false,
  /** Markers an earlier review left on the PR (earlierCommentMarkers), for the newer run. */
  earlierOnPr?: ReadonlySet<string>,
): WhatChanged {
  const out: WhatChanged = {
    added: [],
    stillOpen: [],
    stillKeptOff: [],
    notFound: [],
    notRechecked: [],
    fixCommitted: [],
    dismissed: [],
    notIssues: [],
  };
  const before = new Map(earlier.map((f) => [findingMarker(f), f]));
  const now = new Map(current.map((f) => [findingMarker(f), f]));
  const finished = finishedFiles(currentResult);
  for (const f of current) {
    const was = before.get(findingMarker(f));
    const life = findingLife(f, { settings, unpublished, earlierOnPr });
    const tag = CHANGE_TAG[life] ?? "withheld";
    if (life === "dismissed") out.dismissed.push({ finding: f, before: was });
    else if (life === "not_issue") out.notIssues.push({ finding: f, before: was });
    else if (!was) out.added.push({ finding: f, tag });
    // Merged into another finding of this review: on the PR through that one.
    else if (OPEN_LIVES.has(life) || life === "merged")
      out.stillOpen.push({ finding: f, before: was, tag });
    else out.stillKeptOff.push({ finding: f, before: was, tag });
  }
  for (const f of earlier) {
    if (now.has(findingMarker(f))) continue;
    // Not an issue or dismissed before: nothing to track now.
    const life = findingLife(f);
    if (life === "not_issue" || life === "dismissed") continue;
    if (appliedEarlier.has(f.id)) out.fixCommitted.push({ finding: f, before: f });
    else if (finished?.has(f.path)) out.notFound.push({ finding: f, before: f });
    else out.notRechecked.push({ finding: f, before: f });
  }
  return out;
}

const statusRank = (status: ReviewFindingStatus) =>
  status === "posted" ? 0 : status === "withheld" ? 1 : 2;

export function sortFindings(
  findings: readonly NormalizedFinding[],
  sort: FindingSort,
): NormalizedFinding[] {
  const bySeverity = (a: NormalizedFinding, b: NormalizedFinding) =>
    severityRank(a.severity) - severityRank(b.severity);
  const byConfidence = (a: NormalizedFinding, b: NormalizedFinding) =>
    (b.confidence ?? -1) - (a.confidence ?? -1);
  const byFile = (a: NormalizedFinding, b: NormalizedFinding) =>
    a.path.localeCompare(b.path) || a.startLine - b.startLine;
  const chain = {
    severity: [bySeverity, (a, b) => statusRank(a.status) - statusRank(b.status), byConfidence],
    confidence: [byConfidence, bySeverity],
    file: [byFile, bySeverity],
  } satisfies Record<FindingSort, Array<(a: NormalizedFinding, b: NormalizedFinding) => number>>;
  return [...findings].sort((a, b) => {
    for (const compare of chain[sort]) {
      const d = compare(a, b);
      if (d) return d;
    }
    return 0;
  });
}

export function countBy<T extends string>(
  findings: readonly NormalizedFinding[],
  key: (f: NormalizedFinding) => T,
): Map<T, number> {
  const counts = new Map<T, number>();
  for (const f of findings) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  return counts;
}

/** A prompt an AI coding agent could apply, for rows that predate `agentPrompt`. */
export function agentPromptFor(
  finding: NormalizedFinding,
  repository?: string,
  context: { prNumber?: number; headSha?: string; appliedIn?: string } = {},
): string {
  const applied = context.appliedIn
    ? `Already fixed: Ditto autofix applied this in commit ${context.appliedIn.slice(0, 7)}. Verify the fix; do not apply it again.\n\n`
    : "";
  // The reasoning Ditto already has, so the agent does not rediscover it.
  const why = finding.verification.reason.trim();
  const reasoning = why ? `\n\nWhy Ditto flagged it: ${why}` : "";
  // Where the code is: the agent has to check out this pull request's head.
  const checkout =
    repository && context.prNumber
      ? `Pull request ${repository}#${context.prNumber} (${pullRequestUrl(repository, context.prNumber)})${context.headSha ? `, head commit ${context.headSha.slice(0, 7)}` : ""}, on the pull request's branch: check it out first (gh pr checkout ${context.prNumber}).\n\n`
      : "";
  const range =
    finding.anchor === "file"
      ? "the file as a whole"
      : finding.startLine && finding.startLine !== finding.line
        ? `lines ${finding.startLine}-${finding.line}`
        : `line ${finding.line}`;
  // One header for every finding: what it is, and exactly where.
  const header = `${finding.title} (${SEVERITY_LABEL[finding.severity]}): ${finding.path}, ${range}.\n\n`;
  const imports = importClaim(finding)
    ? "\n\nThe fix assumes the file already imports what it uses; check the imports before applying it."
    : "";
  if (finding.agentPrompt)
    return applied + checkout + header + finding.agentPrompt + imports + reasoning;
  const where = [
    repository,
    context.prNumber ? `pull request #${context.prNumber}` : "",
    context.headSha ? `at commit ${context.headSha.slice(0, 7)}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const parts = [
    `${where ? `In ${where}: ` : ""}${finding.path} (${range}): ${finding.title}`,
    "",
    finding.body.trim(),
  ];
  const excerpt = finding.existingCode.trim() ? finding.existingCode : hunkExcerpt(finding);
  if (excerpt) parts.push("", "The code in question:", "```", excerpt, "```");
  if (finding.suggestion)
    parts.push("", "Suggested replacement:", "```", finding.suggestion, "```");
  if (why) parts.push("", `Why Ditto flagged it: ${why}`);
  if (imports) parts.push("", imports.trim());
  parts.push("", "Verify the problem exists before changing code, then add or update a test.");
  return applied + checkout + parts.join("\n");
}

/**
 * The suggestion covers only part of what the finding asks (a file-level
 * import fix whose finding also says to update every call site, say): the
 * sentence that says what else is needed, or "".
 */
export function partialFix(
  f: Pick<NormalizedFinding, "suggestion" | "agentPrompt" | "body">,
): string {
  if (!f.suggestion.trim()) return "";
  // Sentences keep their stop; no lookbehind (Safari before 16.4 rejects it).
  // A stop ends a sentence only before whitespace or the end: "scroll.pos.ts" is one word.
  const sentences = f.agentPrompt.match(/[\s\S]*?(?:[.!?]+(?=\s|$)|$)/g) ?? [];
  const more =
    /\b(every|each|all|other|also|too|as well)\b[^.]*\b(call sites?|callers?|usages?|uses|references?|places?|occurrences?|sites?|files?|imports?)\b|\b(call sites?|callers?)\b/i;
  return sentences.find((sentence) => more.test(sentence))?.trim() ?? "";
}

/** The body without the fenced block that repeats `code` (shown labelled elsewhere). */
export function withoutFence(body: string, code: string): string {
  const want = code.trim();
  if (!want) return body;
  return body
    .replace(/```[\w-]*\n([\s\S]*?)```/g, (block, inner: string) =>
      inner.trim() === want ? "" : block,
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** What to change for a finding with no suggested code: the engine's instruction, or "". */
export const fixGuidance = (f: Pick<NormalizedFinding, "suggestion" | "agentPrompt">) =>
  f.suggestion.trim() ? "" : f.agentPrompt.trim();

/**
 * The fix leans on an import the console cannot show ("this file already
 * imports strings"): say so, so it is checked instead of trusted.
 */
export const importClaim = (f: Pick<NormalizedFinding, "suggestion" | "agentPrompt" | "body">) =>
  /\balready imports?\b|\bimports? (is|are) already\b/i.test(
    `${f.body}\n${f.agentPrompt}\n${f.suggestion}`,
  );

/** The head-side lines of the diff hunk around a finding, for prompts without existingCode. */
function hunkExcerpt(finding: NormalizedFinding): string {
  if (!finding.diffHunk) return "";
  return parseDiffHunk(finding.diffHunk)
    .filter((row) => row.kind !== "meta" && row.kind !== "del")
    .map((row) => row.text)
    .join("\n");
}

// ---------------------------------------------------------------------------
// Runs

export interface RunCounts {
  findings: number;
  posted: number;
  /** Kept off the PR for a threshold or scope reason (duplicates are counted separately). */
  withheld: number;
  duplicate: number;
  /**
   * Duplicates collapsed into another finding of the same review (DITTO-694):
   * not in `duplicate` (an earlier comment) nor `posted`. Absent: none known.
   */
  collapsed?: number;
  /** Posted inline on a line range, vs. posted as a file-level comment. */
  inline: number;
  fileLevel: number;
  maxSeverity: ReviewSeverity | "";
  reproduced: number;
  criticalHigh: number;
  suggestions: number;
  /** Dismissed by a manager: not posted, withheld or open, whatever they were. */
  dismissed?: number;
  /** Withheld, and listed by name in the PR summary (with the run's settings). */
  summary?: number;
  /** Of `posted`, dismissed since (their comments stay on GitHub). */
  postedDismissed?: number;
  /** A superseded run's findings it would have posted: nothing reached GitHub. */
  wouldPost?: number;
  /** Of `posted`, written into the summary review: GitHub refused them inline. */
  inBody?: number;
  /** Withheld, and the summary may list them (this view lacks the run's settings). */
  summaryUnknown?: number;
}

/**
 * One set of counts for every surface (list row, run header, filter chips).
 * When the full result is present every number is derived from its findings,
 * so the header can never disagree with the chips below it; the list
 * projection is used only when the result was not sent.
 */
export function runCounts(
  run: Pick<ReviewRun, "summary" | "result"> & { settings?: unknown; status?: string },
  /** Already normalized (and reconciled with earlier posts): used instead of the result's. */
  normalized?: readonly NormalizedFinding[],
  /** The run's own settings snapshot; defaults to `run.settings` (the detail's). */
  settings?: Partial<Pick<ReviewRepository, "minConfidence" | "postSummary">> | null,
  /** Markers an earlier review left on the PR (earlierCommentMarkers). */
  earlierOnPr?: ReadonlySet<string>,
): RunCounts {
  const findings = normalized ? [...normalized] : normalizeFindings(run.result);
  const unpublished = runUnpublished(run as Pick<ReviewRun, "status">);
  if (findings.length || !run.summary) {
    // Every count from one status function (findingLife):
    // - posted: what reached GitHub as a comment of this run: inline, plus the
    //   backend's `already_on_pr` (CONTRACT.md "Findings already on the PR").
    //   A dismissal leaves the comment there, so a dismissed finding still
    //   counts as posted, and `dismissed` says how many;
    // - open (worst severity, Critical & high): OPEN_LIVES, never dismissed;
    // - a superseded run posted nothing: its would-be posts are `wouldPost`;
    // - withheld: kept off inline (a summary listing included), not dismissed.
    const snapshot = settings === undefined ? runSettings(run) : settings;
    const context = { settings: snapshot, unpublished, earlierOnPr };
    const lives = findings.map((f) => ({
      f,
      life: findingLife(f, context),
      base: findingLife({ ...f, dismissed: null }, context),
    }));
    const posted = lives.filter(
      (x) => x.base === "posted" || x.base === "in_body" || (x.base === "on_pr" && x.f.alreadyOnPr),
    );
    // Comments of their own (this review's, or an earlier one's that stands):
    // everything posted but what GitHub refused inline.
    const inlineComments = posted.filter((x) => x.base !== "in_body");
    const live = lives.filter((x) => x.life !== "dismissed");
    const open = live.filter((x) => OPEN_LIVES.has(x.life));
    const worst =
      [...open].sort((a, b) => severityRank(a.f.severity) - severityRank(b.f.severity))[0]?.f
        .severity ?? "";
    return {
      findings: findings.length,
      posted: posted.length,
      // Kept off by this review and not on the PR otherwise (an earlier
      // comment that stands is "already on the PR", counted there).
      withheld: live.filter((x) => x.f.status === "withheld" && x.life !== "on_pr").length,
      duplicate: live.filter((x) => x.life === "on_pr" && !x.f.alreadyOnPr).length,
      collapsed: live.filter((x) => x.life === "merged").length,
      dismissed: findings.length - live.length,
      postedDismissed: posted.filter((x) => x.life === "dismissed").length,
      wouldPost: lives.filter((x) => x.base === "would_post").length,
      summary: live.filter((x) => x.life === "summary").length,
      summaryUnknown: live.filter((x) => x.life === "summary_unknown").length,
      inline: inlineComments.filter((x) => x.f.anchor === "line").length,
      fileLevel: inlineComments.filter((x) => x.f.anchor === "file").length,
      inBody: posted.filter((x) => x.base === "in_body").length,
      maxSeverity: worst,
      reproduced: findings.filter((f) => f.verification.kind === "reproduced").length,
      criticalHigh: open.filter((x) => x.f.severity === "critical" || x.f.severity === "high")
        .length,
      // One-click suggestions: inline, and not downgraded to a plain fenced fix.
      suggestions: inlineComments.filter(
        (x) => x.f.suggestion.trim() && x.f.anchor === "line" && !x.f.downgraded,
      ).length,
    };
  }
  if (unpublished)
    return {
      findings: run.summary.findings,
      posted: 0,
      withheld: run.summary.withheld,
      duplicate: 0,
      collapsed: run.summary.collapsed ?? 0,
      inline: 0,
      fileLevel: 0,
      maxSeverity: "",
      reproduced: run.summary.reproduced,
      criticalHigh: 0,
      suggestions: 0,
      wouldPost: run.summary.posted,
    };
  const summary = run.summary;
  return {
    findings: summary.findings,
    posted: summary.posted,
    withheld: summary.withheld,
    duplicate: 0,
    collapsed: summary.collapsed ?? 0,
    inline: summary.posted,
    fileLevel: 0,
    maxSeverity: summary.maxSeverity,
    reproduced: summary.reproduced,
    criticalHigh: summary.maxSeverity === "critical" || summary.maxSeverity === "high" ? 1 : 0,
    suggestions: 0,
  };
}

/** "4 posted · 5 withheld · 1 duplicate" with zero parts left out. */
export function countsLine(counts: RunCounts): string {
  // One vocabulary with the run page (LIFE_LABEL): what's in the summary
  // review is on GitHub, never "not posted" (round 13 evaluator D5).
  const inSummary = counts.summary ?? 0;
  const maybe = counts.summaryUnknown ?? 0;
  const notOnGitHub = Math.max(0, counts.withheld - inSummary - maybe);
  const parts =
    counts.wouldPost && !counts.posted
      ? [`${counts.wouldPost} would have posted (superseded)`]
      : [
          `${counts.posted} posted${counts.postedDismissed ? ` (${counts.postedDismissed} dismissed)` : ""}`,
        ];
  if (inSummary) parts.push(`${inSummary} in the PR summary`);
  if (maybe) parts.push(`${maybe} may be in the PR summary`);
  if (notOnGitHub) parts.push(`${notOnGitHub} not on GitHub`);
  if (counts.duplicate) parts.push(`${counts.duplicate} already on the PR`);
  if (counts.collapsed)
    parts.push(
      `${counts.collapsed} merged into ${counts.collapsed === 1 ? "another finding" : "other findings"}`,
    );
  return parts.join(" · ");
}

/**
 * What the run cost, or null when it was not recorded. A charge of zero is
 * only believed when nothing says the run used inference: a v1 row with
 * 98,400 tokens and no charge is "not recorded", not free.
 */
/** The runs status filter's value for stuck runs (queued or running too long). */
export const STUCK = "stuck";

export function runCostUsd(
  run: Pick<ReviewRun, "chargedCredits" | "creditsPerDollar" | "result">,
): number | null {
  const charged =
    (run.creditsPerDollar ?? 0) > 0 && run.chargedCredits !== undefined
      ? (run.chargedCredits ?? 0) / (run.creditsPerDollar ?? 1)
      : null;
  if (charged !== null && charged > 0) return charged;
  if (typeof run.result?.costUsd === "number") return run.result.costUsd;
  if (charged === 0 && (run.result?.inputTokens ?? 0) > 0) return null;
  return charged;
}

/** Total recorded cost across itemized attempts, including BYOK inference. */
export function runTotalCostUsd(
  run: Pick<ReviewRun, "chargedCredits" | "creditsPerDollar" | "result"> &
    Partial<Pick<ReviewRun, "attempts">>,
  attempts: readonly ReviewRunAttempt[],
): number | null {
  const charged =
    (run.creditsPerDollar ?? 0) > 0 && run.chargedCredits !== undefined
      ? (run.chargedCredits ?? 0) / (run.creditsPerDollar ?? 1)
      : null;
  const reported = typeof run.result?.costUsd === "number" ? run.result.costUsd : null;
  const own = runCostUsd(run);
  const history = attempts.filter((attempt) => !isRepublish(attempt));
  const previous = history.map((attempt) => attemptCostUsd(run, attempt));
  if (charged !== null && charged > 0) {
    // Legacy missing charges cannot say whether a provider cost is already
    // covered by the paid aggregate; adding it could count the same spend twice.
    if (
      history.some(
        (attempt) => attempt.chargedCredits === undefined && (attempt.result?.costUsd ?? 0) > 0,
      )
    )
      return null;
    const previousCharges = history.reduce(
      (sum, attempt) => sum + creditsUsd(run, attempt.chargedCredits),
      0,
    );
    const providerCosts = previous.reduce<number>(
      (sum, cost, i) =>
        sum + Math.max(0, (cost ?? 0) - creditsUsd(run, history[i]!.chargedCredits)),
      0,
    );
    // A zero remaining credit charge may still have a BYOK inference cost.
    return charged + providerCosts + (charged <= previousCharges ? (reported ?? 0) : 0);
  }
  if (attemptCount(run) > history.length || own === null || previous.some((cost) => cost === null))
    return null;
  return own + previous.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);
}

/** A run whose spend bought nothing complete: failed, cancelled, superseded, or cut off by its budget. */
export function isUnfinished(run: {
  status: string;
  error?: string;
  summary?: { posted?: number } | null;
  result?: { findings?: readonly { status?: string }[] } | null;
}): boolean {
  // A partial review that posted findings bought a review: it is "partial",
  // not waste. Only one cut off before posting anything bought nothing.
  const posted =
    (run.summary?.posted ?? 0) > 0 ||
    (run.result?.findings ?? []).some((f) => f.status === "posted");
  return (
    run.status === "failed" ||
    run.status === "cancelled" ||
    run.status === "superseded" ||
    // Skipped: not finished (what it spent before a mid-run skip bought nothing).
    run.status === "skipped" ||
    (run.status === "partial" && /budget/i.test(run.error ?? "") && !posted)
  );
}

/**
 * Spend that bought no finished review, over every attempt: an attempt that
 * failed, was cancelled, superseded or cut off by its budget stays wasted
 * after a later retry succeeds. Each attempt counts in the window it was
 * billed in (`spendLines`). Exact sums: callers round once, at display.
 * `attempts` are the detail's attempt lists by run id (the list only carries
 * a count); without them only the current attempt is known.
 */
export function unfinishedSpend(
  runs: readonly ReviewRun[],
  since: number,
  attempts: Record<string, readonly ReviewRunAttempt[]> = {},
  until = Infinity,
): { usd: number; runs: number } {
  const wasted = spendLines(runs, {}, attempts, since, until).filter((l) => l.wasted);
  return {
    usd: wasted.reduce((sum, l) => sum + l.costUsd, 0),
    runs: new Set(wasted.map((l) => l.runId)).size,
  };
}

/** One run's wasted spend: its unfinished attempts, the current one included. */
export function runWaste(run: ReviewRun, attempts: readonly ReviewRunAttempt[]): number {
  const earlier = attempts
    .filter((a) =>
      isUnfinished({
        status: String(a.status),
        error: a.error ?? "",
        summary: (a as { summary?: { posted?: number } }).summary,
        result: a.result,
      }),
    )
    .reduce((sum, a) => sum + (attemptCostUsd(run, a) ?? 0), 0);
  const current = isUnfinished(run)
    ? Math.max(0, (runTotalCostUsd(run, attempts) ?? 0) - attemptsUsd(run, attempts))
    : 0;
  return earlier + current;
}

export interface SpendLine {
  runId: string;
  /** The run's head commit (7 characters), as the list row shows it. */
  head?: string;
  repositoryId: string;
  /** When this attempt was billed: its finish, else its start. */
  date: string;
  /**
   * The date is a stand-in: the attempt history is not loaded (or failed to
   * load), or the attempts fell out of the five the backend keeps.
   */
  approximate: boolean;
  repository: string;
  prNumber: number;
  attempt: number;
  /** The label the console shows (Push, @ditto mention, Manual, Autofix follow-up). */
  trigger: string;
  status: string;
  /** Stuck at `now` (displayStatus): named the same as the list row. */
  stuck?: "stuck_queued" | "stuck_running";
  /** The list row's name for the current attempt's state (displayStatus), when not its status. */
  displayLabel?: string;
  /** "" when the backend sent no model for this attempt. */
  model: string;
  /** Both models' tokens together; null when the backend sent no token counts. */
  inputTokens: number | null;
  outputTokens: number | null;
  /** The review model's own tokens, when the result splits usage per model. */
  reviewInputTokens: number | null;
  reviewOutputTokens: number | null;
  verifyModel: string;
  /** Per-model split, when the result carries one (`result.usage`). */
  reviewCostUsd: number | null;
  verifyCostUsd: number | null;
  verifyInputTokens: number | null;
  verifyOutputTokens: number | null;
  costUsd: number;
  /** False when the backend recorded no charge ("not recorded"): left out of every sum. */
  costKnown: boolean;
  wasted: boolean;
  /** The run's current attempt (its status is the run's). */
  current: boolean;
  /** Who started it: a person when the backend says, "automatic (new push)" for a push. */
  startedBy: string;
  /** Who cancelled it, when the backend says ("" otherwise). */
  cancelledBy?: string;
  /** The earlier attempts' charges are not loaded yet: one line for all of them. */
  unsplit?: boolean;
  /**
   * Attempts older than the five the backend itemizes: their charge is in the
   * run's total but nowhere else, so this line is total − itemized − current.
   * `count` is how many there were. `withCurrent`: the current attempt's own
   * cost is not reported either, so its share is in this line too.
   */
  unitemized?: { count: number; withCurrent?: boolean };
  /**
   * The line holds CI-repair spend too: the backend bills repair keys to the
   * run (`chargedCredits`) without itemizing them.
   */
  includesRepairs?: boolean;
}

/** CI repair ran on this run: its repair keys' spend is in `chargedCredits`, not itemized. */
export function ranRepairs(run: Pick<ReviewRun, "autofix">): boolean {
  const autofix = autofixState(run);
  if (!autofix) return false;
  return (
    ["ci_fixing", "ci_failed", "ci_proposing", "ci_repair_proposed"].includes(autofix.state) ||
    (autofix.commits ?? []).some(isRepairCommit)
  );
}

/** A cost holds more than its review and verifier parts (a CI repair was billed with it). */
function repairCostIn(
  costUsd: number,
  usage: { reviewCostUsd: number | null; verifyCostUsd: number | null },
  /** The engine's own total for the review (main's result.costUsd). */
  reviewTotalUsd?: number,
): boolean {
  const parts =
    usage.reviewCostUsd !== null || usage.verifyCostUsd !== null
      ? usdMicros(usd6(usage.reviewCostUsd ?? 0)) + usdMicros(usd6(usage.verifyCostUsd ?? 0))
      : typeof reviewTotalUsd === "number"
        ? usdMicros(usd6(reviewTotalUsd))
        : null;
  // Unknown parts: no claim either way.
  return parts !== null && usdMicros(usd6(costUsd)) > parts;
}

/** What an attempt used: its result, or the usage fields an attempt entry may carry. */
function attemptUsage(entry: {
  result?: ReviewResult;
  models?: { review?: string; verify?: string };
  inputTokens?: number;
  outputTokens?: number;
  usage?: ReviewResult["usage"];
}) {
  const result = entry.result;
  const models = result?.models ?? entry.models ?? {};
  const usage = result?.usage ?? entry.usage;
  const tokens = (fromResult: number | undefined, fromEntry: number | undefined) =>
    typeof fromResult === "number" ? fromResult : typeof fromEntry === "number" ? fromEntry : null;
  return {
    model: models.review ?? usage?.review?.model ?? "",
    verifyModel: models.verify ?? usage?.verify?.model ?? "",
    inputTokens: tokens(result?.inputTokens, entry.inputTokens),
    outputTokens: tokens(result?.outputTokens, entry.outputTokens),
    reviewInputTokens: usage?.review?.inputTokens ?? null,
    reviewOutputTokens: usage?.review?.outputTokens ?? null,
    reviewCostUsd: usage?.review?.costUsd ?? null,
    verifyCostUsd: usage?.verify?.costUsd ?? null,
    verifyInputTokens: usage?.verify?.inputTokens ?? null,
    verifyOutputTokens: usage?.verify?.outputTokens ?? null,
  };
}

const NO_USAGE = {
  model: "",
  verifyModel: "",
  inputTokens: null,
  outputTokens: null,
  reviewInputTokens: null,
  reviewOutputTokens: null,
  reviewCostUsd: null,
  verifyCostUsd: null,
  verifyInputTokens: null,
  verifyOutputTokens: null,
};

/**
 * Who started a run or attempt: the backend's `requestedBy` (a person, when
 * it records one), "automatic (new push)" for a push, "—" when unknown.
 */
export function startedByLabel(entry: { requestedBy?: unknown; trigger?: string | null }): string {
  const by = entry.requestedBy;
  if (typeof by === "string" && by.trim()) return by.trim();
  if (by && typeof by === "object") {
    const who = by as Record<string, unknown>;
    const name = [who.name, who.displayName, who.email].find(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
    const login = [who.githubLogin, who.login, who.handle].find(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
    // One format for everyone: the person, then where they acted. A mention
    // names a GitHub account, a console start a Ditto one.
    // The screen and the CSV say the same, and no cell starts with "@" (a
    // formula guard would then change it): round 13 flow D17.
    if (name && login) return `${name} (GitHub user @${login.replace(/^@/, "")})`;
    if (name) return who.kind === "ditto" ? `${name} (in Ditto)` : name;
    if (login) return `GitHub user @${login.replace(/^@/, "")}`;
  }
  if (by && typeof by === "object" && (by as { kind?: unknown }).kind === "ditto")
    return "someone in Ditto (no name on their profile)";
  if ((entry.trigger ?? "poll") === "poll") return "automatic (new push)";
  if (entry.trigger === "autofix") return "automatic (Ditto's own push)";
  // A person started it, and this backend did not record who.
  return "not recorded";
}

const triggerLabel = (trigger: string | undefined) =>
  RUN_TRIGGER_LABEL[
    (trigger && trigger in RUN_TRIGGER_LABEL ? trigger : "poll") as ReviewRunTrigger
  ];

/**
 * One line per attempt (earlier ones from the detail, then the current), each
 * dated when it was billed and kept only if that date is in the window: a
 * retry in January leaves December's failed attempt in December. A run's
 * lines add up to its total exactly:
 * - without older unitemized attempts, the current attempt is the total less
 *   the itemized ones;
 * - with them (the backend itemizes only the last five, while the total sums
 *   every attempt), the current attempt is what its own result reports, and
 *   the rest is an "earlier attempts (not itemized)" line, counted as waste
 *   (they were replaced) and dated approximately.
 * Before the history loads (or when it failed to load), a retried run is one
 * approximate line at its creation.
 */
export function spendLines(
  runs: readonly ReviewRun[],
  names: Record<string, string>,
  attempts: Record<string, readonly ReviewRunAttempt[]>,
  since: number,
  until = Infinity,
  /** The clock stuck runs are judged at (displayStatus): the console's now. */
  now = Number.isFinite(until) ? until : Date.now(),
): SpendLine[] {
  const out: SpendLine[] = [];
  const inWindow = (iso: string) => {
    const at = Date.parse(iso);
    return at >= since && at <= until;
  };
  for (const run of runs) {
    const detail = attempts[run.id];
    // Republish entries carry no spend of their own: not attempts.
    const list = attemptList(run, detail as ReviewRunAttempt[] | undefined);
    const repository = names[run.repositoryId] ?? "Removed repository";
    const base = {
      runId: run.id,
      repositoryId: run.repositoryId,
      repository,
      prNumber: run.prNumber,
      head: (run.headSha ?? "").slice(0, 7),
    };
    const itemizedUsd = attemptsUsd(run, list);
    const replaced = attemptCount(run);
    const totalCost = runTotalCostUsd(run, list);
    const total = totalCost ?? 0;
    if (replaced > list.length && !detail) {
      // Retried, with the attempt history not loaded: the split is unknown,
      // so the whole charge sits at the run's creation, marked approximate
      // (a same-head re-review resets that date too).
      if (inWindow(run.createdAt))
        out.push({
          ...base,
          date: run.createdAt,
          approximate: true,
          attempt: 1,
          trigger: triggerLabel(runTrigger(run)),
          status: run.status,
          ...attemptUsage(run),
          costUsd: total,
          costKnown: totalCost !== null,
          wasted: isUnfinished(run),
          current: true,
          startedBy: startedByLabel(run),
          cancelledBy: run.cancelledBy?.name?.trim() || "",
          unsplit: true,
        });
      continue;
    }
    list.forEach((a, i) => {
      const date = a.finishedAt || a.startedAt || run.createdAt;
      if (!inWindow(date)) return;
      out.push({
        ...base,
        date,
        approximate: !(a.finishedAt || a.startedAt),
        attempt: a.attempt ?? i + 1,
        trigger: triggerLabel(String(a.trigger ?? "")),
        status: String(a.status),
        ...attemptUsage(a as never),
        costUsd: attemptCostUsd(run, a) ?? 0,
        costKnown: attemptCostUsd(run, a) !== null,
        wasted: isUnfinished({
          status: String(a.status),
          error: a.error ?? "",
          summary: (a as { summary?: { posted?: number } }).summary,
          result: a.result,
        }),
        current: false,
        startedBy: startedByLabel({
          requestedBy: (a as { requestedBy?: unknown }).requestedBy,
          trigger: String(a.trigger ?? "poll"),
        }),
        cancelledBy: a.cancelledBy?.name?.trim() || "",
      });
    });
    const hidden = Math.max(0, replaced - list.length);
    const ownCost = typeof run.result?.costUsd === "number" ? run.result.costUsd : null;
    const rest = Math.max(0, total - itemizedUsd);
    const repairs = ranRepairs(run);
    const date = run.finishedAt || run.startedAt || run.createdAt;
    const attemptNo = Math.max(replaced, list.length) + 1;
    if (hidden && ownCost === null) {
      // The current attempt reports no cost of its own (a v1 row, say), and
      // older attempts are not itemized: the remainder is theirs and its
      // together. Only what is known is itemized, and a finished review's
      // unknown share is not called waste.
      if (inWindow(date))
        out.push({
          ...base,
          date,
          approximate: true,
          attempt: attemptNo,
          trigger: triggerLabel(runTrigger(run)),
          status: run.status,
          ...attemptUsage(run),
          costUsd: rest,
          costKnown: totalCost !== null,
          wasted: isUnfinished(run),
          current: true,
          startedBy: startedByLabel(run),
          cancelledBy: run.cancelledBy?.name?.trim() || "",
          unitemized: { count: hidden, withCurrent: true },
          includesRepairs: repairs,
        });
      continue;
    }
    // With unitemized attempts the current attempt is its own reported cost.
    const currentUsd =
      totalCost === null && ownCost !== null
        ? ownCost
        : hidden
          ? Math.min(rest, ownCost ?? 0)
          : rest;
    if (hidden) {
      const firstKnown = list[0]?.startedAt || list[0]?.finishedAt || run.createdAt;
      const unitemizedUsd = rest - currentUsd;
      if (unitemizedUsd > 0 && inWindow(firstKnown))
        out.push({
          ...base,
          date: firstKnown,
          approximate: true,
          attempt: 1,
          trigger: "",
          status: "replaced",
          ...NO_USAGE,
          costUsd: unitemizedUsd,
          costKnown: true,
          // Replaced attempts bought no finished review; with repair spend
          // mixed in (not itemized), the line cannot be called waste.
          wasted: !repairs,
          current: false,
          startedBy: "—",
          unitemized: { count: hidden },
          includesRepairs: repairs,
        });
    }
    if (!inWindow(date)) continue;
    out.push({
      ...base,
      date,
      approximate: false,
      attempt: attemptNo,
      trigger: triggerLabel(runTrigger(run)),
      status: run.status,
      stuck: (() => {
        const key = displayStatus(run, now).key;
        return key === "stuck_queued" || key === "stuck_running" ? key : undefined;
      })(),
      displayLabel: (() => {
        const shown = displayStatus(run, now);
        return shown.key === run.status ? undefined : shown.label;
      })(),
      ...attemptUsage(run),
      costUsd: currentUsd,
      // Nothing recorded for this run: not $0, and left out of every sum.
      costKnown: totalCost !== null || ownCost !== null,
      wasted: isUnfinished(run),
      current: true,
      startedBy: startedByLabel(run),
      cancelledBy: run.cancelledBy?.name?.trim() || "",
      // Without unitemized attempts, repair spend is in the remainder: here,
      // and only said when there is one (the charge exceeds the review).
      includesRepairs:
        repairs && !hidden && repairCostIn(currentUsd, attemptUsage(run), run.result?.costUsd),
    });
  }
  // A cost nobody recorded is not zero: keep it out of every sum.
  for (const line of out) if (!line.costKnown) line.costUsd = 0;
  return out.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}

/**
 * One CSV text cell: quoted, with quotes doubled, and a cell that a
 * spreadsheet would read as a formula (it starts with =, +, -, @, a tab or a
 * carriage return) prefixed with ' (OWASP "CSV Injection"). Paths, titles
 * and repository names come from pull requests, which anyone can name.
 *
 * Text cells only. Amounts, counts and line numbers are written bare by the
 * CSV builders and never pass through here; and a cell that is a plain
 * number (`-0.12`) is no formula, so it is never prefixed even if it does,
 * and a spreadsheet still reads it as that number.
 */
const PLAIN_NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;
export function csvCell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** A cost as the spend CSV writes it: six places. Every total is made of these strings. */
export const usd6 = (usd: number): string => usd.toFixed(6);

/** Micro-dollars in a six-place amount, read from its digits (no float arithmetic). */
export function usdMicros(text: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{0,6}))?$/.exec(text.trim());
  if (!match) return 0;
  const [, sign, whole, fraction = ""] = match;
  const micros = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0"));
  return sign && micros ? -micros : micros;
}

/**
 * The exact total of spend lines as the CSV writes them: each cost's
 * six-place string (`usd6`, the CSV cell itself) read back as integer
 * micro-dollars and summed. The page's totals, the KPI and the CSV's total
 * rows all use this, so a download's rows add up to them to the last place.
 */
export function sumUsd(lines: readonly { costUsd: number; costKnown?: boolean }[]): number {
  let micros = 0;
  for (const line of lines)
    if (line.costKnown !== false && Number.isFinite(line.costUsd))
      micros += usdMicros(usd6(line.costUsd));
  return micros / 1e6;
}

/**
 * Ditto's own labels that start with "@" would be '-prefixed as formulas
 * (csvCell) and read "'@ditto mention" in a spreadsheet. In the CSV they are
 * worded to start with a letter instead; text from anyone else (names,
 * repositories) keeps the prefix.
 */
const csvTrigger = (label: string | undefined) =>
  // The screen's label is "Mention (@ditto)" now; an older "@ditto mention" too.
  label === "@ditto mention" ? "Mention (@ditto)" : (label ?? "");
const csvStartedBy = (label: string | undefined) =>
  // startedByLabel's login-only form; GitHub logins are [A-Za-z0-9-].
  (label ?? "").replace(/^@([A-Za-z0-9-]+) \(on GitHub\)$/, "GitHub user @$1");

/**
 * CSV of spend lines, one per attempt, with total rows. Costs are written to
 * six decimals and the totals are exact sums at the same precision, so the
 * rows add up to the totals and to the page. Data the backend did not send
 * reads "—", never an empty cell or 0; a cost nobody recorded reads "not
 * recorded", stays out of the sums, and is counted in the totals row. `note`
 * (the list's truncation, say) is repeated as a final row.
 */
export function spendCsv(
  lines: readonly SpendLine[],
  range: string,
  options: { note?: string } = {},
): string {
  const quote = csvCell;
  const money = (usd: number | null) => (usd === null ? "—" : usd6(usd));
  const count = (n: number | null) => (n === null ? "—" : String(n));
  // billed_utc: when the attempt was billed (its finish, else its start),
  // which is what month bucketing uses; the console lists runs by start.
  const header = [
    "billed_utc",
    "date_approximate",
    "repository",
    "pr",
    "head",
    "attempt",
    "trigger",
    "started_by",
    "cancelled_by",
    "status",
    "cost_usd",
    "wasted",
    "review_model",
    "review_input_tokens",
    "review_output_tokens",
    "review_cost_usd",
    "verify_model",
    "verify_input_tokens",
    "verify_output_tokens",
    "verify_cost_usd",
    "total_input_tokens_all_models",
    "total_output_tokens_all_models",
  ];
  const rows = [
    header.join(","),
    ...lines.map((l) =>
      [
        l.date,
        l.approximate ? "yes" : "no",
        quote(l.repository),
        l.prNumber,
        l.head ?? "",
        `${
          l.unsplit
            ? "all (history not loaded)"
            : l.unitemized
              ? l.unitemized.withCurrent
                ? `${l.attempt} and ${l.unitemized.count} earlier (not itemized)`
                : `${l.unitemized.count} earlier (not itemized)`
              : l.attempt
        }${l.includesRepairs ? " (includes CI repairs)" : ""}`,
        quote(csvTrigger(l.trigger) || "—"),
        quote(csvStartedBy(l.startedBy) || "—"),
        quote(l.cancelledBy || (l.status === "cancelled" ? "not recorded" : "—")),
        // The list row's name for it (displayStatus): "stuck in queue", not "queued".
        (l.displayLabel ?? l.status).toLowerCase(),
        l.costKnown ? money(l.costUsd) : "not recorded",
        l.wasted ? "yes" : "no",
        // Tokens with no model: the backend didn't record which one.
        quote(l.model || (l.reviewInputTokens || l.inputTokens ? "not recorded" : "—")),
        count(l.reviewInputTokens),
        count(l.reviewOutputTokens),
        money(l.reviewCostUsd),
        quote(l.verifyModel || "—"),
        count(l.verifyInputTokens),
        count(l.verifyOutputTokens),
        money(l.verifyCostUsd),
        count(l.inputTokens),
        count(l.outputTokens),
      ].join(","),
    ),
  ];
  const known = lines.filter((l) => l.costKnown);
  const total = sumUsd(known);
  const wasted = sumUsd(known.filter((l) => l.wasted));
  const unknown = lines.length - known.length;
  const at = header.indexOf("cost_usd");
  const row = (label: string, usd: number) =>
    [
      quote(label),
      ...Array(at - 1).fill(""),
      usd6(usd),
      ...Array(header.length - at - 1).fill(""),
    ].join(",");
  const suffix = unknown ? ` (${unknown} without a recorded cost, not included)` : "";
  rows.push(row(`Total, ${range}${suffix}`, total));
  rows.push(row(`Did not finish, ${range}`, wasted));
  if (options.note) rows.push(quote(`Note: ${options.note}`));
  return `${rows.join("\n")}\n`;
}

/**
 * Money on the spend page: to the cent from $1, to four places below it, so
 * the parts shown ($0.935 + $0.0286) visibly add up to the total ($0.9636).
 */
/**
 * What a retry of this run does (backend main's retry handler):
 * - `repost`: RetryReviewPublication. The engine finished, posting failed,
 *   and the retry posts the stored result again with no engine call, so it
 *   costs nothing. Known from the backend's own error text for that case.
 * - `maybe`: the run failed but holds a finished review (a findings array or
 *   a summary), with some other error. Main re-posts it for free only if its
 *   publication was ever claimed (publish_attempts, not in the view), so the
 *   console cannot tell which it will be.
 * - `review`: a new review within the budget.
 * `result` is the detail's top-level result: main's detail `run` carries none
 * (review.go runViewOptions), so the run's own is only a fallback.
 */
export function retryKind(
  run: Pick<ReviewRun, "status" | "error"> & { result?: ReviewResult },
  result?: ReviewResult,
): "repost" | "maybe" | "review" {
  const stored = (result ?? run.result) as { findings?: unknown; summary?: unknown } | undefined;
  const review =
    Array.isArray(stored?.findings) ||
    (typeof stored?.summary === "object" && stored?.summary !== null);
  if (run.status !== "failed" || !review) return "review";
  if (/does not pay for it again/i.test(run.error ?? "")) return "repost";
  // A failure known to come before anything was posted (a time limit, the
  // budget, an interrupted worker, nothing verified): a new review, no hedge.
  if (
    /limit|budget|interrupted|deadline|timed out|before any finding|capacity/i.test(run.error ?? "")
  )
    return "review";
  return "maybe";
}

/** Retry re-posts the finished review at no cost (`retryKind` is `repost`). */
export const republishRetry = (
  run: Pick<ReviewRun, "status" | "error"> & { result?: ReviewResult },
  result?: ReviewResult,
) => retryKind(run, result) === "repost";

/** What replaces a hidden code block in a member's view (backend codereview.HideCode). */
export const CODE_HIDDEN_TEXT =
  "*(code hidden: ask an organization manager, or open the pull request on GitHub)*";

/**
 * Fenced (``` or ~~~, at any indent; an unterminated one runs to the end),
 * indented and <pre> code blocks replaced, as backend main's HideCode does
 * for members. Inline code spans stay, as there.
 */
export function hideCodeBlocks(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  let pre = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence) {
      if (line.trimStart().startsWith(fence)) fence = null;
      continue;
    }
    if (pre) {
      if (/<\/pre>/i.test(line)) pre = false;
      continue;
    }
    const open = /^\s*(```+|~~~+)/.exec(line);
    if (open) {
      fence = open[1]!;
      out.push(CODE_HIDDEN_TEXT);
      continue;
    }
    if (/^\s*<pre[\s>]/i.test(line)) {
      pre = !/<\/pre>/i.test(line);
      out.push(CODE_HIDDEN_TEXT);
      continue;
    }
    if (
      /^( {4}|\t)\S/.test(line) &&
      (i === 0 || lines[i - 1]!.trim() === "" || out.at(-1) === CODE_HIDDEN_TEXT)
    ) {
      if (out.at(-1) !== CODE_HIDDEN_TEXT) out.push(CODE_HIDDEN_TEXT);
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/**
 * A result as a member may see it (backend main hideResultCode): no code
 * fields on findings, code blocks hidden in their prose and evidence and in
 * the summary. Applied by the console too, whatever the payload holds.
 */
export function memberSafeResult(result: ReviewResult): ReviewResult {
  return {
    ...result,
    ...(result.summary
      ? {
          summary: {
            ...result.summary,
            overview: hideCodeBlocks(result.summary.overview ?? ""),
            walkthrough: (result.summary.walkthrough ?? []).map((row) => ({
              ...row,
              change: hideCodeBlocks(row.change ?? ""),
            })),
          },
        }
      : {}),
    findings: (result.findings ?? []).map((f) => ({
      ...f,
      existingCode: "",
      suggestion: "",
      diffHunk: "",
      agentPrompt: "",
      body: hideCodeBlocks(f.body ?? ""),
      verification:
        typeof f.verification === "object" && f.verification
          ? {
              ...f.verification,
              evidence: hideCodeBlocks(f.verification.evidence ?? ""),
              reason: hideCodeBlocks(f.verification.reason ?? ""),
            }
          : typeof f.verification === "string"
            ? hideCodeBlocks(f.verification)
            : f.verification,
    })),
  };
}

/** The request never got an answer (offline, DNS, CORS, a dropped connection). */
export function isNetworkError(cause: unknown): boolean {
  const error = cause as { status?: unknown; name?: unknown; message?: unknown } | null;
  if (!error || typeof error !== "object") return false;
  if (typeof error.status === "number") return false;
  return (
    error.name === "TypeError" ||
    /NetworkError|Failed to fetch|Load failed|network/i.test(String(error.message ?? ""))
  );
}

/** The backend's fixed text for a repository another workspace reviews (never parsed). */
export const DUPLICATE_REPOSITORY_TEXT =
  "This repository is already reviewed by another Ditto workspace. Remove it there first. If you can't reach that workspace, ask a GitHub admin of the repository to remove the Ditto app access for it, or contact support.";

/**
 * What a failed review save tells the person, from the error's status, code
 * and params (CONTRACT.md "Spend controls"):
 * - 409 `review_repository_elsewhere`: which workspace, only from
 *   `params.workspace` (sent only to its members), never from the message;
 * - 400: the backend keeps validation detail server-side, so a generic line
 *   and the reference to quote;
 * - anything else: its message.
 */
/** The backend's wire field → the settings draft field it describes. */
const WIRE_FIELD: Record<string, keyof SettingsDraft> = {
  skipRules: "skipRules",
  fullName: "fullName",
  endpointId: "endpointId",
  instructions: "instructions",
  budgetCents: "budget",
  maxMinutes: "maxMinutes",
  mode: "mode",
  trigger: "trigger",
  minSeverity: "minSeverity",
  minConfidence: "minConfidence",
  maxComments: "maxComments",
  pathFilters: "pathFilters",
  pathInstructions: "pathInstructions",
  autofixMaxPushes: "autofixMaxPushes",
  monthlyBudgetUsd: "monthlyBudget",
};

/**
 * Field-level problems a 400 names (backend#3080: `fields`, or one
 * `params.field` with `params.problem`), keyed by the settings field they
 * belong to. Empty when the backend names none (backend main today: its 400
 * says only "invalid Ditto Review configuration").
 */
export function reviewSaveFields(cause: unknown): SettingsErrors {
  const error = (cause ?? {}) as {
    status?: number;
    fields?: Record<string, unknown>;
    params?: Record<string, unknown>;
  };
  if (error.status !== 400) return {};
  const out: SettingsErrors = {};
  const add = (wire: string, problem: unknown) => {
    if (typeof problem !== "string" || !problem.trim()) return;
    const key = WIRE_FIELD[wire.split(".")[0] ?? wire] ?? wire;
    out[key] = problem.trim();
  };
  for (const [wire, problem] of Object.entries(error.fields ?? {})) add(wire, problem);
  if (typeof error.params?.field === "string") add(error.params.field, error.params.problem);
  return out;
}

export function reviewSaveProblem(cause: unknown): string {
  const error = (cause ?? {}) as {
    status?: number;
    code?: string;
    params?: Record<string, unknown>;
    ref?: string;
    message?: string;
  };
  const fields = reviewSaveFields(cause);
  if (isNetworkError(cause)) return "Couldn't reach Ditto. Check your connection, then try again.";
  const ref = typeof error.ref === "string" && error.ref ? ` Reference ${error.ref}.` : "";
  // A 403 can be a plan refusal even in a personal workspace. The backend's
  // public problem states the actual requirement; status alone cannot tell
  // us that a workspace role is missing.
  if (error.status === 403) {
    const problem = error.params?.problem;
    if (typeof problem === "string" && problem.trim())
      return problem.trim().replace(/[.!?]+$/, "") + "." + ref;
    return `Ditto refused this action. Check your access and plan for this workspace, then try again. If it keeps failing, send feedback.${ref}`;
  }
  if (error.status === 409 && error.code === "review_repository_elsewhere") {
    const where = error.params?.workspace;
    return typeof where === "string" && where.trim()
      ? `This repository is already reviewed in ${where.trim()}. Remove it there first: one GitHub repository is reviewed by one workspace.`
      : // No workspace named (not a member, or main's unique-index race):
        // main's fixed reason (DuplicateRepositoryReason), never the wire
        // message, which could name a workspace the viewer isn't in.
        DUPLICATE_REPOSITORY_TEXT;
  }
  if (error.status === 400 && Object.keys(fields).length)
    return `Ditto couldn't save these settings: ${Object.entries(fields)
      .map(
        ([key, problem]) =>
          `${SETTING_LABEL[key as keyof SettingsDraft] ?? key}: ${problem.replace(/\.$/, "")}`,
      )
      .join("; ")}.${
      fields.fullName
        ? " Ask your GitHub organization admin to install Ditto Code and grant it pull request write access to this repository. A GitHub repository admin must link it in Ditto."
        : ""
    }`;
  if (error.status === 400)
    return `Ditto couldn't save these settings. Try again; if it keeps failing, send feedback with the reference.${ref}`;
  // Never a bare "Not found": say what it means here, and what to do.
  if (error.status === 404)
    return `Ditto no longer has this (it was removed, or belongs to another workspace or scenario), so nothing changed. Reload the page to see it as it is now.${ref}`;
  return (
    (error.message || "Something went wrong.") + (error.status && error.status >= 500 ? ref : "")
  );
}

/**
 * A total and its parts, formatted so the parts shown add up to the total
 * shown: at cents when they do, else every figure to four places ($0.15 +
 * $0.10 must not read as $0.26).
 */
export function addingUpUsd(total: number, parts: readonly number[]): [string, string[], boolean] {
  // One format (reviewUsd) for every amount; `addsUp` says whether the shown
  // parts sum to the shown total, so a page can say they are rounded.
  const shown = [total, ...parts].map((usd) => reviewUsd(usd));
  const micros = (text: string) =>
    text.startsWith("<") ? 0 : usdMicros(text.replace(/[$,]/g, "").replace(/^-\$/, "-"));
  const addsUp = parts.reduce((sum, _p, i) => sum + micros(shown[i + 1]!), 0) === micros(shown[0]!);
  return [shown[0]!, shown.slice(1), addsUp];
}

/**
 * The one money format of Ditto Review's pages:
 * - cents ($0.94, $1,204.50);
 * - four places for an amount that rounds to under a cent ($0.0039), so
 *   nothing reads as $0.00; one that rounds up to a cent shows cents
 *   ($0.009999 is $0.01, never $0.0100);
 * - under $0.0001 (but not zero) reads "<$0.0001", never $0.0000.
 * Rounded half up. Exports (CSV) keep six places (`usd6`).
 */
export function reviewUsd(usd: number | null | undefined, fallback = "—"): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return fallback;
  if (usd === 0) return "$0.00";
  const sign = usd < 0 ? "-" : "";
  const abs = Math.abs(usd);
  const round = (digits: number) => Math.round((abs + 1e-12) * 10 ** digits) / 10 ** digits;
  const four = round(4);
  if (four === 0) return `${sign}<$0.0001`;
  if (four < 0.01) return `${sign}$${four.toFixed(4)}`;
  return `${sign}$${round(2).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * A run's cost in words, the one spelling on every surface: "not recorded"
 * when nobody recorded it (never $0.00), "no spend yet" while it is queued
 * or running with nothing billed, "cost pending" while posting, else money.
 */
export function costLabel(cost: number | null, status: string, earlierAttempts = false): string {
  if (cost === null) return "not recorded";
  // Round 14 M1: a queued or running retry has billed nothing of its own yet;
  // what it shows is its earlier attempts'.
  if (earlierAttempts && cost > 0 && ["queued", "running", "publishing"].includes(status))
    return `${reviewUsd(cost)} (earlier attempts; this one not billed yet)`;
  if (cost === 0 && status === "publishing") return "cost pending (posting to GitHub)";
  if (cost === 0 && ["queued", "running"].includes(status)) return "no spend yet";
  // A skipped attempt charges nothing: a cost on it is its earlier attempts'
  // (round 13 evaluator: "$0.91" beside "nothing was charged").
  if (status === "skipped" && cost > 0) return `${reviewUsd(cost)} (earlier attempts; $0 this one)`;
  return reviewUsd(cost);
}

/**
 * Money for a table column: always cents, so a figure reads like money
 * ("$18.59", never "$18.590015"). `rounded` says the rows as shown don't add
 * up to the total to the cent; the page then says so and points to the CSV,
 * which keeps exact amounts.
 */
export function columnMoney(
  rows: readonly number[],
  exact: number,
): { digits: 2; format: (usd: number) => string; total: string; rounded: boolean } {
  const format = (usd: number) => reviewUsd(usd);
  const micros = (text: string) =>
    text.includes("<") ? 0 : usdMicros(text.replace(/[$,]/g, "").replace(/^-\$/, "-"));
  const sum = rows.reduce((total, usd) => total + micros(format(usd)), 0);
  return { digits: 2, format, total: format(exact), rounded: sum !== micros(format(exact)) };
}

/** Review spend by repository (`keyOf` groups rows the table merges), each summed exactly. */
export function spendByRepository(
  lines: readonly SpendLine[],
  keyOf: (repositoryId: string) => string = (id) => id,
): Map<string, number> {
  const groups = new Map<string, SpendLine[]>();
  for (const line of lines) {
    const key = keyOf(line.repositoryId);
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return new Map([...groups].map(([key, group]) => [key, sumUsd(group)]));
}

/** Spend tables use the page's one money format. */
export function formatSpendUsd(usd: number): string {
  return reviewUsd(usd);
}

/**
 * A change in dollars between two figures, exact to the micro-dollar the CSV
 * writes (usd6): "no change" at zero, never "+$0.00".
 */
export function usdChange(now: number, before: number): string {
  const d = usdMicros(usd6(now)) - usdMicros(usd6(before));
  if (d === 0) return "no change";
  return `${d > 0 ? "+" : "-"}${reviewUsd(Math.abs(d) / 1e6)}`;
}

/** Repository id → full name, removed repositories marked, for spend history. */
export function repositoryNames(overview: {
  repositories?: readonly Pick<ReviewRepository, "id" | "fullName">[];
  removedRepositories?: readonly { id: string; fullName: string }[] | null;
}): Record<string, string> {
  const names: Record<string, string> = {};
  for (const repo of overview.removedRepositories ?? [])
    names[repo.id] = `${repo.fullName} (removed)`;
  for (const repo of overview.repositories ?? []) names[repo.id] = repo.fullName;
  return names;
}

const creditsUsd = (run: Pick<ReviewRun, "creditsPerDollar">, credits: number | undefined) =>
  (run.creditsPerDollar ?? 0) > 0 ? (credits ?? 0) / run.creditsPerDollar! : 0;

/** A run's earlier attempts: the detail's list, or (older mocks) an array on the run. */
/**
 * A console republish of a failed publication (backend "Cancelled by"): a
 * sub-entry of the attempt it re-posted (`republishOf`), with no number,
 * result or spend of its own.
 */
export const isRepublish = (entry: ReviewRunAttempt) =>
  (entry as { republished?: unknown }).republished === true ||
  typeof (entry as { republishOf?: unknown }).republishOf === "number";

/** The attempt a republish entry belongs to. */
export const republishOf = (entry: ReviewRunAttempt): number | null => {
  const of = (entry as { republishOf?: unknown }).republishOf;
  return typeof of === "number" ? of : typeof entry.attempt === "number" ? entry.attempt : null;
};

/** Republish entries of a detail's attempt list, oldest first. */
export const republishEntries = (detail?: readonly ReviewRunAttempt[] | null) =>
  (detail ?? []).filter(isRepublish);

export const attemptList = (
  run: Pick<ReviewRun, "attempts">,
  detail?: ReviewRunAttempt[] | null,
): ReviewRunAttempt[] =>
  (detail ?? (Array.isArray(run.attempts) ? run.attempts : [])).filter((a) => !isRepublish(a));

/** How many attempts were replaced: the run's count, or the length of a list. */
export const attemptCount = (run: Pick<ReviewRun, "attempts">) =>
  Array.isArray(run.attempts) ? run.attempts.length : (run.attempts ?? 0);

/** What earlier attempts of a run cost together. */
export const attemptsUsd = (
  run: Pick<ReviewRun, "creditsPerDollar">,
  attempts: readonly ReviewRunAttempt[],
) => attempts.reduce((sum, a) => sum + (attemptCostUsd(run, a) ?? 0), 0);

/** One earlier attempt's paid charge, or its reported BYOK inference cost. */
export const attemptCostUsd = (
  run: Pick<ReviewRun, "creditsPerDollar">,
  attempt: Pick<ReviewRunAttempt, "chargedCredits" | "result">,
): number | null =>
  runCostUsd({
    creditsPerDollar: run.creditsPerDollar,
    chargedCredits: attempt.chargedCredits,
    result: attempt.result ?? {},
  });

/** An earlier finished review of the same pull request at the same commit, newest first. */
export function earlierReviewOfHead(
  runs: readonly ReviewRun[],
  target: Pick<ReviewRun, "repositoryId" | "prNumber" | "headSha"> & {
    id?: string;
    createdAt?: string;
  },
  /**
   * Repository names (`repositoryNames`): a repository removed and added
   * again gets a new id, but its pull requests and Ditto's comments on them
   * are the same, so an earlier review under the old id still counts.
   */
  names: Record<string, string> = {},
): ReviewRun | undefined {
  const before = target.createdAt ? Date.parse(target.createdAt) : Infinity;
  const nameOf = (id: string) => (names[id] ?? "").replace(/ \(removed\)$/, "").toLowerCase();
  const sameRepository = (id: string) =>
    id === target.repositoryId || (nameOf(id) !== "" && nameOf(id) === nameOf(target.repositoryId));
  return runs
    .filter(
      (run) =>
        run.id !== target.id &&
        sameRepository(run.repositoryId) &&
        run.prNumber === target.prNumber &&
        run.headSha === target.headSha &&
        (run.status === "completed" || run.status === "partial") &&
        Date.parse(run.createdAt) < before,
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

/** From the attempt snapshot only: never recompute from today's repository. */
export function reviewWindowText(run: object): string {
  const settings = runSettings(run);
  const minutes = runLimits(run).maxMinutes;
  if (minutes === null)
    return (run as { status?: string }).status === "queued"
      ? "Effective review window is recorded when the run starts."
      : "Effective review window wasn't recorded for this attempt.";
  if (!settings?.scaleReviewWindow) return `Effective review window: ${minutes} minutes (fixed).`;
  const size =
    typeof settings.changedFiles === "number"
      ? `${settings.changedFiles} changed files`
      : "file count unavailable";
  const ceiling = settings.configuredMaxMinutes;
  const maximum =
    typeof ceiling === "number" && Number.isInteger(ceiling) && ceiling >= 5 && ceiling <= 45
      ? `; maximum ${ceiling} minutes`
      : "";
  return `Effective review window: ${minutes} minutes (${size}${maximum}).`;
}

export type StuckInfo = {
  kind: "queued" | "running";
  minutes: number;
  /** The run's own time limit, or null when the run view doesn't record it. */
  limit: number | null;
};

/**
 * The limits a run started with, when the run view records them (a future
 * per-run snapshot: `maxMinutes`, `budgetCents` on the run). Backend main
 * records neither: a run uses the repository's settings as they were when it
 * started, and later edits don't change it, so the repository's current
 * value is not the run's.
 */
export function runLimits(run: object): { maxMinutes: number | null; budgetCents: number | null } {
  const r = run as { maxMinutes?: unknown; budgetCents?: unknown };
  const snapshot = (runSettings(run) ?? {}) as { maxMinutes?: unknown; budgetCents?: unknown };
  const pick = (a: unknown, b: unknown) =>
    typeof a === "number" ? a : typeof b === "number" ? b : null;
  return {
    maxMinutes: pick(snapshot.maxMinutes, r.maxMinutes),
    budgetCents: pick(snapshot.budgetCents, r.budgetCents),
  };
}

/**
 * Queued longer than a runner normally takes, or running past its own time
 * limit. `maxMinutes` is the run's own (`runLimits`); without it the only
 * safe claim is past the longest limit any review can have (45 minutes), and
 * `limit` is null.
 */
export function stuckInfo(
  run: Pick<ReviewRun, "status" | "createdAt" | "startedAt">,
  maxMinutes: number | null | undefined,
  now: number,
): StuckInfo | null {
  const known = typeof maxMinutes === "number";
  const limit = known ? maxMinutes : REVIEW_LIMITS.maxMinutes.max;
  if (run.status === "queued") {
    const minutes = Math.floor((now - Date.parse(run.createdAt)) / 60_000);
    return minutes >= 10 ? { kind: "queued", minutes, limit } : null;
  }
  if (run.status === "running" || run.status === "publishing") {
    const minutes = Math.floor((now - Date.parse(run.startedAt || run.createdAt)) / 60_000);
    return minutes > limit + 2 ? { kind: "running", minutes, limit: known ? limit : null } : null;
  }
  return null;
}

/**
 * A run's status as every surface names it (the list row, the run page, the
 * spend table, the CSVs and the status filter): the backend's status, or
 * stuck when a queued run waited too long or a running one outlived any
 * limit (stuckInfo). One function, so no two screens disagree (round 13).
 */
export type DisplayStatusKey = string | "stuck_queued" | "stuck_running";
export const STUCK_LABEL = {
  stuck_queued: "Stuck in queue",
  stuck_running: "Probably stuck",
} as const;
export function displayStatus(
  run: Pick<ReviewRun, "status" | "createdAt" | "startedAt"> & object,
  now: number,
): { key: DisplayStatusKey; label: string; stuck: StuckInfo | null } {
  // A cancel is in flight: every surface says so, until it lands.
  if ((run as { cancelRequested?: boolean }).cancelRequested && isLive(run.status))
    return { key: "cancelling", label: "Cancelling…", stuck: null };
  const stuck = stuckInfo(run, runLimits(run).maxMinutes, now);
  if (stuck) {
    const key = stuck.kind === "queued" ? "stuck_queued" : "stuck_running";
    return { key, label: STUCK_LABEL[key], stuck };
  }
  return { key: run.status, label: RUN_STATUS_LABEL[run.status] ?? run.status, stuck: null };
}

/**
 * Files a partial run did not review, from the engine's coverage manifest:
 * the failed ones, else whatever was selected and neither completed nor waived.
 */
export function unreviewedFiles(result: ReviewResult | undefined): string[] {
  // The one reading of the coverage (coverageFacts): failed, or no outcome.
  return coverageFacts(result)?.notReviewed ?? [];
}

const usd = (value: number) => `$${value.toFixed(2)}`;

/** "$1.00" in "reached 90% of its $1.00 budget": the limit that attempt ran with. */
function limitInError(error: string, unit: "budget" | "time"): number | null {
  const match =
    unit === "budget" ? /\$(\d+(?:\.\d+)?)\s+budget/i.exec(error) : /(\d+)[- ]minute/i.exec(error);
  return match ? Number(match[1]) : null;
}

/**
 * A run that stopped at its budget or time limit will stop there again: say
 * which setting to raise before a retry, and to what. The comparison is with
 * the limit the failed attempt ran with (named in its error), so raising the
 * setting satisfies the advice instead of doubling the target again.
 */
export function retryAdvice(
  error: string,
  repo?: Partial<Pick<ReviewRepository, "budgetCents" | "maxMinutes">>,
  /**
   * The settings page's recommended budget (`budgetEstimate`), so the run
   * page and settings suggest one figure. Without prices: double the budget.
   */
  recommendedUsd?: number,
): { limit: "budget" | "time"; text: string; suggestion: string; raised: boolean } | null {
  if (/budget/i.test(error)) {
    const current = (repo?.budgetCents ?? DEFAULT_SETTINGS.budgetCents) / 100;
    const ran = limitInError(error, "budget") ?? current;
    if (current > ran)
      return {
        limit: "budget",
        raised: true,
        suggestion: "",
        text: `This attempt ran with a ${usd(ran)} budget. The budget is now ${usd(current)}, so a retry has more room.`,
      };
    const next =
      recommendedUsd !== undefined && recommendedUsd > ran
        ? recommendedUsd
        : Math.min(REVIEW_LIMITS.budgetUsd.max, Math.ceil(ran * 2));
    if (current < ran)
      return {
        limit: "budget",
        raised: false,
        suggestion: `raise the budget per run to ${usd(next)}`,
        text: `This attempt stopped at its ${usd(ran)} budget, and the budget is now ${usd(current)}, lower still, so a retry would stop sooner. Raise the budget per run first (for example to ${usd(next)}).`,
      };
    return {
      limit: "budget",
      raised: false,
      suggestion: `raise the budget per run to ${usd(next)}`,
      text: `Retrying with the same ${usd(ran)} budget will likely stop at the same point. Raise the budget per run first (for example to ${usd(next)}).`,
    };
  }
  if (/minute limit|time limit|timed out|deadline/i.test(error)) {
    const current = repo?.maxMinutes ?? DEFAULT_SETTINGS.maxMinutes;
    const ran = limitInError(error, "time") ?? current;
    if (current > ran)
      return {
        limit: "time",
        raised: true,
        suggestion: "",
        text: `This attempt ran with a ${ran}-minute limit. The limit is now ${current} minutes, so a retry has more time.`,
      };
    if (ran >= REVIEW_LIMITS.maxMinutes.max)
      return {
        limit: "time",
        raised: false,
        suggestion: "exclude generated or vendored paths so the review fits in 45 minutes",
        text: "Retrying with the same 45-minute limit (the maximum) will likely time out again. Narrow the review first: exclude generated or vendored paths in Scope.",
      };
    const next = Math.min(REVIEW_LIMITS.maxMinutes.max, ran + 15);
    return {
      limit: "time",
      raised: false,
      suggestion: `raise the time limit to ${next} minutes`,
      text: `Retrying with the same ${ran}-minute limit will likely time out again. Raise the time limit first (for example to ${next} minutes).`,
    };
  }
  return null;
}

export function runDurationSeconds(
  run: Pick<ReviewRun, "startedAt" | "finishedAt" | "createdAt">,
): number | null {
  const start = Date.parse(run.startedAt || run.createdAt);
  const end = run.finishedAt ? Date.parse(run.finishedAt) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / 1000);
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function autofixState(run: Pick<ReviewRun, "autofix">): ReviewAutofix | null {
  const autofix = run.autofix as Partial<ReviewAutofix> | undefined;
  if (!autofix || !autofix.state || autofix.state === "none") return null;
  return {
    state: autofix.state,
    commits: Array.isArray(autofix.commits) ? autofix.commits : [],
    blockedReason: autofix.blockedReason ?? "",
    failedCheck: autofix.failedCheck ?? "",
  };
}

export const autofixFindingCount = (findings: number | string[] | undefined) =>
  Array.isArray(findings) ? findings.length : typeof findings === "number" ? findings : 0;

export interface ReviewKpis {
  reviews: number;
  /** Findings on GitHub (inline, an earlier comment, or in the summary), dismissed ones included. */
  posted: number;
  /** Of `posted`, dismissed by a manager (the comment stays on GitHub). */
  dismissed?: number;
  /** Of `posted`, fixed by autofix since (the comment stays on GitHub). */
  fixed?: number;
  criticalHigh: number;
  fixesApplied: number;
  fixesSuggested: number;
  spendUsd: number;
}

/**
 * The overview figures. Reviews and spend count every run; findings and fixes
 * count each issue once per pull request head, so re-reviewing an unchanged
 * commit (which re-finds the same issues) does not inflate them.
 */
export function reviewKpis(
  runs: readonly ReviewRun[],
  now = Date.now(),
  /** Days back from now, or an explicit window (`spendWindow`, inclusive). */
  days: number | { since: number; until: number } = 7,
  /** Earlier attempts by run id, so spend is dated per attempt (`spendLines`). */
  attempts: Record<string, readonly ReviewRunAttempt[]> = {},
): ReviewKpis {
  const { since, until } =
    typeof days === "number" ? { since: now - days * 86_400_000, until: Infinity } : days;
  const recent = runs.filter((run) => {
    const at = Date.parse(run.createdAt);
    return at >= since && at <= until;
  });
  const kpis: ReviewKpis = {
    reviews: recent.length,
    posted: 0,
    criticalHigh: 0,
    fixesApplied: 0,
    fixesSuggested: 0,
    spendUsd: 0,
  };
  // Spend by when each attempt was billed, like the spend table.
  kpis.spendUsd = sumUsd(spendLines(runs, {}, attempts, since, until, now));
  // Findings: the overview list's rows (findingsView), so a tile and its list
  // never disagree. One row per issue per pull request, the newest review's
  // standing deciding. "On GitHub" is inline, an earlier comment, or listed
  // in the summary; a dismissed one still counts (its comment stays), and is
  // counted apart.
  const rows = findingsView(runs, now, {
    ...findingsWindow({ since, until }),
    minSeverity: "low",
    state: "every",
    attempts,
  });
  const onGitHub = rows.filter((row) => row.onGitHub);
  kpis.posted = onGitHub.length;
  kpis.dismissed = onGitHub.filter((row) => row.life === "dismissed").length;
  kpis.fixed = onGitHub.filter((row) => row.life === "fixed").length;
  kpis.criticalHigh = onGitHub.filter(
    (row) =>
      row.life !== "dismissed" &&
      (row.finding.severity === "critical" || row.finding.severity === "high"),
  ).length;
  kpis.fixesSuggested = onGitHub.filter(
    (row) =>
      row.life !== "dismissed" &&
      (row.life === "posted" || row.life === "on_pr") &&
      !row.finding.downgraded &&
      row.finding.suggestion.trim() &&
      row.finding.anchor === "line",
  ).length;
  // A run the list can't itemize (no findings loaded) still counts by its summary.
  for (const run of recent)
    if (!normalizeFindings(run.result).length && run.summary && !runUnpublished(run))
      kpis.posted += run.summary.posted;
  const commits = new Map<string, number>();
  // Every fix commit this week, whichever head it was pushed from: an
  // autofix push moves the head, so the latest head's review never carries
  // the commits that fixed it. Counted in findings fixed, once per commit.
  for (const run of recent)
    for (const commit of autofixState(run)?.commits ?? [])
      // A commit CI failed on isn't counted as fixes applied.
      if (!isRepairCommit(commit) && commit.sha !== ciUnconfirmedCommit(run))
        commits.set(commit.sha, autofixFindingCount(commit.findings));
  for (const n of commits.values()) kpis.fixesApplied += n;
  return kpis;
}

/** The status filter value for "didn't finish": failed, cancelled, superseded or budget-capped. */
export const UNFINISHED = "unfinished";

export type SeverityFilter = "" | ReviewSeverity | "any" | "none" | "withheld";

export interface RunFilters {
  repositoryId: string;
  status: string;
  severity: SeverityFilter;
  trigger: string;
  /** GitHub login of the pull request author. */
  author: string;
  query: string;
}

export const emptyRunFilters = (): RunFilters => ({
  repositoryId: "",
  status: "",
  severity: "",
  trigger: "",
  author: "",
  query: "",
});

const SEVERITY_FILTERS = new Set([
  "",
  "critical",
  "high",
  "medium",
  "low",
  "any",
  "none",
  "withheld",
]);

/** Filters from URL search params (unknown values are dropped, never trusted). */
export function runFiltersFromSearch(search: Record<string, unknown>): RunFilters {
  const text = (key: string) => (typeof search[key] === "string" ? String(search[key]) : "");
  const severity = text("severity");
  return {
    repositoryId: text("repo"),
    status:
      RUN_STATUS_LABEL[text("status")] || text("status") === UNFINISHED || text("status") === STUCK
        ? text("status")
        : "",
    severity: (SEVERITY_FILTERS.has(severity) ? severity : "") as SeverityFilter,
    trigger: text("trigger") in RUN_TRIGGER_LABEL ? text("trigger") : "",
    author: text("author"),
    query: text("q"),
  };
}

/** The URL form of the filters: empty values are left out so links stay short. */
export function runFiltersToSearch(filters: RunFilters): Record<string, string> {
  const out: Record<string, string> = {};
  if (filters.repositoryId) out.repo = filters.repositoryId;
  if (filters.status) out.status = filters.status;
  if (filters.severity) out.severity = filters.severity;
  if (filters.trigger) out.trigger = filters.trigger;
  if (filters.author) out.author = filters.author;
  if (filters.query) out.q = filters.query;
  return out;
}

/**
 * `severity` means "a posted finding at this severity or worse is present";
 * `any` is any posted finding and `none` a clean review.
 */
export function filterRuns(
  runs: readonly ReviewRun[],
  filters: RunFilters,
  /** repository id → full name, so `repo#N` and `owner/repo#N` match. */
  repoNames: Record<string, string> = {},
  /** For stuck runs (displayStatus): a stuck one is not "Queued" or "Running". */
  now = Date.now(),
): ReviewRun[] {
  return runs.filter((run) => {
    if (filters.repositoryId && run.repositoryId !== filters.repositoryId) return false;
    if (filters.status === UNFINISHED) {
      if (!isUnfinished(run)) return false;
    } else if (filters.status === STUCK) {
      if (!displayStatus(run, now).stuck) return false;
    } else if (filters.status && displayStatus(run, now).key !== filters.status) return false;
    if (filters.trigger && runTrigger(run) !== filters.trigger) return false;
    if (filters.author && (run.prAuthor ?? "") !== filters.author) return false;
    if (filters.severity) {
      const counts = runCounts(run);
      if (filters.severity === "none" && counts.posted > 0) return false;
      if (filters.severity === "any" && counts.posted === 0) return false;
      if (filters.severity === "withheld" && counts.withheld + counts.duplicate === 0) return false;
      if (
        filters.severity !== "none" &&
        filters.severity !== "any" &&
        filters.severity !== "withheld" &&
        (!counts.maxSeverity || severityRank(counts.maxSeverity) > severityRank(filters.severity))
      )
        return false;
    }
    if (filters.query.trim() && !runMatches(run, repoNames[run.repositoryId] ?? "", filters.query))
      return false;
    return true;
  });
}

/**
 * The search box's matcher, shared with the cross-workspace hint. Every word
 * must match one of: the PR number (`482`, `#482`), `repo#N` or
 * `owner/repo#N` (the forms the lists show), the repository name, the PR
 * title, its author (`@sam` or `sam`), or a commit SHA prefix (4+ hex).
 */
export function runMatches(
  run: Pick<ReviewRun, "prNumber" | "prTitle" | "prAuthor" | "headSha">,
  fullName: string,
  query: string,
): boolean {
  const repo = fullName.toLowerCase();
  const short = repo.split("/").pop() ?? "";
  const title = (run.prTitle ?? "").toLowerCase();
  const author = (run.prAuthor ?? "").toLowerCase();
  const sha = (run.headSha ?? "").toLowerCase();
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((word) => {
    const ref = /^(?:([\w.-]+\/)?([\w.-]+))?#(\d+)$/.exec(word);
    if (ref) {
      const [, owner, name, number] = ref;
      // A bare #48 is a prefix, like 48; with a repository the number is exact.
      if (!name) return String(run.prNumber).startsWith(number!);
      if (String(run.prNumber) !== number) return false;
      return owner ? repo === `${owner}${name}` : short === name;
    }
    if (/^\d+$/.test(word) && String(run.prNumber).startsWith(word)) return true;
    if (/^[0-9a-f]{4,40}$/.test(word) && sha.startsWith(word)) return true;
    const plain = word.replace(/^@/, "");
    return (
      title.includes(word) || (plain.length > 0 && author.startsWith(plain)) || repo.includes(word)
    );
  });
}

export const pullRequestUrl = (fullName: string, prNumber: number) =>
  `https://github.com/${fullName}/pull/${prNumber}`;
export const blobUrl = (fullName: string, sha: string, path: string, start: number, end: number) =>
  `https://github.com/${fullName}/blob/${sha}/${path.split("/").map(encodeURIComponent).join("/")}#L${start}${end > start ? `-L${end}` : ""}`;

/** Tokens a review uses when a repository has no finished reviews to learn from. */
export const TYPICAL_REVIEW_TOKENS = { input: 40_000, output: 2_500 };

export interface BudgetEstimate {
  /** Tokens a review of this repository uses, and where that number came from. */
  input: number;
  output: number;
  /**
   * `actual`: what this repository's reviews on this model were billed;
   * `history`: their tokens priced at this model; `typical`: no history.
   */
  basis: "actual" | "history" | "typical";
  samples: number;
  /** Estimated cost of one review with this model. */
  perReviewUsd: number;
  /**
   * A budget with room for a review half again as large as usual, and for
   * the largest review of this repository that stopped on its budget.
   */
  recommendedUsd: number;
  /** What the largest budget-stopped review had spent at this model's prices, if any. */
  stoppedNeedUsd: number | null;
  /** What the largest budget-stopped review billed before it stopped. */
  stoppedSpentUsd?: number | null;
  /** Enough history (3+ reviews, or a budget stop) for `recommendedUsd` to mean something. */
  reliable: boolean;
  /** The 90th-percentile cost of recent reviews at this model's prices, if any. */
  p90Usd: number | null;
  /**
   * The reviews the "about" figure is the median of, newest first: each as
   * the run page and the list show its cost (this attempt's, for a retried
   * run), so anyone can check the figure (round 13 copy D9).
   */
  sampleRuns?: {
    id: string;
    prNumber: number;
    at: string;
    costUsd: number;
    attemptOnly: boolean;
  }[];
}

/**
 * Cost of a review with a given model, from this repository's finished
 * reviews (their token counts include the verifier, priced here at the review
 * model's rate, so the estimate leans high) or a typical review. The most one
 * review can cost is not an estimate: see `reviewBound`.
 */
export function budgetEstimate(
  runs: readonly (Pick<ReviewRun, "status" | "result"> &
    Partial<
      Pick<
        ReviewRun,
        "chargedCredits" | "creditsPerDollar" | "attempts" | "id" | "prNumber" | "createdAt"
      >
    > & {
      error?: string;
    })[],
  prices: { inputPerMillion: number; outputPerMillion: number },
  budgetUsd: number,
  /** The model being estimated: reviews that ran on it count at what they were billed. */
  model?: string,
): BudgetEstimate {
  const recent = runs
    .filter(
      (run) =>
        (run.status === "completed" || run.status === "partial") &&
        (run.result?.inputTokens ?? 0) > 0,
    )
    .slice(0, 10);
  const basis = recent.length ? "history" : "typical";
  const input = recent.length
    ? Math.round(
        recent.reduce((sum, run) => sum + (run.result?.inputTokens ?? 0), 0) / recent.length,
      )
    : TYPICAL_REVIEW_TOKENS.input;
  const output = recent.length
    ? Math.round(
        recent.reduce((sum, run) => sum + (run.result?.outputTokens ?? 0), 0) / recent.length,
      )
    : TYPICAL_REVIEW_TOKENS.output;
  // What one finished review cost: its charge, or for a retried run (whose
  // charge covers several attempts) the latest attempt's own reported cost.
  const ownCost = (run: (typeof runs)[number]) =>
    attemptCount({ attempts: run.attempts }) > 0
      ? typeof run.result?.costUsd === "number"
        ? run.result.costUsd
        : 0
      : (runCostUsd({
          chargedCredits: run.chargedCredits ?? 0,
          creditsPerDollar: run.creditsPerDollar ?? 0,
          result: run.result,
        }) ?? 0);
  // Reviews that ran on this very model: what they were billed is the best estimate.
  const billedRuns = model
    ? recent.filter((run) => run.result?.models?.review === model && ownCost(run) > 0)
    : [];
  const billed = billedRuns.map(ownCost);
  // Every recent review's cost on this model: billed when it ran on it,
  // else its tokens at this model's prices. The recommendation covers the
  // costly ones (the 90th percentile), not only the average.
  const costs = recent.map((run) =>
    model && run.result?.models?.review === model && ownCost(run) > 0
      ? ownCost(run)
      : ((run.result?.inputTokens ?? 0) * prices.inputPerMillion +
          (run.result?.outputTokens ?? 0) * prices.outputPerMillion) /
        1_000_000,
  );
  // With enough billed reviews, the costly ones are those reviews' own
  // bills (the list's figures), never a re-pricing of other models' tokens.
  const sorted = [...(billed.length >= 3 ? billed : costs)].sort((a, b) => a - b);
  const p90Usd = sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)]!
    : null;
  // The typical review: the median of what reviews on this model billed, so
  // one long or budget-stopped review doesn't make "about" misleading.
  const median = (values: number[]) => {
    const list = [...values].sort((a, b) => a - b);
    const mid = Math.floor(list.length / 2);
    return list.length % 2 ? list[mid]! : (list[mid - 1]! + list[mid]!) / 2;
  };
  const perReviewUsd = billed.length
    ? median(billed)
    : (input * prices.inputPerMillion + output * prices.outputPerMillion) / 1_000_000;
  // A review that stopped on its budget needed more than it had spent: at
  // this model's prices, with a third again to finish.
  const stopped = runs.filter(
    (run) =>
      (run.status === "failed" || run.status === "partial") &&
      /budget/i.test(run.error ?? "") &&
      (run.result?.inputTokens ?? 0) > 0,
  );
  const needOf = (run: (typeof stopped)[number]) =>
    (((run.result?.inputTokens ?? 0) * prices.inputPerMillion +
      (run.result?.outputTokens ?? 0) * prices.outputPerMillion) /
      1_000_000) *
    1.35;
  const largestStopped = stopped.length
    ? stopped.reduce((a, b) => (needOf(b) > needOf(a) ? b : a))
    : null;
  const stoppedNeedUsd = largestStopped ? needOf(largestStopped) : null;
  /** What that review actually billed before it stopped (null when not recorded). */
  const stoppedSpentUsd = largestStopped
    ? runCostUsd({
        chargedCredits: largestStopped.chargedCredits ?? 0,
        creditsPerDollar: largestStopped.creditsPerDollar ?? 0,
        result: largestStopped.result,
      })
    : null;
  const recommendedUsd = Math.min(
    REVIEW_LIMITS.budgetUsd.max,
    Math.max(
      REVIEW_LIMITS.budgetUsd.min,
      Math.ceil(
        (Math.max(perReviewUsd * 1.5, (p90Usd ?? 0) * 1.25, stoppedNeedUsd ?? 0) / 0.9) * 20,
      ) / 20,
    ),
  );
  // Too little history to recommend anything but a guess.
  const reliable = costs.length >= 3 || stoppedNeedUsd !== null;
  return {
    stoppedNeedUsd,
    stoppedSpentUsd,
    input,
    output,
    basis: billed.length ? "actual" : basis,
    samples: billed.length || recent.length,
    perReviewUsd,
    recommendedUsd,
    reliable,
    p90Usd,
    sampleRuns: billedRuns.map((run) => ({
      id: String(run.id ?? ""),
      prNumber: Number(run.prNumber ?? 0),
      at: String(run.createdAt ?? ""),
      costUsd: ownCost(run),
      attemptOnly: attemptCount({ attempts: run.attempts }) > 0,
    })),
  };
}

/** How a review's calls are paid for, which decides whether its budget is a hard stop. */
export interface CostRoute {
  /**
   * The model has a published price: true when the loaded catalog prices it,
   * false when the catalog lists it without one, undefined when unknown (the
   * catalog is not loaded, or does not list the model). Only true earns the
   * "stops at" claim (`isPriced`).
   */
  priced: boolean | undefined;
  /** The endpoint's billing mode: `byok` spends the owner's provider key, not Ditto credit. */
  billingMode?: string;
}

export interface ReviewBound {
  /** The budget is a hard stop: nothing one review does can cost more. */
  capped: boolean;
  /** The most one review (or one CI repair) can cost, when `capped`. */
  usd: number | null;
  /** For a sentence: "at most $1.00", or why there is no such figure. */
  text: string;
  /** The label: "Ditto stops this review at $1.00", or the caveat. */
  label: string;
}

/**
 * The most one review can cost, from backend main's rules:
 * - every review runs on its own Router key capped at the repository's
 *   budget (codereview runKey), and so does every CI repair;
 * - the Router reserves each call's estimated cost against that cap before
 *   it runs and refuses a call that does not fit (inference reserveSpend), so
 *   the verifier's calls and parallel calls on the key are each held too.
 * With a priced model on Ditto billing the budget is therefore the bound.
 * Two routes have no such bound: a BYOK endpoint (the Router's caps apply
 * only to Ditto credit, so none is checked), and a model without a published
 * price (the Router cannot estimate a call, so it holds a token and a call
 * can take the review past the budget).
 */
/**
 * One rule for every surface: whether a model is priced, from the model
 * catalog. Unknown (undefined) when the catalog is not loaded yet or does not
 * list the model: the Router cannot hold calls for a model it has no price
 * for, so "not listed" must never read as priced.
 */
export function isPriced(catalog: {
  ready: boolean;
  row?: { inputPerMillion: number | null; outputPerMillion: number | null };
}): boolean | undefined {
  if (!catalog.ready || !catalog.row) return undefined;
  return catalog.row.inputPerMillion !== null && catalog.row.outputPerMillion !== null;
}

export function reviewBound(budgetUsd: number, route: CostRoute): ReviewBound {
  // The one money format: a budget under a cent never reads "$0.00".
  const budget = reviewUsd(Number.isFinite(budgetUsd) ? budgetUsd : 0);
  if (route.billingMode === "byok")
    return {
      capped: false,
      usd: null,
      text: `billed to the endpoint's own provider key, which the ${budget} budget does not cap`,
      label: `This endpoint uses your own provider key: the Router's spend caps apply only to Ditto credit, so the ${budget} budget does not stop this review; your provider bills it.`,
    };
  if (route.priced === undefined)
    return {
      capped: false,
      usd: null,
      text: `about its ${budget} budget (Ditto couldn't confirm this model's price, so it can't say whether the Router holds each call against the budget)`,
      label: `Ditto couldn't confirm this model's price, so it can't say yet whether the ${budget} budget is a hard stop.`,
    };
  if (!route.priced)
    return {
      capped: false,
      usd: null,
      text: `about its ${budget} budget, possibly more (this model has no published price, so the Router can't hold each call's cost in advance)`,
      label: `This model has no published price, so the Router can't hold each call's cost against the ${budget} budget before it runs: a call can take a review past it.`,
    };
  return {
    capped: true,
    usd: budgetUsd,
    text: `at most ${budget}`,
    label: `Ditto stops this review at ${budget}`,
  };
}

/** Every estimate figure ("about", "at most") on every surface: one formatter. */
export const formatEstimateUsd = (usd: number) => formatUsd(usd, { precise: true });

/**
 * The estimate every surface shows (settings, Autofix consent, Review a pull
 * request): newest runs first, so the same runs always give the same figure.
 */
export function reviewEstimateFor(
  runs: readonly ReviewRun[],
  prices: { inputPerMillion: number; outputPerMillion: number },
  budgetUsd: number,
  model: string,
): BudgetEstimate {
  return budgetEstimate(
    [...runs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    prices,
    Number.isFinite(budgetUsd) ? budgetUsd : 0,
    model,
  );
}

/**
 * The GitHub App can't act on the repository (its installation lost a
 * permission, or was removed): backend main's poll records why in
 * `lastError`. Reviews can't post until someone reinstalls the app.
 */
export const needsAppPermission = (repo: Pick<ReviewRepository, "lastError"> | undefined) =>
  // main records the poll's error text as is: its own wording, or GitHub's
  // 403 "Resource not accessible by integration".
  /install|permission|grant|reinstall|not accessible by integration/i.test(repo?.lastError ?? "");

/**
 * What a paused repository does, the one statement every screen uses
 * (backend main codereview/webhook.go queueCommand reads only an enabled
 * repository, so both commands are dropped without a reply; the poll skips
 * it too).
 */
export const PAUSED_TEXT =
  "Paused: no automatic reviews, and @ditto review and @ditto fix comments are ignored (Ditto doesn't reply to them). The settings are kept.";

/** PAUSED_TEXT for a repository card, where every paused card repeats it. */
export const PAUSED_SHORT =
  "Paused: no automatic reviews; @ditto review and @ditto fix comments are ignored.";

/**
 * What `@ditto fix` costs, the one statement every card uses (backend main
 * codereview/webhook.go queueFix → the autofix job, which applies the
 * posted suggestions as one commit with no model call):
 * - the fix itself: nothing (no inference);
 * - its commit is a new head. With reviews on every push (trigger "auto")
 *   Ditto reviews it like any push, up to the budget per run; with reviews
 *   only when mentioned it isn't reviewed unless someone asks.
 * `perReview` is the bound for one review ("at most $1.50", or the caveat
 * for an unpriced model).
 */
export function fixCommandCost(trigger: string, perReview: string): string {
  const fix =
    "The fix itself costs nothing: Ditto applies the suggestions already posted, with no model call.";
  return trigger === "mention"
    ? `${fix} Its commit is a new push; with reviews only when mentioned, it isn't reviewed unless someone comments @ditto review (a review costs ${perReview}).`
    : `${fix} Its commit is a new push, and Ditto reviews it like any push: ${perReview}.`;
}

/**
 * How pushes and CI repairs are capped, in one sentence for every surface
 * (CONTRACT.md "Ditto's own PRs": repair-PR creations count against the
 * lineage's push cap).
 */
export function pushCapText(pushes: string | number): string {
  const n = Number(pushes);
  // "Set to 3", never a bare "At most 3" beside a 1-to-5 field (copy D27).
  return `Set to ${n}: at most ${n} ${n === 1 ? "push or CI repair pull request" : "pushes and CI repair pull requests together"} per pull request; CI repair pull requests count against the same limit.`;
}

/**
 * A repair has explicit metadata or a GitHub pull URL. A normal commit URL
 * does not make a pushed fix into a repair proposal.
 */
export function isRepairCommit(commit: {
  pullNumber?: number;
  pullUrl?: string;
  url?: string;
}): boolean {
  if (commit.pullNumber || commit.pullUrl) return true;
  try {
    const url = new URL(commit.url ?? "");
    return (
      url.protocol === "https:" &&
      url.hostname === "github.com" &&
      /^\/[^/]+\/[^/]+\/pull\/[1-9]\d*\/?$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

/** The last pushed commit whose CI failed, excluding proposed repair PRs. */
export function ciFailedCommit(run: Pick<ReviewRun, "autofix">): string | undefined {
  const autofix = autofixState(run as ReviewRun);
  if (!autofix || !["ci_failed", "ci_repair_proposed", "ci_fixing"].includes(autofix.state))
    return undefined;
  return (autofix.commits ?? []).filter((c) => !isRepairCommit(c)).at(-1)?.sha;
}

/** A pushed commit whose CI failed or became unreadable: neither confirms a fix. */
export function ciUnconfirmedCommit(run: Pick<ReviewRun, "autofix">): string | undefined {
  const autofix = autofixState(run);
  return autofix?.state === "ci_unavailable"
    ? (autofix.commits ?? []).filter((c) => !isRepairCommit(c)).at(-1)?.sha
    : ciFailedCommit(run);
}

/** Findings autofix committed a fix for, excluding failed or unreadable CI. */
export function appliedFindingIds(run: Pick<ReviewRun, "autofix">): Set<string> {
  const failed = ciUnconfirmedCommit(run);
  const out = new Set<string>();
  for (const commit of autofixState(run as ReviewRun)?.commits ?? [])
    if (!isRepairCommit(commit) && commit.sha !== failed && Array.isArray(commit.findings))
      for (const id of commit.findings) out.add(String(id));
  return out;
}

export interface WeekFinding {
  run: ReviewRun;
  finding: NormalizedFinding;
  /** Autofix committed this finding's fix. */
  fixed?: boolean;
  /** Earlier reviews of the same pull request that found it too (same marker). */
  earlier?: number;
  /** Where it stands (`findingLife`), the one answer every surface uses. */
  life?: FindingLife;
  /** Where it stands on GitHub apart from a dismissal (a dismissed comment stays there). */
  onGitHub?: boolean;
}

export type FindingState = "open" | "fixed" | "all" | "held" | "dismissed" | "every";

export interface FindingsViewOptions {
  /** Days back from `now`; null means every loaded run. */
  days?: number | null;
  /** Show this severity and worse. */
  minSeverity?: ReviewSeverity;
  /**
   * open: on the pull request (posted, or still there from an earlier
   * review) and not fixed by autofix; fixed: autofix committed its fix.
   */
  state?: FindingState;
  /** Also findings kept off the pull request. */
  includeHeld?: boolean;
  /** Only this repository's reviews ("" or omitted: every repository). */
  repositoryId?: string;
  /** An absolute window (ms), instead of `days` back from `now`: [since, until). */
  since?: number;
  until?: number;
  /** Earlier attempts by run id, for comments an earlier attempt left (earlierCommentMarkers). */
  attempts?: Record<string, readonly ReviewRunAttempt[]>;
}

/**
 * Findings across every loaded run, newest review of each issue first, sorted
 * by severity then confidence: the "most dangerous finding" answer, built
 * from what the overview list already carries.
 */
export function findingsView(
  runs: readonly ReviewRun[],
  now: number,
  options: FindingsViewOptions = {},
): WeekFinding[] {
  const since =
    options.since ?? (options.days == null ? -Infinity : now - options.days * 86_400_000);
  const until = options.until ?? Infinity;
  const floor = severityRank(options.minSeverity ?? "low");
  const state = options.state ?? "all";
  const seen = new Map<string, WeekFinding>();
  const out: WeekFinding[] = [];
  const newest = [...runs]
    .filter((run) => Date.parse(run.createdAt) >= since && Date.parse(run.createdAt) < until)
    .filter((run) => !options.repositoryId || run.repositoryId === options.repositoryId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  for (const run of newest) {
    const applied = appliedFindingIds(run);
    const settings = runSettings(run);
    // An earlier review's comment on this PR stands whatever this one's
    // thresholds say (evaluator D2): counted from every loaded run, and the
    // run's own earlier attempts where their history is loaded.
    const earlierOnPr = earlierCommentMarkers(runs, run, options.attempts);
    for (const finding of normalizeFindings(run.result)) {
      // One row per issue per pull request (its marker): the newest review's
      // standing decides, whatever the filters, with how many earlier
      // reviews found it too.
      const key = `${run.repositoryId}#${run.prNumber}:${finding.marker}`;
      const first = seen.get(key);
      if (first) {
        first.earlier = (first.earlier ?? 0) + 1;
        // #3084: a newer review withheld it as dismissed (no comment of its
        // own), but the dismissed issue's earlier comment is still there.
        if (!first.onGitHub && first.finding.withheldReason === "dismissed")
          first.onGitHub = OPEN_LIVES.has(
            findingLife(
              { ...finding, dismissed: null },
              { settings: runSettings(run), unpublished: runUnpublished(run) },
            ),
          );
        continue;
      }
      const fixed = applied.has(finding.id);
      const unpublished = runUnpublished(run);
      const life = findingLife(finding, { fixed, settings, unpublished, earlierOnPr });
      // On GitHub whatever happened since: a dismissal or an autofix commit
      // leaves the comment (or the summary line) there.
      const base = findingLife(
        { ...finding, dismissed: null },
        { settings, unpublished, earlierOnPr },
      );
      const row: WeekFinding = { run, finding, fixed, life, onGitHub: OPEN_LIVES.has(base) };
      seen.set(key, row);
      if (severityRank(finding.severity) > floor) continue;
      const open = OPEN_LIVES.has(life);
      const keep =
        state === "open"
          ? open
          : state === "fixed"
            ? life === "fixed"
            : state === "every"
              ? true
              : state === "held"
                ? HELD_LIVES.has(life)
                : state === "dismissed"
                  ? life === "dismissed"
                  : open ||
                    life === "fixed" ||
                    (Boolean(options.includeHeld) && HELD_LIVES.has(life));
      if (keep) out.push(row);
    }
  }
  return out.sort(
    (a, b) =>
      severityRank(a.finding.severity) - severityRank(b.finding.severity) ||
      Number(a.finding.status === "withheld") - Number(b.finding.status === "withheld") ||
      (b.finding.confidence ?? -1) - (a.finding.confidence ?? -1) ||
      Date.parse(b.run.createdAt) - Date.parse(a.run.createdAt),
  );
}

/** Where a finding stands, in the words the findings list and CSV use. */
export function findingStanding(row: WeekFinding): string {
  const life = row.life ?? findingLife(row.finding, { fixed: row.fixed });
  const reason = row.finding.markerConflict
    ? "shares a thread with a different issue"
    : (WITHHELD_SHORT[row.finding.withheldReason] ?? "withheld").toLowerCase();
  if (life === "held") return `not on GitHub: ${reason}`;
  if (life === "dismissed" && row.finding.dismissed)
    return `dismissed by ${row.finding.dismissed.by}${row.finding.dismissed.at ? ` on ${row.finding.dismissed.at.slice(0, 10)}` : ""}${row.finding.dismissed.reason ? `: ${row.finding.dismissed.reason.replace(/\s+/g, " ")}` : ""}`;
  if (life === "summary_unknown") return `not inline: ${reason} (may be listed in the PR summary)`;
  if (life === "summary") return `listed in the PR summary: ${reason}`;
  if (life === "not_issue")
    return row.finding.withheldReason === "path_filtered"
      ? "not on GitHub: path filtered"
      : "not on GitHub: rejected by the verifier";
  return LIFE_LABEL[life];
}

/**
 * The findings list as a CSV (one row per issue per pull request, as shown),
 * grouped by repository when `byRepository`: for an engineering handoff.
 */
export function findingsCsv(
  rows: readonly WeekFinding[],
  names: Record<string, string>,
  byRepository = false,
): string {
  const quote = csvCell;
  const name = (id: string) => names[id] ?? "removed repository";
  const ordered = byRepository
    ? [...rows].sort((a, b) => name(a.run.repositoryId).localeCompare(name(b.run.repositoryId)))
    : rows;
  const header = [
    "repository",
    "pull_request",
    "head",
    "severity",
    "confidence",
    "status",
    "title",
    "path",
    "lines",
    "comment_url",
    "reviewed_utc",
    // Who dismissed it, when and why (empty for a finding not dismissed).
    "dismissed_by",
    "dismissed_utc",
    "dismiss_reason",
  ];
  const lines = ordered.map((row) =>
    [
      quote(name(row.run.repositoryId)),
      String(row.run.prNumber),
      row.run.headSha.slice(0, 7),
      row.finding.severity,
      // A number column: empty when there is none.
      row.finding.confidence === null ? "" : String(row.finding.confidence),
      quote(findingStanding(row)),
      // The whole title, never the UI's shortened one.
      quote(
        row.finding.title.endsWith("…")
          ? (row.finding.body
              .split("\n")
              .map((l) => l.trim())
              .find(Boolean) ?? row.finding.title)
          : row.finding.title,
      ),
      quote(row.finding.path),
      row.finding.anchor === "file"
        ? ""
        : row.finding.startLine && row.finding.startLine !== row.finding.line
          ? `${row.finding.startLine}-${row.finding.line}`
          : String(row.finding.line),
      quote(row.finding.commentUrl),
      row.run.createdAt,
      row.finding.dismissed ? quote(row.finding.dismissed.by) : "",
      row.finding.dismissed?.at ?? "",
      row.finding.dismissed ? quote(row.finding.dismissed.reason) : "",
    ].join(","),
  );
  return [header.join(","), ...lines].join("\n") + "\n";
}

/** This week's findings: posted critical and high, or everything with `includeHeld`. */
export function weekFindings(
  runs: readonly ReviewRun[],
  now: number,
  options: { includeHeld?: boolean; days?: number } = {},
): WeekFinding[] {
  return findingsView(runs, now, {
    days: options.days ?? 7,
    minSeverity: options.includeHeld ? "low" : "high",
    includeHeld: options.includeHeld,
  });
}

// ---------------------------------------------------------------------------
// Repository settings

export const REVIEW_LIMITS = {
  budgetUsd: { min: 0.01, max: 100 },
  maxMinutes: { min: 5, max: 45 },
  instructionsBytes: 16_000,
  /** Backend main api/v5/review.go reviewMaxPathInstruction: Go len(), bytes. */
  pathInstructionBytes: 4_000,
  minConfidence: { min: 0, max: 100 },
  maxComments: { min: 1, max: 50 },
  autofixMaxPushes: { min: 1, max: 5 },
  /**
   * Backend main api/v5/review.go reviewMaxBody: room for the largest valid
   * settings with every character JSON-escaped.
   */
  requestBytes:
    6 * (16_000 + 30 * (200 + 4_000 + 64) + 50 * (200 + 8) + 5 * 50 * (200 + 8)) + 64 * 1024,
} as const;

export const DEFAULT_SETTINGS = {
  mode: "suggest",
  trigger: "auto",
  minSeverity: "medium",
  minConfidence: 70,
  maxComments: 15,
  postSummary: true,
  pathFilters: [] as string[],
  pathInstructions: [] as ReviewPathInstruction[],
  // Contract default: CI repair is opt-in.
  autofixCi: false,
  autofixMaxPushes: 2,
  budgetCents: 100,
  maxMinutes: 30,
} as const;

/** The editable form: numeric inputs stay strings so a half-typed value is not coerced. */
export interface SettingsDraft {
  skipRules?: ReviewSkipRules;
  fullName: string;
  endpointId: string;
  enabled: boolean;
  reviewDrafts: boolean;
  instructions: string;
  budget: string;
  maxMinutes: string;
  /** Undefined on an older backend; hidden and omitted on save. */
  scaleReviewWindow?: boolean;
  mode: ReviewMode;
  trigger: ReviewTrigger;
  minSeverity: ReviewSeverity;
  minConfidence: number;
  maxComments: string;
  postSummary: boolean;
  pathFilters: string[];
  pathInstructions: ReviewPathInstruction[];
  autofixCi: boolean;
  autofixMaxPushes: string;
  allowFixCommand: boolean;
  /** Undefined until the backend sends it (then it is `true` by default). */
  resolveFixedThreads?: boolean;
  /** Review verdicts (backend#3118); undefined when the backend has none. */
  reviewVerdicts?: boolean;
  blockingSeverity?: ReviewSeverity;
  /** Fast mode (backend#3351); undefined when the backend has none. */
  fastMode?: boolean;
  /** Token efficiency mode (default true); undefined when the backend has none. */
  efficientMode?: boolean;
  /** Contributor approval; undefined when the backend has none. */
  contributorApproval?: ReviewContributorApproval;
  /**
   * The monthly cap in USD as typed ("" = no cap); undefined when the backend
   * has no such setting (backend main), so it is neither shown nor sent.
   */
  monthlyBudget?: string;
}

export function draftFromRepository(repo: Partial<ReviewRepository> = {}): SettingsDraft {
  const pick = <T>(value: T | undefined | null, fallback: T): T =>
    value === undefined || value === null ? fallback : value;
  return {
    skipRules: repo.skipRules === undefined ? undefined : cleanSkipRules(repo.skipRules),
    fullName: repo.fullName ?? "",
    endpointId: repo.endpointId ?? "",
    enabled: pick(repo.enabled, true),
    reviewDrafts: pick(repo.reviewDrafts, false),
    instructions: repo.instructions ?? "",
    budget: String(pick(repo.budgetCents, DEFAULT_SETTINGS.budgetCents) / 100),
    maxMinutes: String(pick(repo.maxMinutes, DEFAULT_SETTINGS.maxMinutes)),
    scaleReviewWindow: repo.scaleReviewWindow,
    mode: repo.mode === "autofix" ? "autofix" : "suggest",
    trigger: repo.trigger === "mention" ? "mention" : "auto",
    minSeverity: SEVERITIES.includes(repo.minSeverity as ReviewSeverity)
      ? (repo.minSeverity as ReviewSeverity)
      : DEFAULT_SETTINGS.minSeverity,
    minConfidence: pick(repo.minConfidence, DEFAULT_SETTINGS.minConfidence),
    maxComments: String(pick(repo.maxComments, DEFAULT_SETTINGS.maxComments)),
    postSummary: pick(repo.postSummary, DEFAULT_SETTINGS.postSummary),
    pathFilters: [...(repo.pathFilters ?? [])],
    pathInstructions: (repo.pathInstructions ?? []).map((p) => ({ ...p })),
    autofixCi: pick(repo.autofixCi, DEFAULT_SETTINGS.autofixCi),
    autofixMaxPushes: String(pick(repo.autofixMaxPushes, DEFAULT_SETTINGS.autofixMaxPushes)),
    allowFixCommand: pick(repo.allowFixCommand, true),
    resolveFixedThreads:
      typeof repo.resolveFixedThreads === "boolean" ? repo.resolveFixedThreads : undefined,
    reviewVerdicts: typeof repo.reviewVerdicts === "boolean" ? repo.reviewVerdicts : undefined,
    fastMode: typeof repo.fastMode === "boolean" ? repo.fastMode : undefined,
    efficientMode: typeof repo.efficientMode === "boolean" ? repo.efficientMode : undefined,
    // A value this console does not know is hidden and never sent: shown as
    // a known one, a save would overwrite the policy the backend enforces.
    contributorApproval:
      repo.contributorApproval !== undefined &&
      CONTRIBUTOR_APPROVALS.includes(repo.contributorApproval)
        ? repo.contributorApproval
        : undefined,
    blockingSeverity:
      typeof repo.reviewVerdicts === "boolean"
        ? SEVERITIES.includes(repo.blockingSeverity as ReviewSeverity)
          ? (repo.blockingSeverity as ReviewSeverity)
          : "high"
        : undefined,
    monthlyBudget:
      "monthlyBudgetUsd" in repo
        ? repo.monthlyBudgetUsd == null
          ? ""
          : String(repo.monthlyBudgetUsd)
        : undefined,
  };
}

/**
 * The resolve-on-fix setting's value. The switch is shown only when the
 * backend sends the field; absent, nothing is sent (this reads as the
 * column default, on, only for the comparison).
 */
export const resolvesFixedThreads = (draft: Pick<SettingsDraft, "resolveFixedThreads">) =>
  draft.resolveFixedThreads ?? true;

/**
 * The PUT body. `resolveFixedThreads` is sent only when it differs from
 * `initial` (the saved settings): omitted, the backend keeps the saved value,
 * and a backend that does not know it yet is not sent it.
 */
export function inputFromDraft(
  draft: SettingsDraft,
  initial?: SettingsDraft,
): ReviewRepositoryInput {
  const resolveChanged =
    initial !== undefined && resolvesFixedThreads(draft) !== resolvesFixedThreads(initial);
  return {
    ...(draft.skipRules !== undefined ? { skipRules: cleanSkipRules(draft.skipRules) } : {}),
    ...(resolveChanged ? { resolveFixedThreads: resolvesFixedThreads(draft) } : {}),
    ...(draft.reviewVerdicts !== undefined ? { reviewVerdicts: draft.reviewVerdicts } : {}),
    ...(draft.fastMode !== undefined ? { fastMode: draft.fastMode } : {}),
    ...(draft.efficientMode !== undefined ? { efficientMode: draft.efficientMode } : {}),
    ...(draft.contributorApproval !== undefined
      ? { contributorApproval: draft.contributorApproval }
      : {}),
    ...(draft.blockingSeverity !== undefined ? { blockingSeverity: draft.blockingSeverity } : {}),
    ...(draft.monthlyBudget !== undefined
      ? {
          monthlyBudgetUsd: draft.monthlyBudget.trim() === "" ? null : Number(draft.monthlyBudget),
        }
      : {}),
    fullName: draft.fullName,
    endpointId: draft.endpointId,
    enabled: draft.enabled,
    verify: true,
    reviewDrafts: draft.reviewDrafts,
    instructions: draft.instructions,
    budgetCents: Math.round(Number(draft.budget) * 100),
    maxMinutes: Number(draft.maxMinutes),
    ...(draft.scaleReviewWindow !== undefined
      ? { scaleReviewWindow: draft.scaleReviewWindow }
      : {}),
    mode: draft.mode,
    trigger: draft.trigger,
    minSeverity: draft.minSeverity,
    minConfidence: Math.round(draft.minConfidence),
    maxComments: Number(draft.maxComments),
    postSummary: draft.postSummary,
    pathFilters: draft.pathFilters.map((f) => f.trim()),
    pathInstructions: draft.pathInstructions.map((p) => ({
      path: p.path.trim(),
      instructions: p.instructions.trim(),
      ...(p.minSeverity ? { minSeverity: p.minSeverity } : {}),
    })),
    autofixCi: draft.autofixCi,
    autofixMaxPushes: Number(draft.autofixMaxPushes),
    allowFixCommand: draft.allowFixCommand,
  };
}

/** Settings the backend keeps when a PUT omits them (pointer fields in reviewRepositoryInput). */
const OPTIONAL_KEYS = [
  "skipRules",
  "scaleReviewWindow",
  "mode",
  "trigger",
  "minSeverity",
  "minConfidence",
  "maxComments",
  "postSummary",
  "pathFilters",
  "pathInstructions",
  "autofixCi",
  "autofixMaxPushes",
  "allowFixCommand",
  "resolveFixedThreads",
  "reviewVerdicts",
  "blockingSeverity",
  "fastMode",
  "efficientMode",
  "contributorApproval",
] as const;

/** How the settings page names each setting, for "Saved: …" and the save bar. */
export const SETTING_LABEL: Record<keyof SettingsDraft, string> = {
  skipRules: "PR skip rules",
  fullName: "repository",
  endpointId: "review endpoint",
  enabled: "reviews enabled",
  reviewDrafts: "draft pull requests",
  instructions: "repository instructions",
  budget: "budget per run",
  maxMinutes: "time limit",
  scaleReviewWindow: "scale time with PR size",
  mode: "review mode",
  trigger: "trigger",
  minSeverity: "minimum severity",
  minConfidence: "minimum confidence",
  maxComments: "comments per review",
  postSummary: "summary review",
  pathFilters: "path filters",
  pathInstructions: "path instructions",
  autofixCi: "CI repair",
  autofixMaxPushes: "pushes per pull request",
  allowFixCommand: "@ditto fix",
  resolveFixedThreads: "resolve fixed threads",
  reviewVerdicts: "approve or request changes",
  blockingSeverity: "blocking severity",
  fastMode: "fast mode",
  efficientMode: "token efficiency mode",
  contributorApproval: "contributor approval",
  monthlyBudget: "monthly review budget",
};

/** The draft fields a person changed since the form loaded. */
export function changedDraftKeys(
  initial: SettingsDraft,
  draft: SettingsDraft,
): (keyof SettingsDraft)[] {
  return (Object.keys(draft) as (keyof SettingsDraft)[]).filter(
    (key) => JSON.stringify(initial[key]) !== JSON.stringify(draft[key]),
  );
}

/**
 * The PUT body for a save, without clobbering a concurrent edit (there is no
 * revision to check): the fields this person changed, applied to the
 * repository as the backend has it now (`fresh`, read just before saving).
 * Settings the backend keeps when omitted are sent only when changed; the
 * required ones (name, endpoint, instructions, budget, time limit, enabled,
 * drafts) are sent from `fresh` unless changed here.
 */
export function saveBody(
  fresh: SettingsDraft,
  initial: SettingsDraft,
  draft: SettingsDraft,
): ReviewRepositoryInput {
  const changed = new Set(changedDraftKeys(initial, draft));
  const merged = { ...fresh } as Record<string, unknown>;
  for (const key of changed) merged[key] = draft[key];
  const body = inputFromDraft(merged as unknown as SettingsDraft) as unknown as Record<
    string,
    unknown
  >;
  for (const key of OPTIONAL_KEYS) if (!changed.has(key)) delete body[key];
  if (!changed.has("monthlyBudget")) delete body.monthlyBudgetUsd;
  if (changed.has("resolveFixedThreads")) body.resolveFixedThreads = resolvesFixedThreads(draft);
  return body as unknown as ReviewRepositoryInput;
}

/**
 * A field this person changed that someone else also changed, to another
 * value, since this page loaded (another tab or manager): a save must ask,
 * never overwrite it silently.
 */
export interface SettingsConflict {
  key: keyof SettingsDraft;
  label: string;
  /** As this page loaded it. */
  before: string;
  theirs: string;
  mine: string;
  /** A list field: both sides' additions and removals can be combined. */
  combinable: boolean;
}

export type ConflictChoice = "mine" | "theirs" | "both";

/**
 * Lists whose sides can be combined: path filters, where order doesn't
 * matter (excludes always win). Path instructions are ordered (the last
 * matching rule's minimum wins), so a merge could change what they mean:
 * mine or theirs only.
 */
const LIST_KEYS = new Set<keyof SettingsDraft>(["pathFilters"]);

/** One setting's value in words, for the conflict dialog. */
export function draftValueText(key: keyof SettingsDraft, draft: SettingsDraft): string {
  const value = draft[key];
  switch (key) {
    case "skipRules":
      return JSON.stringify(cleanSkipRules(draft.skipRules ?? {}));
    case "budget":
      return `${formatUsd(Number(draft.budget) || 0)} per run`;
    case "monthlyBudget":
      return draft.monthlyBudget?.trim()
        ? `${formatUsd(Number(draft.monthlyBudget))} a month`
        : "no monthly budget";
    case "scaleReviewWindow":
      return draft.scaleReviewWindow ? "scale with PR size" : "fixed time limit";
    case "maxMinutes":
      return `${draft.maxMinutes} minutes`;
    case "minConfidence":
      return `${draft.minConfidence}%`;
    case "minSeverity":
      return `${SEVERITY_LABEL[draft.minSeverity]} and above`;
    case "mode":
      return MODE_LABEL[draft.mode] ?? draft.mode;
    case "trigger":
      return TRIGGER_LABEL[draft.trigger] ?? draft.trigger;
    case "pathFilters":
      return draft.pathFilters.length ? draft.pathFilters.join(", ") : "no path filters";
    case "pathInstructions":
      return draft.pathInstructions.length
        ? draft.pathInstructions.map((p) => p.path.trim() || "(no path)").join(", ")
        : "no path instructions";
    case "instructions":
      return draft.instructions.trim()
        ? `${draft.instructions.trim().slice(0, 80)}${draft.instructions.trim().length > 80 ? "…" : ""}`
        : "no instructions";
    case "contributorApproval":
      return draft.contributorApproval === undefined
        ? ""
        : CONTRIBUTOR_APPROVAL_LABEL[draft.contributorApproval];
    default:
      if (typeof value === "boolean") return value ? "On" : "Off";
      return String(value ?? "");
  }
}

/** Fields both this page and someone else changed, to different values. */
export function settingsConflicts(
  initial: SettingsDraft,
  draft: SettingsDraft,
  fresh: SettingsDraft,
): SettingsConflict[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return changedDraftKeys(initial, draft)
    .filter((key) => !same(fresh[key], initial[key]) && !same(fresh[key], draft[key]))
    .map((key) => ({
      key,
      label: SETTING_LABEL[key] ?? key,
      before: draftValueText(key, initial),
      theirs: draftValueText(key, fresh),
      mine: draftValueText(key, draft),
      combinable: LIST_KEYS.has(key),
    }));
}

/** Theirs, less what this page removed, plus what it added (a three-way list merge). */
function mergeList<T>(before: readonly T[], theirs: readonly T[], mine: readonly T[]): T[] {
  const key = (item: T) => JSON.stringify(item);
  const had = new Set(before.map(key));
  const kept = new Set(mine.map(key));
  const removed = new Set([...had].filter((k) => !kept.has(k)));
  const out = theirs.filter((item) => !removed.has(key(item)));
  const present = new Set(out.map(key));
  for (const item of mine)
    if (!had.has(key(item)) && !present.has(key(item))) {
      out.push(item);
      present.add(key(item));
    }
  return out;
}

/**
 * The draft to save once the conflicts are decided: the stored settings, this
 * page's other changes, and per conflicting field mine, theirs, or (a list)
 * both combined.
 */
export function resolveConflicts(
  initial: SettingsDraft,
  draft: SettingsDraft,
  fresh: SettingsDraft,
  choices: Partial<Record<keyof SettingsDraft, ConflictChoice>>,
): SettingsDraft {
  const out = { ...fresh } as Record<string, unknown>;
  for (const key of changedDraftKeys(initial, draft)) {
    const choice = choices[key] ?? "mine";
    if (choice === "theirs") continue;
    if (choice === "both" && LIST_KEYS.has(key))
      out[key] = mergeList(
        initial[key] as unknown[],
        fresh[key] as unknown[],
        draft[key] as unknown[],
      );
    else out[key] = draft[key];
  }
  return out as unknown as SettingsDraft;
}

/** Stable comparison key: two drafts that would PUT the same body are not "dirty". */
export const draftKey = (draft: SettingsDraft) => JSON.stringify(inputFromDraft(draft));
export const isDraftDirty = (initial: SettingsDraft, current: SettingsDraft) =>
  resolvesFixedThreads(initial) !== resolvesFixedThreads(current) ||
  draftKey(initial) !== draftKey(current);

export const byteLength = (text: string) => new TextEncoder().encode(text).length;

const integerIn = (value: string, min: number, max: number) => {
  if (!/^\s*-?\d+\s*$/.test(value)) return false;
  const n = Number(value);
  return n >= min && n <= max;
};

export type SettingsErrors = Record<string, string>;

/** The engine's globs support `*`, `**` and `?` only; `{a,b}` would silently match nothing. */
export const BRACE_ERROR =
  "Braces like {a,b} are not supported: they would match nothing. Add one rule per path instead.";

/**
 * Why a glob cannot work in the engine's globMatch (`*`, `**`, `?`; every
 * other character matches itself; paths are relative to the root), or null.
 */
export function globProblem(glob: string): string | null {
  if (/[{}]/.test(glob)) return BRACE_ERROR;
  if (/[[\]]/.test(glob))
    return "Character classes like [abc] are not supported: [ and ] match themselves. Add one rule per name instead.";
  if (glob.startsWith("/"))
    return "Paths are relative to the repository root: remove the leading /.";
  if (glob.split("/").includes(".."))
    return "A path cannot leave the repository: remove the .. segment.";
  if (glob.length > 200) return "Keep globs to 200 characters or fewer.";
  if (/\*{3,}/.test(glob)) return "Use ** for any depth; three or more * in a row is not a glob.";
  if (glob.includes("\\")) return "Use / between folders, not \\.";
  if (glob.endsWith("/"))
    return `A trailing / matches nothing: write ${glob}** for everything under the folder.`;
  return null;
}

/** Why a tested path cannot be a file in the repository, or null. */
export function pathProblem(path: string): string | null {
  if (!path) return null;
  if (path.startsWith("/"))
    return "Paths are relative to the repository root: remove the leading /.";
  if (path.split("/").includes(".."))
    return "A .. segment leaves the repository, so no changed file has this path.";
  return null;
}

/** A concrete path a glob matches, to test it against the filters. */
const sampleOf = (glob: string) =>
  glob
    .replace(/\*\*\//g, "")
    .replace(/\*\*/g, "x")
    .replace(/\*/g, "x")
    .replace(/\?/g, "x");

/**
 * Settings that save but do not do what they look like they do: a path rule
 * whose paths the filters exclude (it never applies), and confidence at 0%
 * (everything posts) or 100% (nothing does).
 */
export function draftWarnings(draft: SettingsDraft): SettingsErrors {
  const warnings: SettingsErrors = {};
  draft.pathInstructions.forEach((row, index) => {
    const glob = row.path.trim();
    if (!glob || globProblem(glob)) return;
    const verdict = explainPath(sampleOf(glob), draft.pathFilters);
    if (!verdict.included) {
      warnings[`pathInstructions.${index}.path`] =
        `This rule never applies: ${glob} is not reviewed (${verdict.reason.replace(/^Skipped: /, "")})`;
      return;
    }
    // The last matching rule with a minimum severity wins (the engine's
    // minSeverityFor); every matching rule's instructions still apply.
    if (!row.minSeverity) return;
    const sample = sampleOf(glob);
    const later = draft.pathInstructions.findIndex(
      (other, j) =>
        j > index &&
        other.minSeverity &&
        other.path.trim() &&
        !globProblem(other.path.trim()) &&
        globMatch(other.path.trim(), sample),
    );
    if (later < 0) return;
    const other = draft.pathInstructions[later]!;
    if (other.minSeverity === row.minSeverity) return;
    warnings[`pathInstructions.${index}.path`] =
      `Instruction ${later + 1} (${other.path.trim()}) comes later and also matches ${glob}, so its minimum (${postsFrom(other.minSeverity!)}) wins there, not this rule's (${postsFrom(row.minSeverity)}). Move this rule below it. Its instructions still apply.`;
  });
  draft.pathFilters.forEach((filter, index) => {
    const glob = filter.replace(/^!/, "").trim();
    if (!filter.trim().startsWith("!") || !glob || globProblem(glob)) return;
    // An exclude that matches any file: Ditto would review nothing.
    if (["a.ts", "src/deep/b.go"].every((path) => globMatch(glob, path)))
      warnings[`pathFilters.${index}`] =
        `This excludes every file (${glob}): Ditto would review nothing in this repository.`;
  });
  if (draft.minConfidence === 0)
    warnings.minConfidence =
      "At 0% every finding the verifier accepts is posted, however unsure (even at a few percent). Findings it rejects outright still stay off the PR.";
  if (draft.minConfidence === 100)
    warnings.minConfidence =
      "At 100% almost nothing is posted: only findings the verifier is certain of.";
  return warnings;
}

/** Client-side mirror of the backend's limits; the server stays authoritative. */
export function validateDraft(draft: SettingsDraft): SettingsErrors {
  const errors: SettingsErrors = {};
  const skipProblem = skipRulesProblem(draft.skipRules);
  if (skipProblem) errors.skipRules = skipProblem;
  if (draft.monthlyBudget !== undefined && draft.monthlyBudget.trim() !== "") {
    const cap = Number(draft.monthlyBudget);
    const perReview = Number(draft.budget);
    if (!Number.isFinite(cap) || cap < 1 || cap > 100_000)
      errors.monthlyBudget =
        "Enter a monthly budget between $1 and $100,000, or leave it empty for none.";
    else if (Number.isFinite(perReview) && perReview > 0 && cap < perReview)
      // The preflight skips any review the month's room cannot cover in full.
      errors.monthlyBudget = `The monthly budget must be at least the budget per run ($${perReview.toFixed(2)}): with less, every review would be skipped.`;
  }
  const L = REVIEW_LIMITS;
  if (!draft.fullName.trim()) errors.fullName = "Choose a repository.";
  if (!draft.endpointId) errors.endpointId = "Choose the endpoint that pays for reviews.";
  const budget = Number(draft.budget);
  if (
    !draft.budget.trim() ||
    !Number.isFinite(budget) ||
    budget < L.budgetUsd.min ||
    budget > L.budgetUsd.max
  )
    errors.budget = "Use a budget between $0.01 and $100.";
  else if (Math.abs(budget * 100 - Math.round(budget * 100)) > 1e-6)
    errors.budget = "Use whole cents.";
  if (!integerIn(draft.maxMinutes, L.maxMinutes.min, L.maxMinutes.max))
    errors.maxMinutes = "Use a whole number of minutes from 5 to 45.";
  if (!integerIn(draft.maxComments, L.maxComments.min, L.maxComments.max))
    errors.maxComments = "Use 1 to 50 comments.";
  if (
    !Number.isInteger(draft.minConfidence) ||
    draft.minConfidence < L.minConfidence.min ||
    draft.minConfidence > L.minConfidence.max
  )
    errors.minConfidence = "Use a whole percentage from 0 to 100.";
  if (
    draft.mode === "autofix" &&
    !integerIn(draft.autofixMaxPushes, L.autofixMaxPushes.min, L.autofixMaxPushes.max)
  )
    errors.autofixMaxPushes = "Use 1 to 5 pushes.";
  const instructionBytes = byteLength(draft.instructions);
  if (instructionBytes > L.instructionsBytes)
    errors.instructions = `Instructions are ${instructionBytes.toLocaleString()} bytes; the limit is 16,000.`;
  const seen = new Set<string>();
  draft.pathFilters.forEach((raw, index) => {
    const filter = raw.trim();
    const glob = filter.replace(/^!/, "");
    if (!glob) errors[`pathFilters.${index}`] = "Enter a glob, or remove this row.";
    else if (/\s/.test(glob)) errors[`pathFilters.${index}`] = "Globs cannot contain spaces.";
    else if (globProblem(glob)) errors[`pathFilters.${index}`] = globProblem(glob)!;
    else if (seen.has(filter)) errors[`pathFilters.${index}`] = "This filter is already listed.";
    seen.add(filter);
  });
  draft.pathInstructions.forEach((row, index) => {
    if (!row.path.trim()) errors[`pathInstructions.${index}.path`] = "Enter a path or glob.";
    else if (globProblem(row.path.trim()))
      errors[`pathInstructions.${index}.path`] = globProblem(row.path.trim())!;
    if (!row.instructions.trim() && !row.minSeverity)
      errors[`pathInstructions.${index}.instructions`] = "Say what reviewers should check here.";
    else if (byteLength(row.instructions) > L.pathInstructionBytes)
      errors[`pathInstructions.${index}.instructions`] =
        `These instructions are ${byteLength(row.instructions).toLocaleString()} bytes; the limit is ${L.pathInstructionBytes.toLocaleString()}.`;
  });
  if (!Object.keys(errors).length) {
    const bytes = byteLength(JSON.stringify(inputFromDraft(draft)));
    if (bytes > L.requestBytes)
      errors.form = `These settings are ${bytes.toLocaleString()} bytes; the server accepts up to ${L.requestBytes.toLocaleString()}. Shorten the instructions.`;
  }
  return errors;
}

export type PathRule = { mode: "include" | "exclude"; glob: string };

/** The stored `!glob` strings as explicit rows, so nobody has to type a `!`. */
export const pathRules = (filters: readonly string[]): PathRule[] =>
  filters.map((f) =>
    f.startsWith("!") ? { mode: "exclude", glob: f.slice(1) } : { mode: "include", glob: f },
  );
export const filterFromRule = (rule: PathRule) =>
  `${rule.mode === "exclude" ? "!" : ""}${rule.glob.replace(/^!+/, "")}`;

/**
 * The minimum severity that posts for one path: the repository's, unless a
 * path instruction with a severity override matches (the last match wins).
 */
export function severityForPath(
  path: string,
  instructions: readonly ReviewPathInstruction[],
  repoMin: ReviewSeverity,
): { severity: ReviewSeverity; rule: number | null } {
  let found: { severity: ReviewSeverity; rule: number | null } = { severity: repoMin, rule: null };
  instructions.forEach((row, index) => {
    if (row.minSeverity && row.path.trim() && globMatch(row.path.trim(), path))
      found = { severity: row.minSeverity, rule: index };
  });
  return found;
}

/** "Low and above", "Critical only". */
export const postsFrom = (severity: ReviewSeverity) =>
  severity === "critical" ? "Critical only" : `${SEVERITY_LABEL[severity]} and above`;

/** Why one path is reviewed or skipped: which rule decided, in words. */
export function explainPath(
  path: string,
  filters: readonly string[],
): { included: boolean; reason: string; rule: number | null } {
  const rules = pathRules(filters)
    .map((rule, index) => ({ ...rule, glob: rule.glob.trim(), index }))
    .filter((rule) => rule.glob);
  const exclude = rules.find((r) => r.mode === "exclude" && globMatch(r.glob, path));
  if (exclude)
    return {
      included: false,
      rule: exclude.index,
      reason: `Skipped: rule ${exclude.index + 1} excludes ${exclude.glob}. Excludes always win.`,
    };
  const includes = rules.filter((r) => r.mode === "include");
  if (!includes.length)
    return {
      included: true,
      rule: null,
      reason: rules.length
        ? "Reviewed: no include rule is set, so every file not excluded is reviewed."
        : "Reviewed: there are no filters, so every changed file is reviewed.",
    };
  const include = includes.find((r) => globMatch(r.glob, path));
  if (include)
    return {
      included: true,
      rule: include.index,
      reason: `Reviewed: rule ${include.index + 1} includes ${include.glob}.`,
    };
  return {
    included: false,
    rule: null,
    reason: `Skipped: it matches none of the include rules (${includes.map((r) => r.glob).join(", ")}). With any include rule set, only matching files' findings are posted.`,
  };
}

/**
 * What a path-filter list does to one path, mirroring the engine: with any
 * include globs a file must match one, and any matching `!` glob excludes it.
 */
export function pathIncluded(path: string, filters: readonly string[]): boolean {
  const cleaned = filters.map((f) => f.trim()).filter(Boolean);
  const includes = cleaned.filter((f) => !f.startsWith("!"));
  const excludes = cleaned.filter((f) => f.startsWith("!")).map((f) => f.slice(1));
  if (includes.length && !includes.some((glob) => globMatch(glob, path))) return false;
  return !excludes.some((glob) => globMatch(glob, path));
}

/**
 * The backend's matcher, ported exactly: backend
 * pkg/services/codereview/settings_filter.go `globMatch` (main at 8cdc6209,
 * a copy of the engine's internal/hosted/triage.go). `**` spans
 * directories, `*` and `?` stay within one, a leading `/` is dropped, a
 * trailing `/` means everything under it, and a glob without a `/` (such as
 * `*.sql`) also matches the file name in any directory. Everything else is
 * literal (regexp.QuoteMeta).
 */
export function globMatch(glob: string, path: string): boolean {
  let g = glob.startsWith("/") ? glob.slice(1) : glob;
  if (g.endsWith("/")) g += "**";
  let source = "";
  for (let i = 0; i < g.length; i += 1) {
    const c = g[i]!;
    if (c === "*" && g[i + 1] === "*") {
      i += 1;
      if (g[i + 1] === "/") {
        i += 1;
        source += "(?:.*/)?";
      } else source += ".*";
    } else if (c === "*") source += "[^/]*";
    else if (c === "?") source += "[^/]";
    else source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  let re: RegExp;
  try {
    re = new RegExp(`^${source}$`);
  } catch {
    return false;
  }
  if (re.test(path)) return true;
  // path.Base: the last element, with trailing slashes removed.
  const base = path.replace(/\/+$/, "").split("/").pop() || path;
  return !g.includes("/") && re.test(base);
}

// ---------------------------------------------------------------------------
// Hand-off: copied fixes, patches, PR references

const COMMENT_PREFIX: Record<string, [string, string]> = {
  py: ["# ", ""],
  rb: ["# ", ""],
  sh: ["# ", ""],
  yml: ["# ", ""],
  yaml: ["# ", ""],
  toml: ["# ", ""],
  sql: ["-- ", ""],
  css: ["/* ", " */"],
  html: ["<!-- ", " -->"],
  md: ["<!-- ", " -->"],
};

export const findingRange = (f: Pick<NormalizedFinding, "anchor" | "startLine" | "line">) =>
  f.anchor === "file"
    ? "file"
    : f.startLine !== f.line
      ? `${f.startLine}-${f.line}`
      : String(f.line);

/** The suggestion with a comment naming where it goes, so a pasted fix is not orphaned. */
export function copyableFix(
  f: NormalizedFinding,
  context: { repository?: string; prNumber?: number; headSha?: string } = {},
): string {
  const ext = f.path.split(".").pop()?.toLowerCase() ?? "";
  const [open, close] = COMMENT_PREFIX[ext] ?? ["// ", ""];
  const where =
    f.anchor === "file" ? f.path : `${f.path}:${findingRange(f)} (replaces these lines)`;
  // Where it came from, so a pasted fix can be traced to its PR and revision.
  const source = [
    context.repository && context.prNumber
      ? `${context.repository}#${context.prNumber}`
      : context.repository,
    context.headSha ? `at ${context.headSha.slice(0, 7)}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const origin = source ? `\n${open}From Ditto Review of ${source}${close}` : "";
  return `${open}${where} — ${f.title}${close}${origin}\n${f.suggestion.replace(/\n$/, "")}\n`;
}

/** Findings a patch can carry: line-anchored, with both the original lines and a fix. */
export const patchable = (f: NormalizedFinding) =>
  f.anchor === "line" && Boolean(f.suggestion.trim()) && Boolean(f.existingCode.trim());

/**
 * Whether Ditto offers this finding's fix (the run's .patch, its "N fixes not
 * yet applied", the card's download, autofix's list): on the pull request,
 * patchable, and not dismissed. Where it stands is findingLife's answer, so a
 * dismissal takes the fix off every screen and an undo brings it back
 * (round 15 evaluator H1).
 */
export const fixOffered = (f: NormalizedFinding) =>
  // A collapsed duplicate's fix is the finding it merged into (DITTO-694):
  // offering both would count, and patch, one fix twice.
  patchable(f) && f.status !== "withheld" && !f.collapsed && findingLife(f) !== "dismissed";

const PATCH_CONTEXT = 3;

/** Head-side lines known around a finding: its diff hunk's context and added lines, and its own code. */
function knownHeadLines(f: NormalizedFinding): Map<number, string> {
  const known = new Map<number, string>();
  if (f.diffHunk)
    for (const row of parseDiffHunk(f.diffHunk))
      if ((row.kind === "context" || row.kind === "add") && row.newNo !== undefined)
        known.set(row.newNo, row.text);
  splitLines(f.existingCode).forEach((text, i) => known.set(f.startLine + i, text));
  return known;
}

export interface Patch {
  text: string;
  /** Some hunk had no surrounding lines to anchor it: apply with `git apply --unidiff-zero`. */
  unidiffZero: boolean;
  /** The command to print next to the download. */
  command: string;
}

/**
 * A unified diff plain `git apply` accepts: one file header per path, hunks in
 * line order with up to three lines of context taken from the finding's diff
 * hunk (head side), and each hunk's new-side start shifted by the lines
 * earlier hunks in the same file added or removed. `git apply` refuses a
 * zero-context hunk unless told `--unidiff-zero`; when no context line is
 * known for a hunk, the file says so in its header, and so does `command`.
 */
export function buildPatch(
  findings: readonly NormalizedFinding[],
  meta: { source?: string; filename?: string } = {},
): Patch {
  const byPath = new Map<string, NormalizedFinding[]>();
  for (const f of findings.filter(patchable))
    byPath.set(f.path, [...(byPath.get(f.path) ?? []), f]);
  const out: string[] = [];
  let unidiffZero = false;
  for (const [path, list] of [...byPath.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`);
    let delta = 0;
    let lastOld = 0;
    for (const f of [...list].sort((a, b) => a.startLine - b.startLine)) {
      // Two fixes for overlapping lines cannot both apply; keep the first.
      if (f.startLine <= lastOld) continue;
      const known = knownHeadLines(f);
      const end = f.startLine + splitLines(f.existingCode).length - 1;
      const before: string[] = [];
      for (
        let n = f.startLine - 1;
        n >= 1 && n > lastOld && before.length < PATCH_CONTEXT;
        n -= 1
      ) {
        const text = known.get(n);
        if (text === undefined) break;
        before.unshift(text);
      }
      const after: string[] = [];
      for (let n = end + 1; after.length < PATCH_CONTEXT; n += 1) {
        const text = known.get(n);
        if (text === undefined) break;
        after.push(text);
      }
      // git anchors a hunk with no leading context to the file start and one
      // with no trailing context to the file end.
      if (!after.length || (!before.length && f.startLine > 1)) unidiffZero = true;
      const rows = lineDiff(f.existingCode, f.suggestion, f.startLine);
      const oldLen = before.length + rows.filter((r) => r.kind !== "add").length + after.length;
      const newLen = before.length + rows.filter((r) => r.kind !== "del").length + after.length;
      const oldStart = f.startLine - before.length;
      out.push(`@@ -${oldStart},${oldLen} +${oldStart + delta},${newLen} @@ ${f.title}`);
      for (const text of before) out.push(` ${text}`);
      for (const row of rows)
        out.push(`${row.kind === "add" ? "+" : row.kind === "del" ? "-" : " "}${row.text}`);
      for (const text of after) out.push(` ${text}`);
      delta += newLen - oldLen;
      lastOld = end + after.length;
    }
  }
  const file = meta.filename ?? "ditto-fixes.patch";
  const command = `git apply ${unidiffZero ? "--unidiff-zero " : ""}${file}`;
  if (!out.length) return { text: "", unidiffZero, command };
  const header = [
    `# Ditto Review fixes${meta.source ? ` for ${meta.source}` : ""}`,
    `# Apply from the repository root: ${command}`,
    ...(unidiffZero
      ? [
          "# Some fixes have no surrounding lines to anchor them, so plain `git apply` refuses",
          "# them; --unidiff-zero applies them at their line numbers. Check the result.",
        ]
      : []),
  ];
  return { text: `${[...header, ...out].join("\n")}\n`, unidiffZero, command };
}

/**
 * A pull request typed or pasted into the manual picker: `482`, `#482`,
 * `owner/repo#482` or a github.com pull URL. Returns the repository only when
 * the input names one.
 */
export function parsePullRef(
  input: string,
): { number: number; fullName?: string; repoName?: string } | null {
  const text = input.trim();
  const url =
    /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(text);
  const valid = (digits: string) =>
    digits.length <= 10 && Number(digits) > 0 && Number(digits) <= MAX_PR_NUMBER;
  if (url) return valid(url[2]!) ? { fullName: url[1], number: Number(url[2]) } : null;
  const short = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(text);
  if (short) return valid(short[2]!) ? { fullName: short[1], number: Number(short[2]) } : null;
  // `repo#482`, as the reviews search takes it (round 13 copy): the picker
  // matches it to this workspace's repository of that name.
  const named = /^([\w.-]+)#(\d+)$/.exec(text);
  if (named) return valid(named[2]!) ? { repoName: named[1], number: Number(named[2]) } : null;
  const bare = /^#?(\d+)$/.exec(text);
  if (bare && valid(bare[1]!)) return { number: Number(bare[1]) };
  return null;
}

/** GitHub PR numbers are 32-bit integers; beyond that a number cannot be one. */
export const MAX_PR_NUMBER = 2 ** 31 - 1;

/**
 * The message a member sends an owner or admin to ask for a retry: who it is
 * for (by GitHub handle where known), which PR, the run link, and why it failed.
 */
export function retryRequest(input: {
  managers: { name: string; handle?: string; email?: string }[];
  repository: string;
  prNumber: number;
  prTitle?: string;
  runUrl: string;
  error: string;
  workspace: string;
  /** "raise the budget per run to $2.00", from retryAdvice. */
  suggestion?: string;
  settingsUrl?: string;
}): { subject: string; body: string; text: string } {
  const to = input.managers.length
    ? input.managers.map((m) => (m.handle ? `@${m.handle}` : m.name)).join(" ")
    : "an owner or admin";
  const pr = `${input.repository}#${input.prNumber}`;
  const subject = `Please retry the Ditto Review of ${pr}`;
  const lines = [
    `Hi ${to}, could you retry the Ditto Review of ${pr}${input.prTitle ? ` ("${input.prTitle}")` : ""}? Only owners and admins of ${input.workspace} can.`,
    "",
    `Why it failed: ${input.error || "no reason recorded"}`,
  ];
  if (input.suggestion)
    lines.push(
      `Suggested fix: ${input.suggestion} before retrying${input.settingsUrl ? ` (${input.settingsUrl})` : ""}, or it will likely stop the same way.`,
    );
  lines.push(`Run: ${input.runUrl}`);
  const body = lines.join("\n");
  return { subject, body, text: `${subject}\n\n${body}` };
}

/** A mailto: link with subject and body (addresses are not encoded: `@` must stay readable). */
export const mailtoUrl = (emails: readonly string[], subject: string, body: string) =>
  `mailto:${emails.join(",")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

/**
 * A console link that opens in the workspace that owns the run: `?company=`
 * names it (or `personal`), so a recipient whose last workspace was another
 * one still lands in the right place.
 */
export function runLink(origin: string, runId: string, companyId: string, findingId?: string) {
  return `${origin}/review/runs/${encodeURIComponent(runId)}?company=${encodeURIComponent(companyId || "personal")}${findingId ? `#${findingAnchor(findingId)}` : ""}`;
}

/** The DOM id (and URL fragment) of one finding card. */
export const findingAnchor = (id: string) => `finding-${id.replace(/[^\w-]/g, "")}`;

/**
 * A finding written up for a person: what, where, why, the fix, and every
 * link a teammate needs to check it (run, GitHub comment, pull request).
 */
/**
 * An agent prompt for a member, whose view has no code (backend HideCode):
 * only what the finding says, as returned (its code blocks already hidden),
 * plus where it is. The member's agent has the checkout and reads the lines
 * itself; nothing here quotes the pull request's code.
 */
export function memberAgentPrompt(
  f: NormalizedFinding,
  context: { repository: string; prNumber?: number; headSha?: string },
): string {
  const where =
    f.anchor === "file"
      ? f.path
      : `${f.path}:${f.startLine !== f.line ? `${f.startLine}-${f.line}` : f.line}`;
  const pr =
    context.prNumber !== undefined
      ? ` (pull request #${context.prNumber}${context.headSha ? `, head ${context.headSha.slice(0, 7)}` : ""})`
      : "";
  const lines = [
    `A code review finding in ${context.repository}${pr}. You have the checkout: read the code at the location yourself.`,
    "",
    `${SEVERITY_LABEL[f.severity]} · ${categoryLabel(f.category)}${f.confidence === null ? "" : ` · verifier confidence ${f.confidence}%`}`,
    `Title: ${f.title}`,
    `Location: ${where}`,
    "",
    f.body.trim(),
  ];
  const why = f.verification.reason.trim();
  if (why && why !== f.body.trim()) lines.push("", `Why it was flagged: ${why}`);
  lines.push(
    "",
    "First check that the problem really exists at that location. If it does, fix it with the smallest change and add or update a test; if it doesn't, say so and change nothing.",
  );
  return lines.join("\n");
}

export function teammateBrief(
  f: NormalizedFinding,
  context: {
    repository: string;
    prNumber: number;
    headSha: string;
    findingUrl: string;
    appliedIn?: string;
    explanation?: string;
    /** The workspace the run belongs to; "" for the sender's personal workspace. */
    workspace?: string;
    /** For a share sheet: no Markdown (fences, backticks, emphasis, links). */
    plain?: boolean;
    /** The repository's settings, to say where a withheld finding still is. */
    repo?: Partial<Pick<ReviewRepository, "minConfidence" | "postSummary">>;
  },
): string {
  const prose = (text: string) => (context.plain ? plainText(text) : text);
  const where =
    f.anchor === "file"
      ? f.path
      : `${f.path}:${f.startLine !== f.line ? `${f.startLine}-${f.line}` : f.line}`;
  const status =
    f.status === "posted"
      ? "posted on the pull request"
      : f.status === "duplicate"
        ? f.collapsed
          ? "merged into another finding of this review"
          : "already on the pull request from an earlier review"
        : ((life) =>
            life === "summary"
              ? "listed in the summary review, not as an inline comment"
              : life === "summary_unknown"
                ? "not an inline comment (it may be listed in the summary review)"
                : "kept off the pull request")(findingLife(f, { settings: context.repo }));
  const sure = f.confidence === null ? "" : ` · ${f.confidence}% confident`;
  const out = [
    `${SEVERITY_LABEL[f.severity]} · ${categoryLabel(f.category)}${sure}: ${prose(f.title)}`,
    `${context.repository}#${context.prNumber} at ${context.headSha.slice(0, 7)} · ${where} · ${status}`,
    "",
    prose((context.explanation ?? f.body).trim()),
  ];
  const why = f.verification.reason.trim();
  if (why && why !== (context.explanation ?? f.body).trim())
    out.push("", `Why Ditto flagged it: ${prose(why)}`);
  if (context.appliedIn)
    out.push(
      "",
      `Already fixed: Ditto autofix applied this in ${context.appliedIn.slice(0, 7)}. Don't apply it again.`,
    );
  else if (f.suggestion.trim())
    out.push(
      "",
      `Suggested fix (${where}):`,
      ...(context.plain
        ? f.suggestion
            .replace(/\n$/, "")
            .split("\n")
            .map((line) => `    ${line}`)
        : ["```", f.suggestion.replace(/\n$/, ""), "```"]),
    );
  else if (f.agentPrompt.trim())
    // No suggested code: the engine's instruction is the fix, so the teammate can act.
    out.push("", `What to change: ${prose(f.agentPrompt.trim())}`);
  if (!context.appliedIn && importClaim(f))
    out.push("", "The fix assumes the file already imports what it uses; check the imports first.");
  // GitHub first: every teammate with repository access can open it. The
  // Ditto link opens only for members of the workspace that owns the run.
  out.push("");
  if (f.commentUrl) out.push(`GitHub comment: ${f.commentUrl}`);
  out.push(`Pull request: ${pullRequestUrl(context.repository, context.prNumber)}`);
  out.push(
    context.workspace
      ? `Ditto Review (members of ${context.workspace}): ${context.findingUrl}`
      : `Ditto Review (a personal workspace, so only its owner can open it): ${context.findingUrl}`,
  );
  return out.join("\n");
}

/**
 * Markdown as plain text for a share sheet: code fences become indented
 * lines, and backticks, emphasis and link syntax go (a link keeps its URL).
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code: string) =>
      code
        .replace(/\n$/, "")
        .split("\n")
        .map((line) => `    ${line}`)
        .join("\n"),
    )
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/gm, "$1$2")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "");
}

export const isLive = (status: string) =>
  status === "queued" || status === "running" || status === "publishing";

// ---------------------------------------------------------------------------
// Code views

export interface HunkLine {
  kind: "context" | "add" | "del" | "meta";
  text: string;
  oldNo?: number;
  newNo?: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

/** Parse a unified hunk excerpt; tolerant of a missing header (numbers then start at 1). */
export function parseDiffHunk(hunk: string): HunkLine[] {
  const lines = hunk.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  let oldNo = 1;
  let newNo = 1;
  const out: HunkLine[] = [];
  for (const raw of lines) {
    const header = HUNK_HEADER.exec(raw);
    if (header) {
      oldNo = Number(header[1]);
      newNo = Number(header[2]);
      out.push({ kind: "meta", text: raw });
      continue;
    }
    if (raw.startsWith("\\")) {
      out.push({ kind: "meta", text: raw });
      continue;
    }
    const mark = raw[0];
    const text = raw.slice(1);
    if (mark === "+") out.push({ kind: "add", text, newNo: newNo++ });
    else if (mark === "-") out.push({ kind: "del", text, oldNo: oldNo++ });
    else
      out.push({
        kind: "context",
        text: mark === " " ? text : raw,
        oldNo: oldNo++,
        newNo: newNo++,
      });
  }
  return out;
}

export interface DiffSegment {
  text: string;
  changed: boolean;
}

export interface DiffRow {
  kind: "same" | "del" | "add";
  text: string;
  oldNo?: number;
  newNo?: number;
  /** Word-level emphasis when a removed line pairs with an added one. */
  segments?: DiffSegment[];
}

const splitLines = (text: string) => {
  if (!text) return [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

const TOKEN = /(\s+|[A-Za-z0-9_]+|[^A-Za-z0-9_\s])/g;

function wordSegments(before: string, after: string): [DiffSegment[], DiffSegment[]] {
  const a = before.match(TOKEN) ?? [];
  const b = after.match(TOKEN) ?? [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end += 1;
  const build = (tokens: string[]): DiffSegment[] =>
    [
      { text: tokens.slice(0, start).join(""), changed: false },
      { text: tokens.slice(start, tokens.length - end).join(""), changed: true },
      { text: tokens.slice(tokens.length - end).join(""), changed: false },
    ].filter((s) => s.text);
  return [build(a), build(b)];
}

/**
 * Line diff (LCS) of the code a finding replaces against its suggestion, with
 * both sides numbered from the head-side start line, and word emphasis on
 * lines that were edited rather than replaced wholesale.
 */
export function lineDiff(before: string, after: string, startLine = 1): DiffRow[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const n = a.length;
  const m = b.length;
  const table: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => 0),
  );
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1)
      table[i]![j] =
        a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  let oldNo = startLine;
  let newNo = startLine;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      rows.push({ kind: "same", text: a[i]!, oldNo: oldNo++, newNo: newNo++ });
      i += 1;
      j += 1;
    } else if (j < m && (i >= n || table[i]![j + 1]! >= table[i + 1]![j]!)) {
      rows.push({ kind: "add", text: b[j]!, newNo: newNo++ });
      j += 1;
    } else {
      rows.push({ kind: "del", text: a[i]!, oldNo: oldNo++ });
      i += 1;
    }
  }
  // Pair each run of deletions with the additions that follow it.
  for (let k = 0; k < rows.length; ) {
    if (rows[k]!.kind !== "del" && rows[k]!.kind !== "add") {
      k += 1;
      continue;
    }
    let end = k;
    while (end < rows.length && rows[end]!.kind !== "same") end += 1;
    const dels = rows.slice(k, end).filter((r) => r.kind === "del");
    const adds = rows.slice(k, end).filter((r) => r.kind === "add");
    for (let p = 0; p < Math.min(dels.length, adds.length); p += 1) {
      const [left, right] = wordSegments(dels[p]!.text, adds[p]!.text);
      dels[p]!.segments = left;
      adds[p]!.segments = right;
    }
    // Deletions first, then additions, as a reader expects in a unified view.
    rows.splice(k, end - k, ...dels, ...adds);
    k = end;
  }
  return rows;
}

/** A short language hint for the code views' labels. */
export function languageOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    go: "Go",
    ts: "TypeScript",
    tsx: "TypeScript",
    js: "JavaScript",
    jsx: "JavaScript",
    py: "Python",
    rs: "Rust",
    sql: "SQL",
    css: "CSS",
    md: "Markdown",
    yml: "YAML",
    yaml: "YAML",
    json: "JSON",
  };
  return map[ext] ?? "";
}

// ---------------------------------------------------------------------------
// Spend ranges

/** `all`: every review the overview loaded (the newest REVIEW_LIST_LIMIT). */
export type SpendRangeKind = "7" | "30" | "this-month" | "last-month" | "custom" | "all";
export const SPEND_RANGES: readonly SpendRangeKind[] = [
  "7",
  "30",
  "this-month",
  "last-month",
  "custom",
  "all",
];

export interface SpendRange {
  kind: SpendRangeKind;
  /** yyyy-mm-dd, for "custom". */
  from?: string;
  to?: string;
}

const DAY_MS = 86_400_000;
const shortMonth = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * The window a spend range covers, in UTC (calendar months are UTC months,
 * as billing periods are): since and until are inclusive milliseconds. The
 * spend page is UTC throughout: the range labels, the billed dates and the
 * CSV's `billed_utc` say so, so a review billed at 08:00 on Oct 1 in UTC+10
 * (Sep 30 22:00 UTC) is plainly in September.
 */
export function spendWindow(
  range: SpendRange,
  now: number,
): {
  since: number;
  until: number;
  label: string;
  swapped: boolean;
  file: string;
  /** For a rolling window, its exact dates (shown beside the label). */
  dates?: string;
} {
  const today = new Date(now);
  const monthStart = (year: number, month: number) => Date.UTC(year, month, 1);
  switch (range.kind) {
    case "all":
      return {
        since: -Infinity,
        until: Infinity,
        label: "every loaded review",
        swapped: false,
        file: "all-loaded",
      };
    case "this-month": {
      const since = monthStart(today.getUTCFullYear(), today.getUTCMonth());
      return {
        since,
        until: Infinity,
        label: `this month (${shortMonth(since)}, UTC)`,
        swapped: false,
        file: new Date(since).toISOString().slice(0, 7),
      };
    }
    case "last-month": {
      const since = monthStart(today.getUTCFullYear(), today.getUTCMonth() - 1);
      const until = monthStart(today.getUTCFullYear(), today.getUTCMonth()) - 1;
      return {
        since,
        until,
        label: `last month (${shortMonth(since)}, UTC)`,
        swapped: false,
        file: new Date(since).toISOString().slice(0, 7),
      };
    }
    case "custom": {
      const parse = (iso?: string) => (iso ? Date.parse(`${iso}T00:00:00Z`) : NaN);
      const a = parse(range.from);
      const b = parse(range.to);
      const swapped = Number.isFinite(a) && Number.isFinite(b) && a > b;
      const [lo, hi] = swapped ? [b, a] : [a, b];
      const since = Number.isFinite(lo) ? lo : 0;
      const until = Number.isFinite(hi) ? hi + DAY_MS - 1 : Infinity;
      return {
        since,
        until,
        label: `${shortDate(since)} – ${Number.isFinite(until) ? shortDate(until) : "today"} (UTC days)`,
        swapped,
        file: `${new Date(since).toISOString().slice(0, 10)}-to-${Number.isFinite(until) ? new Date(until).toISOString().slice(0, 10) : "today"}`,
      };
    }
    default: {
      const days = range.kind === "30" ? 30 : 7;
      const since = now - days * DAY_MS;
      const at = (ms: number) => `${shortDate(ms)}, ${new Date(ms).toISOString().slice(11, 16)}`;
      return {
        since,
        until: Infinity,
        label: `last ${days} days`,
        // Dated like the period it is compared with (lead D10).
        dates: `${at(since)} – ${at(now)} UTC`,
        swapped: false,
        file: `${new Date(since).toISOString().slice(0, 10)}-to-${new Date(now).toISOString().slice(0, 10)}`,
      };
    }
  }
}

/**
 * The period before a spend range, for "this month vs last month": the
 * previous calendar month (UTC) for a month, the same number of days just
 * before for a rolling or custom range.
 */
export function previousWindow(
  range: SpendRange,
  now: number,
): { since: number; until: number; label: string } {
  // Nothing comes before every loaded review: an empty window.
  if (range.kind === "all") return { since: 0, until: -1, label: "" };
  const current = spendWindow(range, now);
  if (range.kind === "this-month" || range.kind === "last-month") {
    const prev = spendWindow({ kind: "last-month" }, current.since + DAY_MS);
    return {
      since: prev.since,
      until: prev.until,
      label: prev.label.replace(/^last month/, "the month before"),
    };
  }
  const end = Number.isFinite(current.until) ? current.until : now;
  const length = end - current.since;
  const until = current.since - 1;
  const since = until - length;
  if (range.kind === "custom")
    return { since, until, label: `${shortDate(since)} – ${shortDate(until)} (UTC days)` };
  // A rolling window starts and ends mid-day: with times, so its last day
  // never reads as the current window's first.
  const at = (ms: number) => `${shortDate(ms)}, ${new Date(ms).toISOString().slice(11, 16)}`;
  const days = range.kind === "30" ? 30 : 7;
  return {
    since,
    until,
    label: `the ${days} days before (${at(since)} – ${at(until + 1)} UTC)`,
  };
}

/**
 * A spend window (inclusive `until`) as findingsView's half-open
 * [since, until), so a run at the window's last millisecond is counted by
 * the reviews, the spend and the findings alike.
 */
export function findingsWindow(window: { since: number; until: number }): {
  since: number;
  until: number;
} {
  return {
    since: window.since,
    until: Number.isFinite(window.until) ? window.until + 1 : window.until,
  };
}

/** The backend's overview list is the newest 100 runs (ListReviewRuns LIMIT 100), with no paging. */
export const REVIEW_LIST_LIMIT = 100;

/**
 * Whether totals for a window can miss spend. The list is the newest 100
 * runs by creation, while spend is dated when each attempt was billed, and a
 * retry or CI repair bills a run long after it was created (a retry keeps
 * `created_at`). So once the list is at its limit, any window can miss
 * spend of a run created before the oldest one loaded, and the rule is
 * stated rather than guessed at. `before`: the window also starts before
 * that oldest run, so reviews started in it are missing too.
 */
export function spendTruncation(
  runs: readonly Pick<ReviewRun, "createdAt">[],
  since: number,
): { oldest: number; count: number; before: boolean } | null {
  if (runs.length < REVIEW_LIST_LIMIT) return null;
  const oldest = runs.reduce((min, run) => Math.min(min, Date.parse(run.createdAt)), Infinity);
  if (!Number.isFinite(oldest)) return null;
  return { oldest, count: runs.length, before: oldest > since };
}

/** The spend range from URL search params (`spend`, `spendFrom`, `spendTo`); 7 days by default. */
export function spendRangeFromSearch(search: Record<string, unknown>): SpendRange {
  const text = (key: string) => (typeof search[key] === "string" ? String(search[key]) : "");
  const kind = (SPEND_RANGES as readonly string[]).includes(text("spend"))
    ? (text("spend") as SpendRangeKind)
    : "7";
  const day = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined);
  return kind === "custom"
    ? { kind, from: day(text("spendFrom")), to: day(text("spendTo")) }
    : { kind };
}

/** The URL form: the default (7 days) is left out so links stay short. */
export function spendRangeToSearch(range: SpendRange): Record<string, string> {
  if (range.kind === "7") return {};
  return {
    spend: range.kind,
    ...(range.kind === "custom" && range.from ? { spendFrom: range.from } : {}),
    ...(range.kind === "custom" && range.to ? { spendTo: range.to } : {}),
  };
}

// --- Round 12 (lead): the week at a glance --------------------------------

/** Whether the list carries a Finding feedback / dismissal field (backend #3084), per kind. */
export function reviewDataAvailable(
  runs: readonly (Pick<ReviewRun, "result"> & { summary?: ReviewRun["summary"] })[],
): {
  dismissals: boolean;
  feedback: boolean;
} {
  let dismissals = false;
  let feedback = false;
  for (const run of runs) {
    // #3084's list summary counts dismissals, 0 included: the backend has them.
    if (typeof run.summary?.dismissed === "number") dismissals = true;
    for (const f of (run.result?.findings ?? []) as unknown as Array<Record<string, unknown>>) {
      if ("canDismiss" in f || "dismissed" in f || "dismissedAt" in f || "dismissal" in f)
        dismissals = true;
      if ("feedback" in f || "canFeedback" in f) feedback = true;
    }
  }
  return { dismissals, feedback };
}

export interface WeekFigures {
  reviews: number;
  /** Attempts that failed: runs failed now, and earlier attempts that failed. */
  failures: number;
  costUsd: number;
  /** Findings on GitHub (inline, an earlier comment, in the summary), each once per PR. */
  onGitHub: number;
  /** "What changed" between each review and the PR's previous one: fix committed, or not found at a finished file. */
  fixed: number;
  /** Null when this backend's list carries no dismissals. */
  dismissed: number | null;
  /** Wrong / Not useful / Useful votes; null when the list carries no feedback. */
  feedback: number | null;
}

/**
 * This week against last week, from what the overview list carries: every
 * figure by the same functions the rest of the page uses (findingsView,
 * whatChanged, spendLines, sumUsd). `this`: [now − 7 days, now); `last`:
 * the 7 days before.
 */
export function weekOverWeek(
  runs: readonly ReviewRun[],
  attempts: Record<string, readonly ReviewRunAttempt[]>,
  now: number,
): {
  this: WeekFigures;
  last: WeekFigures;
  since: number;
  lastSince: number;
  /**
   * The list is at its limit (REVIEW_LIST_LIMIT, newest first) and its
   * oldest run is inside that week: runs started before it aren't loaded,
   * so the week is incomplete and no change is claimed against it.
   */
  incomplete: { this: boolean; last: boolean };
} {
  const available = reviewDataAvailable(runs);
  const week = (since: number, until: number): WeekFigures => {
    const inWindow = (iso: string | undefined) => {
      const at = Date.parse(iso ?? "");
      return at >= since && at < until;
    };
    const created = runs.filter((run) => inWindow(run.createdAt));
    // Every failure dated by when its attempt ended, the current one as the
    // archived ones (a run created last week can fail this week).
    const failures =
      runs.filter(
        (run) =>
          run.status === "failed" &&
          inWindow(run.finishedAt ?? run.startedAt ?? run.createdAt ?? undefined),
      ).length +
      runs.reduce(
        (sum, run) =>
          sum +
          (attempts[run.id] ?? []).filter(
            (a) => a.status === "failed" && inWindow(a.finishedAt ?? a.startedAt ?? undefined),
          ).length,
        0,
      );
    const rows = findingsView(runs, now, {
      since,
      until,
      minSeverity: "low",
      state: "every",
      attempts,
    });
    let fixed = 0;
    for (const run of created) {
      const previous = runs
        .filter(
          (other) =>
            other.id !== run.id &&
            other.repositoryId === run.repositoryId &&
            other.prNumber === run.prNumber &&
            Date.parse(other.createdAt) < Date.parse(run.createdAt),
        )
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
      if (!previous) continue;
      const changed = whatChanged(
        normalizeFindings(run.result),
        normalizeFindings(previous.result),
        appliedFindingIds(previous),
        run.result,
        runSettings(run),
      );
      fixed += changed.fixCommitted.length + changed.notFound.length;
    }
    let dismissed = 0;
    let feedback = 0;
    const seen = new Set<string>();
    // Each issue once per PR, its newest review deciding (as findingsView):
    // a later review keeps #3084's dismissal on it (`dismissal`).
    const newestFirst = [...runs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    for (const run of newestFirst)
      for (const f of normalizeFindings(run.result)) {
        const key = `${run.repositoryId}#${run.prNumber}:${f.marker}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (f.dismissed && inWindow(f.dismissed.at)) dismissed += 1;
        feedback += (f.feedback?.entries ?? []).filter((e) => inWindow(e.at)).length;
      }
    return {
      reviews: created.length,
      failures,
      costUsd: sumUsd(spendLines(runs, {}, attempts, since, until - 1)),
      onGitHub: rows.filter((row) => row.onGitHub).length,
      fixed,
      dismissed: available.dismissals ? dismissed : null,
      feedback: available.feedback ? feedback : null,
    };
  };
  const since = now - 7 * DAY_MS;
  const lastSince = since - 7 * DAY_MS;
  const cut = spendTruncation(runs, lastSince);
  return {
    this: week(since, now),
    last: week(lastSince, since),
    since,
    lastSince,
    incomplete: { this: Boolean(cut && cut.oldest > since), last: Boolean(cut?.before) },
  };
}

export interface Disagreement {
  run: ReviewRun;
  finding: NormalizedFinding;
  /** Dismissed by a manager (who, when, why), if so. */
  dismissed: { by: string; at: string; reason: string } | null;
  wrong: number;
  notUseful: number;
  /** Managers see each voter's note. */
  notes: { name: string; verdict: string; note: string; at: string }[];
}

/**
 * Findings people disagreed with: dismissed, or voted Wrong / Not useful,
 * newest first, from the list (each issue once per PR, its newest review).
 */
export function disagreements(
  runs: readonly ReviewRun[],
  options: { repositoryId?: string; since?: number; until?: number } = {},
): Disagreement[] {
  const out: Disagreement[] = [];
  const seen = new Set<string>();
  const newest = [...runs]
    .filter((run) => !options.repositoryId || run.repositoryId === options.repositoryId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  for (const run of newest)
    for (const f of normalizeFindings(run.result)) {
      const key = `${run.repositoryId}#${run.prNumber}:${f.marker}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const wrong = f.feedback?.counts.wrong ?? 0;
      const notUseful = f.feedback?.counts.not_useful ?? 0;
      if (!f.dismissed && !wrong && !notUseful) continue;
      const at =
        f.dismissed?.at ||
        f.feedback?.entries
          .map((e) => e.at)
          .sort()
          .at(-1) ||
        "";
      if (options.since !== undefined && at && Date.parse(at) < options.since) continue;
      if (options.until !== undefined && at && Date.parse(at) > options.until) continue;
      out.push({
        run,
        finding: f,
        dismissed: f.dismissed,
        wrong,
        notUseful,
        notes: (f.feedback?.entries ?? [])
          .filter((e) => e.verdict !== "useful")
          .map((e) => ({
            name: e.name,
            verdict: FEEDBACK_LABEL[e.verdict],
            note: e.note,
            at: e.at,
          })),
      });
    }
  const when = (d: Disagreement) =>
    Date.parse(
      d.dismissed?.at ||
        d.notes
          .map((n) => n.at)
          .sort()
          .at(-1) ||
        "",
    ) || 0;
  return out.sort((a, b) => when(b) - when(a));
}

/**
 * A repository whose findings people push back on: dismissed plus Wrong
 * votes as a share of its findings on GitHub over 7 days. `noisy` from 25%
 * with at least 4 findings on GitHub.
 */
export function repositoryNoise(
  runs: readonly ReviewRun[],
  now: number,
): { onGitHub: number; pushback: number; share: number; noisy: boolean; withFeedback: boolean } {
  const rows = findingsView(runs, now, { days: 7, minSeverity: "low", state: "every" });
  const onGitHub = rows.filter((row) => row.onGitHub);
  const pushback = onGitHub.filter(
    (row) => row.finding.dismissed || (row.finding.feedback?.counts.wrong ?? 0) > 0,
  ).length;
  const share = onGitHub.length ? pushback / onGitHub.length : 0;
  return {
    onGitHub: onGitHub.length,
    pushback,
    share,
    noisy: onGitHub.length >= 4 && share >= 0.25,
    withFeedback: reviewDataAvailable(runs).feedback,
  };
}

/**
 * Text a person or the engine wrote, made inert for Markdown pasted into
 * GitHub or Slack, as the backend writes a dismissal reason into its reply
 * (one inline code span: backticks, bidi controls and line breaks removed,
 * `<!` broken), plus a zero-width space after "@" and before a "#123", so
 * nobody is mentioned and no issue is linked even where code spans aren't.
 */
export function inertCode(text: string): string {
  const flat = text
    .replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, "")
    .replace(/`/g, "'")
    .replace(/\s+/g, " ")
    .replace(/<!/g, "< !")
    .replace(/@/g, "@\u200b")
    .replace(/#(?=\d)/g, "#\u200b")
    .trim();
  return flat ? `\`${flat}\`` : "";
}

/** Engine or repository text in a Markdown line: escaped, and inert (no mention, no issue link). */
export function inertText(text: string): string {
  return text
    .replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, "")
    .replace(/\s+/g, " ")
    .replace(/([\\`*_[\]<>|~])/g, "\\$1")
    .replace(/@/g, "@\u200b")
    .replace(/#(?=\d)/g, "#\u200b")
    .trim();
}

/** The week at a glance as Markdown, for a manager's email or chat. */
export function weeklySummaryMarkdown(input: {
  workspace: string;
  week: ReturnType<typeof weekOverWeek>;
  top: readonly Disagreement[];
  names: Record<string, string>;
}): string {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const { week } = input;
  const until = week.since + 7 * DAY_MS;
  const rows = weekRows(week);
  const lines = [
    `# Ditto Review: ${inertText(input.workspace)}, ${day(week.since)} to ${day(until)} (UTC)`,
    "",
    "| | Last 7 days | The 7 days before | Change |",
    "|---|---|---|---|",
    ...rows.map((r) => `| ${r.label} | ${r.now} | ${r.before} | ${r.delta} |`),
  ];
  if (week.incomplete?.last || week.incomplete?.this)
    lines.push(
      "",
      `_${week.incomplete.this ? "The last 7 days are" : "The 7 days before are"} incomplete: the overview loads the newest ${REVIEW_LIST_LIMIT} reviews, so no change is given._`,
    );
  if (input.top.length) {
    lines.push("", "## Disagreements", "");
    for (const d of input.top.slice(0, 10))
      lines.push(
        `- ${inertText(input.names[d.run.repositoryId] ?? "removed repository")} PR ${d.run.prNumber}: ${inertText(d.finding.title)}: ${
          d.dismissed
            ? `dismissed by ${inertCode(d.dismissed.by)}${d.dismissed.reason ? ` (${inertCode(d.dismissed.reason)})` : ""}`
            : ""
        }${d.dismissed && (d.wrong || d.notUseful) ? "; " : ""}${d.wrong ? `${d.wrong} wrong` : ""}${d.wrong && d.notUseful ? ", " : ""}${d.notUseful ? `${d.notUseful} not useful` : ""}`,
      );
  }
  return lines.join("\n") + "\n";
}

/** The same rows as a CSV (figure, this week, last week, change). */
export function weeklySummaryCsv(week: ReturnType<typeof weekOverWeek>): string {
  return (
    [
      "figure,last_7_days,previous_7_days,change",
      ...weekRows(week).map((r) => [csvCell(r.label), r.nowRaw, r.beforeRaw, r.deltaRaw].join(",")),
    ].join("\n") + "\n"
  );
}

/** The panel's rows, shared by the page, the Markdown and the CSV. Unavailable figures are left out. */
export function weekRows(week: ReturnType<typeof weekOverWeek>) {
  const rows: {
    label: string;
    now: string;
    before: string;
    delta: string;
    nowRaw: string;
    beforeRaw: string;
    deltaRaw: string;
  }[] = [];
  // A week the list cuts short gets no change: its figures are a floor.
  const noDelta = week.incomplete?.this || week.incomplete?.last;
  const cutLabel = "incomplete (list limit)";
  const count = (label: string, now: number | null, before: number | null) => {
    if (now === null || before === null) return;
    const d = now - before;
    rows.push({
      label,
      now: now.toLocaleString("en-US"),
      before: before.toLocaleString("en-US"),
      delta: noDelta
        ? cutLabel
        : d === 0
          ? "no change"
          : `${d > 0 ? "+" : ""}${d.toLocaleString("en-US")}`,
      nowRaw: String(now),
      beforeRaw: String(before),
      deltaRaw: noDelta ? "" : String(d),
    });
  };
  count("Reviews run", week.this.reviews, week.last.reviews);
  count("Failures (attempts that failed)", week.this.failures, week.last.failures);
  count("Findings on GitHub", week.this.onGitHub, week.last.onGitHub);
  count("Fixed (fix committed, or not found again)", week.this.fixed, week.last.fixed);
  count("Dismissed", week.this.dismissed, week.last.dismissed);
  count("Feedback given", week.this.feedback, week.last.feedback);
  const costDelta = usdMicros(usd6(week.this.costUsd)) - usdMicros(usd6(week.last.costUsd));
  rows.push({
    label: "Cost",
    now: reviewUsd(week.this.costUsd),
    before: reviewUsd(week.last.costUsd),
    delta: noDelta ? cutLabel : usdChange(week.this.costUsd, week.last.costUsd),
    nowRaw: usd6(week.this.costUsd),
    beforeRaw: usd6(week.last.costUsd),
    deltaRaw: noDelta ? "" : usd6(costDelta / 1e6),
  });
  return rows;
}

/**
 * Failed reviews since `since` that nothing has replaced: no later review of
 * the same pull request finished. These are worth a look (a closed PR, a
 * budget to raise); one retried successfully is not.
 */
export function unresolvedFailures<
  T extends Pick<ReviewRun, "repositoryId" | "prNumber" | "status" | "createdAt">,
>(runs: readonly T[], since: number): T[] {
  const finished = new Map<string, number>();
  for (const run of runs) {
    if (run.status !== "completed" && run.status !== "partial") continue;
    const key = `${run.repositoryId}#${run.prNumber}`;
    finished.set(key, Math.max(finished.get(key) ?? -Infinity, Date.parse(run.createdAt)));
  }
  return runs.filter((run) => {
    const at = Date.parse(run.createdAt);
    if (run.status !== "failed" || !(at >= since)) return false;
    return !((finished.get(`${run.repositoryId}#${run.prNumber}`) ?? -Infinity) > at);
  });
}

export const SKIP_RULE_FIELDS = [
  ["headBranches", "Head branches", "dependabot/*"],
  ["baseBranches", "Base branches", "release/*"],
  ["titles", "PR titles", "chore(i18n):*"],
  ["authors", "Author logins", "dependabot[bot]"],
  ["labels", "PR labels", "skip-review"],
] as const;

export function cleanSkipRules(rules: ReviewSkipRules): ReviewSkipRules {
  return Object.fromEntries([
    ...SKIP_RULE_FIELDS.map(([key]) => [
      key,
      (rules[key] ?? []).map((v) => v.trim()).filter(Boolean),
    ]),
    ["bots", rules.bots ?? false],
  ]);
}

export function skipRulesProblem(rules: unknown): string | undefined {
  if (rules === undefined) return undefined;
  if (!rules || typeof rules !== "object" || Array.isArray(rules))
    return "PR skip rules must be an object.";
  const fields = rules as Record<string, unknown>;
  const names = new Set<string>([...SKIP_RULE_FIELDS.map(([key]) => key), "bots"]);
  if (Object.keys(fields).some((key) => !names.has(key)))
    return "PR skip rules contain an unknown field.";
  if (fields.bots !== undefined && typeof fields.bots !== "boolean")
    return "Skip bot authors must be on or off.";
  for (const [key, label] of SKIP_RULE_FIELDS) {
    const raw = fields[key] === undefined ? [] : fields[key];
    if (!Array.isArray(raw) || raw.some((value) => typeof value !== "string"))
      return `${label}: patterns must be a list of text.`;
    const patterns = (raw as string[]).map((v) => v.trim()).filter(Boolean);
    if (patterns.length > 50) return `${label}: use at most 50 patterns.`;
    if (patterns.some((v) => new TextEncoder().encode(v).length > 200 || /[\p{Cc}]/u.test(v)))
      return `${label}: keep each pattern within 200 bytes, without control characters.`;
  }
  return undefined;
}
