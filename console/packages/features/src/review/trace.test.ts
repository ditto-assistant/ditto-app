import { describe, expect, it } from "vitest";
import type { ReviewTraceEvent } from "@heyditto/api-client";
import { applyEvents, cellKey, emptyTrace, traceCounts, traceFromResult, xOf } from "./trace";

const plan: ReviewTraceEvent = {
  seq: 2,
  t: 1,
  type: "plan",
  plan: {
    lenses: ["correctness", "security, data and concurrency"],
    concurrency: 12,
    files: [
      {
        path: "pkg/api/review.go",
        additions: 80,
        deletions: 4,
        tier: "high",
        lenses: 2,
        hunks: [[100, 180]],
      },
      {
        path: "docs/review.md",
        additions: 10,
        deletions: 0,
        tier: "low",
        lenses: 1,
        hunks: [[1, 10]],
      },
      {
        path: "pkg/store/runs.go",
        additions: 30,
        deletions: 2,
        tier: "normal",
        lenses: 2,
        hunks: [
          [10, 40],
          [90, 120],
        ],
      },
    ],
  },
};

const run: ReviewTraceEvent[] = [
  { seq: 1, type: "attempt", attempt: 1 },
  plan,
  {
    seq: 3,
    t: 1.1,
    type: "agent.planned",
    agent: "L0:pkg/api/review.go",
    lens: 0,
    paths: ["pkg/api/review.go"],
  },
  {
    seq: 4,
    t: 1.1,
    type: "agent.planned",
    agent: "L1:pkg/api/review.go",
    lens: 1,
    paths: ["pkg/api/review.go"],
  },
  {
    seq: 5,
    t: 1.1,
    type: "agent.planned",
    agent: "L0:docs/review.md,pkg/store/runs.go",
    lens: 0,
    paths: ["docs/review.md", "pkg/store/runs.go"],
  },
  {
    seq: 6,
    t: 2,
    type: "agent.start",
    agent: "L0:pkg/api/review.go",
    lens: 0,
    paths: ["pkg/api/review.go"],
  },
  {
    seq: 7,
    t: 2.2,
    type: "agent.start",
    agent: "L1:pkg/api/review.go",
    lens: 1,
    paths: ["pkg/api/review.go"],
  },
  {
    seq: 8,
    t: 3,
    type: "agent.tool",
    agent: "L0:pkg/api/review.go",
    tool: "file_read",
    path: "pkg/api/review.go",
    line: 140,
    endLine: 170,
  },
  {
    seq: 9,
    t: 3.5,
    type: "agent.tool",
    agent: "L1:pkg/api/review.go",
    tool: "file_read",
    path: "pkg/auth/session.go",
    line: 12,
  },
  {
    seq: 10,
    t: 4,
    type: "agent.finding",
    agent: "L1:pkg/api/review.go",
    path: "pkg/api/review.go",
    line: 160,
    severity: "high",
    category: "security",
  },
  {
    seq: 11,
    t: 5,
    type: "agent.end",
    agent: "L0:pkg/api/review.go",
    outcome: "completed",
    seconds: 3,
  },
  {
    seq: 12,
    t: 6,
    type: "agent.end",
    agent: "L1:pkg/api/review.go",
    outcome: "completed",
    seconds: 3.8,
  },
  {
    seq: 13,
    t: 6.5,
    type: "agent.end",
    agent: "L0:docs/review.md,pkg/store/runs.go",
    outcome: "not_started: review deadline",
  },
  { seq: 14, t: 7, type: "phase", phase: "verify" },
  {
    seq: 15,
    t: 7.1,
    type: "verify.start",
    agent: "V:1",
    path: "pkg/api/review.go",
    line: 160,
    severity: "high",
  },
  {
    seq: 16,
    t: 8,
    type: "verify.end",
    agent: "V:1",
    path: "pkg/api/review.go",
    line: 160,
    severity: "high",
    status: "posted",
    confidence: 88,
  },
];

