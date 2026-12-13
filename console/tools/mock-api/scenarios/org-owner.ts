import { runSnapshot, summarize } from "../review";
import { verdictFor } from "../reviewSim";
import { markerOf } from "../../../packages/features/src/review/model";
import type { ReviewRun } from "../../../packages/api-client/src/review";
import type { Scenario } from "./types";

export const OMNI = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
export const ACME_APP = "acme-assistant-x9k2";
/** Seeded first-party "Ditto" parent app with Social and Translation child Dittos. */
export const DITTO_APP = "ditto-core-8a1f";
/** Child of DITTO_APP: `@omniaura/ditto/translation`. */
export const DITTO_TRANSLATION = "ditto-translation-9e4d";
/** Pat's standalone personal Ditto. */
export const SIDE_PROJECT = "side-project-3f";

/**
 * #3084 across two reviews of one PR (router-api #480, from #474's finding):
 * a manager dismissed a posted finding of the first review, and the second
 * review withheld the same issue as `dismissed` with a `dismissal` link and
 * no comment of its own, as publication stores it (the list never carries
 * the detail's overlay).
 */
function seedDismissedThenReviewed(state: Parameters<Scenario["build"]>[0]) {
  const template = state.reviewRuns.find((run) => run.id === "rv-run-474");
  const finding = template?.result?.findings?.find((f) => f.status === "posted");
  if (!template || !finding) return;
  const repo = state.reviewRepositories.find((r) => r.id === template.repositoryId);
  if (!repo) return;
  const pull = `https://github.com/${repo.fullName}/pull/480`;
  const created = Date.parse(template.createdAt) + 4 * 3_600_000;
  const iso = (ms: number) => new Date(ms).toISOString();
  const first = structuredClone(template) as ReviewRun;
  Object.assign(first, {
    id: "rv-run-480a",
    prNumber: 480,
    prTitle: "Alert on spend per key",
    headSha: "480a0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6071",
    createdAt: iso(created),
    startedAt: iso(created + 30_000),
    finishedAt: iso(created + 300_000),
    reviewUrl: `${pull}#pullrequestreview-2300000480`,
    autofix: {},
  });
  const dismissedAt = iso(created + 2 * 3_600_000);
  const by = { userId: "uid-pat", name: "Pat Lee" };
  const reason = "Cents are converted upstream in this service; not a bug here.";
  const own = first.result!.findings!.find((f) => f.id === finding.id)!;
  Object.assign(own, {
    commentUrl: `${pull}#discussion_r1806480001`,
    dismissed: true,
    dismissedBy: by,
    dismissedAt,
    dismissReason: reason,
  });
  const second = structuredClone(first) as ReviewRun;
  const later = created + 20 * 3_600_000;
  Object.assign(second, {
    id: "rv-run-480b",
    headSha: "480b1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f607182",
    createdAt: iso(later),
    startedAt: iso(later + 30_000),
    finishedAt: iso(later + 300_000),
    reviewUrl: `${pull}#pullrequestreview-2300000480`,
  });
  const again = second.result!.findings!.find((f) => f.id === finding.id)!;
  for (const key of ["dismissed", "dismissedBy", "dismissedAt", "dismissReason", "commentUrl"])
    delete (again as Record<string, unknown>)[key];
  Object.assign(again, {
    status: "withheld",
    withheldReason: "dismissed",
    // #3094: what this publication gave it (posted: a threshold would not
    // have withheld it), so an undo reads it as `undismissed`.
    beforeDismissal: { status: "posted" },
    dismissal: {
      id: "dsm-480",
      runId: first.id,
      findingId: own.id,
      dismissedBy: by,
      dismissedAt,
      reason,
    },
  });
  state.reviewRuns.push(first, second);
  // #480 is open at the later review's head, so a manager can act on it.
  (state.reviewPulls[repo.fullName] ??= []).push({
    number: 480,
    title: "Alert on spend per key",
    author: String(template.prAuthor ?? "pat-lee"),
    draft: false,
    headSha: String(second.headSha),
    baseRef: "main",
    updatedAt: String(second.finishedAt ?? second.createdAt),
    url: pull,
  });
  state.reviewRuns.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  (state.reviewDismissals[`${repo.fullName.toLowerCase()}#480`] ??= {})[markerOf(own)] = {
    id: "dsm-480",
    runId: first.id,
    findingId: String(own.id ?? ""),
    by,
    at: dismissedAt,
    reason,
  };
}

/**
 * Resolve-on-fix (#3066, codereview/resolve_threads.go:35-44) across three
 * reviews of router-api #485 (closed since): the first posts a finding; the
 * second no longer finds it and its recheck says fixed (confidence >= 0.8),
 * so Ditto resolves that thread; the third finds the issue again, linked to
 * the same thread (a duplicate of it), so Ditto reopens it.
 */
