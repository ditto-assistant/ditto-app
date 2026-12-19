import {
  REVIEW_LIMITS,
  skipRulesProblem,
  markerOf,
} from "../../packages/features/src/review/model";
import type {
  ReviewTraceEvent,
  ReviewAutofix,
  ReviewFinding,
  ReviewRunAttempt,
  ReviewPathInstruction,
  ReviewRepository,
  ReviewRepositoryInput,
  ReviewRun,
  ReviewPull,
} from "../../packages/api-client/src";
import type { Endpoint, Json, MockState } from "./fixtures";
import { fakeSha, reviewGitHubRepos, runSnapshot, summarize } from "./review";
import { overlayDismissals, simulatedReview, undismissForView } from "./reviewSim";
import { simulatedTrace, sseFrame } from "./reviewTrace";

/**
 * The Ditto Review v2 surface as the backend serves it (workspace
 * CONTRACT.md). Limits mirror the backend's SaveReviewRepository checks plus
 * the contract's ranges for the v2 columns, so the console's client-side
 * validation is exercised against the same answers.
 */

function json(body: unknown, status = 200) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
const problem = (status: number, detail: string) => json({ detail }, status);

const SEVERITIES = new Set(["low", "medium", "high", "critical"]);
const REQUEST_LIMIT = 32_768;

type Context = {
  companies: Json[];
  canManage: (companyId: string) => boolean;
  endpoints: Endpoint[];
  endpointView: (endpoint: Endpoint) => unknown;
  user: { userID: string };
  uuid: () => string;
  nowISO: () => string;
  forward: (request: Request) => Promise<Response>;
};

type Input = Partial<ReviewRepositoryInput> & Record<string, unknown>;

export { runSnapshot } from "./review";

/** Apply the contract defaults for omitted v2 fields, then check every limit. */
function normalizeInput(
  input: Input,
  /** The saved row: an omitted v2 field keeps its value (the backend's reviewSettingsBase). */
  existing?: ReviewRepository,
  skipRulesSupported = true,
): { value?: ReviewRepositoryInput; error?: string } {
  const int = (v: unknown) => typeof v === "number" && Number.isInteger(v);
  const base = existing ?? ({} as Partial<ReviewRepository>);
  const value: ReviewRepositoryInput = {
    skipRules: input.skipRules ?? base.skipRules ?? {},
    fullName: String(input.fullName ?? ""),
    endpointId: String(input.endpointId ?? ""),
    enabled: Boolean(input.enabled),
    verify: Boolean(input.verify),
    reviewDrafts: Boolean(input.reviewDrafts),
    instructions: String(input.instructions ?? ""),
    budgetCents: Number(input.budgetCents ?? base.budgetCents),
    maxMinutes: Number(input.maxMinutes ?? base.maxMinutes),
    scaleReviewWindow: input.scaleReviewWindow ?? base.scaleReviewWindow ?? false,
    mode: (input.mode ?? base.mode ?? "suggest") as ReviewRepositoryInput["mode"],
    trigger: (input.trigger ?? base.trigger ?? "auto") as ReviewRepositoryInput["trigger"],
    minSeverity: (input.minSeverity ??
      base.minSeverity ??
      "medium") as ReviewRepositoryInput["minSeverity"],
    minConfidence: input.minConfidence ?? base.minConfidence ?? 70,
    maxComments: input.maxComments ?? base.maxComments ?? 15,
    postSummary: input.postSummary ?? base.postSummary ?? true,
    pathFilters: input.pathFilters ?? base.pathFilters ?? [],
    pathInstructions: input.pathInstructions ?? base.pathInstructions ?? [],
    autofixCi: input.autofixCi ?? base.autofixCi ?? false,
    autofixMaxPushes: input.autofixMaxPushes ?? base.autofixMaxPushes ?? 2,
    // Off for a new repository (backend main #3080: the column defaults to false).
    allowFixCommand: input.allowFixCommand ?? base.allowFixCommand ?? false,
  };
  if (
    new TextEncoder().encode(value.instructions).length > 16_000 ||
    !int(value.budgetCents) ||
    value.budgetCents < 1 ||
    value.budgetCents > 10_000 ||
    !int(value.maxMinutes) ||
    value.maxMinutes < 5 ||
    value.maxMinutes > 45
  )
    return {
      error:
        "Use a $0.01–$100 inference budget, 5–45 minute timeout, and instructions under 16,000 bytes.",
    };
  const skipProblem = skipRulesSupported ? skipRulesProblem(value.skipRules) : undefined;
  if (skipProblem) return { error: skipProblem };
  if (typeof value.scaleReviewWindow !== "boolean") return { error: "invalid scaleReviewWindow" };
  if (value.mode !== "suggest" && value.mode !== "autofix") return { error: "invalid mode" };
  if (value.trigger !== "auto" && value.trigger !== "mention") return { error: "invalid trigger" };
  if (!SEVERITIES.has(value.minSeverity)) return { error: "invalid minimum severity" };
  if (!int(value.minConfidence) || value.minConfidence < 0 || value.minConfidence > 100)
    return { error: "minConfidence must be 0–100" };
  if (!int(value.maxComments) || value.maxComments < 1 || value.maxComments > 50)
    return { error: "maxComments must be 1–50" };
  if (!int(value.autofixMaxPushes) || value.autofixMaxPushes < 1 || value.autofixMaxPushes > 5)
    return { error: "autofixMaxPushes must be 1–5" };
  if (
    !Array.isArray(value.pathFilters) ||
    value.pathFilters.some((f) => typeof f !== "string" || !f.replace(/^!/, "").trim())
  )
    return { error: "path filters must be non-empty globs" };
  if (
    !Array.isArray(value.pathInstructions) ||
    value.pathInstructions.some(
      (p: ReviewPathInstruction) =>
        !p ||
        typeof p.path !== "string" ||
        !p.path.trim() ||
        typeof p.instructions !== "string" ||
        (p.minSeverity !== undefined && !SEVERITIES.has(p.minSeverity)),
    )
  )
    return { error: "path instructions need a path and instructions" };
  // main api/v5/review.go: a glob of at most 200 characters and instructions
  // of at most 4,000 bytes (Go len), at most 30 rules.
  if (
    value.pathInstructions.length > 30 ||
    value.pathInstructions.some(
      (p: ReviewPathInstruction) =>
        p.path.length > 200 || new TextEncoder().encode(p.instructions).length > 4000,
    )
  )
    return {
      error:
        "Each path instruction needs a glob of at most 200 characters and instructions of at most 4,000 or a minimum severity.",
    };
  return { value };
}

/** Seconds a manual or retried run spends queued, then running, in the simulator. */
export const SIM_QUEUED_SECONDS = 6;
// Long enough to cancel mid-review (a cancel 8 s in lands before publishing).
export const SIM_RUNNING_SECONDS = 24;
/** The last seconds of the running phase are spent posting to GitHub. */
export const SIM_PUBLISHING_SECONDS = 2;

/** Seconds a cancel request on a running run takes to land in the simulator. */
export const SIM_CANCEL_SECONDS = 3;

const CAPACITY_REQUEUE = /capacity is temporarily full/i;
const polled = new WeakSet<MockState>();

/**
 * Backend main's poll (codereview Poll/discover, ListDueReviewRepositories):
 * every enabled, every-push repository's open pull requests get a run at their
 * head (trigger poll; drafts only with reviewDrafts; mention-only repositories
 * are never swept); and every queued run is queued again, so one re-queued
 * because review capacity was full runs on the next poll.
 *
 * The first poll of a world backfills: an open PR head the fixtures left
 * without a run gets the run the poll made minutes after that push, finished.
 * Later heads (an autofix push, say) get a queued run now.
 */
/**
 * Whether contributor approval holds the poll's run of this pull, as
 * backend codereview/approval.go decides: auto is first-time contributors
 * on a public repository and off on a private one. Mock pulls may carry
 * GitHub's `authorAssociation` (the review API does not send it); one
 * without it is a member's.
 */
export function holdsForApproval(repo: ReviewRepository, pull: ReviewPull): boolean {
  const setting = repo.contributorApproval ?? "auto";
  const isPrivate = reviewGitHubRepos.find((r) => r.fullName === repo.fullName)?.private ?? false;
  const policy = setting === "auto" ? (isPrivate ? "off" : "first_time_contributors") : setting;
  if (policy === "off") return false;
  const association =
    (pull as ReviewPull & { authorAssociation?: string }).authorAssociation ?? "MEMBER";
  if (["OWNER", "MEMBER", "COLLABORATOR"].includes(association)) return false;
  return !(association === "CONTRIBUTOR" && policy === "first_time_contributors");
}

/** GitHub-only metadata is available to the backend, outside the public pull DTO. */
function skippedByPolicy(repo: ReviewRepository, pull: ReviewPull): boolean {
  const rules = repo.skipRules;
  if (!rules) return false;
  const metadata = pull as ReviewPull & {
    headRef?: string;
    authorType?: string;
    labels?: string[];
  };
  if (rules.bots && metadata.authorType === "Bot") return true;
  const match = (pattern: string, value: string, fold: boolean) => {
    const source = Array.from(pattern, (c) =>
      c === "*" ? ".*" : c === "?" ? "." : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    ).join("");
    return new RegExp(`^${source}$`, fold ? "isu" : "su").test(value);
  };
  return (
    [
      [rules.headBranches, [metadata.headRef ?? ""], false],
      [rules.baseBranches, [pull.baseRef], false],
      [rules.titles, [pull.title], false],
      [rules.authors, [pull.author], true],
      [rules.labels, metadata.labels ?? [], true],
    ] as [string[] | undefined, string[], boolean][]
  ).some(([patterns, values, fold]) =>
    patterns?.some((pattern) => values.some((value) => match(pattern, value, fold))),
  );
}