describe("applyEvents", () => {
  it("folds a run into lens × file cells, agents and verdicts", () => {
    const state = emptyTrace();
    applyEvents(state, run.slice(0, 8));
    expect(state.source).toBe("events");
    expect(state.lenses).toHaveLength(2);
    // Highest risk first, then path; rows never jump afterwards.
    expect(state.files.map((f) => f.path)).toEqual([
      "pkg/api/review.go",
      "pkg/store/runs.go",
      "docs/review.md",
    ]);
    expect(state.running).toBe(2);
    expect(state.cells[cellKey("pkg/api/review.go", 0)]!.state).toBe("running");
    expect(state.cells[cellKey("pkg/store/runs.go", 0)]!.state).toBe("planned");
    // A low-risk file the second lens skips has no cell there.
    expect(state.cells[cellKey("docs/review.md", 1)]).toBeUndefined();
    const ping = state.cells[cellKey("pkg/api/review.go", 0)]!.ping!;
    expect(ping.kind).toBe("read");
    expect(xOf(state.files[0]!, ping.line)).toBeCloseTo((140 - 100) / 80);

    applyEvents(state, run.slice(8));
    expect(state.contextReads).toBe(1);
    expect(state.running).toBe(0);
    expect(state.peak).toBe(2);
    expect(state.cells[cellKey("pkg/api/review.go", 1)]!.state).toBe("done");
    expect(state.cells[cellKey("pkg/store/runs.go", 0)]!.state).toBe("failed");
    expect(state.candidates).toHaveLength(1);
    expect(state.candidates[0]).toMatchObject({ lens: 1, verdict: "posted", confidence: 88 });
    expect(state.phase).toBe("verify");
    expect(traceCounts(state)).toMatchObject({
      agents: 3,
      finished: 3,
      files: 3,
      lenses: 2,
      candidates: 1,
      verified: 1,
      posted: 1,
    });
    expect(state.feed.at(-1)).toMatchObject({ verb: "verified", tone: "posted" });
  });

  it("ignores replayed events and starts over on a new attempt", () => {
    const state = emptyTrace();
    applyEvents(state, run);
    const before = traceCounts(state);
    applyEvents(state, run.slice(3, 9));
    expect(traceCounts(state)).toEqual(before);
    applyEvents(state, [{ seq: 100, type: "attempt", attempt: 2 }]);
    expect(state.attempt).toBe(2);
    expect(state.agentOrder).toHaveLength(0);
    expect(state.files).toHaveLength(0);
    applyEvents(state, [{ ...plan, seq: 101 }]);
    expect(state.files).toHaveLength(3);
  });

  it("numbers agents in the order they appear, split pieces included", () => {
    const state = emptyTrace();
    applyEvents(state, [
      plan,
      {
        seq: 3,
        type: "agent.start",
        agent: "L0:a,b",
        lens: 0,
        paths: ["pkg/api/review.go", "pkg/store/runs.go"],
      },
      {
        seq: 4,
        type: "agent.start",
        agent: "L0:pkg/store/runs.go",
        parent: "L0:a,b",
        paths: ["pkg/store/runs.go"],
      },
    ]);
    expect(state.agents["L0:pkg/store/runs.go"]).toMatchObject({ n: 2, lens: 0, parent: "L0:a,b" });
    expect(state.cells[cellKey("pkg/store/runs.go", 0)]!.agents).toEqual([
      "L0:a,b",
      "L0:pkg/store/runs.go",
    ]);
  });
});

