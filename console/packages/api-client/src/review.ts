import { fetchDitto } from "@heyditto/console-core";
import type { InferenceEndpoint } from "./types";

/**
 * Ditto Review v2 (engine ↔ backend ↔ console contract).
 *
 * Every field the v2 backend adds is optional on the read side: runs written
 * by the v1 engine are still in the table, and a console that required the new
 * fields would render those rows as errors instead of as history.
 */

export type ReviewMode = "suggest" | "autofix";
/** `auto` reviews every push; `mention` waits for an `@ditto` mention. */
export type ReviewTrigger = "auto" | "mention";
export type ReviewSeverity = "low" | "medium" | "high" | "critical";
export type ReviewRunTrigger = "poll" | "mention" | "manual" | "autofix";
export type ReviewRunStatus =
  | "queued"
  | "running"
  /** Claimed by a worker that is posting to GitHub: too late to cancel. */
  | "publishing"
  | "completed"
  | "partial"
  | "failed"
  | "superseded"
  /** Stopped from the console; older backends never send it. */
  | "cancelled"
  /**
   * Coming (backend "Spend controls"): not started because a spend limit was
   * reached; `error` says which. Backend main never sends it.
   */
  | "skipped";

/**
 * Who asked for a run or attempt (backend "Spend controls", coming): a
 * person in the console or the GitHub commenter. Absent on backend main.
 */
export type ReviewRequester =
  | string
  | {
      /** CONTRACT.md "Spend controls": `github` (a commenter) or `ditto` (a console user). */
      kind?: "github" | "ditto" | string;
      /** GitHub login, for `kind: "github"`. */
      login?: string;
      /** Ditto user id, for `kind: "ditto"`. */
      userId?: string;
      /** First and last name, else username; may be empty. */
      name?: string;
      uid?: string;
      email?: string;
      githubLogin?: string;
    };

/**
 * Why a run was skipped (CONTRACT.md "Spend controls"): a spend cap, or
 * `approval_required`, an outside contributor's commit held for a
 * maintainer's approval (contributor approval).
 */
export type ReviewSkipKind = "spend_limit" | "repository_budget" | "approval_required" | "policy";

/**
 * Contributor approval: whose pull requests wait for a maintainer's
 * approval of each commit before Ditto reviews them automatically, like
 * GitHub Actions' "Require approval for fork pull request workflows".
 * `auto` is first-time contributors on a public repository and off on a
 * private one.
 */
export type ReviewContributorApproval =
  | "auto"
  | "off"
  | "first_time_contributors"
  | "all_outside_collaborators";

/**
 * The repository's spend against its limits (backend "Spend controls",
 * coming). Absent on backend main.
 */
export interface ReviewRepositorySpend {
  endpointLimitUsd?: number | null;
  endpointSpentUsd?: number | null;
  periodResetsAt?: string | null;
  limitReached?: boolean;
  monthlyBudgetUsd?: number | null;
  monthSpentUsd?: number | null;
}
export type ReviewFindingCategory =
  | "bug"
  | "security"
  | "performance"
  | "concurrency"
  | "data"
  | "api"
  | "test"
  | "maintainability"
  | "other";
/** `already_on_pr` (#3082): withheld by a threshold, but its comment still stands. */
export type ReviewFindingStatus = "posted" | "withheld" | "duplicate";
export type ReviewFindingWireStatus = ReviewFindingStatus | "already_on_pr";
export type ReviewWithheldReason =
  | ""
  | "below_confidence"
  | "below_severity"
  | "not_on_changed_line"
  | "comment_limit"
  | "path_filtered"
  | "rejected_by_verifier";
export type ReviewVerificationKind = "reproduced" | "verified" | "unverified";
export type ReviewAutofixState =
  | "none"
  | "pushed"
  | "ci_pending"
  | "ci_fixing"
  | "ci_green"
  | "ci_failed"
  /** GitHub's CI result could not be confirmed; retained pushes are not a green result. */
  | "ci_unavailable"
  /** Ditto is opening the repair pull request: too late to cancel. */
  | "ci_proposing"
  /** CI failed and Ditto opened a stacked repair pull request for a person to merge. */
  | "ci_repair_proposed"
  | "blocked";

export interface ReviewPathInstruction {
  path: string;
  instructions: string;
  /** Overrides the repository's minSeverity for matching files; the last matching rule wins. */
  minSeverity?: ReviewSeverity;
}

export interface ReviewSkipRules {
  headBranches?: string[];
  baseBranches?: string[];
  titles?: string[];
  authors?: string[];
  labels?: string[];
  bots?: boolean;
}