export function pollOpenPulls(state: MockState, now: number) {
  const backfill = !polled.has(state);
  polled.add(state);
  // Backend main's Poll enqueues every queued run (ListQueuedReviewRuns),
  // so none waits past the next poll unless the workers are down, and then a
  // retry would wait too.
  for (const run of state.reviewRuns)
    if (run.status === "queued" && state.reviewProgress[run.id] === undefined) {
      state.reviewProgress[run.id] = now;
      if (CAPACITY_REQUEUE.test(run.error ?? "")) run.error = "";
    }
  for (const repo of state.reviewRepositories) {
    if (!repo.enabled || (repo.trigger ?? "auto") !== "auto") continue;
    // Like backend RepositorySkipRules: malformed saved policy stops automatic
    // discovery for this repository until corrected, without breaking other reads.
    if (state.reviewFeatures.skipRules && skipRulesProblem(repo.skipRules)) {
      repo.lastError = "Save this repository's PR skip rules again before reviewing automatically.";
      continue;
    }
    // The poll sweeps a repository about once a minute: a repository added,
    // or a head pushed, less than a minute ago has not been seen yet.
    const POLL_MS = 60_000;
    if (!backfill && repo.createdAt && now - Date.parse(repo.createdAt) < POLL_MS) continue;
    for (const pull of state.reviewPulls[repo.fullName] ?? []) {
      if (!pull.headSha || (pull.draft && !repo.reviewDrafts)) continue;
      if (state.reviewFeatures.skipRules && skippedByPolicy(repo, pull)) continue;
      if (!backfill && now - (Date.parse(pull.updatedAt) || 0) < POLL_MS) continue;
      const same = state.reviewRuns.filter(
        (r) => r.repositoryId === repo.id && r.prNumber === pull.number,
      );
      if (same.some((r) => r.headSha === pull.headSha)) continue;
      // Ditto's own push to the PR: the review of an autofix push.
      const ownPush = same.find(
        (r) => (r.autofix as { headSha?: string } | undefined)?.headSha === pull.headSha,
      );
      const pushedAt = Math.min(now - 60_000, Date.parse(pull.updatedAt) || now);
      const created = backfill ? Math.min(now - 60_000, pushedAt + 2 * 60_000) : now;
      const run: ReviewRun = {
        id: `rv-run-poll-${repo.id.replace(/^rv-repo-/, "")}-${pull.number}-${pull.headSha.slice(0, 7)}`,
        repositoryId: repo.id,
        prNumber: pull.number,
        headSha: pull.headSha,
        baseSha:
          same.find((r) => r.baseSha)?.baseSha ?? fakeSha(`${repo.fullName}#${pull.number}-base`),
        status: "queued",
        error: "",
        reviewUrl: "",
        createdAt: new Date(created).toISOString(),
        startedAt: null,
        finishedAt: null,
        chargedCredits: 0,
        creditsPerDollar: 1_000_000_000,
        trigger: ownPush ? "autofix" : "poll",
        prTitle: pull.title,
        prAuthor: pull.author,
        autofix: {},
        result: {},
        summary: summarize({}),
        ...(state.reviewFeatures.runSettings
          ? { settings: runSnapshot(repo, endpointModel(state, repo)) }
          : {}),
      };
      // Contributor approval: an outside contributor's head waits for a
      // maintainer, skipped before anything is sent to a model.
      if (
        state.reviewFeatures.contributorApproval &&
        run.trigger === "poll" &&
        holdsForApproval(repo, pull)
      ) {
        run.status = "skipped";
        run.skipKind = "approval_required";
        run.finishedAt = run.createdAt;
        run.error = `@${pull.author} is an outside contributor, and this repository requires a maintainer's approval before Ditto reviews their commits. Nothing was charged.`;
        state.reviewRuns.unshift(run);
        continue;
      }
      state.reviewRuns.unshift(run);
      const model = String(state.endpoints.find((e) => e.id === repo.endpointId)?.model ?? "");
      if (!backfill) {
        state.reviewProgress[run.id] = now;
        state.reviewRunModels[run.id] = model;
        continue;
      }
      // Reviewed minutes after the push, long finished.
      const outcome = simulatedReview(run, model, repo, state);
      run.startedAt = new Date(created + SIM_QUEUED_SECONDS * 1000).toISOString();
      run.finishedAt = new Date(
        created + (SIM_QUEUED_SECONDS + SIM_RUNNING_SECONDS) * 1000,
      ).toISOString();
      run.status = outcome.status;
      run.error = outcome.error;
      run.result = outcome.result;
      run.summary = summarize(run.result);
      // Its fixes are the PR's business now; the backfill pushes nothing more.
      run.autofix = {};
      run.chargedCredits = Math.round((run.result.costUsd ?? 0) * 1_000_000_000);
      // Billed to the review endpoint like any review (main books review
      // spend to it, codereview/service.go:184): its spend includes this.
      const billed = state.endpoints.find((e) => e.id === repo.endpointId);
      if (billed) billed.spentTokens = Number(billed.spentTokens ?? 0) + run.chargedCredits;
      run.reviewUrl =
        outcome.status === "completed"
          ? `https://github.com/${repo.fullName}/pull/${run.prNumber}#pullrequestreview-${1_910_000_000 + run.prNumber}`
          : "";
      recordMarkers(state, repo.fullName, run);
    }
  }
}

/**
 * Runs started from the console (manual review, retry) move through queued →
 * running → a result on the scenario clock, so a tester who starts one sees
 * it finish instead of waiting forever. The poll also enqueues queued fixture runs. Running fixtures without
 * a progress entry stay at their seeded stage until cancelled.
 */
/** Seconds until a pending post (202) is confirmed on GitHub, in the simulator. */
export const SIM_POST_CONFIRM_SECONDS = 8;

function advanceRuns(state: MockState, now: number) {
  pollOpenPulls(state, now);
  requeueSpendSkips(state, now);
  for (const [key, sent] of Object.entries(state.reviewPostPending)) {
    if ((now - sent) / 1000 < SIM_POST_CONFIRM_SECONDS) continue;
    delete state.reviewPostPending[key];
    const [runId, findingId] = key.split(":");
    const run = state.reviewRuns.find((r) => r.id === runId);
    const f = run?.result.findings?.find((x) => x.id === findingId) as
      | (ReviewFinding & { postPending?: boolean; postedBy?: unknown; postedAt?: string })
      | undefined;
    if (!run || !f) continue;
    const repo = state.reviewRepositories.find((r) => r.id === run.repositoryId);
    delete f.postPending;
    f.status = "posted";
    delete (f as { withheldReason?: string }).withheldReason;
    f.commentUrl = `https://github.com/${repo?.fullName ?? "owner/repo"}/pull/${run.prNumber}#discussion_r${1_808_000_000 + run.prNumber}`;
    f.postedBy = { userId: "uid-pat", name: "Pat Lee" };
    f.postedAt = new Date(now).toISOString();
    run.summary = summarize(run.result);
    if (repo) recordMarkers(state, repo.fullName, run);
  }
  for (const [id, requested] of Object.entries(state.reviewCancels)) {
    const run = state.reviewRuns.find((r) => r.id === id);
    if (!run || run.status !== "running") {
      delete state.reviewCancels[id];
      continue;
    }
    if ((now - requested) / 1000 >= SIM_CANCEL_SECONDS) {
      run.status = "cancelled";
      run.error = "Cancelled from the console";
      run.cancelRequested = false;
      run.finishedAt = new Date(requested + SIM_CANCEL_SECONDS * 1000).toISOString();
      delete state.reviewCancels[id];
      delete state.reviewProgress[id];
    }
  }
  for (const [id, started] of Object.entries(state.reviewProgress)) {
    const run = state.reviewRuns.find((r) => r.id === id);
    if (!run) {
      delete state.reviewProgress[id];
      continue;
    }
    if (run.cancelRequested) continue;
    const elapsed = (now - started) / 1000;
    if (elapsed >= SIM_QUEUED_SECONDS && run.status === "queued") {
      run.status = "running";
      run.startedAt = new Date(started + SIM_QUEUED_SECONDS * 1000).toISOString();
    }
    // A worker claims the run just before posting: too late to cancel.
    if (
      elapsed >= SIM_QUEUED_SECONDS + SIM_RUNNING_SECONDS - SIM_PUBLISHING_SECONDS &&
      run.status === "running"
    )
      run.status = "publishing";
    if (elapsed >= SIM_QUEUED_SECONDS + SIM_RUNNING_SECONDS && run.status === "publishing") {
      const repo = state.reviewRepositories.find((r) => r.id === run.repositoryId);
      run.finishedAt = new Date(
        started + (SIM_QUEUED_SECONDS + SIM_RUNNING_SECONDS) * 1000,
      ).toISOString();
      const billedTo = state.endpoints.find((e) => e.id === repo?.endpointId);
      const limit = Number(billedTo?.spendLimitTokens ?? 0);
      if (repo && billedTo && limit > 0 && Number(billedTo.spentTokens ?? 0) >= limit) {
        // Backend main has no preflight: the review starts, and the Router
        // refuses its first call (402 spend_limit_exceeded). Nothing is billed.
        // With spend controls the same ending is a spend_limit skip.
        if (state.reviewFeatures.spendControls) {
          run.status = "skipped";
          run.skipKind = "spend_limit";
          run.error = `This repository's endpoint reached its ${String(billedTo.spendPeriod ?? "monthly")} spending limit. Raise the limit in Router settings.`;
        } else {
          run.status = "failed";
          run.error = `The Router refused the review's calls: the endpoint ${String(billedTo.name)} is over its spend limit (402 spend_limit_exceeded). Nothing was posted or charged. Raise the endpoint's limit, then retry.`;
        }
        run.result = {};
        run.summary = summarize({});
        run.reviewUrl = "";
        delete state.reviewProgress[id];
        continue;
      }
      if (repo) {
        const outcome = simulatedReview(run, state.reviewRunModels[id] ?? "", repo, state);
        run.status = outcome.status;
        run.error = outcome.error;
        run.result = outcome.result;
        recordMarkers(state, repo.fullName, run);
        run.autofix = outcome.autofix;
        // Each attempt posts its own GitHub review, with its own id.
        run.reviewUrl =
          outcome.status === "completed"
            ? `https://github.com/${repo.fullName}/pull/${run.prNumber}#pullrequestreview-${1_900_000_000 + run.prNumber * 10 + tallyOf(run).replaced + 1}`
            : "";
      } else {
        run.status = "failed";
        run.error = "The repository was removed while the review ran.";
        run.result = {};
      }
      run.summary = summarize(run.result);
      // chargedCredits sums every attempt: earlier ones plus this one.
      const earlier = tallyOf(run).archivedCredits;
      const attemptCredits = Math.round((run.result.costUsd ?? 0) * 1_000_000_000);
      run.chargedCredits = earlier + attemptCredits;
      // Billed to the review endpoint, so its usage and spend limit see it.
      const endpoint = state.endpoints.find((e) => e.id === repo?.endpointId);
      if (endpoint) endpoint.spentTokens = Number(endpoint.spentTokens ?? 0) + attemptCredits;
      delete state.reviewProgress[id];
    }
  }
}

/** The attempts the mock keeps on a run (the wire view turns them into a count). */
const archived = (run: ReviewRun): ReviewRunAttempt[] =>
  Array.isArray(run.attempts)
    ? run.attempts.filter((a) => !(a as { republished?: boolean }).republished)
    : [];
/** Console republishes (backend "Cancelled by"): sub-entries, never numbered attempts. */
const republishesOf = (run: ReviewRun): ReviewRunAttempt[] =>
  Array.isArray(run.attempts)
    ? run.attempts.filter((a) => (a as { republished?: boolean }).republished)
    : [];