describe("traceFromResult", () => {
  it("draws a finished run's agents from its timings", () => {
    const state = traceFromResult({
      passes: 3,
      timings: {
        setupSeconds: 4,
        indexSeconds: 2,
        groups: [
          {
            lens: 0,
            paths: ["a.go", "b.go"],
            queuedSeconds: 0,
            runSeconds: 30,
            calls: 9,
            outcome: "completed",
          },
          {
            lens: 1,
            paths: ["a.go"],
            queuedSeconds: 5,
            runSeconds: 20,
            calls: 6,
            outcome: "completed",
          },
          {
            lens: 2,
            paths: ["a.go"],
            queuedSeconds: 10,
            runSeconds: 0,
            calls: 0,
            outcome: "failed: provider",
          },
        ],
        risk: [{ path: "a.go", tier: "high", score: 3, lenses: 3 }],
      },
      findings: [{ path: "a.go", line: 12, body: "x", severity: "medium", status: "withheld" }],
    });
    expect(state.source).toBe("timings");
    expect(state.lenses).toHaveLength(3);
    expect(state.files.map((f) => f.path)).toEqual(["a.go", "b.go"]);
    // The failed group never ran, so it never counted as in flight.
    expect(state.peak).toBe(2);
    expect(state.cells[cellKey("a.go", 2)]!.state).toBe("failed");
    expect(state.candidates[0]).toMatchObject({ verdict: "withheld", severity: "medium" });
  });

  it("is empty without timings", () => {
    expect(traceFromResult({}).source).toBe("none");
    expect(traceFromResult(undefined).agentOrder).toHaveLength(0);
  });
});

describe("placement and verdicts", () => {
  it("moves earlier marks with the hunks when a later read widens the file", () => {
    const state = emptyTrace();
    applyEvents(state, [
      { ...plan, seq: 1 },
      { seq: 2, type: "agent.start", agent: "A", lens: 0, paths: ["pkg/api/review.go"] },
      {
        seq: 3,
        type: "agent.finding",
        agent: "A",
        path: "pkg/api/review.go",
        line: 180,
        severity: "high",
      },
    ]);
    const file = state.files[state.fileIndex["pkg/api/review.go"]!]!;
    expect(xOf(file, state.candidates[0]!.line)).toBe(1);
    applyEvents(state, [
      {
        seq: 4,
        type: "agent.tool",
        agent: "A",
        tool: "file_read",
        path: "pkg/api/review.go",
        line: 340,
      },
    ]);
    // The span is now 100..340: the mark at 180 sits a third of the way, with its hunk.
    expect(xOf(file, state.candidates[0]!.line)).toBeCloseTo(80 / 240);
  });

  it("gives each verifier item's verdict to the candidate it took", () => {
    const state = emptyTrace();
    applyEvents(state, [
      { ...plan, seq: 1 },
      {
        seq: 2,
        type: "agent.finding",
        agent: "L0:x",
        lens: 0,
        path: "pkg/api/review.go",
        line: 64,
        severity: "high",
      },
      {
        seq: 3,
        type: "agent.finding",
        agent: "L1:x",
        lens: 1,
        path: "pkg/api/review.go",
        line: 64,
        severity: "high",
      },
      {
        seq: 4,
        type: "verify.start",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 64,
        severity: "high",
      },
      {
        seq: 5,
        type: "verify.start",
        agent: "V:2",
        path: "pkg/api/review.go",
        line: 64,
        severity: "high",
      },
      // V:2 finishes first.
      {
        seq: 6,
        type: "verify.end",
        agent: "V:2",
        path: "pkg/api/review.go",
        line: 64,
        severity: "high",
        status: "duplicate",
        confidence: 40,
      },
      {
        seq: 7,
        type: "verify.end",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 64,
        severity: "high",
        status: "posted",
        confidence: 90,
      },
    ]);
    const [a, b] = state.candidates;
    expect(a).toMatchObject({ lens: 0, verdict: "posted", confidence: 90 });
    expect(b).toMatchObject({ lens: 1, verdict: "duplicate", confidence: 40 });
    // A verdict for a candidate whose own event was dropped never overwrites a decided one.
    applyEvents(state, [
      {
        seq: 8,
        type: "verify.end",
        agent: "V:3",
        path: "pkg/api/review.go",
        line: 66,
        severity: "low",
        status: "withheld",
      },
    ]);
    expect(state.candidates).toHaveLength(3);
    expect(state.candidates[0]!.verdict).toBe("posted");
  });

  it("keeps only the last lines of a long feed", () => {
    const state = emptyTrace();
    const reads = Array.from({ length: 500 }, (_, i) => ({
      seq: i + 3,
      type: "agent.tool",
      agent: "A",
      tool: "file_read",
      path: "pkg/api/review.go",
      line: 120,
    }));
    applyEvents(state, [
      { ...plan, seq: 1 },
      { seq: 2, type: "agent.start", agent: "A", lens: 0, paths: ["pkg/api/review.go"] },
      ...reads,
    ]);
    expect(state.feed).toHaveLength(40);
    expect(state.feed.at(-1)!.seq).toBe(502);
  });
});

