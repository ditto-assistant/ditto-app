import { describe, expect, it } from "vitest";
import {
  draftFromRepository,
  findingLife,
  fixOffered,
  normalizeFindings,
  saveBody,
  statusBucket,
  thresholdsLine,
  verdictLabel,
  verdictLine,
  worstCaption,
} from "./model";

/** QA round 15 (evaluator H1, H2). */
const fix = (o: Record<string, unknown> = {}) =>
  normalizeFindings({
    findings: [
      {
        id: "f1",
        path: "src/a.ts",
        line: 3,
        severity: "high",
        status: "posted",
        anchor: "line",
        title: "Off by one",
        body: "The loop reads one past the end.",
        existingCode: "for (let i = 0; i <= n; i++)",
        suggestion: "for (let i = 0; i < n; i++)",
        commentUrl: "https://github.com/o/r/pull/1#discussion_r1",
        verification: { kind: "verified" },
        confidence: 90,
        ...o,
      },
    ],
  } as never)[0]!;

describe("a dismissed finding's fix", () => {
  it("is offered while on the PR, gone once dismissed, back after the undo", () => {
    expect(fixOffered(fix())).toBe(true);
    const dismissed = fix({
      dismissed: true,
      dismissedBy: { name: "Pat Lee" },
      dismissedAt: "2026-09-29T10:00:00Z",
      dismissReason: "Not a bug here.",
    });
    expect(findingLife(dismissed)).toBe("dismissed");
    expect(fixOffered(dismissed)).toBe(false);
    // An undo leaves no dismissal fields (backend main OverlayDismissals).
    expect(fixOffered(fix({ undismissedAt: "2026-09-29T11:00:00Z" }))).toBe(true);
  });
});

describe("Worst on the PR, from the finding's own life", () => {
  it("never says an earlier review posted what no review posted", () => {
    expect(worstCaption("summary", "")).toBe(
      "listed in the PR summary, not inline; nothing of this review's own is inline",
    );
    expect(worstCaption("summary", "")).not.toMatch(/earlier review/);
    expect(worstCaption("posted", "")).toBe("posted by this review");
    expect(worstCaption("in_body", "")).toMatch(/PR summary \(GitHub refused it inline\)/);
    expect(worstCaption("on_pr", "medium")).toBe(
      "already on the PR from an earlier review; the worst this review posted is Medium",
    );
  });
});

describe("review verdict settings (backend#3118)", () => {
  it("sends the verdict fields only when changed; omitted keeps the saved value", () => {
    const repo = {
      fullName: "o/r",
      endpointId: "ep",
      enabled: true,
      reviewVerdicts: false,
      blockingSeverity: "high" as const,
    };
    const initial = draftFromRepository(repo);
    expect(initial.reviewVerdicts).toBe(false);
    expect(initial.blockingSeverity).toBe("high");
    const untouched = saveBody(initial, initial, {
      ...initial,
      minConfidence: 80,
    }) as unknown as Record<string, unknown>;
    expect(untouched).not.toHaveProperty("reviewVerdicts");
    expect(untouched).not.toHaveProperty("blockingSeverity");
    const on = saveBody(initial, initial, {
      ...initial,
      reviewVerdicts: true,
      blockingSeverity: "critical",
    }) as unknown as Record<string, unknown>;
    expect(on).toMatchObject({ reviewVerdicts: true, blockingSeverity: "critical" });
    // A backend without the setting: neither field exists in the draft.
    expect(draftFromRepository({ fullName: "o/r" }).reviewVerdicts).toBeUndefined();
  });

  it("names each verdict the same way everywhere", () => {
    expect(
      verdictLabel({
        event: "REQUEST_CHANGES",
        blockingSeverity: "high",
        blockingFindings: 2,
        submitted: true,
      })?.short,
    ).toBe("Changes requested (2 blocking)");
    expect(
      verdictLabel({
        event: "COMMENT",
        blockingSeverity: "high",
        blockingFindings: 0,
        reason: "incomplete_review",
        submitted: false,
      })?.detail,
    ).toMatch(/^the review wasn't complete/);
    expect(verdictLabel(undefined)).toBeNull();
    expect(thresholdsLine({ minSeverity: "low" })).toContain("verdicts off");
    expect(thresholdsLine({ reviewVerdicts: true, blockingSeverity: "critical" })).toContain(
      "verdicts on (Critical and above blocks)",
    );
  });
});

describe("status buckets (round 16 evaluator H1)", () => {
  it("puts each finding in exactly one bucket, a dismissed one only under Dismissed", () => {
    const posted = fix({ id: "a" });
    const dismissed = fix({
      id: "b",
      dismissed: true,
      dismissedBy: { name: "Pat" },
      dismissedAt: "2026-09-30T10:00:00Z",
    });
    const held = fix({ id: "c", status: "withheld", withheldReason: "below_severity" });
    const earlier = fix({ id: "d", status: "duplicate" });
    const buckets = [posted, dismissed, held, earlier].map(statusBucket);
    expect(buckets).toEqual(["posted", "dismissed", "withheld", "duplicate"]);
    const counts = new Map<string, number>();
    for (const b of buckets) counts.set(b, (counts.get(b) ?? 0) + 1);
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(4);
    // Undone: it is back in its own bucket.
    expect(statusBucket(fix({ id: "b", undismissedAt: "2026-09-30T11:00:00Z" }))).toBe("posted");
  });
});

describe("the verdict line names its verdict once (round 16 manager M)", () => {
  const base = { blockingSeverity: "high" as const, blockingFindings: 0, submitted: true };
  it.each([
    [
      { ...base, event: "APPROVE" as const },
      "Approved: a complete review with nothing High and above open.",
    ],
    [
      { ...base, event: "REQUEST_CHANGES" as const, blockingFindings: 2 },
      "Changes requested (2 blocking): it posted 2 findings High and above.",
    ],
    [
      {
        ...base,
        event: "COMMENT" as const,
        reason: "blocking_finding_open" as const,
        submitted: false,
      },
      "No verdict: a finding at or above the blocking severity is open on the pull request (already on it, or held back). An earlier verdict stands.",
    ],
  ])("%j", (verdict, line) => {
    expect(verdictLine(verdict)).toBe(line);
    const words = verdictLine(verdict).toLowerCase();
    for (const label of ["no verdict", "approved", "changes requested"])
      expect(words.split(label).length - 1).toBeLessThanOrEqual(1);
  });
});