function seedResolvedThenReopened(state: Parameters<Scenario["build"]>[0]) {
  const template = state.reviewRuns.find((run) => run.id === "rv-run-474");
  const finding = template?.result?.findings?.find((f) => f.status === "posted");
  const repo = state.reviewRepositories.find((r) => r.id === template?.repositoryId);
  if (!template || !finding || !repo) return;
  const pull = `https://github.com/${repo.fullName}/pull/485`;
  const thread = `${pull}#discussion_r1806485001`;
  const start = Date.parse(template.createdAt) + 30 * 60_000;
  const iso = (ms: number) => new Date(ms).toISOString();
  const recheck = (verdict: string, evidence: string) => ({
    id: String(finding.id ?? ""),
    marker: markerOf(finding),
    path: finding.path,
    verdict,
    evidence,
    confidence: 0.92,
  });
  const make = (
    id: string,
    hours: number,
    head: string,
    review: number,
    findings: NonNullable<ReviewRun["result"]["findings"]>,
    extra: Partial<ReviewRun["result"]>,
  ) => {
    const run = structuredClone(template) as ReviewRun;
    const at = start + hours * 3_600_000;
    Object.assign(run, {
      id,
      prNumber: 485,
      prTitle: "Cache rate-limit buckets per key",
      headSha: head,
      createdAt: iso(at),
      startedAt: iso(at + 30_000),
      finishedAt: iso(at + 300_000),
      reviewUrl: `${pull}#pullrequestreview-${review}`,
      autofix: {},
    });
    delete (run as { attempts?: unknown }).attempts;
    run.result = { ...run.result, findings, ...extra };
    run.summary = summarize(run.result);
    return run;
  };
  const first = make(
    "rv-run-485a",
    0,
    "485a0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6071",
    2300000485,
    [{ ...finding, commentUrl: thread }],
    {},
  );
  const second = make(
    "rv-run-485b",
    6,
    "485b1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f607182",
    2300000486,
    [],
    {
      rechecks: [
        recheck(
          "fixed",
          "The bucket is refilled before the limit is checked, so the burst no longer passes.",
        ),
      ],
      resolvedThreads: 1,
    },
  );
  const third = make(
    "rv-run-485c",
    20,
    "485c2e3f4a5b6c7d8e9f0a1b2c3d4e5f60718293",
    2300000487,
    [{ ...finding, status: "duplicate", commentUrl: thread }],
    {
      rechecks: [recheck("still_present", "The refill moved back after the check in this push.")],
      reopenedThreads: 1,
    },
  );
  state.reviewRuns.push(first, second, third);
  state.reviewRuns.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/**
 * Review verdicts (backend#3118): three reviews that ran with the setting on
 * (their snapshots say so), each with the verdict main's rule gives
 * (verdictFor, codereview/verdict.go:20-40): #482 posted a critical finding
 * (changes requested), #1301 is partial (no verdict: incomplete), and #485's
 * second review found nothing blocking (approved).
 */
function seedVerdicts(state: Parameters<Scenario["build"]>[0]) {
  for (const id of ["rv-run-482", "rv-run-1301", "rv-run-485b"]) {
    const run = state.reviewRuns.find((r) => r.id === id);
    const repo = state.reviewRepositories.find((r) => r.id === run?.repositoryId);
    if (!run || !repo) continue;
    run.settings = {
      ...(run.settings ?? runSnapshot(repo)),
      reviewVerdicts: true,
      blockingSeverity: "high",
    };
    const pull = `https://github.com/${repo.fullName}/pull/${run.prNumber}`;
    Object.assign(
      run.result,
      verdictFor(
        run.result.findings ?? [],
        run.settings as Partial<typeof repo>,
        run.status === "completed",
        `${pull}#pullrequestreview-${2_400_000_000 + run.prNumber}`,
      ),
    );
  }
}

/**
 * Backend main as org-owner sees it (#3075 spend controls, #3080 snapshots,
 * #3082 posting, #3084 feedback and dismissal, #3094 undo, #3066
 * resolve-on-fix): the seeds those need. Everything else stays base.
 */
function mainReviewWorld(state: Parameters<Scenario["build"]>[0]) {
  seedDismissedThenReviewed(state);
  seedResolvedThenReopened(state);
  // The unique-index race (review.go pgerr.IsUniqueViolation): a workspace
  // Pat isn't in re-enables omniaura/mobile-app between the check and the
  // save, so adding it answers review_repository_elsewhere with no
  // params.workspace, and the console shows the message.
  state.reviewRepositories.push({
    ...structuredClone(state.reviewRepositories[0]!),
    id: "rv-repo-acme-mobile",
    companyId: "acme-not-a-member",
    fullName: "omniaura/mobile-app",
    repoId: 7106,
    enabled: false,
    simEnableRace: true,
  } as (typeof state.reviewRepositories)[number]);
  // Every run started with its repository's seeded settings (a snapshot).
  for (const run of state.reviewRuns) {
    const repo = state.reviewRepositories.find((r) => r.id === run.repositoryId);
    if (!repo) continue;
    run.settings ??= runSnapshot(repo);
    if (Array.isArray(run.attempts))
      for (const attempt of run.attempts) attempt.settings ??= runSnapshot(repo);
  }
  // Spend controls: every repository has a monthly cap field (none set).
  for (const repo of state.reviewRepositories) repo.monthlyBudgetUsd ??= null;
  // requestedBy on every trigger but poll (CONTRACT.md "Spend controls"):
  // a mention names its GitHub commenter, a console start its Ditto user.
  const requester = (trigger: string | undefined, author: string | undefined) =>
    trigger === "mention"
      ? { kind: "github", login: author || "pat-lee" }
      : trigger === "manual"
        ? { kind: "ditto", userId: "uid-pat", name: "Pat Lee" }
        : undefined;
  for (const run of state.reviewRuns) {
    const by = requester(run.trigger, run.prAuthor);
    if (by && !run.requestedBy) run.requestedBy = by;
    if (Array.isArray(run.attempts))
      for (const attempt of run.attempts) {
        const earlier = requester(String(attempt.trigger ?? ""), run.prAuthor);
        if (earlier && !attempt.requestedBy) attempt.requestedBy = earlier;
      }
  }
  // After the snapshots: verdicts belong to runs that ran with the setting on.
  seedVerdicts(state);
  return state;
}

export const adminOrgRoutes = (companyId: string) => [
  "/",
  "/inbox",
  "/spend",
  `/orgs/${companyId}`,
  `/orgs/${companyId}/people`,
  `/orgs/${companyId}/dittos`,
  `/orgs/${companyId}/dittos/${DITTO_APP}`,
  `/orgs/${companyId}/dittos/${DITTO_TRANSLATION}`,
  `/orgs/${companyId}/access`,
  `/orgs/${companyId}/billing`,
  `/orgs/${companyId}/settings`,
];

export const developerPersonalRoutes = [
  "/",
  "/endpoints",
  "/endpoints/__first_endpoint__",
  "/apps",
  "/dittos",
  `/dittos/${SIDE_PROJECT}`,
  "/agents",
  "/keys",
  "/mcp",
  "/approvals",
  "/review",
  "/credits",
  "/move",
];

/** Where each console lists Dittos, for the row-actions interaction smoke. */
export const dittosRoute = (companyId: string) => ({
  admin: `/orgs/${companyId}/dittos`,
  developer: "/dittos",
});

/** The base fixtures: Pat owns Omni Aura, is a member of Klyro Labs, and has a personal workspace. */
export const orgOwner: Scenario = {
  name: "org-owner",
  label: "Org owner",
  description:
    "Pat owns Omni Aura (members, invites, domains, join links, MCP requests, main graph, Acme and Ditto parent apps with child Dittos such as Social and Translation, endpoints with keys and sessions, provider keys, credits and allowances), is a member of Klyro Labs, and has a personal workspace.",
  qa: {
    workspace: { admin: { kind: "company", companyId: OMNI }, developer: { kind: "personal" } },
    dittosRoute: dittosRoute(OMNI),
    routes: {
      admin: [
        ...adminOrgRoutes(OMNI),
        `/orgs/${OMNI}/dittos?q=translation`,
        `/orgs/${OMNI}/dittos?create=${DITTO_APP}`,
        "/join/tok-omni-1",
      ],
      developer: [
        ...developerPersonalRoutes,
        `/apps/${ACME_APP}`,
        `/keys?company=${OMNI}`,
        // The manage path: an owner sees the connect affordance and the
        // per-connection controls.
        `/mcp?company=${OMNI}`,
        // Pending approvals for the organization, including the grouped pair
        // from one run_code script.
        `/approvals?company=${OMNI}`,
        `/review?company=${OMNI}`,
        // Ditto Review run detail (Go autofix run, TypeScript run, a v1 row)
        // and a repository's full settings.
        "/review/runs/rv-run-482",
        "/review/runs/rv-run-1307",
        "/review/runs/rv-run-468",
        "/review/repositories/rv-repo-router-api",
        `/review/runs/rv-run-b57?company=${OMNI}`,
        `/credits?company=${OMNI}`,
        `/endpoints?company=${OMNI}`,
        // The endpoint's own catalog, and the approval policy that decides
        // what happens when it calls something dangerous.
        "/endpoints/__first_org_endpoint__?tab=tools",
        "/endpoints/__first_org_endpoint__?tab=access",
      ],
    },
  },
  build: (base) => mainReviewWorld(base),
};
