import type {
  ReviewFinding,
  ReviewResult,
  ReviewTimings,
  ReviewTraceEvent,
  ReviewTraceStats,
} from "@heyditto/api-client";

/**
 * The review swarm, folded from the engine's live events
 * (GET /api/v5/review/runs/{id}/events) or, for a run that has none, from the
 * timings its result kept. A plain object mutated in place by `applyEvent`,
 * so the page can run it inside a Solid store's `produce` and repaint only
 * the cells an event touched.
 */

/** The engine's lens names (ditto-review internal/hosted/coverage.go). */
export const DEFAULT_LENSES = [
  "correctness",
  "security, data and concurrency",
  "contracts across files",
];

const LENS_TITLES: Record<string, string> = {
  correctness: "Correctness",
  "security, data and concurrency": "Security & data",
  "contracts across files": "Cross-file contracts",
};

export const lensTitle = (name: string | undefined, index: number) =>
  (name && LENS_TITLES[name]) ||
  (name ? name.charAt(0).toUpperCase() + name.slice(1) : `Lens ${index + 1}`);

export type AgentState = "planned" | "running" | "done" | "failed" | "stopped";

export interface TraceAgent {
  id: string;
  /** Display number, in the order agents first appeared. */
  n: number;
  lens: number;
  label: string;
  paths: string[];
  parent?: string;
  state: AgentState;
  startT?: number;
  endT?: number;
  outcome?: string;
  reads: number;
  findings: number;
  /** Split into per-file pieces: the pieces are what runs now. */
  waiting?: boolean;
}

export interface TraceFile {
  path: string;
  additions: number;
  deletions: number;
  tier: string;
  hunks: [number, number][];
  /** The line span the file's cells draw: its hunks, widened by lines seen. */
  from: number;
  to: number;
}

export interface TracePing {
  seq: number;
  /** The line it landed on: drawn against the file's span as it is now. */
  line: number;
  kind: "read" | "finding";
}

export type CellState = "idle" | "planned" | "running" | "done" | "failed";

export interface TraceCell {
  state: CellState;
  /** Agents holding this file in this lens, by id. */
  agents: string[];
  ping?: TracePing;
  reads: number;
}

export type Verdict = "pending" | "posted" | "withheld" | "duplicate" | "comment_limit" | string;

export interface TraceCandidate {
  key: string;
  path: string;
  line: number;
  severity: string;
  lens: number;
  agent: string;
  /** Undefined until the verifier picks it up. */
  verdict?: Verdict;
  confidence?: number;
  /** The verifier item ("V:n") that took it, so its verdict lands on it alone. */
  verifier?: string;
}

export interface FeedLine {
  seq: number;
  t: number;
  agent?: number;
  lens?: number;
  verb: string;
  target: string;
  tone?: "finding" | "posted" | "withheld" | "phase";
  severity?: string;
}

export type Phase = "setup" | "index" | "plan" | "review" | "verify" | "summary" | "done";

export interface TraceState {
  /** Where the trace came from: live events, or a finished run's timings. */
  source: "events" | "timings" | "none";
  attempt: number;
  phase: Phase | "";
  lenses: string[];
  concurrency: number;
  files: TraceFile[];
  /** path → index into files. */
  fileIndex: Record<string, number>;
  /** `${path}\u0000${lens}` → cell. */
  cells: Record<string, TraceCell>;
  agents: Record<string, TraceAgent>;
  agentOrder: string[];
  candidates: TraceCandidate[];
  stats?: ReviewTraceStats;
  /** Agents in flight over time: one sample per start or end. */
  samples: { t: number; active: number }[];
  peak: number;
  running: number;
  finished: number;
  reads: number;
  /** Reads of files outside the diff: callers, definitions, tests. */
  contextReads: number;
  lastSeq: number;
  lastT: number;
  truncated: boolean;
  /** The engine sent only the riskiest files of a very large pull request. */
  planTrimmed: boolean;
  feed: FeedLine[];
}

export const FEED_LIMIT = 40;