describe("traceFromResult details", () => {
  it("counts model calls, writes a feed, keeps duplicate rows apart and reads already_on_pr as duplicate", () => {
    const state = traceFromResult({
      timings: {
        groups: [
          {
            lens: 0,
            paths: ["a.go"],
            queuedSeconds: 0,
            runSeconds: 10,
            calls: 4,
            outcome: "completed",
          },
          {
            lens: 0,
            paths: ["a.go"],
            queuedSeconds: 11,
            runSeconds: 5,
            calls: 2,
            outcome: "completed",
          },
        ],
      },
      findings: [{ path: "a.go", line: 3, body: "x", status: "already_on_pr" }],
    });
    expect(state.agentOrder).toHaveLength(2);
    expect(traceCounts(state)).toMatchObject({ agents: 2, finished: 2, reads: 6 });
    expect(state.feed.map((l) => l.verb)).toEqual(["finished", "finished"]);
    expect(state.candidates[0]!.verdict).toBe("duplicate");
  });
});

describe("tool calls and repeated ids", () => {
  it("counts searches as tool calls, not reads, and never reopens an ended agent", () => {
    const state = emptyTrace();
    applyEvents(state, [
      { ...plan, seq: 1 },
      { seq: 2, type: "agent.start", agent: "A", lens: 0, paths: ["pkg/api/review.go"] },
      {
        seq: 3,
        type: "agent.tool",
        agent: "A",
        tool: "code_search",
        path: "pkg/api/review.go",
        line: 120,
      },
      { seq: 4, type: "agent.tool", agent: "A", tool: "file_read" },
      { seq: 5, type: "agent.end", agent: "A", outcome: "completed" },
      { seq: 6, type: "agent.start", agent: "A", lens: 0, paths: ["pkg/api/review.go"] },
      { seq: 7, type: "agent.end", agent: "A", outcome: "completed" },
    ]);
    expect(state.reads).toBe(1);
    expect(state.cells[cellKey("pkg/api/review.go", 0)]!.ping).toBeUndefined();
    expect(state.feed.find((l) => l.seq === 4)!.verb).toBe("read a file");
    expect(traceCounts(state)).toMatchObject({ agents: 1, running: 0, finished: 1 });
  });

  it("does not let a reused verifier id overwrite a decided candidate", () => {
    const state = emptyTrace();
    applyEvents(state, [
      { ...plan, seq: 1 },
      {
        seq: 2,
        type: "agent.finding",
        agent: "L0:x",
        path: "pkg/api/review.go",
        line: 110,
        severity: "high",
      },
      {
        seq: 3,
        type: "agent.finding",
        agent: "L0:x",
        path: "pkg/api/review.go",
        line: 150,
        severity: "low",
      },
      {
        seq: 4,
        type: "verify.start",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 110,
        severity: "high",
      },
      {
        seq: 5,
        type: "verify.end",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 110,
        severity: "high",
        status: "posted",
      },
      {
        seq: 6,
        type: "verify.start",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 150,
        severity: "low",
      },
      {
        seq: 7,
        type: "verify.end",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 150,
        severity: "low",
        status: "withheld",
      },
    ]);
    expect(state.candidates.map((c) => c.verdict)).toEqual(["posted", "withheld"]);
  });
});