export interface ReviewRepositoryInput {
  /** Whole-PR exclusions; absent on older backends. */
  skipRules?: ReviewSkipRules;
  fullName: string;
  endpointId: string;
  enabled: boolean;
  /** Kept for compatibility; the v2 backend ignores it. */
  verify: boolean;
  reviewDrafts: boolean;
  instructions: string;
  budgetCents: number;
  maxMinutes: number;
  /** Scale 30 to 45 minutes with PR size, always capped by maxMinutes. Absent: fixed. */
  scaleReviewWindow?: boolean;
  mode: ReviewMode;
  trigger: ReviewTrigger;
  minSeverity: ReviewSeverity;
  /** 0–100: the verifier confidence a finding needs to be posted inline. */
  minConfidence: number;
  /** 1–50 inline comments per review. */
  maxComments: number;
  postSummary: boolean;
  /** Globs; a leading `!` excludes. */
  pathFilters: string[];
  pathInstructions: ReviewPathInstruction[];
  autofixCi: boolean;
  /** 1–5 pushes per PR head lineage. */
  autofixMaxPushes: number;
  /** Whether `@ditto fix` from someone with write access may push the posted fixes. */
  allowFixCommand: boolean;
  /**
   * Resolve Ditto's own threads once a later review no longer finds them and
   * their code changed (backend default true). Sent only when changed:
   * omitted, the saved value is kept.
   */
  resolveFixedThreads?: boolean;
  /** Review verdicts (backend#3118, api/v5/review.go:252-255): sent only when changed. */
  reviewVerdicts?: boolean;
  /** Fast mode (backend#3351): sent only to a backend that has it; omitted, the saved value stays. */
  fastMode?: boolean;
  /** Token efficiency mode: fewer lenses, lower tool-round cap, and final-only PR updates (backend default true). */
  efficientMode?: boolean;
  /** Contributor approval: sent only to a backend that has it; omitted, the saved value stays. */
  contributorApproval?: ReviewContributorApproval;
  blockingSeverity?: ReviewSeverity;
  /** Sent only when changed, and only to a backend that has it (see ReviewRepository). */
  monthlyBudgetUsd?: number | null;
  /**
   * The `revision` this edit started from (coming): the backend refuses the
   * save with 409 `review_settings_conflict` when the stored one moved on.
   * Sent only when the repository view has a `revision`.
   */
  ifRevision?: number;
}

/**
 * The settings a run started with (coming, feature-detected): on the run and
 * on each attempt. Absent on backend main, where the run page says the
 * settings at the time weren't recorded rather than show today's.
 */
export interface ReviewRunSettings {
  /** The verdict setting the run started with (codereview/service.go:608, 624); older snapshots: off. */
  reviewVerdicts?: boolean;
  blockingSeverity?: ReviewSeverity;
  mode?: ReviewMode;
  minSeverity?: ReviewSeverity;
  minConfidence?: number;
  maxComments?: number;
  budgetCents?: number;
  maxMinutes?: number;
  configuredMaxMinutes?: number;
  scaleReviewWindow?: boolean;
  changedFiles?: number;
  postSummary?: boolean;
  pathFilters?: string[] | null;
  pathInstructions?: ReviewPathInstruction[] | null;
  allowFixCommand?: boolean;
  autofixCi?: boolean;
  autofixMaxPushes?: number;
  verify?: boolean;
  /** Token efficiency mode (fewer lenses, lower round cap, final-only PR updates). */
  efficientMode?: boolean;
  /** Backend main: the endpoint model the engine was sent. */
  model?: string;
  /** Backend main: identify the repository instructions sent, without their text. */
  instructionsSha256?: string;
  instructionsLength?: number;
}

/** A stored repository. Rows written before v2 may lack the new settings. */
export interface ReviewRepository extends Omit<
  ReviewRepositoryInput,
  | "mode"
  | "trigger"
  | "minSeverity"
  | "minConfidence"
  | "maxComments"
  | "postSummary"
  | "pathFilters"
  | "pathInstructions"
  | "autofixCi"
  | "autofixMaxPushes"
  | "allowFixCommand"