export function emptyTrace(): TraceState {
  return {
    source: "none",
    attempt: 0,
    phase: "",
    lenses: [],
    concurrency: 0,
    files: [],
    fileIndex: {},
    cells: {},
    agents: {},
    agentOrder: [],
    candidates: [],
    samples: [],
    peak: 0,
    running: 0,
    finished: 0,
    reads: 0,
    contextReads: 0,
    lastSeq: 0,
    lastT: 0,
    truncated: false,
    planTrimmed: false,
    feed: [],
  };
}

export const cellKey = (path: string, lens: number) => `${path}\u0000${lens}`;

const TIER_ORDER: Record<string, number> = { high: 0, normal: 1, low: 2 };

/** Highest risk first, then path: a stable order rows never jump out of. */
export function compareFiles(a: TraceFile, b: TraceFile) {
  return (TIER_ORDER[a.tier] ?? 1) - (TIER_ORDER[b.tier] ?? 1) || a.path.localeCompare(b.path);
}

function ensureLens(state: TraceState, lens: number) {
  while (state.lenses.length <= lens) state.lenses.push(DEFAULT_LENSES[state.lenses.length] ?? "");
}

function ensureFile(state: TraceState, path: string): TraceFile {
  const at = state.fileIndex[path];
  if (at !== undefined) return state.files[at];
  const file: TraceFile = {
    path,
    additions: 0,
    deletions: 0,
    tier: "normal",
    hunks: [],
    from: 1,
    to: 1,
  };
  state.fileIndex[path] = state.files.length;
  state.files.push(file);
  return file;
}

function ensureCell(state: TraceState, path: string, lens: number): TraceCell {
  const key = cellKey(path, lens);
  return (state.cells[key] ??= { state: "idle", agents: [], reads: 0 });
}

/** Widens the file's span to take in `line`; returns the line (0 when unknown). */
function place(file: TraceFile, line: number | undefined): number {
  if (!line || line < 1) return 0;
  if (file.hunks.length === 0 && file.to <= 1) {
    file.from = Math.max(1, line - 40);
    file.to = line + 40;
  }
  if (line < file.from) file.from = line;
  if (line > file.to) file.to = line;
  return line;
}

/**
 * Where `line` falls across the file's span now, 0..1. Computed when drawn,
 * not when the event arrived: a later read further down the file widens the
 * span, and every earlier mark has to move with the hunks.
 */
export function xOf(file: TraceFile, line: number): number {
  if (!line || file.to <= file.from) return 0.5;
  return Math.min(1, Math.max(0, (line - file.from) / (file.to - file.from)));
}

function cellStateOf(state: TraceState, cell: TraceCell): CellState {
  const held = cell.agents.map((id) => state.agents[id]).filter(Boolean);
  if (held.length === 0) return cell.state === "idle" ? "idle" : cell.state;
  if (held.some((a) => a.state === "running")) return "running";
  if (held.some((a) => a.state === "planned")) return "planned";
  if (held.every((a) => a.state === "failed" || a.state === "stopped")) return "failed";
  return "done";
}

function refreshCells(state: TraceState, agent: TraceAgent) {
  for (const path of agent.paths) {
    const cell = ensureCell(state, path, agent.lens);
    cell.state = cellStateOf(state, cell);
  }
}

function agentFor(state: TraceState, event: ReviewTraceEvent): TraceAgent | undefined {
  if (!event.agent) return undefined;
  const existing = state.agents[event.agent];
  if (existing) return existing;
  const parent = event.parent ? state.agents[event.parent] : undefined;
  const lens = event.lens ?? parent?.lens ?? 0;
  ensureLens(state, lens);
  const agent: TraceAgent = {
    id: event.agent,
    n: state.agentOrder.length + 1,
    lens,
    label: event.label ?? "",
    paths: event.paths?.length ? [...event.paths] : event.path ? [event.path] : [],
    parent: event.parent,
    state: "planned",
    reads: 0,
    findings: 0,
  };
  state.agents[agent.id] = agent;
  state.agentOrder.push(agent.id);
  for (const path of agent.paths) {
    ensureFile(state, path);
    const cell = ensureCell(state, path, lens);
    if (!cell.agents.includes(agent.id)) cell.agents.push(agent.id);
  }
  return agent;
}