describe("seams with the engine and backend", () => {
  it("does not count a split group as running while its pieces run", () => {
    const state = emptyTrace();
    applyEvents(state, [
      { ...plan, seq: 1 },
      {
        seq: 2,
        type: "agent.start",
        agent: "G",
        lens: 0,
        paths: ["pkg/api/review.go", "pkg/store/runs.go"],
      },
      { seq: 3, type: "agent.start", agent: "P1", parent: "G", paths: ["pkg/api/review.go"] },
      { seq: 4, type: "agent.start", agent: "P2", parent: "G", paths: ["pkg/store/runs.go"] },
    ]);
    expect(state.running).toBe(2);
    expect(state.peak).toBe(2);
    applyEvents(state, [
      { seq: 5, type: "agent.end", agent: "P1", outcome: "completed" },
      { seq: 6, type: "agent.end", agent: "P2", outcome: "failed" },
      { seq: 7, type: "agent.end", agent: "G", outcome: "split" },
    ]);
    expect(traceCounts(state)).toMatchObject({ agents: 3, running: 0, finished: 3 });
    expect(state.agents["P2"]!.state).toBe("failed");
    expect(state.agents["G"]!.state).toBe("done");
  });

  it("shows class outcomes and counts verdicts out of the candidates the verifier took", () => {
    const state = emptyTrace();
    applyEvents(state, [
      { ...plan, seq: 1 },
      { seq: 2, type: "agent.planned", agent: "A", lens: 0, paths: ["pkg/api/review.go"] },
      { seq: 3, type: "agent.end", agent: "A", outcome: "not_started", seconds: 0 },
      {
        seq: 4,
        type: "agent.finding",
        agent: "B",
        path: "pkg/api/review.go",
        line: 110,
        severity: "high",
      },
      {
        seq: 5,
        type: "agent.finding",
        agent: "B",
        path: "pkg/api/review.go",
        line: 130,
        severity: "low",
        category: "style",
      },
      {
        seq: 6,
        type: "verify.start",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 110,
        severity: "high",
      },
      {
        seq: 7,
        type: "verify.end",
        agent: "V:1",
        path: "pkg/api/review.go",
        line: 110,
        severity: "high",
        status: "posted",
      },
      // A verdict on a candidate whose path the engine could not name.
      { seq: 8, type: "verify.start", agent: "V:2", severity: "medium" },
      { seq: 9, type: "verify.end", agent: "V:2", severity: "medium", status: "withheld" },
      { seq: 10, type: "phase", phase: "done" },
    ]);
    expect(state.agents["A"]!.state).toBe("stopped");
    expect(state.cells[cellKey("pkg/api/review.go", 0)]!.state).toBe("failed");
    expect(traceCounts(state)).toMatchObject({ candidates: 3, sent: 2, verified: 2, unsent: 1 });
    // No file row for the unnamed candidate.
    expect(state.files.map((f) => f.path)).not.toContain("");
    expect(state.feed.at(-2)).toMatchObject({ verb: "held back", target: "a candidate" });
  });
});

describe("final-head guards", () => {
  it("logs a pathless flag and ignores a repeated start that adds nothing", () => {
    const state = emptyTrace();
    applyEvents(state, [
      { ...plan, seq: 1 },
      { seq: 2, type: "agent.start", agent: "A", lens: 0, paths: ["pkg/api/review.go"] },
      { seq: 3, type: "agent.start", agent: "A", lens: 0, paths: ["pkg/api/review.go"] },
      { seq: 4, type: "agent.finding", agent: "A", severity: "high" },
    ]);
    expect(state.feed.filter((l) => l.verb === "took")).toHaveLength(1);
    expect(state.feed.at(-1)).toMatchObject({ verb: "flagged", target: "a candidate" });
    expect(state.candidates).toHaveLength(0);
    expect(state.running).toBe(1);
  });
});
