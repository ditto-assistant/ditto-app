import { describe, expect, test } from "vitest";
import type { ReviewFinding } from "../../packages/api-client/src";
import { createBaseState } from "./fixtures";
import { FIXTURE_REVIEWS } from "./review";
import { REVIEWS } from "./reviewSim";

/**
 * The review world must agree with itself: blind testers read every mismatch
 * as a product bug, and a patch built from an incoherent finding does not
 * apply. For every finding that carries both its code and its diff hunk, the
 * hunk's head-side lines at the finding's range are exactly that code.
 */
function headLines(hunk: string): Map<number, string> {
  const known = new Map<number, string>();
  let line = 1;
  for (const raw of hunk.split("\n")) {
    const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (header) line = Number(header[1]);
    else if (raw.startsWith("+") || raw.startsWith(" ")) known.set(line++, raw.slice(1));
  }
  return known;
}

type Checked = {
  where: string;
  finding: Pick<
    ReviewFinding,
    "path" | "line" | "startLine" | "existingCode" | "diffHunk" | "anchor"
  >;
};

function findingsToCheck(): Checked[] {
  const out: Checked[] = [];
  const state = createBaseState();
  for (const run of state.reviewRuns)
    for (const finding of run.result?.findings ?? [])
      out.push({ where: `${run.id} ${finding.id ?? finding.path}`, finding });
  for (const [key, result] of Object.entries(FIXTURE_REVIEWS))
    for (const finding of result.findings ?? []) out.push({ where: `fixture ${key}`, finding });
  for (const [key, review] of Object.entries(REVIEWS))
    for (const draft of review.findings)
      out.push({ where: `sim ${key}`, finding: { ...draft, anchor: "line" } });
  return out;
}

describe("review fixtures are coherent", () => {
  const all = findingsToCheck();
  test("there is something to check", () => {
    expect(all.length).toBeGreaterThan(30);
  });
  test.each(
    all
      .filter(
        ({ finding }) => finding.diffHunk && finding.existingCode && finding.anchor !== "file",
      )
      .map((item) => [item.where, item] as const),
  )("%s: the hunk shows the finding's code at its lines", (_where, { finding }) => {
    const known = headLines(finding.diffHunk ?? "");
    const code = (finding.existingCode ?? "").replace(/\n$/, "").split("\n");
    const start = finding.startLine ?? finding.line;
    expect(start + code.length - 1).toBe(finding.line);
    code.forEach((text, i) => expect(known.get(start + i)).toBe(text));
  });
  test.each(
    all.filter(({ finding }) => finding.diffHunk).map((item) => [item.where, item] as const),
  )("%s: the hunk header counts the rows it shows", (_where, { finding }) => {
    let header: RegExpExecArray | null = null;
    let old = 0;
    let added = 0;
    for (const raw of (finding.diffHunk ?? "").replace(/\n$/, "").split("\n")) {
      const match = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(raw);
      if (match) header = match;
      else if (raw.startsWith(" ")) {
        old += 1;
        added += 1;
      } else if (raw.startsWith("-")) old += 1;
      else if (raw.startsWith("+")) added += 1;
    }
    expect(header).not.toBeNull();
    expect(`-${old} +${added}`).toBe(`-${header![1] ?? 1} +${header![2] ?? 1}`);
  });
  test("reproduction evidence names the run's own base and head, and an engine command", () => {
    const state = createBaseState();
    // The engine only runs commands it allows (hosted/review.go).
    const allowed =
      /^(?:go\s+(?:test|vet|build)(?:\s|$)|python3?\s+-m\s+pytest(?:\s|$)|pytest(?:\s|$)|node\s+--test(?:\s|$)|(?:bun|npm|pnpm|yarn)\s+test(?:\s|$)|cargo\s+test(?:\s|$))/;
    let checked = 0;
    for (const run of state.reviewRuns)
      for (const f of run.result?.findings ?? []) {
        const v = f.verification;
        if (typeof v !== "object" || !v || v.kind !== "reproduced") continue;
        checked += 1;
        expect(v.command ?? "").toMatch(allowed);
        const evidence = v.evidence ?? "";
        for (const [label, sha] of [
          ["base", run.baseSha ?? ""],
          ["head", run.headSha],
        ] as const)
          for (const cited of evidence.matchAll(new RegExp(`\\b${label} ([0-9a-f]{7})\\b`, "g")))
            expect(`${run.id} ${label} ${cited[1]}`).toBe(`${run.id} ${label} ${sha.slice(0, 7)}`);
      }
    expect(checked).toBeGreaterThan(0);
  });
  test("an already-on-the-PR finding links its own comment, not another finding's", () => {
    const state = createBaseState();
    for (const run of state.reviewRuns) {
      const findings = run.result?.findings ?? [];
      for (const f of findings.filter((x) => x.status === "duplicate" && x.commentUrl))
        for (const other of findings.filter((x) => x.id !== f.id && x.status === "posted"))
          expect(`${run.id} ${f.id}: ${f.commentUrl}`).not.toBe(
            `${run.id} ${f.id}: ${other.commentUrl}`,
          );
    }
  });
  test("a run's cost is its review and verifier parts, each tokens × price", () => {
    const state = createBaseState();
    let checked = 0;
    for (const run of state.reviewRuns) {
      const result = run.result;
      if (!result?.usage?.review || !result.usage.verify) continue;
      checked += 1;
      const { review, verify } = result.usage;
      expect(review.costUsd + verify.costUsd).toBeCloseTo(result.costUsd ?? 0, 6);
      expect(review.inputTokens + verify.inputTokens).toBe(result.inputTokens);
      expect(review.outputTokens + verify.outputTokens).toBe(result.outputTokens);
    }
    expect(checked).toBeGreaterThan(5);
  });
  test("every run's code index lists as many symbols as it counts", () => {
    const state = createBaseState();
    for (const run of state.reviewRuns) {
      const context = run.result?.context;
      if (context?.symbols?.length) expect(context.changedSymbols).toBe(context.symbols.length);
    }
  });
});

