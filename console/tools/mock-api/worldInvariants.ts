/**
 * The simulator's worlds must be internally consistent: every contradiction
 * a QA round found between two screens started as fixture data no backend
 * could produce. `worldViolations` states each rule backend main and the
 * engine keep, and `world-invariants.test.ts` runs it over every scenario.
 * `reconcileWorld` derives the figures that are sums of others (an
 * endpoint's spend), so they can't drift from what they sum.
 */
import type {
  ReviewFinding,
  ReviewRepository,
  ReviewResult,
  ReviewRun,
  ReviewRunAttempt,
} from "../../packages/api-client/src/review";
import {
  SEVERITIES,
  markerOf,
  pathIncluded,
  severityForPath,
  severityRank,
  spendLines,
  summaryPath,
} from "../../packages/features/src/review/model";
import type { MockState } from "./fixtures";

type Endpoint = MockState["endpoints"][number];

const monthStart = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

/** Earlier attempts by run id, as the console reads them. */
const attemptsById = (runs: readonly ReviewRun[]) =>
  Object.fromEntries(
    runs.map((run) => [
      run.id,
      (Array.isArray(run.attempts) ? run.attempts : []) as ReviewRunAttempt[],
    ]),
  );

/** Review spend billed this month (UTC) by the repositories on an endpoint, in credits. */
export function reviewCreditsThisMonth(world: MockState, endpointId: string, now: number): number {
  const repos = new Set(
    world.reviewRepositories.filter((r) => r.endpointId === endpointId).map((r) => r.id),
  );
  const runs = world.reviewRuns.filter((run) => repos.has(run.repositoryId));
  const lines = spendLines(runs, {}, attemptsById(runs), monthStart(now), now + 1);
  // The same micro-dollars the console sums, in the endpoint's credits.
  return Math.round(lines.reduce((sum, line) => sum + (line.costUsd || 0), 0) * 1e9);
}

type LedgerRow = MockState["usageLedger"][number];

/**
 * Ditto Review's billed runs as company_spend rows (backend main
 * SummarizeCompanySpend reads company_spend, company_credits.go:454): one per
 * run charged in [since, until), on its repository's endpoint. The one source
 * the Credits & Usage page and the endpoint's spend both read.
 */
export function reviewSpendRows(
  world: MockState,
  since: number,
  until: number,
  companyId?: string,
): LedgerRow[] {
  const rows: LedgerRow[] = [];
  for (const repo of world.reviewRepositories) {
    if (companyId !== undefined && (repo.companyId ?? "") !== companyId) continue;
    const endpoint = (world.endpoints as Endpoint[]).find((e) => e.id === repo.endpointId);
    if (!endpoint) continue;
    const runs = world.reviewRuns.filter((run) => run.repositoryId === repo.id);
    const lines = spendLines(runs, {}, attemptsById(runs), since, until);
    const credits = Math.round(lines.reduce((sum, line) => sum + (line.costUsd || 0), 0) * 1e9);
    if (!credits) continue;
    // The tokens behind that spend (round 17: the row read 0 → 0), from the
    // results of the runs billed in the window.
    const billed = new Set(
      lines.filter((line) => (line.costUsd || 0) > 0).map((line) => line.runId),
    );
    const tokens = (field: "inputTokens" | "outputTokens") =>
      runs
        .filter((run) => billed.has(run.id))
        .reduce((sum, run) => sum + Number(run.result?.[field] ?? 0), 0);
    rows.push({
      member: "ditto-review",
      endpoint: String(endpoint.slug),
      provider: "openrouter",
      leg: "ditto",
      calls: billed.size,
      dittoTokens: credits,
      listPriceTokens: credits,
      promptTokens: tokens("inputTokens"),
      completionTokens: tokens("outputTokens"),
    });
  }
  return rows;
}

/** An endpoint's billed spend in [since, until): its ledger traffic plus Ditto Review's. */
export function endpointSpendCredits(
  world: MockState,
  endpointId: string,
  since: number,
  until: number,
): number {
  const endpoint = (world.endpoints as Endpoint[]).find((e) => e.id === endpointId);
  if (!endpoint) return 0;
  const slug = String(endpoint.slug);
  const ledger = (world.usageLedger ?? [])
    .filter((row) => row.endpoint === slug && row.leg !== "byok" && row.member !== "ditto-review")
    .reduce((sum, row) => sum + row.dittoTokens, 0);
  const reviews = reviewSpendRows(world, since, until)
    .filter((row) => row.endpoint === slug)
    .reduce((sum, row) => sum + row.dittoTokens, 0);
  return ledger + reviews;
}