> {
  id: string;
  repoId: number;
  companyId: string | null;
  lastError: string;
  lastPolledAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  mode?: ReviewMode;
  trigger?: ReviewTrigger;
  minSeverity?: ReviewSeverity;
  minConfidence?: number;
  maxComments?: number;
  postSummary?: boolean;
  pathFilters?: string[] | null;
  pathInstructions?: ReviewPathInstruction[] | null;
  autofixCi?: boolean;
  autofixMaxPushes?: number;
  /** Absent on backends before the setting: `@ditto fix` is then allowed. */
  allowFixCommand?: boolean;
  /** Absent on backends before resolve-on-fix: the switch is hidden. */
  resolveFixedThreads?: boolean;
  /**
   * Review verdicts (backend#3118, api/v5/review.go:1009-1010): after a
   * publication Ditto approves, requests changes or comments (verdict.go:20).
   * Default false and "high"; absent on backends before them.
   */
  reviewVerdicts?: boolean;
  blockingSeverity?: ReviewSeverity;
  /**
   * Fast mode (backend#3351, DITTO-691): reviews run on GLM-5.3-FlashX,
   * faster and about 2.5x the per-token cost. Default false; absent on
   * backends before it, where the switch is hidden.
   */
  fastMode?: boolean;
  /**
   * Token efficiency mode: fewer lenses, lower tool-round cap, and final-only
   * PR updates (no live progress comment edits). Default true; absent on
   * backends before it, where the switch is hidden.
   */
  efficientMode?: boolean;
  /**
   * Contributor approval (default `auto`); absent on backends before it,
   * where the setting is hidden.
   */
  contributorApproval?: ReviewContributorApproval;
  /**
   * A per-repository monthly cap in USD (backend "Spend controls", coming):
   * the field exists only on backends that support it; null means no cap.
   */
  monthlyBudgetUsd?: number | null;
  /** Spend against the endpoint's and the repository's limits (coming). */
  spend?: ReviewRepositorySpend;
  /** Bumped on every save (CONTRACT.md "Settings revision"): sent back as `ifRevision`. */
  revision?: number;
}

export interface ReviewVerification {
  kind: ReviewVerificationKind;
  reason?: string;
  command?: string;
  evidence?: string;
}

/**
 * One finding as the engine stores it. v1 rows carry only path, line, body and
 * a string `verification`; everything else is optional here and filled in by
 * the console's normaliser.
 */
/** A Ditto user named on a run: who posted or cancelled (`userId` only for managers). */
export interface ReviewActor {
  name?: string;
  userId?: string;
}

/** A verdict on a finding (backend "Finding feedback and dismissal", coming). */
export type ReviewFeedbackVerdict = "wrong" | "not_useful" | "useful";

export interface ReviewFeedbackEntry {
  createdAt?: string;
  updatedAt?: string;
  userId?: string;
  name?: string;
  verdict: ReviewFeedbackVerdict | string;
  note?: string;
}

/** A finding's feedback as the viewer may see it: entries (with notes) for managers only. */
export interface ReviewFindingFeedback {
  mine?: ReviewFeedbackVerdict | string | null;
  counts?: Partial<Record<ReviewFeedbackVerdict, number>>;
  entries?: ReviewFeedbackEntry[];
}

export interface ReviewFinding {
  /** Any viewer may say whether it was right (feature-detected; coming). */
  canFeedback?: boolean;
  /** A manager may dismiss it on the PR (feature-detected; coming). */
  canDismiss?: boolean;
  feedback?: ReviewFindingFeedback;
  /** A manager dismissed this issue on the pull request (by marker). */
  dismissed?: boolean;
  dismissedBy?: ReviewActor;
  dismissedAt?: string;
  dismissReason?: string;
  undismissedAt?: string;
  /**
   * backend#3094: what publication gave this finding before a dismissal
   * withheld it (codereview/result.go:35). After an undo the read path has
   * already restored it (dismiss.go:435 undismissForView), so the console
   * reads status and withheldReason as they come. Main does not send who
   * undid a dismissal, nor earlier dismissals: an undo clears them
   * (dismiss.go:471 OverlayDismissals), leaving only `undismissedAt`.
   */
  beforeDismissal?: { status: string; withheldReason?: string; commentUrl?: string };
  /** A backend-set withheld reason in words, e.g. marker_conflict next to a dismissed thread (result.go). */
  withheldNote?: string;
  /**
   * #3084: the dismissal that kept this finding off the PR. Publication
   * stores it on a later run's finding (withheld, reason `dismissed`), in the
   * list as well as the detail, while `dismissed` is only the detail overlay.
   */
  dismissal?: {
    id?: string;
    runId?: string;
    findingId?: string;
    dismissedBy?: ReviewActor;
    dismissedAt?: string;
    reason?: string;
  };
  /**
   * The viewer (a manager) may post this withheld finding now (backend
   * "Post a withheld finding", #3082: feature-detected; members never get it).
   */
  canPost?: boolean;
  /** Posted from the console: who, and when. */
  postedBy?: ReviewActor;
  postedAt?: string;
  /**
   * Backend main (publish.go): GitHub refused this finding's suggestion
   * anchor, so it was posted as a plain fenced fix (never committed by
   * autofix), or, with `publishMode: "summary_only"`, written into the
   * summary review instead of inline.
   */
  downgraded?: boolean;
  /**
   * A post whose GitHub outcome is not known yet (a timeout after sending):
   * Ditto confirms it asynchronously (backend#3082, 202
   * `review_finding_post_pending`).
   */
  postPending?: boolean;
  /** The backend's marker for this finding, when the view carries it (else computed). */
  marker?: string;
  /**
   * DITTO-694: a `duplicate` the backend collapsed into another finding of
   * the same review pass (not an earlier comment on the PR). A duplicate
   * without it keeps its meaning: an earlier comment already on the PR.
   */
  collapsed?: boolean;
  id?: string;
  path: string;
  line: number;
  startLine?: number;
  severity?: ReviewSeverity;
  category?: ReviewFindingCategory | string;
  confidence?: number;
  title?: string;
  body: string;
  suggestion?: string;
  existingCode?: string;
  diffHunk?: string;
  agentPrompt?: string;
  verification?: ReviewVerification | string;
  status?: ReviewFindingWireStatus;
  withheldReason?: ReviewWithheldReason | string;
  /** `file`: posted as a file-level comment (no changed line can carry it). Missing = `line`. */
  anchor?: "line" | "file";
  /** True when every line in startLine..line is an added head line, so GitHub can apply the suggestion. */
  suggestionAnchored?: boolean;
  issueKey?: string;
  commentUrl?: string;
}