/** Ditto's comments a run left on the pull request: they stay on GitHub. */
export function recordMarkers(
  state: Pick<MockState, "reviewGithubMarkers">,
  fullName: string,
  run: ReviewRun,
) {
  const key = `${fullName.toLowerCase()}#${run.prNumber}`;
  const markers = (state.reviewGithubMarkers[key] ??= {});
  for (const result of [run.result, ...archived(run).map((a) => a.result)])
    for (const f of result?.findings ?? [])
      if ((f.status === "posted" || f.status === "duplicate") && f.commentUrl)
        markers[markerOf(f)] ??= f.commentUrl;
}

/**
 * What the backend keeps beside the five archived attempts: attempt_count
 * (every replaced attempt, monotonic) and archived_credits (their spend,
 * including attempts that fell out of the five).
 */
type Tally = { replaced: number; archivedCredits: number };
const tallies = new WeakMap<ReviewRun, Tally>();
const tallyOf = (run: ReviewRun): Tally => {
  let tally = tallies.get(run);
  if (!tally) {
    tally = {
      replaced: archived(run).length,
      archivedCredits: archived(run).reduce((sum, a) => sum + (a.chargedCredits ?? 0), 0),
    };
    tallies.set(run, tally);
  }
  return tally;
};

/** The backend's note for a fenced block hidden from a member (codereview.HideCode). */
const CODE_HIDDEN_NOTE =
  "*(code hidden: ask an organization manager, or open the pull request on GitHub)*";
/**
 * codereview.HideCode's member view, closely enough for the simulator:
 * fenced blocks (``` or ~~~, at any indent, an unterminated one to the end),
 * indented code blocks, and <pre> blocks become one note each; inline code
 * spans in prose (`math.Abs(amount)`) stay, as they do on the backend.
 */
function hideCode(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  let inPre = false;
  let noted = false;
  const note = () => {
    if (!noted) out.push(CODE_HIDDEN_NOTE);
    noted = true;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence) {
      if (line.trimStart().startsWith(fence)) fence = null;
      continue;
    }
    if (inPre) {
      if (/<\/pre>/i.test(line)) inPre = false;
      continue;
    }
    const open = /^\s*(```+|~~~+)/.exec(line);
    if (open) {
      fence = open[1]!;
      noted = false;
      note();
      continue;
    }
    if (/^\s*<pre[\s>]/i.test(line)) {
      inPre = !/<\/pre>/i.test(line);
      noted = false;
      note();
      continue;
    }
    // An indented code block: four spaces or a tab, after a blank line.
    if (/^( {4}|\t)\S/.test(line) && (i === 0 || lines[i - 1]!.trim() === "" || noted)) {
      if (!noted) note();
      continue;
    }
    noted = false;
    out.push(line);
  }
  return out.join("\n");
}

/** Who cancelled (CONTRACT.md "Cancelled by"): the simulator's signed-in owner. */
const REQUESTER_CANCEL = { userId: "uid-pat", name: "Pat Lee" };

/** The Ditto user who asked (spend controls): the simulator's signed-in owner. */
const REQUESTER = { kind: "ditto", userId: "uid-pat", name: "Pat Lee" };

/** codereview.DuplicateRepositoryReason: fixed text, the workspace only in params. */
const DUPLICATE_REPOSITORY_TEXT =
  "This repository is already reviewed by another Ditto workspace. Remove it there first. If you can't reach that workspace, ask a GitHub admin of the repository to remove the Ditto app access for it, or contact support.";

/** Main's PostRefusalFor (codereview/post_finding.go:64): reasons a manager may override; `undismissed` is #3094's. */
const POSTABLE_REASONS = new Set([
  "below_severity",
  "below_confidence",
  "comment_limit",
  "undismissed",
]);
const DOC_PATH = /\.(md|mdx|rst|txt|adoc)$|(^|\/)docs?\//i;
const GENERATED_PATH =
  /(^|\/)(vendor|node_modules|dist|build|__snapshots__)\/|\.min\.|generated|_gen\.|\.pb\.go$|(^|\/)(go\.sum|package-lock\.json|yarn\.lock|bun\.lock|pnpm-lock\.yaml)$/i;

/**
 * Why a finding cannot be posted (CONTRACT.md "Post a withheld finding"), or
 * null. Current-head rules first, then the finding's own.
 */
function postRefusal(
  run: ReviewRun,
  finding: ReviewFinding,
  state?: MockState,
): { status: number; code: string; message: string; extra?: object } | null {
  if (run.status !== "completed" && run.status !== "partial")
    return {
      status: 409,
      code: "review_not_published",
      message:
        "This review has not been posted to the pull request yet. Wait for it to finish, then try again.",
    };
  const world = state;
  if (world) {
    const repo = world.reviewRepositories.find((r) => r.id === run.repositoryId);
    const pull = (world.reviewPulls[repo?.fullName ?? ""] ?? []).find(
      (p) => p.number === run.prNumber,
    );
    if (!pull)
      return {
        status: 409,
        code: "review_pull_closed",
        message: "This pull request is no longer open.",
      };
    const newest = world.reviewRuns
      .filter(
        (r) =>
          r.repositoryId === run.repositoryId &&
          r.prNumber === run.prNumber &&
          r.status !== "superseded",
      )
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    if (newest?.id !== run.id || pull.headSha !== run.headSha)
      return {
        status: 409,
        code: "review_stale_head",
        message: "This review is for an older commit; review the latest push first.",
      };
  }
  const reason = (key: string, message: string) => ({
    status: 409,
    code: "review_finding_not_postable",
    message,
    extra: { params: { reason: key } },
  });
  // Main (api/v5/review_post_finding.go:60,207): a finding sharing another
  // finding's thread, or one an active dismissal covers, is not posted.
  if ((finding.status as string) === "marker_conflict")
    return {
      status: 409,
      code: "review_finding_marker_conflict",
      message: "Ditto's thread for this issue on the pull request belongs to another finding.",
    };
  if ((finding as { dismissed?: unknown }).dismissed)
    return reason(
      "dismissed",
      "A workspace manager dismissed this finding on this pull request, so Ditto does not post it. Undo the dismissal to post it.",
    );
  if (finding.status === "duplicate")
    return {
      status: 409,
      code: "review_finding_already_on_pr",
      message: "Ditto already commented on this finding on an earlier commit of this pull request.",
      extra: { params: { commentUrl: finding.commentUrl ?? "" } },
    };
  if (finding.status !== "withheld")
    return reason("not_withheld", "Only findings the review withheld can be posted.");
  const why = finding.withheldReason ?? "";
  const verification = typeof finding.verification === "object" ? finding.verification : undefined;
  if (
    why === "rejected_by_verifier" ||
    (POSTABLE_REASONS.has(why) && verification?.kind === "unverified")
  )
    return reason(
      "rejected_by_verifier",
      "The independent verifier rejected this finding, so Ditto does not post it.",
    );
  if (why === "path_filtered")
    return reason(
      "path_filtered",
      "The repository's path filters exclude this file, so Ditto does not post findings on it.",
    );
  if (why === "not_on_changed_line")
    return reason(
      "not_on_changed_line",
      "This finding is not on a line the pull request changed, so it cannot be posted as a review comment.",
    );
  if (GENERATED_PATH.test(finding.path))
    return reason("generated", "Ditto does not post findings on generated or vendored files.");
  if (DOC_PATH.test(finding.path))
    return reason("documentation", "Ditto does not post findings on documentation files.");
  if (!POSTABLE_REASONS.has(why)) return reason("not_postable", "Ditto cannot post this finding.");
  return null;
}

/** Findings a manager could post from this run now. */
function postableIds(run: ReviewRun, state: MockState): Set<string> {
  const ids = new Set<string>();
  for (const f of run.result.findings ?? [])
    // A post being confirmed is not offered again.
    if (f.id && !(f as { postPending?: boolean }).postPending && !postRefusal(run, f, state))
      ids.add(f.id);
  return ids;
}

const resetDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const usd2 = (usd: number) => `$${usd.toFixed(2)}`;

const monthStart = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

/**
 * The repository's review spend this UTC month, the way backend#3075 books
 * it: a ledger of what each key spent, stamped when it was settled (a call
 * ending, or the poll), never by the run's creation. So:
 * - every attempt, archived or current, is booked at its finish;
 * - a re-run in January brings none of its December attempts with it;
 * - an attempt that spans midnight is booked in the month it ended;
 * - CI-repair keys count like review keys (they are in the attempt's charge);
 * - a live key (a running attempt) reserves what is left of its bound.
 * `spent` is booked, `reserved` is the live keys' bounds.
 */
export function monthSpend(
  state: Pick<MockState, "reviewRuns" | "reviewRepositories" | "reviewProgress">,
  repoId: string,
  now: number,
): { spentUsd: number; reservedUsd: number } {
  const since = monthStart(now);
  const next = new Date(since);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const inMonth = (iso: string | null | undefined) => {
    const at = Date.parse(iso ?? "");
    return Number.isFinite(at) && at >= since && at < next.getTime();
  };
  const repo = state.reviewRepositories.find((r) => r.id === repoId);
  const bound = (repo?.budgetCents ?? 100) / 100;
  let credits = 0;
  let reservedUsd = 0;
  for (const run of state.reviewRuns) {
    if (run.repositoryId !== repoId) continue;
    const attempts = archived(run);
    for (const a of attempts)
      if (inMonth(a.finishedAt || a.startedAt)) credits += a.chargedCredits ?? 0;
    // Attempts older than the five kept were booked long before: their spend
    // is in chargedCredits but not in the list; they belong to past months.
    const current = Math.max(0, (run.chargedCredits ?? 0) - tallyOf(run).archivedCredits);
    const live = run.status === "running" || run.status === "publishing";
    if (live) reservedUsd += Math.max(0, bound - current / 1e9);
    else if (inMonth(run.finishedAt || run.startedAt)) credits += current;
  }
  return { spentUsd: credits / 1e9, reservedUsd };
}

function monthSpentUsd(state: MockState, repoId: string, now: number) {
  const { spentUsd, reservedUsd } = monthSpend(state, repoId, now);
  return spentUsd + reservedUsd;
}

/**
 * Spend controls' admission (main, #3075; CONTRACT.md "Spend controls"):
 * the skip, or null. Backend main has none; there the Router's 402 fails the
 * run instead. Every cap is evaluated, and a used-up cap is reported before
 * one that only lacks room; the endpoint's limit, then the repository's
 * monthly budget (spent + reserved, plus one bound).
 */
function preflight(
  state: MockState,
  repo: ReviewRepository | undefined,
  now: number,
): { kind: "spend_limit" | "repository_budget"; reason: string } | null {
  if (!state.reviewFeatures.spendControls || !repo) return null;
  const bound = repo.budgetCents / 100;
  const next = new Date(monthStart(now));
  next.setUTCMonth(next.getUTCMonth() + 1);
  const endpoint = state.endpoints.find((e) => e.id === repo.endpointId);
  const limitCredits = Number(endpoint?.spendLimitTokens ?? 0);
  const blocks: { usedUp: boolean; kind: "spend_limit" | "repository_budget"; reason: string }[] =
    [];
  if (endpoint && limitCredits > 0) {
    const limit = limitCredits / 1e9;
    const spent = Number(endpoint.spentTokens ?? 0) / 1e9;
    const period = String(endpoint.spendPeriod ?? "monthly");
    const word = period === "never" ? "lifetime" : period;
    const wait = period === "never" ? "" : ` or wait until ${resetDate(next.getTime())}`;
    if (limit < bound)
      blocks.push({
        usedUp: false,
        kind: "spend_limit",
        reason: `This repository's endpoint's ${word} spending limit (${usd2(limit)}) is smaller than one review's budget (${usd2(bound)}). Raise the limit in Router settings or lower the review budget.`,
      });
    else if (spent >= limit)
      blocks.push({
        usedUp: true,
        kind: "spend_limit",
        reason: `This repository's endpoint reached its ${word} spending limit (${usd2(Math.min(spent, limit))} of ${usd2(limit)}). Raise the limit in Router settings${wait}.`,
      });
    else if (limit - spent < bound)
      blocks.push({
        usedUp: false,
        kind: "spend_limit",
        reason: `This repository's endpoint has ${usd2(limit - spent)} left of its ${word} spending limit (${usd2(limit)}), less than one review's budget (${usd2(bound)}). Raise the limit in Router settings${wait}.`,
      });
  }
  const cap = repo.monthlyBudgetUsd;
  if (typeof cap === "number" && cap > 0) {
    const used = monthSpentUsd(state, repo.id, now);
    if (used + bound > cap + 1e-9)
      blocks.push({
        usedUp: used >= cap,
        kind: "repository_budget",
        reason: `This repository's monthly review budget has no room for another review (${usd2(used)} of ${usd2(cap)} spent or reserved by reviews in progress; one review may cost up to ${usd2(bound)}). Raise the budget in the repository's review settings or wait until ${resetDate(next.getTime())}.`,
      });
  }
  const block = blocks.find((b) => b.usedUp) ?? blocks[0];
  return block ? { kind: block.kind, reason: block.reason } : null;
}