/**
 * An endpoint's spend is all its traffic: never less than the reviews billed
 * to it this period (round 13 copy D1: "$1.57 all traffic" beside $1.72 of
 * review spend). Derived after a scenario builds its world.
 */
export function reconcileWorld(world: MockState, now: number): MockState {
  // Round 16 manager H: an endpoint's spend this month is exactly what the
  // Credits & Usage page bills to it for the same window, from one ledger.
  for (const endpoint of world.endpoints as Endpoint[]) {
    // Round 18 manager H: every endpoint, not only review endpoints — a
    // hand-set figure on Endpoints disagreed with Credits & Usage.
    endpoint.spentTokens = endpointSpendCredits(
      world,
      String(endpoint.id),
      monthStart(now),
      now + 1,
    );
  }
  return world;
}

const names = (entries: unknown[] | undefined) =>
  (entries ?? [])
    .map((e) =>
      typeof e === "string"
        ? e
        : e && typeof e === "object" && "path" in e
          ? String((e as { path: unknown }).path)
          : "",
    )
    .filter(Boolean);

/** Engine documentationPath (ditto-review internal/hosted/triage.go). */
export const documentationPath = (p: string) =>
  /\.(md|mdx|rst|txt|adoc)$/i.test(p) ||
  (p.startsWith("docs/") && !p.endsWith(".go") && !p.endsWith(".ts"));

/** What the engine's triage decides for a verified finding (triage.go, in its order). */
function triageReason(f: ReviewFinding, settings: Partial<ReviewRepository>): string {
  if (f.withheldReason === "rejected_by_verifier") return "rejected_by_verifier";
  if (documentationPath(f.path) && f.category !== "security") return "documentation";
  if (!pathIncluded(f.path, settings.pathFilters ?? [])) return "path_filtered";
  const min = SEVERITIES.includes(settings.minSeverity as never) ? settings.minSeverity! : "medium";
  const floor = severityForPath(f.path, settings.pathInstructions ?? [], min).severity;
  if (severityRank(f.severity) > severityRank(floor)) return "below_severity";
  if ((f.confidence ?? 0) < (settings.minConfidence ?? 70)) return "below_confidence";
  return "posted";
}