function sample(state: TraceState, t: number) {
  state.samples.push({ t, active: state.running });
  if (state.running > state.peak) state.peak = state.running;
}

function feed(state: TraceState, line: FeedLine) {
  state.feed.push(line);
  // Trimmed in bulk (applyEvents trims to FEED_LIMIT after each batch): a
  // splice per event is dozens of proxied writes inside a store.
  if (state.feed.length > FEED_LIMIT * 4) trimFeed(state);
}

function trimFeed(state: TraceState) {
  if (state.feed.length > FEED_LIMIT) state.feed.splice(0, state.feed.length - FEED_LIMIT);
}

const short = (path: string) => {
  const parts = path.split("/");
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : path;
};

const lines = (event: ReviewTraceEvent) =>
  event.line
    ? event.endLine && event.endLine !== event.line
      ? `:${event.line}–${event.endLine}`
      : `:${event.line}`
    : "";

/** A tool event without a path: the engine names a file only when it is a real one in the repository. */
const TOOL_VERB_ALONE: Record<string, string> = {
  file_read: "read a file",
  file_read_diff: "read the diff",
  file_find: "looked for a file",
  code_search: "searched the code",
};

const TOOL_VERB: Record<string, string> = {
  file_read: "read",
  file_read_diff: "read the diff of",
  file_find: "looked for",
  code_search: "searched the code",
};