/** The model a repository's endpoint runs (main's snapshot `model`). */
function endpointModel(state: MockState, repo: ReviewRepository): string {
  return String(state.endpoints.find((e) => e.id === repo.endpointId)?.model ?? "");
}

/**
 * Backend main codereview/spend.go requeueSpendSkips / RequeueSkips: each
 * poll (and a change to the repository's settings or its endpoint's limit)
 * re-checks spend-skipped heads (each PR's latest run) of enabled
 * repositories and re-queues those every cap has room for now, at most 5 per
 * repository. The console's "starts them once there is room" is this.
 */
export function requeueSpendSkips(state: MockState, now: number) {
  if (!state.reviewFeatures.spendControls) return;
  for (const repo of state.reviewRepositories) {
    if (!repo.enabled) continue;
    const latest = new Map<number, ReviewRun>();
    for (const run of state.reviewRuns)
      if (run.repositoryId === repo.id) {
        const was = latest.get(run.prNumber);
        if (!was || Date.parse(run.createdAt) > Date.parse(was.createdAt))
          latest.set(run.prNumber, run);
      }
    let room = 5;
    for (const run of latest.values()) {
      if (room === 0) break;
      // Only spend skips: a run held for contributor approval waits for one.
      if (run.status !== "skipped" || !run.skipKind || run.skipKind === "approval_required")
        continue;
      if (preflight(state, repo, now)) continue;
      run.status = "queued";
      delete run.skipKind;
      run.error = "";
      run.finishedAt = null;
      state.reviewProgress[run.id] = now;
      state.reviewRunModels[run.id] = String(
        state.endpoints.find((e) => e.id === repo.endpointId)?.model ?? "",
      );
      room -= 1;
    }
  }
}

/** End a run as skipped: nothing sent to the engine, nothing charged. */
function skipRun(run: ReviewRun, skip: NonNullable<ReturnType<typeof preflight>>, now: string) {
  run.status = "skipped";
  run.skipKind = skip.kind;
  run.error = skip.reason;
  run.finishedAt = now;
}

/**
 * Start a run over (a retry, or a re-review of the same head): the attempt it
 * replaces is archived with what it cost, and `chargedCredits` keeps summing
 * every attempt, as the backend's attempt history does. Five are kept.
 */
function restartRun(state: MockState, ctx: Context, run: ReviewRun, trigger: ReviewRun["trigger"]) {
  const tally = tallyOf(run);
  const earlier = tally.archivedCredits;
  const number = tally.replaced + 1;
  const charge = Math.max(0, (run.chargedCredits ?? 0) - earlier);
  tally.replaced = number;
  tally.archivedCredits = earlier + charge;
  run.attempts = [
    ...archived(run),
    {
      attempt: number,
      startedAt: run.startedAt ?? run.createdAt,
      finishedAt: run.finishedAt ?? null,
      status: run.status,
      trigger: run.trigger ?? "poll",
      chargedCredits: charge,
      ...(run.requestedBy ? { requestedBy: run.requestedBy } : {}),
      ...(run.cancelledBy ? { cancelledBy: run.cancelledBy } : {}),
      ...(run.settings ? { settings: run.settings } : {}),
      error: run.error,
      reviewUrl: run.reviewUrl,
      summary: run.summary,
      // What it used, kept even without findings (proposed on the backend's
      // attempt view, which drops `result` then): the spend line keeps its
      // model and tokens.
      models: run.result?.models,
      inputTokens: run.result?.inputTokens ?? 0,
      outputTokens: run.result?.outputTokens ?? 0,
      ...(run.result?.usage ? { usage: run.result.usage } : {}),
      ...(run.result?.findings?.length ? { result: run.result } : {}),
    },
  ]
    .slice(-5)
    // The last 3 republish entries are kept beside the 5 attempts.
    .concat(republishesOf(run).slice(-3));
  const now = ctx.nowISO();
  run.status = "queued";
  run.trigger = trigger;
  run.error = "";
  run.reviewUrl = "";
  run.createdAt = now;
  run.startedAt = null;
  run.finishedAt = null;
  run.result = {};
  run.summary = summarize({});
  run.cancelRequested = false;
  run.autofix = {};
  delete run.skipKind;
  delete run.cancelledBy;
  if (state.reviewFeatures.spendControls) run.requestedBy = REQUESTER;
  const owner0 = state.reviewRepositories.find((r) => r.id === run.repositoryId);
  // The new attempt starts with today's settings: its own snapshot.
  if (state.reviewFeatures.runSettings && owner0)
    run.settings = runSnapshot(owner0, endpointModel(state, owner0));
  const skip = preflight(state, owner0, Date.parse(now));
  if (skip) {
    skipRun(run, skip, now);
    return;
  }
  state.reviewProgress[run.id] = Date.parse(now);
  const owner = state.reviewRepositories.find((r) => r.id === run.repositoryId);
  state.reviewRunModels[run.id] = String(
    ctx.endpoints.find((e) => e.id === owner?.endpointId)?.model ?? "",
  );
}