/** Every rule a world breaks, as "run id: what". Empty when consistent. */
export function worldViolations(world: MockState, now: number): string[] {
  const out: string[] = [];
  const runs = world.reviewRuns as ReviewRun[];
  const repoById = new Map(world.reviewRepositories.map((r) => [r.id, r]));

  // Round 16 manager H: an endpoint Ditto Review bills has exactly the spend
  // the Credits & Usage page gives it for the same window (one ledger).
  for (const endpoint of world.endpoints as Endpoint[]) {
    const billed = endpointSpendCredits(world, String(endpoint.id), monthStart(now), now + 1);
    if (Number(endpoint.spentTokens ?? 0) !== billed)
      out.push(
        `endpoint ${String(endpoint.slug)}: spend ${Number(endpoint.spentTokens ?? 0)} ≠ ${billed} billed to it this month on Credits & Usage`,
      );
  }

  // Endpoint spend covers the reviews billed to it.
  for (const endpoint of world.endpoints as Endpoint[]) {
    const reviews = reviewCreditsThisMonth(world, String(endpoint.id), now);
    if (Number(endpoint.spentTokens ?? 0) < reviews)
      out.push(
        `endpoint ${String(endpoint.slug)}: spend ${Number(endpoint.spentTokens ?? 0)} < its reviews' ${reviews} this month`,
      );
  }

  const byPr = (run: ReviewRun) => `${run.repositoryId}#${run.prNumber}`;
  const results = (run: ReviewRun): { result: ReviewResult; at: string }[] => [
    ...(Array.isArray(run.attempts) ? (run.attempts as ReviewRunAttempt[]) : [])
      .filter((a) => a.result)
      .map((a) => ({ result: a.result!, at: a.startedAt ?? run.createdAt })),
    ...(run.result ? [{ result: run.result, at: run.createdAt }] : []),
  ];

  for (const run of runs) {
    const result = run.result ?? {};
    const findings = (result.findings ?? []) as ReviewFinding[];
    const v2 = Boolean(result.engineVersion);
    const id = run.id;

    // Coverage (engine manifest.go): selected is the disjoint union of
    // completed, reused, failed and waived; a skipped file is waived, never
    // reviewed; no finding in a skipped file; the walkthrough is the files
    // the review covered.
    const coverage = result.coverage?.coverage as
      | {
          selected?: unknown[];
          completed?: unknown[];
          reused?: unknown[];
          failed?: unknown[];
          waived?: unknown[];
        }
      | undefined;
    const skipped = new Set((result.skipped ?? []).map((s) => s.path));
    if (coverage) {
      const selected = new Set(names(coverage.selected));
      const parts = [coverage.completed, coverage.reused, coverage.failed, coverage.waived].map(
        (list) => names(list),
      );
      const all = parts.flat();
      if (all.length !== new Set(all).size) out.push(`${id}: coverage outcomes overlap`);
      if (all.length !== selected.size || all.some((p) => !selected.has(p)))
        out.push(`${id}: coverage selected ≠ completed + reused + failed + waived`);
      const reviewed = new Set([...parts[0]!, ...parts[1]!]);
      for (const p of skipped) {
        if (reviewed.has(p)) out.push(`${id}: skipped ${p} is also reviewed`);
        if (!parts[3]!.includes(p)) out.push(`${id}: skipped ${p} is not waived`);
      }
      const walkthrough = new Set((result.summary?.walkthrough ?? []).map((w) => w.path));
      if (walkthrough.size && !result.incrementalFrom)
        for (const p of reviewed)
          if (!walkthrough.has(p)) out.push(`${id}: reviewed ${p} is not in the walkthrough`);
      for (const p of walkthrough)
        if (skipped.has(p)) out.push(`${id}: the walkthrough lists skipped ${p}`);
    }
    for (const f of findings)
      if (skipped.has(f.path)) out.push(`${id}: finding ${f.id} sits in skipped ${f.path}`);

    // v1 rows (no engine version): no summary, walkthrough or earlier comment.
    if (!v2 && findings.length) {
      if (result.summary) out.push(`${id}: a v1 run has a summary`);
      if (findings.some((f) => f.status === "duplicate"))
        out.push(`${id}: a v1 run has an earlier comment`);
    }

    // Publication: a run that never published has no review link.
    if (
      ["failed", "cancelled", "superseded", "queued", "skipped"].includes(run.status) &&
      run.reviewUrl
    )
      out.push(`${id}: ${run.status} but has a reviewUrl`);
    if (run.status === "superseded" && findings.some((f) => f.commentUrl && f.status === "posted"))
      out.push(`${id}: superseded but a finding has a comment link`);

    // Thresholds: what was posted and withheld agrees with the run's snapshot.
    const settings = (run.settings ??
      repoById.get(run.repositoryId) ??
      {}) as Partial<ReviewRepository>;
    const posted = findings.filter(
      (f) => (f.status ?? "posted") === "posted" && !f.postedBy && run.status !== "superseded",
    );
    if (v2 && typeof settings.maxComments === "number" && posted.length > settings.maxComments)
      out.push(`${id}: ${posted.length} comments posted over its limit of ${settings.maxComments}`);
    if (v2)
      for (const f of findings) {
        const status = String(f.status ?? "");
        if (f.postedBy) continue;
        const expected = triageReason(f, settings);
        if (status === "posted" && expected !== "posted")
          out.push(`${id}: ${f.id} posted, but the engine would withhold it (${expected})`);
        if (
          status === "withheld" &&
          ["documentation", "path_filtered", "below_severity", "below_confidence"].includes(
            String(f.withheldReason),
          ) &&
          expected !== f.withheldReason
        )
          out.push(`${id}: ${f.id} withheld ${f.withheldReason}, but the engine says ${expected}`);
        if (status === "posted" && documentationPath(f.path) && f.category !== "security")
          out.push(`${id}: ${f.id} posted on documentation ${f.path}`);
        if (status === "withheld" && f.withheldReason === "comment_limit" && expected !== "posted")
          out.push(
            `${id}: ${f.id} over the comment limit, but the engine would withhold it (${expected})`,
          );
        if (!summaryPath(f.path) && status === "posted")
          out.push(`${id}: ${f.id} posted on an invalid path ${f.path}`);
      }

    // An earlier comment needs an earlier run of this PR that posted it.
    for (const f of findings) {
      const status = String(f.status ?? "");
      if (status !== "duplicate" && status !== "already_on_pr") continue;
      const marker = markerOf(f);
      const earlier = runs
        .filter(
          (other) =>
            byPr(other) === byPr(run) &&
            other.status !== "superseded" &&
            Date.parse(other.createdAt) <= Date.parse(run.createdAt),
        )
        .flatMap(results)
        .some(({ result: r }) =>
          (r.findings ?? []).some(
            (g) => g !== f && (g.status ?? "posted") === "posted" && markerOf(g) === marker,
          ),
        );
      const githubMarkers = (
        world as { reviewGithubMarkers?: Record<string, Record<string, string>> }
      ).reviewGithubMarkers;
      const repo = repoById.get(run.repositoryId);
      const known = Object.keys(
        githubMarkers?.[`${repo?.fullName.toLowerCase()}#${run.prNumber}`] ?? {},
      );
      if (!earlier && !known.includes(f.issueKey ?? "") && !known.includes(marker))
        out.push(
          `${id}: ${f.id} is "already on the PR", but no earlier review of #${run.prNumber} posted it`,
        );
    }

    // #3084/#3094 (backend main): a finding withheld as `dismissed` links a
    // dismissal made from an earlier review of this PR, of a finding that
    // review posted under the same marker; `undismissed` needs a record of
    // what publication gave it, and no active dismissal covering it.
    const active =
      (world as { reviewDismissals?: Record<string, Record<string, unknown>> }).reviewDismissals?.[
        `${repoById.get(run.repositoryId)?.fullName.toLowerCase()}#${run.prNumber}`
      ] ?? {};
    for (const f of findings) {
      if (f.withheldReason === "dismissed" && f.status === "withheld") {
        const link = f.dismissal;
        const source = runs.find((r) => r.id === link?.runId);
        const original = source?.result?.findings?.find((g) => g.id === link?.findingId);
        if (!link || !source || byPr(source) !== byPr(run))
          out.push(`${id}: ${f.id} withheld as dismissed without a dismissal from this PR`);
        else if (!original || markerOf(original) !== markerOf(f) || !original.commentUrl)
          out.push(`${id}: ${f.id}'s dismissal is not of a posted finding with its marker`);
        if (f.commentUrl) out.push(`${id}: ${f.id} withheld as dismissed but links a comment`);
      }
      if (f.withheldReason === "undismissed") {
        if (!f.beforeDismissal || f.beforeDismissal.status !== "posted")
          out.push(`${id}: ${f.id} undismissed without a posted beforeDismissal`);
        if (active[markerOf(f)]) out.push(`${id}: ${f.id} undismissed but a dismissal covers it`);
      }
    }

    // Resolve-on-fix (#3066, resolve_threads.go:35-44): each thread counted as
    // resolved has a fixed recheck (confidence >= 0.8) with no finding of its
    // marker in this run, on a finding an earlier review of the PR posted;
    // each reopened one is a thread Ditto resolved before that this run links
    // a finding to again.
    const rechecks = result.rechecks ?? [];
    const markers = new Set(
      findings.filter((f) => f.withheldReason !== "rejected_by_verifier").map((f) => markerOf(f)),
    );
    const earlierRuns = runs.filter(
      (other) =>
        byPr(other) === byPr(run) && Date.parse(other.createdAt) < Date.parse(run.createdAt),
    );
    const resolvable = rechecks.filter(
      (r) =>
        r.verdict === "fixed" &&
        r.confidence >= 0.8 &&
        !markers.has(r.marker ?? "") &&
        earlierRuns.some((other) =>
          (other.result?.findings ?? []).some((g) => g.id === r.id && g.commentUrl),
        ),
    );
    if ((result.resolvedThreads ?? 0) > resolvable.length)
      out.push(
        `${id}: resolvedThreads ${result.resolvedThreads} but ${resolvable.length} fixed rechecks of posted threads`,
      );
    const resolvedBefore = new Set(
      earlierRuns.flatMap((other) =>
        (other.result?.resolvedThreads ?? 0) > 0
          ? (other.result?.rechecks ?? [])
              .filter((r) => r.verdict === "fixed")
              .map((r) => r.marker ?? "")
          : [],
      ),
    );
    const relinked = findings.filter(
      (f) =>
        ["posted", "duplicate", "already_on_pr"].includes(String(f.status)) &&
        f.commentUrl &&
        resolvedBefore.has(markerOf(f)),
    );
    if ((result.reopenedThreads ?? 0) > relinked.length)
      out.push(
        `${id}: reopenedThreads ${result.reopenedThreads} but ${relinked.length} findings back on a thread Ditto resolved`,
      );

    // Review verdicts (backend#3118, verdict.go:20-40): only with the run's
    // snapshot on; changes requested exactly when a posted finding is at or
    // above the threshold; an approval only after a complete review.
    const verdict = result.verdict;
    const snapshot = (run.settings ?? {}) as {
      reviewVerdicts?: boolean;
      blockingSeverity?: string;
    };
    if (verdict && !snapshot.reviewVerdicts)
      out.push(`${id}: a verdict on a run whose settings had verdicts off`);
    if (verdict) {
      const order = ["critical", "high", "medium", "low"];
      const blocks = (sev: string) =>
        order.indexOf(sev) >= 0 && order.indexOf(sev) <= order.indexOf(verdict.blockingSeverity);
      const postedBlocking = findings.filter(
        (f) => (f.status ?? "posted") === "posted" && !f.postedBy && blocks(f.severity),
      ).length;
      if (verdict.blockingFindings !== postedBlocking)
        out.push(
          `${id}: verdict counts ${verdict.blockingFindings} blocking, ${postedBlocking} posted`,
        );
      if ((verdict.event === "REQUEST_CHANGES") !== postedBlocking > 0)
        out.push(`${id}: verdict ${verdict.event} with ${postedBlocking} blocking findings posted`);
      if (verdict.event === "APPROVE" && run.status !== "completed")
        out.push(`${id}: approved a ${run.status} review`);
      if (verdict.event === "COMMENT" && !verdict.reason)
        out.push(`${id}: no verdict, with no reason`);
    }

    // "Includes CI repairs" only when a repair cost exists on top of the review.
    const repairs =
      ["ci_fixing", "ci_failed", "ci_proposing", "ci_repair_proposed"].includes(
        String((run.autofix as { state?: string } | undefined)?.state ?? ""),
      ) ||
      ((run.autofix as { commits?: { pullNumber?: number }[] } | undefined)?.commits ?? []).some(
        (c) => typeof c.pullNumber === "number",
      );
    // Round 14 H2 (unrounded): with no CI repair and no earlier attempt, what
    // a run was charged is its cost exactly, so the run list, the spend lines
    // and the repository's month add up the same money before any rounding.
    const archivedAttempts = Array.isArray(run.attempts) ? run.attempts.length : 0;
    if (
      !repairs &&
      !archivedAttempts &&
      typeof result.costUsd === "number" &&
      typeof run.chargedCredits === "number" &&
      (run.creditsPerDollar ?? 0) > 0 &&
      Math.abs(run.chargedCredits / run.creditsPerDollar! - result.costUsd) > 1e-9
    )
      out.push(
        `${id}: charged $${run.chargedCredits / run.creditsPerDollar!} but its cost is $${result.costUsd}`,
      );
    if (repairs && typeof result.costUsd === "number" && (run.creditsPerDollar ?? 0) > 0) {
      const charged = (run.chargedCredits ?? 0) / run.creditsPerDollar!;
      const archived = (
        Array.isArray(run.attempts) ? (run.attempts as ReviewRunAttempt[]) : []
      ).reduce((sum, a) => sum + ((a.chargedCredits ?? 0) - 0), 0);
      if (!archived && charged <= result.costUsd + 1e-9)
        out.push(
          `${id}: CI repairs ran, but the charge ($${charged}) has no repair cost over the review ($${result.costUsd})`,
        );
    }
  }
  return out;
}