/** Folds one event into the state. Events at or below `lastSeq` are ignored. */
export function applyEvent(state: TraceState, event: ReviewTraceEvent): void {
  if (event.seq <= state.lastSeq) return;
  state.lastSeq = event.seq;
  state.source = "events";
  const t = typeof event.t === "number" ? event.t : state.lastT;
  if (event.type !== "attempt") state.lastT = Math.max(state.lastT, t);
  switch (event.type) {
    case "attempt": {
      // A retry runs the same run again: start the picture over.
      delete state.stats;
      const next = emptyTrace();
      Object.assign(state, next, {
        source: "events",
        attempt: event.attempt ?? state.attempt + 1,
        lastSeq: event.seq,
      });
      return;
    }
    case "phase": {
      if (event.phase) state.phase = event.phase as Phase;
      if (event.phase === "verify" || event.phase === "done")
        feed(state, {
          seq: event.seq,
          t,
          verb: PHASE_FEED[event.phase],
          target: "",
          tone: "phase",
        });
      return;
    }
    case "plan": {
      const plan = event.plan;
      if (!plan) return;
      state.lenses = plan.lenses.length ? [...plan.lenses] : state.lenses;
      state.concurrency = plan.concurrency || state.concurrency;
      state.planTrimmed = Boolean(plan.truncated);
      for (const f of plan.files) {
        const file = ensureFile(state, f.path);
        file.additions = f.additions;
        file.deletions = f.deletions;
        file.tier = f.tier || "normal";
        file.hunks = (f.hunks ?? []).filter((h) => h.length === 2 && h[1] >= h[0]);
        if (file.hunks.length) {
          file.from = Math.min(...file.hunks.map((h) => h[0]));
          file.to = Math.max(...file.hunks.map((h) => h[1]));
        }
      }
      sortFiles(state);
      if (!state.phase || state.phase === "setup" || state.phase === "index") state.phase = "plan";
      return;
    }
    case "agent.planned": {
      const agent = agentFor(state, event);
      if (agent) refreshCells(state, agent);
      return;
    }
    case "agent.start": {
      const agent = agentFor(state, event);
      if (!agent) return;
      // An agent that already ended is not reopened (a replayed or repeated id).
      if (agent.state !== "planned" && agent.state !== "running") return;
      // A repeated start of a running agent only matters if it adds paths.
      if (agent.state === "running" && !(event.paths ?? []).some((p) => !agent.paths.includes(p)))
        return;
      if (agent.state !== "running") {
        agent.state = "running";
        agent.startT = t;
        state.running += 1;
        // A piece split off a running group: the group waits on its pieces,
        // so it stops counting as a running agent until it ends.
        const parent = agent.parent ? state.agents[agent.parent] : undefined;
        if (parent?.state === "running" && !parent.waiting) {
          parent.waiting = true;
          state.running = Math.max(0, state.running - 1);
        }
        sample(state, t);
      }
      if (event.paths?.length) {
        for (const path of event.paths)
          if (!agent.paths.includes(path)) {
            agent.paths.push(path);
            ensureFile(state, path);
            const cell = ensureCell(state, path, agent.lens);
            if (!cell.agents.includes(agent.id)) cell.agents.push(agent.id);
          }
      }
      refreshCells(state, agent);
      if (state.phase !== "verify" && state.phase !== "done") state.phase = "review";
      feed(state, {
        seq: event.seq,
        t,
        agent: agent.n,
        lens: agent.lens,
        verb: event.parent ? "split off" : "took",
        target: agent.paths.length === 1 ? short(agent.paths[0]) : `${agent.paths.length} files`,
      });
      return;
    }
    case "agent.tool": {
      const agent = agentFor(state, event);
      // Searches are not reads: they count, and blink, only as tool calls.
      const read = !event.tool || event.tool === "file_read" || event.tool === "file_read_diff";
      if (read) {
        state.reads += 1;
        if (agent) agent.reads += 1;
      }
      const inDiff = event.path !== undefined && state.fileIndex[event.path] !== undefined;
      // A diff read is of a changed file even when the plan left it out.
      if (read && event.path && !inDiff && event.tool !== "file_read_diff") state.contextReads += 1;
      if (read && agent && event.path && inDiff) {
        const file = state.files[state.fileIndex[event.path]];
        const cell = ensureCell(state, event.path, agent.lens);
        cell.reads += 1;
        cell.ping = { seq: event.seq, line: place(file, event.line), kind: "read" };
      }
      if (agent)
        feed(state, {
          seq: event.seq,
          t,
          agent: agent.n,
          lens: agent.lens,
          verb: event.path
            ? (TOOL_VERB[event.tool ?? ""] ?? (event.tool || "used a tool"))
            : (TOOL_VERB_ALONE[event.tool ?? ""] ?? "used a tool"),
          target: event.path ? `${short(event.path)}${lines(event)}` : "",
        });
      return;
    }
    case "agent.finding": {
      const agent = agentFor(state, event);
      if (!event.path) {
        // The engine names the file only when it is a real one; the flag
        // still happened. Its verdict, if any, arrives as its own candidate.
        if (agent)
          feed(state, {
            seq: event.seq,
            t,
            agent: agent.n,
            lens: agent.lens,
            verb: "flagged",
            target: "a candidate",
            tone: "finding",
            severity: event.severity,
          });
        return;
      }
      const file = ensureFile(state, event.path);
      const lens = agent?.lens ?? event.lens ?? 0;
      const line = place(file, event.line);
      if (agent) agent.findings += 1;
      const cell = ensureCell(state, event.path, lens);
      cell.ping = { seq: event.seq, line, kind: "finding" };
      state.candidates.push({
        key: `${event.agent ?? ""}|${event.path}|${event.line ?? 0}|${event.seq}`,
        path: event.path,
        line: event.line ?? 0,
        severity: event.severity ?? "low",
        lens,
        agent: event.agent ?? "",
      });
      feed(state, {
        seq: event.seq,
        t,
        agent: agent?.n,
        lens,
        verb: "flagged",
        target: `${short(event.path)}${lines(event)}`,
        tone: "finding",
        severity: event.severity,
      });
      return;
    }
    case "agent.end": {
      const agent = agentFor(state, event);
      if (!agent) return;
      // The backend reduces the engine's outcome to its class: completed,
      // failed, stopped, not_started, retried, split or other.
      const outcome = event.outcome ?? "completed";
      if (agent.state === "running") {
        if (!agent.waiting) state.running = Math.max(0, state.running - 1);
        state.finished += 1;
        agent.endT = t;
        sample(state, t);
      } else if (agent.state === "planned") {
        state.finished += 1;
      }
      agent.outcome = outcome;
      agent.state = outcome.startsWith("failed")
        ? "failed"
        : outcome.startsWith("stopped") || outcome.startsWith("not_started")
          ? "stopped"
          : "done";
      refreshCells(state, agent);
      return;
    }
    case "verify.start":
    case "verify.end": {
      state.phase = state.phase === "done" ? "done" : "verify";
      const candidate = matchCandidate(state, event);
      const verdict: Verdict =
        event.type === "verify.start" ? "pending" : (event.status ?? "withheld");
      if (candidate) {
        if (event.type === "verify.start" && event.agent) candidate.verifier = event.agent;
        candidate.verdict = verdict;
        if (event.confidence !== undefined) candidate.confidence = event.confidence;
      }
      if (event.type === "verify.end")
        feed(state, {
          seq: event.seq,
          t,
          verb:
            verdict === "posted"
              ? "verified"
              : verdict === "duplicate"
                ? "deduplicated"
                : "held back",
          target: event.path ? `${short(event.path)}${lines(event)}` : "a candidate",
          tone: verdict === "posted" ? "posted" : "withheld",
          severity: event.severity,
        });
      return;
    }
    case "stats": {
      if (event.stats) state.stats = { ...event.stats };
      return;
    }
    case "truncated":
      state.truncated = true;
      return;
  }
}