export async function handleReview(
  request: Request,
  url: URL,
  path: string,
  method: string,
  state: MockState,
  ctx: Context,
): Promise<Response> {
  const companyId = url.searchParams.get("company") ?? "";
  if (companyId && !ctx.companies.some((c) => c.id === companyId))
    return problem(403, "Not a member of this workspace");
  const manager = !companyId || ctx.canManage(companyId);
  if (method !== "GET" && !manager)
    return problem(403, "this action requires the owner or admin role");
  const inScope = (repo: ReviewRepository) => (repo.companyId ?? "") === companyId;
  const selected = state.reviewRepositories.filter(inScope);
  // Removed repositories keep their runs, so review spend history survives a removal.
  const removed = state.reviewRemovedRepositories.filter(inScope);
  const repoById = (id: string) =>
    selected.find((repo) => repo.id === id) ?? removed.find((repo) => repo.id === id);
  advanceRuns(state, Date.parse(ctx.nowISO()));
  const runsOf = () =>
    state.reviewRuns.filter(
      (run) =>
        selected.some((r) => r.id === run.repositoryId) ||
        removed.some((r) => r.id === run.repositoryId),
    );
  let match: RegExpMatchArray | null;

  // Members who cannot manage an organization get findings without the code
  // they quote (existingCode, suggestion, diffHunk, agentPrompt), flagged
  // `codeHidden`, as the backend serves them.
  /** Every result as main serves it: the PR's active dismissals overlaid (#3084/#3094). */
  const dismissalsOf = (run: ReviewRun) =>
    (state.reviewDismissals[
      `${(repoById(run.repositoryId)?.fullName ?? "").toLowerCase()}#${run.prNumber}`
    ] ?? {}) as Parameters<typeof overlayDismissals>[1];
  const overlaid = (run: ReviewRun): ReviewRun =>
    !features.findingFeedback
      ? run
      : {
          ...run,
          result: overlayDismissals(run.result, dismissalsOf(run)) ?? run.result,
          ...(Array.isArray(run.attempts)
            ? {
                attempts: (run.attempts as ReviewRunAttempt[]).map((a) =>
                  a.result ? { ...a, result: overlayDismissals(a.result, dismissalsOf(run)) } : a,
                ),
              }
            : {}),
        };
  const view = (stored: ReviewRun): ReviewRun => {
    const run = overlaid(stored);
    if (manager) return run;
    const hide = (result: ReviewRun["result"] | undefined) => ({
      ...result,
      // The summary prose can quote code too.
      ...(result?.summary
        ? {
            summary: {
              ...result.summary,
              overview: hideCode(result.summary.overview ?? ""),
              walkthrough: (result.summary.walkthrough ?? []).map((row) => ({
                ...row,
                change: hideCode(row.change),
              })),
            },
          }
        : {}),
      findings: (result?.findings ?? []).map((f) => ({
        ...f,
        ...(f.postedBy ? { postedBy: { name: f.postedBy.name } } : {}),
        canPost: undefined,
        existingCode: "",
        suggestion: "",
        diffHunk: "",
        agentPrompt: "",
        body: hideCode(f.body),
        verification:
          typeof f.verification === "object" && f.verification
            ? {
                ...f.verification,
                evidence: hideCode(f.verification.evidence ?? ""),
                reason: hideCode(f.verification.reason ?? ""),
              }
            : f.verification,
      })),
    });
    // userIds of who posted or cancelled are shown only to managers.
    const nameOnly = <T extends { name?: string } | undefined>(actor: T) =>
      actor ? ({ name: actor.name } as T) : actor;
    return {
      ...run,
      result: hide(run.result),
      attempts: (Array.isArray(run.attempts) ? run.attempts : []).map((a) => ({
        ...(a.result ? { ...a, result: hide(a.result) } : a),
        ...(a.cancelledBy ? { cancelledBy: nameOnly(a.cancelledBy) } : {}),
      })),
      ...(run.cancelledBy ? { cancelledBy: nameOnly(run.cancelledBy) } : {}),
      codeHidden: true,
    };
  };
  const features = state.reviewFeatures;
  /** Without the usage feature, no per-model split: backend main reports totals only. */
  const plainResult = (result: ReviewRun["result"]) => {
    if (features.usage || !result?.usage) return result;
    const { usage: _usage, ...rest } = result;
    return rest;
  };
  /** As the backend serves a run: `attempts` is a count; the detail lists them apart. */
  const wire = (run: ReviewRun, stored: ReviewRun): ReviewRun => ({
    ...run,
    result: plainResult(run.result) ?? {},
    attempts: Array.isArray(run.attempts) ? tallyOf(stored).replaced : (run.attempts ?? 0),
  });
  const attemptsOf = (run: ReviewRun) =>
    (Array.isArray(run.attempts) ? run.attempts : []).map((a) => {
      const shown = a.result?.findings?.length
        ? { ...a, result: plainResult(a.result) }
        : { ...a, result: undefined };
      if (features.usage) return shown;
      // backend main's reviewAttemptView: no usage fields beside `result`.
      const {
        models: _models,
        inputTokens: _in,
        outputTokens: _out,
        usage: _usage,
        ...rest
      } = shown as ReviewRunAttempt;
      return rest;
    });
  /** Only the fields backend main has, (reviewFeatures). */
  const repoView = (repo: ReviewRepository | undefined) => {
    if (!repo) return repo;
    let view: ReviewRepository = repo;
    if (!features.resolveFixedThreads) {
      const { resolveFixedThreads: _resolve, ...rest } = view;
      view = rest as ReviewRepository;
    } else
      // Main always sends it (api/v5/review.go:991); its migration turned it
      // on for every existing repository.
      view = { ...view, resolveFixedThreads: view.resolveFixedThreads ?? true };
    // Review verdicts (backend#3118, review.go:1009-1010): always sent, off
    // and "high" by default.
    view = {
      ...view,
      reviewVerdicts: view.reviewVerdicts ?? false,
      blockingSeverity: view.blockingSeverity ?? "high",
    };
    // Fast mode (backend#3351): sent, off by default, only by a backend that has it.
    if (features.skipRules) view = { ...view, skipRules: view.skipRules ?? {} };
    else {
      const { skipRules: _skipRules, ...rest } = view;
      view = rest;
    }
    if (features.fastMode) view = { ...view, fastMode: view.fastMode ?? false };
    else if ("fastMode" in view) {
      const { fastMode: _fast, ...rest } = view;
      view = rest as ReviewRepository;
    }
    if (features.efficientMode) view = { ...view, efficientMode: view.efficientMode ?? true };
    else if ("efficientMode" in view) {
      const { efficientMode: _efficient, ...rest } = view;
      view = rest as ReviewRepository;
    }
    // Contributor approval: sent, auto by default, only by a backend that has it.
    if (features.contributorApproval)
      view = { ...view, contributorApproval: view.contributorApproval ?? "auto" };
    else if ("contributorApproval" in view) {
      const { contributorApproval: _approval, ...rest } = view;
      view = rest as ReviewRepository;
    }
    // Rows from before revisions start at 0 (CONTRACT.md "Settings revision").
    if (features.settingsRevision) view = { ...view, revision: view.revision ?? 0 };
    else if ("revision" in view) {
      const { revision: _revision, ...rest } = view;
      view = rest as ReviewRepository;
    }
    if (!features.spendControls) {
      const { monthlyBudgetUsd: _cap, spend: _spend, ...rest } = view;
      return rest as ReviewRepository;
    }
    const now = Date.parse(ctx.nowISO());
    const endpoint = ctx.endpoints.find((e) => e.id === repo.endpointId);
    const limit = Number(endpoint?.spendLimitTokens ?? 0);
    const spent = Number(endpoint?.spentTokens ?? 0);
    const nextMonth = new Date(monthStart(now));
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    return {
      ...view,
      monthlyBudgetUsd: repo.monthlyBudgetUsd ?? null,
      spend: {
        endpointLimitUsd: limit > 0 ? limit / 1_000_000_000 : null,
        endpointSpentUsd: spent / 1_000_000_000,
        periodResetsAt: nextMonth.toISOString(),
        limitReached: limit > 0 && spent >= limit,
        monthlyBudgetUsd: repo.monthlyBudgetUsd ?? null,
        // Booked (and unsettled) spend only; reservations are not spend.
        monthSpentUsd: monthSpend(state, repo.id, now).spentUsd,
      },
    };
  };

  if (path === "/api/v5/review" && method === "GET")
    return json({
      repositories: selected.map((repo) => repoView(repo)),
      // Not on main (reviewFeatures.removedRepositories, off): removed repositories whose runs are still
      // listed. Backend main deletes a repository's runs and sends no such field.
      ...(features.removedRepositories
        ? { removedRepositories: removed.map((repo) => ({ id: repo.id, fullName: repo.fullName })) }
        : {}),
      // The list does not load archived results (the backend's list query).
      // ListReviewRuns: the newest 100 runs, no paging.
      runs: runsOf()
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 100)
        // Backend main: `settings` is on the run detail only, never the list.
        .map((run) => {
          const { settings: _settings, ...listed } = wire(view(run), run);
          // #3084: the list's summary counts dismissed findings (0 included).
          if (features.findingFeedback && listed.summary)
            listed.summary = {
              ...listed.summary,
              dismissed: (listed.result?.findings ?? []).filter(
                (f) => f.dismissed === true || f.withheldReason === "dismissed",
              ).length,
            } as ReviewRun["summary"];
          return listed as ReviewRun;
        }),
      beta: true,
      abandonedRepairs: state.reviewAbandonedRepairs
        .filter((repair) => repair.companyId === companyId)
        .map(({ companyId: _scope, ...repair }) => repair),
    });

  // DITTO-168: the run's live agent trace as Server-Sent Events. Runs the
  // simulator reviews itself (console-started, retried, polled) have one; a
  // fixture run, like a run from before the feature, has none and ends at once.
  if ((match = path.match(/^\/api\/v5\/review\/runs\/([^/]+)\/events$/)) && method === "GET") {
    const runId = decodeURIComponent(match[1]!);
    if (!runsOf().some((r) => r.id === runId)) return problem(404, "Review not found");
    const resume = Math.max(
      Number(url.searchParams.get("after")) || 0,
      Number(request.headers.get("last-event-id")) || 0,
    );
    const traced = state.reviewRunModels[runId] !== undefined;
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let sent = resume;
        let status = "";
        const opened = Date.now();
        const cache = new Map<string, ReviewTraceEvent[]>();
        // The first tick runs before the interval exists: a finished run
        // closes the stream there, so every later tick must see `closed`.
        let closed = false;
        const stop = () => {
          closed = true;
          clearInterval(timer);
          try {
            controller.close();
          } catch {
            // Already closed by the client.
          }
        };
        const send = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            // The client went away between ticks.
            stop();
          }
        };
        const tick = () => {
          if (closed) return;
          const now = Date.parse(state.nowISO());
          advanceRuns(state, now);
          const run = state.reviewRuns.find((r) => r.id === runId);
          if (!run) return stop();
          const attempt = tallyOf(run).replaced + 1;
          const base = (attempt - 1) * 100_000;
          const terminal = !["queued", "running", "publishing"].includes(run.status);
          let events: ReviewTraceEvent[] = [];
          if (traced && run.startedAt) {
            const key = `${attempt}`;
            if (!cache.has(key)) {
              const repo = repoById(run.repositoryId);
              const result =
                (terminal || !repo
                  ? run.result
                  : simulatedReview(run, state.reviewRunModels[runId] ?? "", repo, state).result) ??
                {};
              const window = SIM_RUNNING_SECONDS - SIM_PUBLISHING_SECONDS;
              cache.set(key, [
                { seq: base + 1, type: "attempt", attempt },
                ...simulatedTrace(run, result, window).map((e, i) => ({ ...e, seq: base + i + 2 })),
              ]);
            }
            const elapsed = (now - Date.parse(run.startedAt)) / 1000;
            events = cache
              .get(key)!
              .filter(
                (e) => e.seq > sent && (terminal || e.type === "attempt" || (e.t ?? 0) <= elapsed),
              );
          }
          for (let i = 0; i < events.length; i += 500) {
            const chunk = events.slice(i, i + 500);
            send(sseFrame("events", { events: chunk }, chunk.at(-1)!.seq));
          }
          if (events.length) sent = events.at(-1)!.seq;
          if (run.status !== status) {
            status = run.status;
            send(sseFrame(terminal ? "done" : "status", { status }));
          }
          if (terminal) return stop();
          // The backend caps a stream at 35 minutes; the simulator's at 30 s.
          if (Date.now() - opened > 30_000) stop();
        };
        tick();
        if (!closed) timer = setInterval(tick, 300);
      },
      cancel() {
        // The client closed the stream: stop ticking (stop() is in start's scope).
        clearInterval(timer);
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      },
    });
  }
  if ((match = path.match(/^\/api\/v5\/review\/runs\/([^/]+)$/)) && method === "GET") {
    const found = runsOf().find((r) => r.id === decodeURIComponent(match![1]!));
    if (!found) return problem(404, "Review not found");
    const run = view(found);
    // CONTRACT.md "Post a withheld finding" (main, #3082): a manager's
    // result marks every finding the endpoint would accept.
    const postable =
      features.postFinding && manager ? postableIds(overlaid(found), state) : new Set<string>();
    const withPost = (result: ReviewRun["result"]) =>
      postable.size
        ? {
            ...result,
            findings: (result?.findings ?? []).map((f) =>
              postable.has(f.id ?? "") ? { ...f, canPost: true } : f,
            ),
          }
        : result;
    // Finding feedback and dismissal (main, #3084): every viewer may give
    // feedback, managers see each entry and may dismiss; a dismissal covers
    // the issue's marker on the PR, whichever run it was made from.
    const prKey = `${(repoById(run.repositoryId)?.fullName ?? "").toLowerCase()}#${run.prNumber}`;
    const withFeedback = (result: ReviewRun["result"]) =>
      !features.findingFeedback || !Array.isArray(result?.findings)
        ? result
        : {
            ...result,
            findings: (result?.findings ?? []).map((f) => {
              const rows = Object.entries(state.reviewFindingFeedback[`${run.id}:${f.id}`] ?? {});
              const dismissal = state.reviewDismissals[prKey]?.[markerOf(f)];
              const count = (v: string) => rows.filter(([, row]) => row.verdict === v).length;
              return {
                ...f,
                canFeedback: true,
                ...(manager && !dismissal ? { canDismiss: true } : {}),
                feedback: {
                  mine: rows.find(([uid]) => uid === "uid-pat")?.[1].verdict ?? null,
                  counts: {
                    wrong: count("wrong"),
                    not_useful: count("not_useful"),
                    useful: count("useful"),
                  },
                  ...(manager
                    ? {
                        entries: rows.map(([uid, row]) => ({
                          userId: uid,
                          name: row.name,
                          verdict: row.verdict,
                          note: row.note,
                          createdAt: row.createdAt,
                          updatedAt: row.updatedAt,
                        })),
                      }
                    : {}),
                },
                ...(dismissal
                  ? {
                      dismissed: true,
                      dismissedBy: manager ? dismissal.by : { name: dismissal.by.name },
                      dismissedAt: dismissal.at,
                      dismissReason: dismissal.reason,
                    }
                  : {}),
              };
            }),
          };
    // Backend main's detail `run` has no result (review.go runViewOptions):
    // the result is the top-level field only.
    const { result: _inRun, ...detailRun } = wire(run, found) as ReviewRun;
    // A backend without run snapshots (before #3080) sends no `settings`.
    const noSnapshot = <T extends { settings?: unknown }>(entry: T): T => {
      if (features.runSettings) return entry;
      const { settings: _settings, ...rest } = entry;
      return rest as T;
    };
    return json({
      run: noSnapshot(detailRun),
      result: withFeedback(withPost(plainResult(run.result))),
      repository: repoView(repoById(run.repositoryId)),
      attempts: attemptsOf(run).map(noSnapshot),
    });
  }

  if (
    (match = path.match(/^\/api\/v5\/review\/runs\/([^/]+)\/findings\/([^/]+)\/post$/)) &&
    method === "POST"
  ) {
    // CONTRACT.md "Post a withheld finding" (backend#3082, main).
    if (!features.postFinding) return problem(404, "Not found");
    const run = runsOf().find((r) => r.id === decodeURIComponent(match![1]!));
    if (!run) return problem(404, "Review not found");
    if (!manager) return problem(403, "this action requires the owner or admin role");
    const finding = run.result.findings?.find((f) => f.id === decodeURIComponent(match![2]!));
    if (!finding) return problem(404, "Finding not found");
    const refuse = (status: number, code: string, message: string, extra: object = {}) =>
      json({ type: "about:blank", title: message, message, code, status, ...extra }, status);
    // Idempotent: a finding already posted answers with its comment.
    if (finding.status === "posted" && finding.commentUrl)
      return json({
        runId: run.id,
        findingId: finding.id,
        commentUrl: finding.commentUrl,
        postedBy: (finding as { postedBy?: unknown }).postedBy ?? null,
        postedAt: (finding as { postedAt?: string }).postedAt ?? null,
        alreadyPosted: true,
        downgraded: false,
        summaryUpdated: true,
      });
    // As main (review_post_finding.go:160): the post reads the result with the
    // PR's dismissals overlaid, so an undone dismissal's finding is decided on
    // its own reason (#3094) and an active one is refused.
    const seen = overlayDismissals(run.result, dismissalsOf(run))?.findings?.find(
      (f) => f.id === finding.id,
    );
    if (seen && !seen.dismissed && finding.withheldReason === "dismissed") {
      Object.assign(finding, { status: seen.status, withheldReason: seen.withheldReason });
      delete (finding as { dismissal?: unknown }).dismissal;
    }
    const blocked = postRefusal(run, seen ?? finding, state);
    if (blocked) return refuse(blocked.status, blocked.code, blocked.message, blocked.extra);
    const repo = repoById(run.repositoryId);
    const now = ctx.nowISO();
    // An ambiguous GitHub outcome (a timeout after sending), simulated for
    // below-confidence findings: 202 pending, confirmed a few seconds later
    // on the scenario clock (advanceRuns).
    if (
      finding.withheldReason === "below_confidence" &&
      !(finding as { postPending?: boolean }).postPending
    ) {
      (finding as { postPending?: boolean }).postPending = true;
      state.reviewPostPending[`${run.id}:${finding.id}`] = Date.parse(now);
      return json(
        {
          runId: run.id,
          findingId: finding.id,
          postedOnHead: run.headSha.slice(0, 7),
          code: "review_finding_post_pending",
          status: "pending",
          message: "GitHub did not confirm the comment in time. Ditto will confirm it shortly.",
          retryAfterMs: 5000,
        },
        202,
      );
    }
    // Posting again while pending confirms first (#3082): still unknown, so
    // 202 again (the confirm lands on the scenario clock in advanceRuns).
    if ((finding as { postPending?: boolean }).postPending)
      return json(
        {
          runId: run.id,
          findingId: finding.id,
          postedOnHead: run.headSha.slice(0, 7),
          code: "review_finding_post_pending",
          status: "pending",
          message: "GitHub did not confirm the comment in time. Ditto will confirm it shortly.",
          retryAfterMs: 5000,
        },
        202,
      );
    const posted = finding as ReviewFinding & {
      postedBy?: unknown;
      postedAt?: string;
    };
    posted.status = "posted";
    delete (posted as { withheldReason?: string }).withheldReason;
    posted.commentUrl = `https://github.com/${repo?.fullName ?? "owner/repo"}/pull/${run.prNumber}#discussion_r${1_807_000_000 + run.prNumber * 10 + (run.result.findings?.indexOf(finding) ?? 0)}`;
    posted.postedBy = { userId: "uid-pat", name: "Pat Lee" };
    posted.postedAt = now;
    run.summary = summarize(run.result);
    if (repo) recordMarkers(state, repo.fullName, run);
    return json({
      runId: run.id,
      findingId: finding.id,
      commentUrl: posted.commentUrl,
      postedBy: posted.postedBy,
      postedAt: now,
      alreadyPosted: false,
      downgraded: false,
      summaryUpdated: run.result.summary !== undefined,
    });
  }

  if (
    (match = path.match(
      /^\/api\/v5\/review\/runs\/([^/]+)\/findings\/([^/]+)\/(feedback|dismiss)$/,
    ))
  ) {
    // Finding feedback and dismissal (backend#3084, main).
    if (!features.findingFeedback) return problem(404, "Not found");
    const run = runsOf().find((r) => r.id === decodeURIComponent(match![1]!));
    if (!run) return problem(404, "Review not found");
    const finding = run.result.findings?.find((f) => f.id === decodeURIComponent(match![2]!));
    if (!finding) return problem(404, "Finding not found");
    const body = (await request.json().catch(() => ({}))) as {
      verdict?: string;
      note?: string;
      reason?: string;
    };
    const field = (status: number, code: string, name: string, message: string) =>
      json(
        {
          type: "about:blank",
          title: message,
          message,
          code,
          status,
          fields: { [name]: message },
          params: { field: name, problem: message },
        },
        status,
      );
    const now = ctx.nowISO();
    const repo = repoById(run.repositoryId);
    const prKey = `${(repo?.fullName ?? "").toLowerCase()}#${run.prNumber}`;
    const key = `${run.id}:${finding.id}`;
    if (match[3] === "feedback" && method === "POST") {
      if (!["wrong", "not_useful", "useful"].includes(String(body.verdict)))
        return field(
          400,
          "review_feedback_invalid",
          "verdict",
          "Choose whether this finding was wrong, not useful or useful.",
        );
      const note = String(body.note ?? "").trim();
      if (note.length > 1000)
        return field(
          400,
          "review_feedback_invalid",
          "note",
          "Keep the note to 1,000 characters or fewer.",
        );
      const rows = (state.reviewFindingFeedback[key] ??= {});
      rows["uid-pat"] = {
        verdict: String(body.verdict),
        note,
        name: "Pat Lee",
        createdAt: rows["uid-pat"]?.createdAt ?? now,
        updatedAt: now,
      };
      const all = Object.values(rows);
      const count = (v: string) => all.filter((row) => row.verdict === v).length;
      return json({
        runId: run.id,
        findingId: finding.id,
        feedback: {
          mine: String(body.verdict),
          counts: {
            wrong: count("wrong"),
            not_useful: count("not_useful"),
            useful: count("useful"),
          },
        },
      });
    }
    if (!manager)
      return json(
        {
          type: "about:blank",
          title: "Only workspace managers can dismiss findings",
          message: "Only workspace managers can dismiss findings",
          code: "review_dismiss_forbidden",
          status: 403,
        },
        403,
      );
    const marker = markerOf(finding);
    const dismissals = (state.reviewDismissals[prKey] ??= {});
    if (match[3] === "dismiss" && method === "POST") {
      const reason = String(body.reason ?? "").trim();
      if (!reason)
        return field(
          400,
          "review_dismiss_invalid",
          "reason",
          "Say why you are dismissing this finding.",
        );
      if (reason.length > 500)
        return field(
          400,
          "review_dismiss_invalid",
          "reason",
          "Keep the reason to 500 characters or fewer.",
        );
      const already = Boolean(dismissals[marker]);
      dismissals[marker] ??= {
        id: `dsm-${run.id}-${finding.id}`,
        runId: run.id,
        findingId: String(finding.id ?? ""),
        by: { userId: "uid-pat", name: "Pat Lee" },
        at: now,
        reason,
      };
      // As the backend (writeDismissalIntoResult): the stored result carries
      // it too, so the list (overview, KPIs, CSV) sees the dismissal.
      for (const f of run.result.findings ?? [])
        if (markerOf(f) === marker)
          Object.assign(f, {
            dismissed: true,
            dismissedBy: dismissals[marker]!.by,
            dismissedAt: dismissals[marker]!.at,
            dismissReason: dismissals[marker]!.reason,
          });
      const onGitHub = Boolean(finding.commentUrl);
      return json({
        runId: run.id,
        findingId: finding.id,
        githubStatus: onGitHub ? "updated" : "no_thread",
        ...(onGitHub ? { replyUrl: `${finding.commentUrl}-reply` } : {}),
        dismissal: {
          dismissedBy: dismissals[marker]!.by,
          dismissedAt: dismissals[marker]!.at,
          reason: dismissals[marker]!.reason,
        },
        alreadyDismissed: already,
        githubUpdated: onGitHub,
        threadResolved: onGitHub,
      });
    }
    if (match[3] === "dismiss" && method === "DELETE") {
      const active = dismissals[marker];
      const was = Boolean(active);
      delete dismissals[marker];
      // As main (dismiss.go:471 OverlayDismissals, #3094): an undone
      // dismissal leaves no dismissal fields, only `undismissedAt`, and the
      // finding reads as publication left it (undismissForView). Main keeps
      // who undid it in its table but does not send it.
      for (const f of run.result.findings ?? [])
        if (markerOf(f) === marker) {
          const d = f as Record<string, unknown>;
          delete d.dismissed;
          delete d.dismissedBy;
          delete d.dismissedAt;
          delete d.dismissReason;
          delete d.dismissal;
          d.undismissedAt = now;
          undismissForView(f);
        }
      // GitHub is not called: the thread stays resolved and Ditto's reply
      // stays (review_finding_feedback.go:707–711).
      return json({
        runId: run.id,
        findingId: finding.id,
        githubNote: was
          ? `Ditto does not reopen the review thread on GitHub. Unresolve it there if you want it open again. Later reviews of this pull request may post this finding again.${finding.commentUrl ? " Ditto's dismissal reply remains on GitHub." : ""}`
          : "",
        wasDismissed: was,
        dismissed: false,
        ...(was && active ? { undismissedAt: now } : {}),
        ...(was && finding.commentUrl ? { githubReplyUrl: `${finding.commentUrl}-reply` } : {}),
      });
    }
    return problem(405, "Method not allowed");
  }

  if ((match = path.match(/^\/api\/v5\/review\/runs\/([^/]+)\/cancel$/)) && method === "POST") {
    const run = runsOf().find((r) => r.id === decodeURIComponent(match![1]!));
    if (!run) return problem(404, "Review not found");
    if ((run.autofix as ReviewAutofix | undefined)?.state === "ci_proposing")
      return json(
        {
          detail:
            "Ditto is already opening the repair pull request and can no longer cancel it; close the pull request on GitHub if you do not want it.",
          code: "review_repair_proposing",
        },
        409,
      );
    if (run.status === "publishing")
      return json(
        {
          detail: "This review is already being posted to GitHub and can no longer be cancelled.",
          code: "review_publishing",
        },
        409,
      );
    const watch = run.autofix as ReviewAutofix | undefined;
    if (
      run.status !== "queued" &&
      run.status !== "running" &&
      (watch?.state === "ci_pending" || watch?.state === "ci_fixing")
    ) {
      if (features.postFinding && !run.cancelledBy) run.cancelledBy = REQUESTER_CANCEL;
      run.autofix = { ...watch, state: "blocked", blockedReason: "Cancelled from the console" };
      return json(
        { runId: run.id, status: run.status, cancelRequested: true, watchCancelled: true },
        200,
      );
    }
    if (run.status !== "queued" && run.status !== "running")
      return json({ detail: "This review has already finished.", code: "review_finished" }, 409);
    const now = ctx.nowISO();
    // CONTRACT.md "Cancelled by" (backend#3082, main): the first
    // manager to cancel an attempt is kept.
    if (features.postFinding && !run.cancelledBy) run.cancelledBy = REQUESTER_CANCEL;
    if (run.status === "queued") {
      // A queued run stops at once.
      run.status = "cancelled";
      run.error = "Cancelled from the console";
      run.finishedAt = now;
      delete state.reviewProgress[run.id];
    } else {
      // A running one is flagged; its worker stops it within about a minute.
      run.cancelRequested = true;
      state.reviewCancels[run.id] = Date.parse(now);
    }
    return json({ runId: run.id, status: run.status, cancelRequested: true }, 200);
  }

  if ((match = path.match(/^\/api\/v5\/review\/runs\/([^/]+)\/retry$/)) && method === "POST") {
    const run = runsOf().find((r) => r.id === decodeURIComponent(match![1]!));
    if (!run) return problem(404, "Review not found");
    if (
      run.status !== "failed" &&
      run.status !== "partial" &&
      run.status !== "cancelled" &&
      run.status !== "skipped"
    )
      return problem(
        400,
        features.spendControls
          ? "Only failed, partial, cancelled or skipped reviews can be retried."
          : "Only failed, partial or cancelled reviews can be retried.",
      );
    // Backend main's RetryReviewPublication: a failed publication of a
    // finished review posts the stored result again, with no engine call, no
    // new attempt and no charge.
    if (
      run.status === "failed" &&
      /does not pay for it again/i.test(run.error ?? "") &&
      (Array.isArray(run.result?.findings) || run.result?.summary)
    ) {
      // #3082 (main): a sub-entry of the current attempt, with no
      // number, result or spend of its own.
      if (features.postFinding) {
        const current = tallyOf(run).replaced + 1;
        run.attempts = [
          ...archived(run),
          ...republishesOf(run),
          {
            attempt: current,
            republishOf: current,
            republished: true,
            status: run.status,
            error: run.error,
            startedAt: ctx.nowISO(),
            finishedAt: ctx.nowISO(),
            ...(run.cancelledBy ? { cancelledBy: run.cancelledBy } : {}),
          } as ReviewRunAttempt,
        ];
        run.attempts = [...archived(run).slice(-5), ...republishesOf(run).slice(-3)];
        delete run.cancelledBy;
      }
      run.status = "completed";
      run.error = "";
      run.trigger = "manual";
      run.finishedAt = ctx.nowISO();
      const repo = repoById(run.repositoryId);
      if (repo) {
        run.reviewUrl = `https://github.com/${repo.fullName}/pull/${run.prNumber}#pullrequestreview-${1_920_000_000 + run.prNumber}`;
        recordMarkers(state, repo.fullName, run);
      }
      return json({ status: run.status, reusedResult: true }, 202);
    }
    // A console retry is recorded as manual: it never autofixes on its own.
    restartRun(state, ctx, run, "manual");
    return json({ status: run.status }, 202);
  }

  if (
    (match = path.match(/^\/api\/v5\/review\/repositories\/([^/]+)\/pentest$/)) &&
    method === "GET"
  ) {
    const repo = repoById(decodeURIComponent(match[1]!));
    if (!repo) return problem(404, "Repository not found");
    return json({
      policy: {
        repositoryId: repo.id,
        fullName: repo.fullName,
        memoryKgId: "",
        pentestEnabled: false,
        pentestMode: "local_sandbox",
        pentestVerifiedOrigins: [],
      },
      runs: [],
    });
  }

  if (
    (match = path.match(/^\/api\/v5\/review\/repositories\/([^/]+)\/pulls$/)) &&
    method === "GET"
  ) {
    const repo = repoById(decodeURIComponent(match[1]!));
    if (!repo) return problem(404, "Repository not found");
    return json({ pulls: (state.reviewPulls[repo.fullName] ?? []).slice(0, 100) });
  }

  if (
    (match = path.match(/^\/api\/v5\/review\/repositories\/([^/]+)\/pulls\/(\d+)\/review$/)) &&
    method === "POST"
  ) {
    const repo = repoById(decodeURIComponent(match[1]!));
    if (!repo) return problem(404, "Repository not found");
    const number = Number(match[2]);
    // Backend (api/v5/review.go ReviewPullNow): a paused repository is not
    // reviewed on request either, before GitHub is asked about the PR.
    if (!repo.enabled) return problem(409, "Resume reviews for this repository first.");
    const pull = (state.reviewPulls[repo.fullName] ?? []).find((p) => p.number === number);
    if (!pull) return problem(404, `Pull request #${number} is not open in ${repo.fullName}`);
    // A review of a head that already has a run re-runs that run (the backend's
    // ON CONFLICT): the earlier review becomes an attempt, its spend stays.
    const same = state.reviewRuns.find(
      (r) => r.repositoryId === repo.id && r.prNumber === number && r.headSha === pull.headSha,
    );
    if (
      same &&
      (same.status === "queued" || same.status === "running" || same.status === "publishing")
    ) {
      if (same.status === "queued" && same.trigger !== "mention") same.trigger = "manual";
      return json({ runId: same.id, status: same.status }, 202);
    }
    if (same) {
      const already =
        same.status === "completed" || same.status === "partial"
          ? {
              runId: same.id,
              finishedAt: same.finishedAt ?? null,
              chargedCredits: same.chargedCredits ?? 0,
              attempt: tallyOf(same).replaced + 1,
            }
          : undefined;
      restartRun(state, ctx, same, "manual");
      return json(
        { runId: same.id, status: same.status, ...(already ? { alreadyReviewed: already } : {}) },
        202,
      );
    }
    const now = ctx.nowISO();
    const run: ReviewRun = {
      id: ctx.uuid(),
      repositoryId: repo.id,
      prNumber: number,
      headSha: pull.headSha,
      // The PR's base: the one an earlier run recorded, else a stable stand-in.
      baseSha:
        state.reviewRuns.find(
          (r) =>
            r.prNumber === number &&
            r.baseSha &&
            repoById(r.repositoryId)?.fullName === repo.fullName,
        )?.baseSha ?? fakeSha(`${repo.fullName}#${number}-base`),
      status: "queued",
      error: "",
      reviewUrl: "",
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      chargedCredits: 0,
      creditsPerDollar: 1_000_000_000,
      trigger: "manual",
      prTitle: pull.title,
      prAuthor: pull.author,
      autofix: {},
      result: {},
      summary: summarize({}),
      ...(state.reviewFeatures.runSettings
        ? { settings: runSnapshot(repo, endpointModel(state, repo)) }
        : {}),
    };
    if (state.reviewFeatures.spendControls) run.requestedBy = REQUESTER;
    state.reviewRuns.unshift(run);
    const skip = preflight(state, repo, Date.parse(now));
    if (skip) {
      skipRun(run, skip, now);
      return json({ runId: run.id, status: "skipped" }, 202);
    }
    state.reviewProgress[run.id] = Date.parse(now);
    state.reviewRunModels[run.id] = String(
      ctx.endpoints.find((e) => e.id === repo.endpointId)?.model ?? "",
    );
    return json({ runId: run.id }, 202);
  }

  if (path === "/api/v5/review/endpoint" && method === "POST") {
    // The backend finds this workspace's Review endpoint by its slug.
    const existing = ctx.endpoints.find(
      (e) =>
        (e.slug === "ditto-review" || e.slug.startsWith("ditto-review-")) &&
        (e.companyId ?? "") === companyId,
    );
    if (existing) return json(ctx.endpointView(existing));
    const forwarded = new Request(new URL("/api/v5/inference/endpoints", request.url), {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify({
        // The backend's CreateReviewEndpoint payload, field for field.
        name: "Ditto Review",
        slug: `ditto-review-${companyId || "personal"}`,
        model: "z-ai/glm-5.3-flash",
        routingMode: "cheap",
        recallEnabled: false,
        recordEnabled: true,
        recordTrace: false,
        recordAttachments: false,
        contextCompaction: "off",
        speculativeCompaction: "off",
        codeMode: false,
        tools: [],
        kindRoutes: {},
        providerOptions: { reasoning_effort: "low" },
        // The backend's default monthly limit on a new Review endpoint.
        spendLimitTokens: 20 * 1_000_000_000,
        spendPeriod: "monthly",
        companyId,
        kgId: companyId
          ? ctx.companies.find((c) => c.id === companyId)?.mainKgID
          : "user_memories_" + ctx.user.userID,
      }),
    });
    return ctx.forward(forwarded);
  }

  if (path === "/api/v5/review/repositories" && method === "PUT") {
    const raw = await request.text();
    const requestLimit = features.skipRules ? REVIEW_LIMITS.requestBytes : REQUEST_LIMIT;
    if (new TextEncoder().encode(raw).length > requestLimit) return problem(400, "invalid request");
    let input: Input;
    try {
      input = JSON.parse(raw) as Input;
    } catch {
      return problem(400, "invalid request");
    }
    if (!input || typeof input.fullName !== "string") return problem(400, "invalid repository");
    input.fullName = input.fullName.trim();
    // Omitted v2 settings keep the saved row's values.
    const saved0 = selected.find(
      (r) =>
        r.fullName.toLowerCase() ===
        String(input.fullName ?? "")
          .trim()
          .toLowerCase(),
    );
    if (input.enabled !== false) {
      // One active registration per GitHub repository (production's unique
      // index review_repositories_enabled_repo): a second workspace gets a
      // 409. The workspace is named only in params, only to its members.
      const elsewhere = state.reviewRepositories.find(
        (r) =>
          r.fullName.toLowerCase() === String(input.fullName ?? "").toLowerCase() &&
          (r.companyId ?? "") !== companyId &&
          r.enabled,
      );
      if (elsewhere) {
        if (!features.spendControls)
          // Backend main: the unique index review_repositories_enabled_repo,
          // answered with the default code and no params.
          return json(
            {
              type: "about:blank",
              title: "This repository already has an active Ditto Review configuration.",
              code: "conflict",
              status: 409,
            },
            409,
          );
        const member = elsewhere.companyId
          ? ctx.companies.find((c) => c.id === elsewhere.companyId)
          : undefined;
        const workspace = elsewhere.companyId
          ? member
            ? String(member.name ?? "")
            : ""
          : "your personal workspace";
        return json(
          {
            type: "about:blank",
            title: DUPLICATE_REPOSITORY_TEXT,
            message: DUPLICATE_REPOSITORY_TEXT,
            code: "review_repository_elsewhere",
            status: 409,
            ...(workspace ? { params: { workspace } } : {}),
          },
          409,
        );
      }
      // main's unique-violation path (another workspace enabled it between
      // the check and the save): the same code, never params.workspace.
      const racing = state.reviewRepositories.find(
        (r) =>
          (r as { simEnableRace?: boolean }).simEnableRace &&
          r.fullName.toLowerCase() === String(input.fullName ?? "").toLowerCase() &&
          (r.companyId ?? "") !== companyId,
      );
      if (racing && features.spendControls) {
        racing.enabled = true;
        delete (racing as { simEnableRace?: boolean }).simEnableRace;
        return json(
          {
            type: "about:blank",
            title: DUPLICATE_REPOSITORY_TEXT,
            message: DUPLICATE_REPOSITORY_TEXT,
            code: "review_repository_elsewhere",
            status: 409,
          },
          409,
        );
      }
    }
    if (
      features.spendControls &&
      "monthlyBudgetUsd" in input &&
      input.monthlyBudgetUsd !== null &&
      !(
        typeof input.monthlyBudgetUsd === "number" &&
        input.monthlyBudgetUsd >= 1 &&
        input.monthlyBudgetUsd <= 100_000
      )
    )
      // The backend keeps validation detail server-side (AddMessage).
      return problem(400, "invalid Ditto Review configuration");
    if (
      features.spendControls &&
      typeof input.monthlyBudgetUsd === "number" &&
      input.monthlyBudgetUsd * 100 < Number(input.budgetCents ?? saved0?.budgetCents ?? 100)
    )
      // CONTRACT.md "Spend controls": at least one review's budget, a 400 with fields.
      return json(
        {
          type: "about:blank",
          title: "invalid Ditto Review configuration",
          code: "bad_request",
          status: 400,
          fields: {
            monthlyBudgetUsd: `Use a monthly review budget of at least one review's budget (${usd2(Number(input.budgetCents ?? saved0?.budgetCents ?? 100) / 100)}), or none.`,
          },
        },
        400,
      );
    const supportedInput = { ...input };
    if (!features.skipRules) delete supportedInput.skipRules;
    const { value, error } = normalizeInput(supportedInput, saved0, features.skipRules);
    if (!value) return problem(400, error ?? "invalid Ditto Review configuration");
    const ep = ctx.endpoints.find(
      (e) => e.id === value.endpointId && (e.companyId ?? "") === companyId,
    );
    if (!ep)
      return problem(
        400,
        "Select an endpoint belonging to this workspace, without an app billing override.",
      );
    const existing = selected.find(
      (r) => r.fullName.toLowerCase() === value.fullName.toLowerCase(),
    );
    // Main (#3080 `settingsRevision`): a save from a stale revision
    // is refused with the stored settings, never merged silently.
    if (
      features.settingsRevision &&
      input.ifRevision !== undefined &&
      (existing
        ? Number(input.ifRevision) !== Number(existing.revision ?? 0)
        : // A repository that does not exist is never created from N > 0.
          Number(input.ifRevision) > 0)
    ) {
      const text =
        "These settings were changed in another tab or by someone else. Review the current settings, then save again.";
      return json(
        {
          type: "about:blank",
          title: text,
          message: text,
          code: "review_settings_conflict",
          status: 409,
          params: {
            problem: text,
            revision: Number(existing?.revision ?? 0),
            ...(existing ? { current: repoView(existing) } : {}),
          },
        },
        409,
      );
    }
    // resolveFixedThreads (main, #3066): a non-boolean is a 400; omitted,
    // the saved value stays, and a new repository gets true. Backend main
    // does not know the field and drops it, like Go's decoder.
    if (
      features.resolveFixedThreads &&
      "resolveFixedThreads" in input &&
      typeof input.resolveFixedThreads !== "boolean"
    )
      return problem(400, "resolveFixedThreads must be a boolean");
    // backend#3118 (api/v5/review.go:466): a bad severity names its field; a
    // non-boolean is a 400; omitted, the saved value stays.
    if ("reviewVerdicts" in input && typeof input.reviewVerdicts !== "boolean")
      return problem(400, "reviewVerdicts must be a boolean");
    if (features.fastMode && "fastMode" in input && typeof input.fastMode !== "boolean")
      return problem(400, "fastMode must be a boolean");
    if (
      features.efficientMode &&
      "efficientMode" in input &&
      typeof input.efficientMode !== "boolean"
    )
      return problem(400, "efficientMode must be a boolean");
    if (
      features.contributorApproval &&
      "contributorApproval" in input &&
      (typeof input.contributorApproval !== "string" ||
        !["auto", "off", "first_time_contributors", "all_outside_collaborators"].includes(
          input.contributorApproval,
        ))
    )
      return problem(
        400,
        "Contributor approval must be auto, off, first_time_contributors or all_outside_collaborators.",
      );
    if (
      "blockingSeverity" in input &&
      !["low", "medium", "high", "critical"].includes(String(input.blockingSeverity))
    )
      return json(
        {
          type: "about:blank",
          title: "Blocking severity must be low, medium, high or critical.",
          message: "Blocking severity must be low, medium, high or critical.",
          code: "invalid_review_settings",
          status: 400,
          params: { field: "blockingSeverity" },
        },
        400,
      );
    const verdicts = {
      ...(typeof input.reviewVerdicts === "boolean"
        ? { reviewVerdicts: input.reviewVerdicts }
        : existing
          ? {}
          : { reviewVerdicts: false }),
      ...("blockingSeverity" in input
        ? { blockingSeverity: input.blockingSeverity }
        : existing
          ? {}
          : { blockingSeverity: "high" }),
    };
    const cap =
      features.spendControls && "monthlyBudgetUsd" in input
        ? { monthlyBudgetUsd: input.monthlyBudgetUsd as number | null }
        : features.spendControls && !existing
          ? { monthlyBudgetUsd: null }
          : {};
    const resolve = !features.resolveFixedThreads
      ? {}
      : typeof input.resolveFixedThreads === "boolean"
        ? { resolveFixedThreads: input.resolveFixedThreads }
        : existing
          ? {}
          : { resolveFixedThreads: true };
    // Monotonic, never derived from the list length: a delete must not let the
    // next repository reuse an id.
    const repoId = existing?.repoId ?? state.reviewNextRepoId++;
    const saved: ReviewRepository = {
      ...(existing ?? {
        id: ctx.uuid(),
        createdAt: ctx.nowISO(),
        lastPolledAt: null,
        lastError: "",
      }),
      ...value,
      ...resolve,
      ...verdicts,
      // A backend without fast mode ignores the field, as Go's decoder does.
      ...(!features.fastMode
        ? {}
        : typeof input.fastMode === "boolean"
          ? { fastMode: input.fastMode }
          : existing
            ? {}
            : { fastMode: false }),
      ...(!features.efficientMode
        ? {}
        : typeof input.efficientMode === "boolean"
          ? { efficientMode: input.efficientMode }
          : existing
            ? {}
            : { efficientMode: true }),
      ...(!features.contributorApproval
        ? {}
        : typeof input.contributorApproval === "string"
          ? { contributorApproval: input.contributorApproval }
          : existing
            ? {}
            : { contributorApproval: "auto" as const }),
      ...cap,
      repoId,
      companyId: companyId || null,
      updatedAt: ctx.nowISO(),
      // A new repository starts at 1; every save adds one.
      revision: existing ? Number(existing.revision ?? 0) + 1 : 1,
    } as ReviewRepository;
    if (existing) Object.assign(existing, saved);
    else state.reviewRepositories.push(saved);
    return json(repoView(existing ?? saved));
  }

  if ((match = path.match(/^\/api\/v5\/review\/repositories\/([^/]+)$/)) && method === "DELETE") {
    const id = decodeURIComponent(match[1]!);
    const index = state.reviewRepositories.findIndex((r) => r.id === id && inScope(r));
    if (index >= 0) {
      const [gone] = state.reviewRepositories.splice(index, 1);
      // Ditto's comments stay on GitHub whatever happens to the runs.
      for (const run of state.reviewRuns.filter((r) => r.repositoryId === id))
        recordMarkers(state, gone!.fullName, run);
      if (features.removedRepositories) state.reviewRemovedRepositories.push(gone!);
      else {
        // Backend main: review_runs.repository_id ON DELETE CASCADE.
        for (let i = state.reviewRuns.length - 1; i >= 0; i -= 1)
          if (state.reviewRuns[i]!.repositoryId === id) state.reviewRuns.splice(i, 1);
        for (const runId of Object.keys(state.reviewProgress))
          if (!state.reviewRuns.some((r) => r.id === runId)) delete state.reviewProgress[runId];
      }
    }
    return json(undefined, 204);
  }

  return problem(404, "not found");
}
