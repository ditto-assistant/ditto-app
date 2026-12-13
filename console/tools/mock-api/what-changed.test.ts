// @vitest-environment node
import { expect, test } from "vitest";
import { createConsoleSimulator } from "./server";
import { normalizeFindings, whatChanged } from "../../packages/features/src/review/model";
import type { ReviewResult, ReviewRun } from "../../packages/api-client/src/review";

/**
 * QA round 11 flow H2: "What changed" after a push, on the two pull
 * requests the tester used (#474 and #482, as the simulator serves them).
 */
test("what changed after a push: still open is every finding found again, not issues apart", async () => {
  const sim = createConsoleSimulator();
  const get = async (path: string) =>
    (
      await sim.handle(
        new Request(`http://sim${path}`, {
          headers: { "x-sim-run": "what-changed", "x-sim-scenario": "org-owner" },
        }),
      )
    ).json();
  try {
    const list = (await get("/api/v5/review")) as { runs: ReviewRun[] };
    const detail = async (id: string) =>
      (await get(`/api/v5/review/runs/${id}`)) as {
        run: ReviewRun;
        result: ReviewResult;
      };
    const heads = (pr: number) =>
      list.runs
        .filter((r) => r.prNumber === pr && r.repositoryId === "rv-repo-router-api")
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const compare = async (pr: number) => {
      const runs = heads(pr);
      expect(runs.length).toBeGreaterThanOrEqual(2);
      const older = await detail(runs.at(-2)!.id);
      const newer = await detail(runs.at(-1)!.id);
      const applied = new Set<string>();
      for (const c of (older.run.autofix as { commits?: { findings?: unknown }[] })?.commits ?? [])
        if (Array.isArray(c.findings)) for (const id of c.findings) applied.add(String(id));
      return {
        changed: whatChanged(
          normalizeFindings(newer.result),
          normalizeFindings(older.result),
          applied,
          newer.result,
          // The newer run's own settings, as the run page passes them.
          newer.run.settings,
        ),
        newer: normalizeFindings(newer.result),
      };
    };

    // #474: the High cents/dollars finding, posted, then found again as the
    // same thread (duplicate) at the new head: still open, on the PR.
    const pr474 = await compare(474);
    expect(pr474.changed.stillOpen.map((c) => [c.finding.id, c.tag])).toEqual([
      ["f_a1", "on the PR"],
    ]);
    expect(pr474.changed.added).toEqual([]);
    expect(pr474.changed.notFound).toEqual([]);

    // #482 (incremental from the superseded head): the expected standing of
    // each finding, from the fixture, not re-derived from the rules.
    const pr482 = await compare(482);
    const ids = (list: { finding: { id: string } }[]) => list.map((c) => c.finding.id).sort();
    // Read off the fixture (review.ts #482 and its autofix push cea676f).
    // Round 13 (intended change, flow D7): the review of Ditto's fix commit
    // is incremental: it reviews only the files the commit changed
    // (limiter.go, ratelimit_middleware.go, bucket.go), so:
    // - on the PR again, in those files: the two duplicates, and the
    //   below-severity finding the summary lists (90%, the run's 70%);
    // - not re-checked: the findings in files it didn't review (the 58%
    //   test-file finding, and the off-diff one in errors.go);
    // - not issues: the verifier's rejection (the path-filtered file wasn't
    //   reviewed again, and an earlier not-an-issue is not tracked);
    // - the three posted findings autofix committed are "fix committed".
    expect(ids(pr482.changed.stillOpen)).toEqual(
      ["f_0d7e5b3f66", "f_2b6d0a8c13", "f_6a2f8e0b91"].sort(),
    );
    expect(Object.fromEntries(pr482.changed.stillOpen.map((c) => [c.finding.id, c.tag]))).toEqual({
      f_6a2f8e0b91: "on the PR",
      f_2b6d0a8c13: "on the PR",
      f_0d7e5b3f66: "in the summary",
    });
    expect(ids(pr482.changed.stillKeptOff)).toEqual([]);
    expect(ids(pr482.changed.notRechecked)).toEqual(["f_7f1a2c9e44", "f_c4a91d7e20"]);
    expect(ids(pr482.changed.notIssues)).toEqual(["f_ee4c7b1d02"]);
    expect(ids(pr482.changed.added)).toEqual([]);
    expect(ids(pr482.changed.fixCommitted)).toEqual([
      "f_19be42c3d8",
      "f_3c9a0e71b2",
      "f_81d0c5aa47",
    ]);
    expect(ids(pr482.changed.notFound)).toEqual([]);
    // Never an open issue that the verifier rejected or a filter excluded.
    for (const c of pr482.changed.notIssues)
      expect(["rejected_by_verifier", "path_filtered"]).toContain(c.finding.withheldReason);
  } finally {
    sim.dispose();
  }
});

