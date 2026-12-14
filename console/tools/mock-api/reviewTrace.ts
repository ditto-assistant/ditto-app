import type {
  ReviewFinding,
  ReviewResult,
  ReviewRun,
  ReviewTraceEvent,
} from "../../packages/api-client/src";

/**
 * The engine's live trace for a simulator run (CONTRACT DITTO-168, Hop 1 as
 * the backend stores and serves it): lenses × file groups as sub-agents,
 * their reads and candidates, then the verifier's verdicts. Built from what
 * the run finds (its result, or the result it will have), so every mark on
 * the swarm lands on a finding the page later lists, with that finding's
 * verdict. Deterministic per run id; `t` is seconds into the engine's call.
 */

const LENSES = ["correctness", "security, data and concurrency", "contracts across files"];
const LOW_RISK = /(_test\.go|\.test\.[jt]sx?|\.spec\.[jt]sx?|\.md|\.mdx|\/testdata\/|fixtures?\/)/;
const HIGH_RISK =
  /(auth|token|secret|crypt|sql|migration|billing|payment|spend|limit|middleware|api\/)/i;

function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

type Draft = Omit<ReviewTraceEvent, "seq">;

/**
 * Every event of the run's current attempt, in time order, for an engine
 * call lasting `window` seconds.
 */