export interface ReviewPRSummary {
  title?: string;
  overview?: string;
  risk?: "low" | "medium" | "high";
  walkthrough?: { path: string; change: string }[];
}

export interface ReviewContextSymbol {
  name: string;
  kind: string;
  path: string;
  line: number;
  references: number;
}

export interface ReviewContextIndex {
  filesIndexed?: number;
  changedSymbols?: number;
  references?: number;
  symbols?: ReviewContextSymbol[];
}

/** What the verdict step did for one publication (codereview/verdict.go:83-101). */
export interface ReviewVerdict {
  event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
  blockingSeverity: ReviewSeverity;
  reason?:
    | "incomplete_review"
    | "blocking_finding_open"
    | "blocking_thread_open"
    | "threads_unknown";
  skipped?: "unchanged" | "in_progress" | "not_current";
  reviewUrl?: string;
  error?: string;
  blockingFindings: number;
  submitted: boolean;
}

export interface ReviewResult {
  complete?: boolean;
  /** The engine's phase timings and per-agent rows (engine v2.0+). */
  timings?: ReviewTimings;
  /** Present only with the repository's reviewVerdicts on (codereview/result.go:215). */
  verdict?: ReviewVerdict;
  /**
   * Resolve-on-fix (backend#3066, codereview/result.go:240-243): the review
   * threads Ditto resolved (the recheck found the issue fixed) and reopened
   * (the issue is back) after this review, and the rechecks behind them
   * (result.go:262; verdict fixed | still_present | uncertain).
   */
  resolvedThreads?: number;
  reopenedThreads?: number;
  rechecks?: {
    id: string;
    marker?: string;
    path: string;
    verdict: "fixed" | "still_present" | "uncertain" | string;
    evidence: string;
    reason?: string;
    confidence: number;
  }[];
  /**
   * Backend main (publish.go): how the findings reached GitHub. `inline`;
   * `downgraded` (some suggestion anchors refused, or a file-level comment
   * refused and written into the summary); `summary_only` (GitHub refused
   * the inline comments, so every line finding was written into the summary
   * review and follow-up comments).
   */
  publishMode?: "inline" | "downgraded" | "summary_only" | string;
  error?: string;
  incrementalFrom?: string;
  engineVersion?: string;
  models?: { review?: string; verify?: string };
  passes?: number;
  summary?: ReviewPRSummary;
  context?: ReviewContextIndex;
  findings?: ReviewFinding[];
  /** Files the engine did not review, and why. */
  skipped?: { path: string; reason: "generated" | "large_pr_tests" | string }[];
  /** Both models' tokens together. */
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  /**
   * Proposed (not in the engine's result yet): tokens and cost per model, so
   * a charge can be checked against each model's price. Absent: one total.
   */
  usage?: {
    review?: ReviewModelUsage;
    verify?: ReviewModelUsage;
  };
  verificationSeconds?: number;
  suppressedFindings?: number;
  suppressedReasons?: Record<string, number>;
  coverage?: {
    coverage?: {
      selected: unknown[];
      completed: unknown[];
      failed: unknown[];
      waived: unknown[];
    };
  };
}

/**
 * The engine's own clock for a finished run (ditto-review
 * internal/hosted/timings.go). Absent before engine v2.0's timings and on
 * backends that dropped them.
 */