test("a dismissed finding is never open: counts, the findings list and the CSV, then undo", async () => {
  const { runCounts, findingsView, findingsCsv, reviewKpis } =
    await import("../../packages/features/src/review/model");
  const sim = createConsoleSimulator();
  const call = async (path: string, method = "GET", body?: unknown) =>
    (
      await sim.handle(
        new Request(`http://sim${path}`, {
          method,
          headers: {
            "content-type": "application/json",
            "x-sim-run": "dismiss-life",
            "x-sim-scenario": "org-owner",
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      )
    ).json();
  try {
    // The newest review of #482: the one whose standing every list uses.
    const first = (await call("/api/v5/review")) as { runs: ReviewRun[] };
    const run = first.runs
      .filter((r) => r.prNumber === 482 && r.repositoryId === "rv-repo-router-api")
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]!.id;
    const before = (await call(`/api/v5/review/runs/${run}`)) as { result: ReviewResult };
    const target = normalizeFindings(before.result).find(
      (f) => f.status === "posted" || f.status === "duplicate",
    )!;
    expect(target).toBeTruthy();
    const snapshot = async () => {
      const detail = (await call(`/api/v5/review/runs/${run}`)) as {
        run: ReviewRun;
        result: ReviewResult;
      };
      const list = (await call("/api/v5/review")) as { runs: ReviewRun[] };
      const counts = runCounts({ result: detail.result, summary: undefined as never });
      const open = findingsView(list.runs, Date.now(), {
        days: null,
        minSeverity: "low",
        state: "open",
      });
      const csv = findingsCsv(
        findingsView(list.runs, Date.now(), { days: null, minSeverity: "low", state: "dismissed" }),
        {},
      );
      return {
        posted: counts.posted,
        dismissed: counts.dismissed ?? 0,
        openIds: open.map((r) => r.finding.id),
        csv,
        // On the scenario's clock (its runs are dated by it), not the wall clock.
        ...(() => {
          const kpis = reviewKpis(
            list.runs,
            Math.max(...list.runs.map((r) => Date.parse(r.createdAt))) + 60_000,
            30,
          );
          return { kpiPosted: kpis.posted, kpiDismissed: kpis.dismissed ?? 0 };
        })(),
      };
    };
    const start = await snapshot();
    expect(start.openIds).toContain(target.id);
    // The KPI sees this PR at all (a check that could not fail otherwise).
    expect(start.kpiPosted).toBeGreaterThan(0);
    await call(`/api/v5/review/runs/${run}/findings/${target.id}/dismiss`, "POST", {
      reason: "Not a real bug",
    });
    const after = await snapshot();
    // Round 12 rule: a dismissal leaves the GitHub comment, so "posted"
    // (run and KPI) stays; it is counted as dismissed, and is never open.
    expect(after.posted).toBe(start.posted);
    expect(after.dismissed).toBe(start.dismissed + 1);
    expect(after.openIds).not.toContain(target.id);
    // Who, when and why (lead D3).
    expect(after.csv).toContain('"dismissed by Pat Lee on ');
    expect(after.csv).toContain('"Not a real bug"');
    expect(after.kpiPosted).toBe(start.kpiPosted);
    expect(after.kpiDismissed).toBe(start.kpiDismissed + 1);
    await call(`/api/v5/review/runs/${run}/findings/${target.id}/dismiss`, "DELETE");
    const undone = await snapshot();
    expect(undone.posted).toBe(start.posted);
    expect(undone.kpiDismissed).toBe(start.kpiDismissed);
    expect(undone.openIds).toContain(target.id);
    expect(undone.csv).not.toContain(target.title);
  } finally {
    sim.dispose();
  }
});