export function simulatedTrace(run: ReviewRun, result: ReviewResult, window: number): Draft[] {
  const random = rng(`${run.id}:${run.headSha}`);
  const findings = (result.findings ?? []) as ReviewFinding[];
  const paths = new Set<string>();
  for (const row of result.summary?.walkthrough ?? []) if (row.path) paths.add(row.path);
  for (const f of findings) if (f.path) paths.add(f.path);
  for (const symbol of result.context?.symbols ?? []) if (symbol.path) paths.add(symbol.path);
  if (paths.size === 0) paths.add("README.md");
  // Files the agents read that the PR did not change: callers, definitions.
  const context = [
    ...new Set(
      (result.context?.symbols ?? [])
        .map((s) => s.path)
        .filter((p): p is string => Boolean(p) && !paths.has(p!)),
    ),
  ];
  const files = [...paths].map((path) => {
    const lines = findings.filter((f) => f.path === path).map((f) => f.line);
    const symbols = (result.context?.symbols ?? [])
      .filter((s) => s.path === path)
      .map((s) => s.line ?? 1);
    const anchors = [...lines, ...symbols];
    const hunks: [number, number][] = anchors.length
      ? anchors
          .sort((a, b) => a - b)
          .map((line): [number, number] => [
            Math.max(1, line - 6),
            line + 10 + Math.floor(random() * 20),
          ])
      : [[1, 20 + Math.floor(random() * 60)]];
    const added = hunks.reduce((sum, [a, b]) => sum + (b - a + 1), 0);
    const tier = LOW_RISK.test(path) ? "low" : HIGH_RISK.test(path) ? "high" : "normal";
    return {
      path,
      additions: added,
      deletions: Math.floor(added * random() * 0.5),
      tier,
      lenses: tier === "low" ? 1 : Math.max(1, Math.min(3, result.passes ?? 3)),
      hunks,
    };
  });
  const passes = Math.max(1, Math.min(3, result.passes ?? 3));
  const lenses = LENSES.slice(0, passes);
  const concurrency = Math.min(16, Math.max(6, Math.floor(24 / passes)));

  const events: Draft[] = [];
  const at = (t: number, event: Omit<Draft, "t">) =>
    events.push({ ...event, t: Math.round(t * 1000) / 1000 });
  const review = { start: window * 0.12, end: window * 0.68 };
  at(0, { type: "phase", phase: "setup" });
  at(window * 0.04, { type: "phase", phase: "index" });
  at(window * 0.09, { type: "phase", phase: "plan" });
  at(window * 0.1, { type: "plan", plan: { lenses, concurrency, files } });

  // One agent per file per lens (the engine bundles small files; the
  // simulator's PRs are a few files each), low-risk files in lens 0 only.
  type Agent = { id: string; lens: number; paths: string[]; start: number; end: number };
  const agents: Agent[] = [];
  // The engine runs at most `concurrency` agents per lens at once; the rest
  // queue for a free slot, so the swarm fills up, plateaus, then drains.
  for (let lens = 0; lens < lenses.length; lens++) {
    const slots: number[] = Array.from({ length: concurrency }, () => review.start);
    for (const file of files) {
      if (lens > 0 && file.tier === "low") continue;
      const id = `L${lens}:${file.path}`;
      at(window * 0.1 + 0.01, { type: "agent.planned", agent: id, lens, paths: [file.path] });
      const slot = slots.indexOf(Math.min(...slots));
      const start = Math.min(review.end, slots[slot]! + random() * 0.8);
      const length = (review.end - review.start) * (0.18 + random() * 0.3);
      const end = Math.min(review.end, start + length);
      slots[slot] = end;
      agents.push({ id, lens, paths: [file.path], start, end });
    }
  }
  // What a real review of a wide PR also has: a group the review window cut
  // off before it started, and one whose provider call failed. The backend
  // sends outcomes as their class (completed, failed, not_started, ...).
  const wide = files.length >= 6;
  const cutOff = wide ? agents.filter((a) => a.lens === lenses.length - 1).at(-1) : undefined;
  const failing = wide ? agents.filter((a) => a.lens === 0)[2] : undefined;
  for (const agent of agents) {
    if (agent === cutOff) {
      at(review.end, { type: "agent.end", agent: agent.id, outcome: "not_started", seconds: 0 });
      continue;
    }
    at(agent.start, { type: "agent.start", agent: agent.id, lens: agent.lens, paths: agent.paths });
    const file = files.find((f) => f.path === agent.paths[0])!;
    const reads = 3 + Math.floor(random() * 5);
    for (let r = 0; r < reads; r++) {
      const t = agent.start + ((agent.end - agent.start) * (r + 0.5)) / (reads + 1);
      const outside = context.length && random() < 0.25;
      if (outside) {
        at(t, {
          type: "agent.tool",
          agent: agent.id,
          tool: "file_read",
          path: context[Math.floor(random() * context.length)],
          line: 1 + Math.floor(random() * 80),
          round: r + 1,
        });
        continue;
      }
      const [from, to] = file.hunks[Math.floor(random() * file.hunks.length)]!;
      const line = from + Math.floor(random() * Math.max(1, to - from));
      const tool = r === 0 ? "file_read_diff" : random() < 0.2 ? "code_search" : "file_read";
      at(t, {
        type: "agent.tool",
        agent: agent.id,
        tool,
        ...(tool === "code_search"
          ? {}
          : { path: file.path, line, endLine: Math.min(to, line + 30) }),
        round: r + 1,
      });
    }
    at(agent.end, {
      type: "agent.end",
      agent: agent.id,
      outcome: agent === failing ? "failed" : "completed",
      seconds: Math.round((agent.end - agent.start) * 10) / 10,
    });
  }
  // A style note the engine drops before verifying: a candidate with no verdict.
  const noter = agents.find(
    (a) => a !== cutOff && a !== failing && !findings.some((f) => f.path === a.paths[0]),
  );
  if (wide && noter) {
    const file = files.find((f) => f.path === noter.paths[0])!;
    at(noter.start + (noter.end - noter.start) * 0.5, {
      type: "agent.finding",
      agent: noter.id,
      path: noter.paths[0],
      line: file.hunks[0]![0],
      severity: "low",
      category: "style",
    });
  }
  // Each finding is raised by one lens's agent on its file, before that agent ends.
  findings.forEach((f, i) => {
    const holders = agents.filter((a) => a.paths.includes(f.path) && a !== cutOff);
    const agent = holders[i % Math.max(1, holders.length)];
    if (!agent) return;
    at(agent.start + (agent.end - agent.start) * (0.55 + random() * 0.35), {
      type: "agent.finding",
      agent: agent.id,
      path: f.path,
      // The engine's line is the start of the range, endLine its end.
      line: f.startLine || f.line,
      endLine: f.startLine && f.startLine !== f.line ? f.line : undefined,
      severity: f.severity ?? "low",
      category: f.category,
    });
  });
  const verify = { start: review.end + window * 0.02, end: window * 0.9 };
  at(verify.start, { type: "phase", phase: "verify" });
  const step = findings.length ? (verify.end - verify.start) / (findings.length + 1) : 0;
  findings.forEach((f, i) => {
    const agent = `V:${i + 1}`;
    const start = verify.start + step * (i + 0.3);
    at(start, {
      type: "verify.start",
      agent,
      path: f.path,
      line: f.line,
      severity: f.severity ?? "low",
    });
    at(start + step * 0.9, {
      type: "verify.end",
      agent,
      path: f.path,
      line: f.line,
      severity: f.severity ?? "low",
      status: f.status === "already_on_pr" ? "duplicate" : (f.status ?? "posted"),
      confidence: f.confidence ?? 80,
    });
  });
  at(window * 0.92, { type: "phase", phase: "summary" });
  at(window, { type: "phase", phase: "done" });
  // The engine's 2-second heartbeat while agents run.
  for (let t = 2; t < window; t += 2) {
    const active = agents.filter((a) => a !== cutOff && a.start <= t && a.end > t).length;
    at(t, {
      type: "stats",
      stats: {
        active,
        queued: agents.filter((a) => a.start > t).length,
        calls: Math.round((t / window) * agents.length * 6),
        inputTokens: Math.round((t / window) * (result.inputTokens ?? 60_000)),
        outputTokens: Math.round((t / window) * (result.outputTokens ?? 6_000)),
        costUsd: Math.round((t / window) * (result.costUsd ?? 0.2) * 10_000) / 10_000,
      },
    });
  }
  return events.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

/** Server-Sent Events frames, as the backend writes them. */
export const sseFrame = (event: string, data: unknown, id?: number) =>
  `${id !== undefined ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