describe("review charges follow the Router's key cap", () => {
  // Backend main caps each review's key at the repository's budget and the
  // Router reserves every call against it, so no attempt costs more than the
  // budget. A fixture that did would show a figure production cannot.
  test("no attempt costs more than its repository's budget", () => {
    const state = createBaseState();
    const budget = new Map(state.reviewRepositories.map((r) => [r.id, r.budgetCents / 100]));
    let checked = 0;
    for (const run of state.reviewRuns) {
      const limit = budget.get(run.repositoryId);
      if (limit === undefined || !run.creditsPerDollar) continue;
      const attempts = Array.isArray(run.attempts) ? run.attempts : [];
      const earlier = attempts.reduce((sum, a) => sum + (a.chargedCredits ?? 0), 0);
      for (const a of attempts)
        expect(
          (a.chargedCredits ?? 0) / run.creditsPerDollar,
          `${run.id} attempt ${a.attempt}`,
        ).toBeLessThanOrEqual(limit + 1e-9);
      const current = ((run.chargedCredits ?? 0) - earlier) / run.creditsPerDollar;
      expect(current, `${run.id} current attempt`).toBeLessThanOrEqual(limit + 1e-9);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe("comment-limit withholding follows the engine's ranking", () => {
  // ditto-review triage.go: posted findings are ranked by severity, then
  // confidence; the comment limit falls on the lowest-ranked.
  test("no comment_limit finding outranks a posted one in the same result", () => {
    const rank = { critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
    const results = [
      ...createBaseState().reviewRuns.map((run) => run.result),
      ...Object.values(FIXTURE_REVIEWS),
    ];
    let checked = 0;
    for (const result of results) {
      const findings = result?.findings ?? [];
      const posted = findings.filter((f) => f.status === "posted");
      for (const held of findings.filter((f) => f.withheldReason === "comment_limit")) {
        checked += 1;
        for (const p of posted) {
          const outranks =
            (rank[held.severity ?? "medium"] ?? 2) < (rank[p.severity ?? "medium"] ?? 2) ||
            ((rank[held.severity ?? "medium"] ?? 2) === (rank[p.severity ?? "medium"] ?? 2) &&
              (held.confidence ?? 0) > (p.confidence ?? 0));
          expect(outranks, `${held.title} outranks posted ${p.title}`).toBe(false);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