const PHASE_FEED: Record<string, string> = {
  verify: "Verifier is checking every candidate",
  done: "Review finished",
};

/**
 * The candidate a verifier event is about. A verdict goes to the candidate
 * its verifier item took at `verify.start`; otherwise the nearest undecided
 * candidate on the same file; otherwise a new one (the engine may have
 * dropped the candidate's own event). A decided candidate is never reused.
 */
function matchCandidate(state: TraceState, event: ReviewTraceEvent): TraceCandidate | undefined {
  if (event.type === "verify.end" && event.agent) {
    // Still waiting on this verifier item: a reused id never reaches back
    // to a candidate it already decided.
    const taken = state.candidates.find(
      (c) =>
        c.verifier === event.agent &&
        (c.verdict === undefined || c.verdict === "pending") &&
        (!event.path || c.path === event.path),
    );
    if (taken) return taken;
  }
  // The engine names the file only when it is a real one: a verdict on an
  // unnamed candidate still counts, but is drawn on no file.
  if (!event.path) {
    if (event.type !== "verify.start" || !event.agent) return undefined;
    const unnamed: TraceCandidate = {
      key: `verify|${event.agent}|${event.seq}`,
      path: "",
      line: 0,
      severity: event.severity ?? "low",
      lens: 0,
      agent: "",
    };
    state.candidates.push(unnamed);
    return unnamed;
  }
  const open = state.candidates.filter(
    (c) =>
      c.path === event.path &&
      (event.type === "verify.start"
        ? c.verdict === undefined
        : c.verdict === undefined || (c.verdict === "pending" && !c.verifier)),
  );
  const line = event.line ?? 0;
  if (open.length)
    return open.reduce((best, c) =>
      Math.abs(c.line - line) < Math.abs(best.line - line) ? c : best,
    );
  const file = ensureFile(state, event.path!);
  const created: TraceCandidate = {
    key: `verify|${event.agent ?? ""}|${event.path}|${line}|${event.seq}`,
    path: event.path!,
    line: place(file, event.line),
    severity: event.severity ?? "low",
    lens: 0,
    agent: "",
  };
  state.candidates.push(created);
  return created;
}

function sortFiles(state: TraceState) {
  state.files.sort(compareFiles);
  state.fileIndex = {};
  state.files.forEach((f, i) => (state.fileIndex[f.path] = i));
}

/** Folds a batch, in seq order. */
export function applyEvents(state: TraceState, events: ReviewTraceEvent[]): void {
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) applyEvent(state, event);
  trimFeed(state);
}

/**
 * A finished run without live events (an older engine or backend): the
 * swarm as the result's timings recorded it. Every group is an agent with
 * the paths it held and how it ended; findings stand in for candidates.
 */