export interface ReviewTimings {
  setupSeconds?: number;
  indexSeconds?: number;
  reviewWindowSeconds?: number;
  targetSeconds?: number;
  firstPassSeconds?: number;
  triageSeconds?: number;
  reproduceSeconds?: number;
  /** One row per lens × file group: the review's sub-agents. */
  groups?: {
    lens: number;
    label?: string;
    paths: string[];
    queuedSeconds: number;
    runSeconds: number;
    calls: number;
    callSeconds?: number;
    outcome: string;
  }[];
  risk?: { path: string; tier: string; score: number; lenses: number }[];
}

/** The plan the engine announces before its first agent starts. */
export interface ReviewTracePlan {
  lenses: string[];
  concurrency: number;
  /** The engine sent only the riskiest files (a very large pull request). */
  truncated?: boolean;
  files: {
    path: string;
    additions: number;
    deletions: number;
    tier: string;
    lenses: number;
    /** Head-side changed line ranges, [start, end]. */
    hunks: [number, number][];
  }[];
}

export interface ReviewTraceStats {
  active: number;
  queued: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export type ReviewTraceEventType =
  | "attempt"
  | "phase"
  | "plan"
  | "agent.planned"
  | "agent.start"
  | "agent.tool"
  | "agent.finding"
  | "agent.end"
  | "verify.start"
  | "verify.end"
  | "stats"
  | "truncated";

/**
 * One live event of a review run (GET /api/v5/review/runs/{id}/events):
 * a sub-agent starting on its slice of the diff, a file it reads, a
 * candidate it raises, a verdict. Never code or finding text: paths, line
 * numbers, tool names and severities only, so members who cannot see code
 * see these too.
 */
export interface ReviewTraceEvent {
  /** Backend sequence, monotonic per run across attempts. */
  seq: number;
  type: ReviewTraceEventType | string;
  /** Seconds since the engine started this attempt. */
  t?: number;
  at?: string;
  attempt?: number;
  phase?: "setup" | "index" | "plan" | "review" | "verify" | "summary" | "done" | string;
  agent?: string;
  parent?: string;
  lens?: number;
  label?: string;
  paths?: string[];
  path?: string;
  line?: number;
  endLine?: number;
  tool?: string;
  round?: number;
  severity?: ReviewSeverity | string;
  category?: string;
  status?: string;
  confidence?: number;
  outcome?: string;
  seconds?: number;
  plan?: ReviewTracePlan;
  stats?: ReviewTraceStats;
}

/** The list projection: counts, so the table does not need the full result. */
export interface ReviewRunSummary {
  findings: number;
  /** Posted, collapsed duplicates excluded (DITTO-694). */
  posted: number;
  withheld: number;
  /**
   * DITTO-694: duplicates collapsed into another finding of the same review
   * pass (each such finding has `collapsed: true`). Absent from older rows: 0.
   */
  collapsed?: number;
  /** #3084: dismissed findings (0 included), so a list without any still says the backend reports them. */
  dismissed?: number;
  maxSeverity: ReviewSeverity | "";
  reproduced: number;
}

export interface ReviewAutofixCommit {
  sha: string;
  /** Contract says "findings"; tolerate a count or the finding ids. */
  findings: number | string[];
  reason: string;
  /** A CI repair opened as a stacked pull request (base = the PR's branch), not pushed. */
  pullNumber?: number;
  /** Canonical backend URL of a proposed repair pull request. */
  url?: string;
  /** Older console fixtures used this alias. */
  pullUrl?: string;
}

export interface ReviewAutofix {
  state: ReviewAutofixState;
  commits?: ReviewAutofixCommit[];
  blockedReason?: string;
  /** The check whose failure started a CI repair. */
  failedCheck?: string;
  /** The head Ditto last pushed or watches. */
  headSha?: string;
}

/**
 * One earlier attempt of a run retried in place. The backend keeps them (and
 * `chargedCredits` on the run sums every attempt); older backends send none.
 */
export interface ReviewModelUsage {
  model?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ReviewRunAttempt {
  /** 1-based; the run itself is the attempt after the last one listed. */
  attempt?: number;
  /** Who asked for this attempt (coming; absent on backend main). */
  requestedBy?: ReviewRequester;
  /** Who cancelled this attempt (backend "Cancelled by"). */
  cancelledBy?: ReviewActor;
  /** The settings this attempt started with (coming). */
  settings?: ReviewRunSettings;
  startedAt?: string | null;
  finishedAt?: string | null;
  status: ReviewRunStatus | string;
  trigger?: ReviewRunTrigger | string;
  chargedCredits?: number;
  error?: string;
  reviewUrl?: string;
  summary?: ReviewRunSummary;
  /** Recorded result, including zero-finding attempts; code hidden for members. */
  result?: ReviewResult;
  /**
   * Proposed: what the attempt used even when `result` is omitted (a failed
   * attempt has no findings), so its spend line keeps its model and tokens.
   */
  models?: { review?: string; verify?: string };
  inputTokens?: number;
  outputTokens?: number;
  usage?: ReviewResult["usage"];
}

export interface ReviewRun {
  id: string;
  repositoryId: string;
  prNumber: number;
  headSha: string;
  baseSha?: string;
  status: ReviewRunStatus;
  /** Who cancelled it (backend "Cancelled by", #3082): omitted when nobody did. */
  cancelledBy?: ReviewActor;
  /** The settings the current attempt started with (coming). */
  settings?: ReviewRunSettings;
  /** With `status: "skipped"`: which cap stopped it, or `approval_required`. */
  skipKind?: ReviewSkipKind | string;
  error: string;
  reviewUrl: string;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  chargedCredits?: number;
  creditsPerDollar?: number;
  trigger?: ReviewRunTrigger;
  prTitle?: string;
  prAuthor?: string;
  summary?: ReviewRunSummary;
  autofix?: ReviewAutofix | Record<string, never>;
  /** Still sent by the list for compatibility; the detail endpoint is canonical. */
  result: ReviewResult;
  /**
   * How many earlier attempts were replaced (retries, re-reviews of the head).
   * The detail response carries the attempts themselves at its top level;
   * `chargedCredits` above already includes what they cost.
   */
  attempts?: number | ReviewRunAttempt[];
  /** Someone cancelled the run and its worker has not finished it yet. */
  cancelRequested?: boolean;
  /** Who asked for it (coming; absent on backend main). */
  requestedBy?: ReviewRequester;
  /**
   * The findings' code (existingCode, suggestion, diffHunk, agentPrompt) was
   * removed for a member who cannot manage the organization.
   */
  codeHidden?: boolean;
}

/** A repair PR Ditto could not close after 20 tries (kept 30 days). */
export interface ReviewAbandonedRepair {
  fullName: string;
  /** 0 when the PR's number was never learned (a create whose answer was lost). */
  pullNumber: number;
  branch: string;
  abandonedAt: string;
}

export interface ReviewOverview {
  repositories: ReviewRepository[];
  runs: ReviewRun[];
  beta: boolean;
  /** Older backends send none. */
  abandonedRepairs?: ReviewAbandonedRepair[];
  /**
   * Proposed: repositories removed from Ditto Review whose runs are still
   * listed, so spend history keeps their names. The current backend deletes
   * a repository's runs with it and sends none.
   */
  removedRepositories?: { id: string; fullName: string; removedAt?: string }[];
}

export interface ReviewRunDetail {
  run: ReviewRun;
  result: ReviewResult;
  repository: ReviewRepository;
  /** Earlier attempts of this run, oldest first (five kept). */
  attempts?: ReviewRunAttempt[];
}

export interface ReviewPull {
  number: number;
  title: string;
  author: string;
  draft: boolean;
  headSha: string;
  baseRef: string;
  updatedAt: string;
  url: string;
}

export interface GitHubRepository {
  id: number;
  fullName: string;
  private: boolean;
}

export type ReviewPentestMode = "local_sandbox" | "authorized_staging";
export type ReviewPentestStubLanguage = "go" | "ts" | "python";

export interface ReviewPentestStubSpec {
  id: string;
  displayName: string;
  service: string;
  protocol: string;
  defaultFileStem: string;
  endpoints: string[];
  faultKnobs: string[];
  securityInvariants: string[];
  syntheticFixtureNote: string;
  boilerplateHint: string;
}

export interface ReviewPentestStubCatalog {
  stubs: ReviewPentestStubSpec[];
  supportedLanguages: ReviewPentestStubLanguage[];
  defaultScaffoldDir: string;
}

export interface ReviewPentestStubTemplate {
  stubId: string;
  language: ReviewPentestStubLanguage;
  filename: string;
  content: string;
}

export interface ReviewPentestRepoConfig {
  found: boolean;
  enabled: boolean;
  mode?: ReviewPentestMode | string;
  scaffoldPr: boolean;
  scaffoldDir?: string;
  stubs: string[];
  parseError?: string;
}

export interface ReviewPentestPolicy {
  repositoryId: string;
  fullName: string;
  memoryKgId: string;
  pentestEnabled: boolean;
  pentestMode: ReviewPentestMode;
  pentestVerifiedOrigins: string[];
}

export interface ReviewPentestRun {
  id: string;
  repositoryId: string;
  prNumber: number;
  headSha: string;
  headRef: string;
  triggerKind: string;
  status: string;
  conclusion?: string;
  mode: string;
  findingsCount: number;
  memoryWrittenCount: number;
  sanitizedReport?: {
    conclusion?: string;
    reason?: string;
    plantedBugVerified?: boolean;
    scaffoldPrUrl?: string;
    scaffoldFilesPublished?: number;
    scaffoldDir?: string;
    stubsUsed?: string[];
  };
  autofixPrUrl?: string;
  message?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewPentestOverview {
  policy: ReviewPentestPolicy;
  runs: ReviewPentestRun[];
  stubCatalog?: ReviewPentestStubCatalog;
  repoConfig?: ReviewPentestRepoConfig;
}

const scope = (companyId: string) => (companyId ? `?company=${encodeURIComponent(companyId)}` : "");
/** backend `pkg/services/github.Installation`. */
export type DittoCodeInstallation = {
  installed: boolean;
  installationId?: number | null;
  /** The account or organization the installation is on. */
  accountLogin?: string;
};

/** Install, or change which repositories it can read, on GitHub. */
export const DITTO_CODE_INSTALL_URL = "https://github.com/apps/ditto-code/installations/new";

const github = (uid: string) => `/api/v2/users/${encodeURIComponent(uid)}/github`;
const repository = (id: string) => `/api/v5/review/repositories/${encodeURIComponent(id)}`;

export const reviewAPI = {
  list: (companyId = "") => fetchDitto<ReviewOverview>(`/api/v5/review${scope(companyId)}`),
  /** The run's live agent trace as Server-Sent Events (read with streamDitto). */
  eventsPath: (companyId: string, runId: string, after = 0) =>
    `/api/v5/review/runs/${encodeURIComponent(runId)}/events${scope(companyId)}${after > 0 ? `${companyId ? "&" : "?"}after=${after}` : ""}`,
  run: (companyId: string, runId: string) =>
    fetchDitto<ReviewRunDetail>(
      `/api/v5/review/runs/${encodeURIComponent(runId)}${scope(companyId)}`,
    ),
  pulls: (companyId: string, repositoryId: string) =>
    fetchDitto<{ pulls: ReviewPull[] }>(`${repository(repositoryId)}/pulls${scope(companyId)}`),
  reviewPull: (companyId: string, repositoryId: string, prNumber: number) =>
    fetchDitto<{
      runId: string;
      status?: ReviewRunStatus;
      /** This head was reviewed before: the run is re-run and that review becomes `attempt`. */
      alreadyReviewed?: {
        runId: string;
        finishedAt?: string | null;
        chargedCredits?: number;
        attempt?: number;
      };
    }>(
      `${repository(repositoryId)}/pulls/${encodeURIComponent(String(prNumber))}/review${scope(companyId)}`,
      { method: "POST" },
    ),
  createEndpoint: (companyId = "") =>
    fetchDitto<InferenceEndpoint>(`/api/v5/review/endpoint${scope(companyId)}`, {
      method: "POST",
      body: {},
    }),
  save: (companyId: string, input: ReviewRepositoryInput) =>
    fetchDitto<ReviewRepository>(`/api/v5/review/repositories${scope(companyId)}`, {
      method: "PUT",
      body: input,
    }),
  remove: (companyId: string, id: string) =>
    fetchDitto<void>(`${repository(id)}${scope(companyId)}`, { method: "DELETE" }),
  /** 2xx `{status}`: `cancelled` for a queued run, `running` (cancel requested) for a running one; 409 once finished. */
  cancel: (companyId: string, id: string) =>
    fetchDitto<{
      runId?: string;
      status: ReviewRunStatus;
      cancelRequested?: boolean;
      /** A finished run whose CI watch was still running: the watch stopped. */
      watchCancelled?: boolean;
    }>(`/api/v5/review/runs/${encodeURIComponent(id)}/cancel${scope(companyId)}`, {
      method: "POST",
    }),
  /**
   * Post a withheld finding to the pull request (backend "Post a withheld
   * finding"): used only for findings the run view marks `canPost`.
   */
  postFinding: (companyId: string, runId: string, findingId: string) =>
    fetchDitto<{
      runId: string;
      findingId: string;
      /** 202 `review_finding_post_pending`: sent, not confirmed yet (no commentUrl). */
      code?: string;
      status?: string;
      commentUrl?: string;
      postedBy?: ReviewActor;
      postedAt?: string;
      alreadyPosted?: boolean;
      downgraded?: boolean;
      summaryUpdated?: boolean;
    }>(
      `/api/v5/review/runs/${encodeURIComponent(runId)}/findings/${encodeURIComponent(findingId)}/post${scope(companyId)}`,
      { method: "POST" },
    ),
  /** A verdict on a finding: any viewer; a repeat replaces their earlier one (coming). */
  findingFeedback: (
    companyId: string,
    runId: string,
    findingId: string,
    input: { verdict: ReviewFeedbackVerdict; note?: string },
  ) =>
    fetchDitto<{ runId: string; findingId: string; feedback: ReviewFindingFeedback }>(
      `/api/v5/review/runs/${encodeURIComponent(runId)}/findings/${encodeURIComponent(findingId)}/feedback${scope(companyId)}`,
      { method: "POST", body: input },
    ),
  /** A manager dismisses the issue on the PR, with a reason; GitHub is told (coming). */
  dismissFinding: (companyId: string, runId: string, findingId: string, reason: string) =>
    fetchDitto<{
      runId: string;
      findingId: string;
      /** pending · updated · no_thread · failed */
      githubStatus?: string;
      githubReason?: string;
      replyUrl?: string;
      alreadyDismissed?: boolean;
      githubUpdated?: boolean;
      threadResolved?: boolean;
      dismissal?: { dismissedBy?: ReviewActor; dismissedAt?: string; reason?: string };
    }>(
      `/api/v5/review/runs/${encodeURIComponent(runId)}/findings/${encodeURIComponent(findingId)}/dismiss${scope(companyId)}`,
      { method: "POST", body: { reason } },
    ),
  /** Undo a dismissal (backend main, #3084; response review_finding_feedback.go:696). */
  undismissFinding: (companyId: string, runId: string, findingId: string) =>
    fetchDitto<{
      runId: string;
      findingId: string;
      githubNote?: string;
      wasDismissed?: boolean;
      dismissed?: boolean;
      /** Ditto's dismissal reply, which stays on GitHub (review_finding_feedback.go:699). */
      githubReplyUrl?: string;
    }>(
      `/api/v5/review/runs/${encodeURIComponent(runId)}/findings/${encodeURIComponent(findingId)}/dismiss${scope(companyId)}`,
      { method: "DELETE" },
    ),
  /** 2xx; with spend controls `{status: "skipped"}` when admission refused it at once. */
  retry: (companyId: string, id: string) =>
    /** `reusedResult: true`: the finished review is posted again, no engine call (main). */
    fetchDitto<{ status?: ReviewRunStatus; reusedResult?: boolean } | undefined>(
      `/api/v5/review/runs/${encodeURIComponent(id)}/retry${scope(companyId)}`,
      {
        method: "POST",
      },
    ),
  githubStatus: (uid: string) =>
    fetchDitto<{
      connected: boolean;
      reauthorizationRequired?: boolean;
      /** The GitHub account behind the connection, when the backend sends it. */
      connection?: { githubLogin?: string; avatarUrl?: string; installationId?: number | null };
    }>(`${github(uid)}/status`),
  repositories: (uid: string) => fetchDitto<{ repos: GitHubRepository[] }>(`${github(uid)}/repos`),
  /**
   * Whether the Ditto Code GitHub App is installed on an account or
   * organization the connected GitHub user can reach (backend #2944). Asks
   * GitHub live and records the answer, so status's installationId follows.
   * 404 means no GitHub connection (or an older backend without the route).
   */
  installation: (uid: string) => fetchDitto<DittoCodeInstallation>(`${github(uid)}/installation`),
  authorize: (uid: string, redirect: string) =>
    fetchDitto<{ url: string; state: string }>(
      `${github(uid)}/auth-url?redirect_uri=${encodeURIComponent(redirect)}`,
    ),
  callback: (uid: string, code: string, state: string, redirectUri: string) =>
    fetchDitto(`${github(uid)}/callback`, { method: "POST", body: { code, state, redirectUri } }),
  pentest: (companyId: string, repositoryId: string) =>
    fetchDitto<ReviewPentestOverview>(`${repository(repositoryId)}/pentest${scope(companyId)}`),
  updatePentest: (
    companyId: string,
    repositoryId: string,
    input: Partial<{
      memoryKgId: string;
      pentestEnabled: boolean;
      pentestMode: ReviewPentestMode;
      pentestVerifiedOrigins: string[];
    }>,
  ) =>
    fetchDitto<{ policy: ReviewPentestPolicy }>(
      `${repository(repositoryId)}/pentest${scope(companyId)}`,
      { method: "PATCH", body: input },
    ),
  triggerPentest: (
    companyId: string,
    repositoryId: string,
    input: { prNumber?: number; kind?: "manual" | "fix" } = {},
  ) =>
    fetchDitto<{ run: ReviewPentestRun }>(
      `${repository(repositoryId)}/pentest/runs${scope(companyId)}`,
      { method: "POST", body: input },
    ),
  pentestStubTemplate: (companyId: string, stubId: string, lang: ReviewPentestStubLanguage) => {
    const params = new URLSearchParams();
    if (companyId) params.set("company", companyId);
    params.set("stub", stubId);
    params.set("lang", lang);
    return fetchDitto<
      ReviewPentestStubCatalog & {
        template?: ReviewPentestStubTemplate;
      }
    >(`/api/v5/review/pentest/stubs?${params.toString()}`);
  },
};
