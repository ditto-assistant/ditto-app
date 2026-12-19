// @vitest-environment node
import { expect, test } from "vitest";
import { createConsoleSimulator } from "./server";
import {
  disagreements,
  findingLife,
  findingsView,
  normalizeFindings,
  reviewSaveProblem,
  runActivity,
  DUPLICATE_REPOSITORY_TEXT,
} from "../../packages/features/src/review/model";
import type { ReviewRun, ReviewResult } from "../../packages/api-client/src/review";

/** QA round 13 batch 1, item 10: the mock produces what backend main can. */
const client =
  (sim: ReturnType<typeof createConsoleSimulator>, run: string, scenario: string) =>
  async (path: string, method = "GET", body?: unknown) => {
    const res = await sim.handle(
      new Request(`http://sim${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": run,
          "x-sim-scenario": scenario,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

test("the default mock has a summary-only publication, and snapshots carry main's fields", async () => {
  const sim = createConsoleSimulator();
  try {
    const call = client(sim, "r13-main", "org-owner");
    const detail = (await call("/api/v5/review/runs/rv-run-1296")).body as {
      run: ReviewRun;
      result: ReviewResult;
    };
    expect(detail.result.publishMode).toBe("summary_only");
    const [f] = normalizeFindings(detail.result);
    expect(f!.commentUrl).toContain("#issuecomment-");
    expect(findingLife(f!)).toBe("in_body");
    const settings = detail.run.settings as Record<string, unknown>;
    for (const key of ["model", "instructionsSha256", "instructionsLength"])
      expect(settings).toHaveProperty(key);
    // A fresh snapshot names the endpoint model the engine was sent.
    const started = (
      await call("/api/v5/review/repositories/rv-repo-console-web/pulls/1307/review", "POST", {})
    ).body as { runId: string };
    const fresh = (await call(`/api/v5/review/runs/${started.runId}`)).body as { run: ReviewRun };
    expect(String((fresh.run.settings as { model?: string }).model)).not.toBe("");
  } finally {
    sim.dispose();
  }
});

test("backend main: a dismissal stays on the issue after a later review (#3084 publication)", async () => {
  const sim = createConsoleSimulator();
  try {
    const call = client(sim, "r13-dismissal", "org-owner");
    const list = (await call("/api/v5/review")).body as { runs: ReviewRun[] };
    const pair = list.runs.filter((r) => r.prNumber === 480);
    expect(pair.map((r) => r.id).sort()).toEqual(["rv-run-480a", "rv-run-480b"]);
    const later = pair.find((r) => r.id === "rv-run-480b")!;
    const stored = (later.result?.findings ?? []).find((f) => f.withheldReason === "dismissed")!;
    // As main serves the list (review_finding_feedback.go:882, the active
    // dismissals overlaid): withheld, no comment of its own, the link, and
    // the dismissal's who, when and why.
    expect(stored).toMatchObject({
      status: "withheld",
      dismissed: true,
      dismissal: { runId: "rv-run-480a" },
    });
    expect(stored.commentUrl).toBeUndefined();
    const now = Math.max(...list.runs.map((r) => Date.parse(r.createdAt))) + 60_000;
    const found = disagreements(list.runs).filter((d) => d.run.prNumber === 480);
    expect(found).toHaveLength(1);
    expect(found[0]!.dismissed?.by).toBe("Pat Lee");
    const rows = findingsView(list.runs, now, { days: 7, minSeverity: "low", state: "dismissed" });
    expect(rows.some((r) => r.run.prNumber === 480 && r.onGitHub)).toBe(true);
  } finally {
    sim.dispose();
  }
});

test("backend main: the unique-index race answers review_repository_elsewhere with no workspace", async () => {
  const sim = createConsoleSimulator();
  try {
    const call = client(sim, "r13-race", "org-owner");
    const list = (await call("/api/v5/review")).body as {
      repositories: Array<Record<string, unknown>>;
    };
    const base = list.repositories.find((r) => r.id === "rv-repo-router-api")!;
    const added = await call("/api/v5/review/repositories", "PUT", {
      ...base,
      id: undefined,
      settingsRevision: undefined,
      fullName: "omniaura/mobile-app",
    });
    expect(added.status).toBe(409);
    expect(added.body.code).toBe("review_repository_elsewhere");
    expect(added.body).not.toHaveProperty("params");
    // The console never names a workspace it wasn't told: main's own reason.
    expect(
      reviewSaveProblem({
        status: 409,
        code: "review_repository_elsewhere",
        message: String(added.body.message),
      }),
    ).toBe(DUPLICATE_REPOSITORY_TEXT);
  } finally {
    sim.dispose();
  }
});

test("round 15: a dismissal and its undo are in the run's Activity, the undo credited to no one", async () => {
  const sim = createConsoleSimulator();
  try {
    const call = client(sim, "r15-activity", "org-owner");
    const RUN = "rv-run-1307";
    const before = (await call(`/api/v5/review/runs/${RUN}`)).body as {
      run: ReviewRun;
      result: ReviewResult;
    };
    const target = (before.result.findings ?? []).find((f) => f.status === "posted")!;
    expect(
      (
        await call(`/api/v5/review/runs/${RUN}/findings/${target.id}/dismiss`, "POST", {
          reason: "Handled upstream.",
        })
      ).status,
    ).toBe(200);
    const read = async () => {
      const d = (await call(`/api/v5/review/runs/${RUN}`)).body as {
        run: ReviewRun;
        result: ReviewResult;
      };
      return runActivity(d.run, [], normalizeFindings(d.result), d.result.findings ?? []).map(
        (e) => `${e.who}|${e.what}`,
      );
    };
    const dismissed = await read();
    expect(dismissed.some((e) => /^Pat Lee\|Dismissed ".+": Handled upstream\.$/.test(e))).toBe(
      true,
    );
    await call(`/api/v5/review/runs/${RUN}/findings/${target.id}/dismiss`, "DELETE");
    const undone = await read();
    expect(undone.some((e) => /^\|A dismissal of ".+" was undone/.test(e))).toBe(true);
    expect(undone.some((e) => /Not recorded/.test(e))).toBe(false);
  } finally {
    sim.dispose();
  }
});

test("backend main #3118: verdict settings default off, validate, and persist", async () => {
  const sim = createConsoleSimulator();
  try {
    const call = client(sim, "r15-verdicts", "org-owner");
    const list = (await call("/api/v5/review")).body as {
      repositories: Array<Record<string, unknown>>;
    };
    const repo = list.repositories[0]!;
    expect(repo).toMatchObject({ reviewVerdicts: false, blockingSeverity: "high" });
    const bad = await call("/api/v5/review/repositories", "PUT", {
      ...repo,
      blockingSeverity: "severe",
    });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      message: "Blocking severity must be low, medium, high or critical.",
      params: { field: "blockingSeverity" },
    });
    expect(
      (await call("/api/v5/review/repositories", "PUT", { ...repo, reviewVerdicts: "yes" })).status,
    ).toBe(400);
    const on = await call("/api/v5/review/repositories", "PUT", {
      ...repo,
      reviewVerdicts: true,
      blockingSeverity: "critical",
    });
    expect(on.body).toMatchObject({ reviewVerdicts: true, blockingSeverity: "critical" });
    const {
      reviewVerdicts: _v,
      blockingSeverity: _b,
      ...omitted
    } = on.body as Record<string, unknown>;
    const kept = await call("/api/v5/review/repositories", "PUT", omitted);
    expect(kept.body).toMatchObject({ reviewVerdicts: true, blockingSeverity: "critical" });
  } finally {
    sim.dispose();
  }
});