export function traceFromResult(result: ReviewResult | undefined): TraceState {
  const state = emptyTrace();
  const timings: ReviewTimings | undefined = result?.timings;
  const groups = timings?.groups ?? [];
  if (groups.length === 0) return state;
  state.source = "timings";
  state.phase = "done";
  const lensCount = Math.max(result?.passes ?? 0, ...groups.map((g) => g.lens + 1));
  for (let i = 0; i < lensCount; i++) ensureLens(state, i);
  for (const risk of timings?.risk ?? []) {
    const file = ensureFile(state, risk.path);
    file.tier = risk.tier || "normal";
  }
  const start = (timings?.setupSeconds ?? 0) + (timings?.indexSeconds ?? 0);
  for (const [i, group] of groups.entries()) {
    // Two rows can name the same lens and paths (a group and its retry):
    // each is its own agent.
    const base = `L${group.lens}:${group.paths.join(",") || i}`;
    const id = state.agents[base] ? `${base}#${i}` : base;
    const agent = agentFor(state, {
      seq: 0,
      type: "agent.planned",
      agent: id,
      lens: group.lens,
      label: group.label,
      paths: group.paths,
    });
    if (!agent) continue;
    const outcome = group.outcome || "completed";
    if (!outcome.startsWith("not_started")) {
      agent.startT = start + group.queuedSeconds;
      agent.endT = agent.startT + group.runSeconds;
    }
    agent.outcome = outcome;
    agent.state = outcome.startsWith("failed")
      ? "failed"
      : outcome.startsWith("stopped") || outcome.startsWith("not_started")
        ? "stopped"
        : "done";
    agent.reads = group.calls;
    state.reads += group.calls;
    state.finished += 1;
    refreshCells(state, agent);
  }
  // Agents in flight over time, from their recorded windows.
  const edges = Object.values(state.agents)
    .filter((a) => a.startT !== undefined && a.endT !== undefined)
    .flatMap((a) => [
      { t: a.startT!, d: 1 },
      { t: a.endT!, d: -1 },
    ])
    .sort((a, b) => a.t - b.t || a.d - b.d);
  let active = 0;
  for (const edge of edges) {
    active += edge.d;
    state.samples.push({ t: edge.t, active });
    state.peak = Math.max(state.peak, active);
  }
  state.lastT = edges.at(-1)?.t ?? 0;
  // The last agents to finish, as the feed's closing lines.
  const ended = Object.values(state.agents)
    .filter((a) => a.endT !== undefined)
    .sort((a, b) => a.endT! - b.endT!)
    .slice(-FEED_LIMIT);
  for (const agent of ended)
    feed(state, {
      seq: agent.n,
      t: agent.endT!,
      agent: agent.n,
      lens: agent.lens,
      verb: agent.state === "failed" ? "failed on" : "finished",
      target: agent.paths.length === 1 ? short(agent.paths[0]!) : `${agent.paths.length} files`,
    });
  for (const [i, f] of ((result?.findings ?? []) as ReviewFinding[]).entries()) {
    if (!f.path) continue;
    const file = ensureFile(state, f.path);
    // The first lens with an agent on the file: timings do not say which raised it.
    const lens = state.lenses.findIndex(
      (_, l) => (state.cells[cellKey(f.path, l)]?.agents.length ?? 0) > 0,
    );
    state.candidates.push({
      key: `finding|${f.id ?? `${f.path}:${f.line}:${i}`}`,
      path: f.path,
      line: place(file, f.line),
      severity: f.severity ?? "low",
      lens: Math.max(0, lens),
      agent: "",
      // The wire's already_on_pr is the engine's duplicate.
      verdict: f.status === "already_on_pr" ? "duplicate" : (f.status ?? "posted"),
      confidence: f.confidence,
    });
  }
  sortFiles(state);
  trimFeed(state);
  return state;
}

/** Counts the page prints beside the swarm. */
export function traceCounts(state: TraceState) {
  const agents = state.agentOrder.length;
  const verified = state.candidates.filter((c) => c.verdict && c.verdict !== "pending").length;
  const posted = state.candidates.filter((c) => c.verdict === "posted").length;
  // The engine drops some candidates before verifying (style notes, repeats,
  // past its cap): "verified" is out of the ones the verifier took.
  const sent = state.candidates.filter((c) => c.verdict !== undefined).length;
  return {
    agents,
    running: state.running,
    finished: state.finished,
    files: state.files.length,
    lenses: state.lenses.length,
    candidates: state.candidates.length,
    verified,
    sent,
    unsent: state.candidates.length - sent,
    posted,
    reads: state.reads,
  };
}
