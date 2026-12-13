import { createMemo, createSignal, For, Index, type JSX, onCleanup, Show } from "solid-js";
import { createStore, produce, reconcile } from "solid-js/store";
import { Play, Square } from "lucide-solid";
import type { ReviewTraceEvent } from "@heyditto/api-client";
import { formatNumber } from "@heyditto/console-core";
import { KeyedFor, Pill } from "@heyditto/console-ui";
import {
  applyEvents,
  cellKey,
  emptyTrace,
  lensTitle,
  traceCounts,
  xOf,
  type FeedLine,
  type TraceCandidate,
  type TraceAgent,
  type TraceFile,
  type TraceState,
} from "./trace";
import type { TraceConnection } from "./useRunTrace";

/** mm:ss on the engine's clock. */
export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

const agentTag = (n: number | undefined) => (n ? `#${String(n).padStart(2, "0")}` : "");

const splitPath = (path: string) => {
  const at = path.lastIndexOf("/");
  return at < 0
    ? { dir: "", name: path }
    : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
};

/**
 * The review swarm: every changed file is a row, every lens a column, and
 * each cell the slice of the diff one sub-agent holds. A running agent sweeps
 * its cells, the files it reads blink where it read them, the candidates it
 * raises land as marks on their lines, and the verifier settles each one.
 * Everything drawn comes from the engine's events (or, for an older run, its
 * recorded timings); nothing is decorative.
 */
export function ReviewSwarm(props: {
  trace: TraceState;
  /** The run is still going: agents sweep and the feed ticks. */
  live: boolean;
  /** Speak stage changes to screen readers (off for a replay). */
  announce?: boolean;
  connection?: TraceConnection;
  /** A shorter map: the finished run's card sits above the findings. */
  compact?: boolean;
  /** Rows shown before "Show all files". */
  rowLimit?: number;
  children?: JSX.Element;
}) {
  const counts = createMemo(() => traceCounts(props.trace));
  const lensNames = () => props.trace.lenses;
  const byCell = createMemo(() => {
    const map = new Map<string, TraceCandidate[]>();
    for (const c of props.trace.candidates) {
      const key = cellKey(c.path, c.lens);
      const list = map.get(key);
      if (list) list.push(c);
      else map.set(key, [c]);
    }
    return map;
  });
  /**
   * What a screen reader hears: the stage the swarm is in, not its counters.
   * The counts change many times a second on a big review, and a polite live
   * region re-reads its whole sentence on each change.
   */
  const announcement = createMemo(() => {
    const c = counts();
    const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
    const phase = props.trace.phase;
    if (phase === "done" || !props.live)
      return `Review finished: ${plural(c.agents, "agent")} on ${plural(c.files, "file")}, ${plural(c.candidates, "candidate finding")}, ${c.verified} verified.`;
    if (phase === "verify" || phase === "summary")
      return `The verifier is checking ${plural(c.candidates, "candidate finding")}.`;
    if (c.agents > 0)
      return `${plural(c.agents, "agent")} reviewing ${plural(c.files, "file")} across ${plural(c.lenses, "lens", "lenses")}.`;
    return "Preparing the review.";
  });
  return (
    <div
      class="rv-swarm"
      classList={{ live: props.live, compact: props.compact }}
      data-testid="run-swarm"
      data-source={props.trace.source}
      data-connection={props.connection}
    >
      <div class="rv-swarm-head">
        <div class="rv-swarm-hero">
          <Show
            when={props.live}
            fallback={
              <>
                <span class="rv-swarm-big num" data-testid="swarm-agents">
                  {counts().agents}
                </span>
                <span class="rv-swarm-hero-label">
                  agents reviewed {counts().files} file{counts().files === 1 ? "" : "s"}
                  <span class="muted">
                    {" "}
                    across {counts().lenses} lens{counts().lenses === 1 ? "" : "es"}
                    {props.trace.peak > 1 ? `, up to ${props.trace.peak} at once` : ""}
                  </span>
                </span>
              </>
            }
          >
            <span class="rv-swarm-big num" data-testid="swarm-running">
              {counts().running}
            </span>
            <span class="rv-swarm-hero-label">
              agent{counts().running === 1 ? "" : "s"} working
              <span class="muted">
                {" "}
                of {counts().agents} on {counts().files} file{counts().files === 1 ? "" : "s"} ×{" "}
                {counts().lenses} lens{counts().lenses === 1 ? "" : "es"}
              </span>
            </span>
          </Show>
        </div>
        <dl class="rv-swarm-stats">
          <div>
            <dt>Finished</dt>
            <dd class="num" data-testid="swarm-finished">
              {counts().finished}
              <span class="muted">/{counts().agents}</span>
            </dd>
          </div>
          <div>
            <dt>{props.trace.source === "timings" ? "Model calls" : "Reads"}</dt>
            <dd class="num">{formatNumber(counts().reads)}</dd>
          </div>
          <div>
            <dt>Candidates</dt>
            <dd class="num" data-testid="swarm-candidates">
              {counts().candidates}
            </dd>
          </div>
          <div>
            <dt>Verified</dt>
            <dd class="num" data-testid="swarm-verified">
              {counts().verified}
              <span class="muted">/{counts().sent}</span>
            </dd>
          </div>
        </dl>
      </div>
      {/* The words for what the picture shows; the picture itself is aria-hidden. */}
      <p
        class="sr-only"
        aria-live={props.live && props.announce !== false ? "polite" : undefined}
        aria-atomic="true"
      >
        {announcement()}
      </p>
      <Roster trace={props.trace} />
      <div class="rv-swarm-map" aria-hidden="true">
        <div
          class="rv-swarm-grid"
          style={{ "--lenses": String(Math.max(1, lensNames().length)) }}
          data-testid="swarm-map"
        >
          <div class="rv-swarm-colhead rv-swarm-colhead-file">File</div>
          <Index each={lensNames()}>
            {(name, i) => <div class="rv-swarm-colhead">{lensTitle(name(), i)}</div>}
          </Index>
          <KeyedFor
            each={props.trace.files.slice(0, props.rowLimit ?? props.trace.files.length)}
            by={(f) => f.path}
          >
            {(file) => (
              <SwarmRow
                file={file()}
                trace={props.trace}
                lenses={lensNames().length}
                candidates={byCell()}
              />
            )}
          </KeyedFor>
        </div>
      </div>
      <Show when={(props.rowLimit ?? Infinity) < props.trace.files.length}>{props.children}</Show>
      <div class="rv-swarm-foot">
        <Concurrency trace={props.trace} live={props.live} />
        <Feed lines={props.trace.feed} lenses={lensNames()} live={props.live} />
      </div>
      <Show when={props.trace.planTrimmed}>
        <p class="tiny muted">
          Some changed files are not on this map: the engine left them out of its plan (a very large
          pull request, or a path it could not show).
        </p>
      </Show>
      <Show when={props.trace.phase === "done" && counts().unsent > 0}>
        <p class="tiny muted" data-testid="swarm-unsent">
          {counts().unsent} candidate{counts().unsent === 1 ? " was" : "s were"} not sent to the
          verifier: style notes, repeats and anything past its cap are dropped first.
        </p>
      </Show>
      <Show when={props.trace.truncated}>
        <p class="tiny muted">
          This review sent more events than the page keeps; the counts above stop at the cap.
        </p>
      </Show>
    </div>
  );
}

function SwarmRow(props: {
  file: TraceFile;
  trace: TraceState;
  lenses: number;
  candidates: Map<string, TraceCandidate[]>;
}) {
  const parts = () => splitPath(props.file.path);
  const span = () => Math.max(1, props.file.to - props.file.from);
  return (
    <>
      <div
        class="rv-swarm-file"
        data-tier={props.file.tier}
        data-testid="swarm-file"
        title={props.file.path}
      >
        {/* Right-to-left so a long directory loses its start, not its end; the
            isolate keeps the path itself reading left to right. */}
        <span class="rv-swarm-dir">
          <bdi>{parts().dir}</bdi>
        </span>
        <span class="rv-swarm-name">{parts().name}</span>
      </div>
      <Index each={Array.from({ length: Math.max(1, props.lenses) })}>
        {(_, lens) => {
          const cell = () => props.trace.cells[cellKey(props.file.path, lens)];
          const holders = () =>
            (cell()?.agents ?? [])
              .map((id) => props.trace.agents[id])
              .filter((a) => a && a.state === "running");
          const marks = () => props.candidates.get(cellKey(props.file.path, lens)) ?? [];
          return (
            <div
              class="rv-swarm-cell"
              data-state={cell()?.state ?? "none"}
              data-testid="swarm-cell"
              data-lens={lens}
            >
              <Index each={props.file.hunks}>
                {(hunk) => (
                  <span
                    class="rv-swarm-hunk"
                    style={{
                      left: `${((hunk()[0] - props.file.from) / span()) * 100}%`,
                      width: `${Math.max(1.5, ((hunk()[1] - hunk()[0] + 1) / span()) * 100)}%`,
                    }}
                  />
                )}
              </Index>
              <Show when={holders().length > 0}>
                <span class="rv-swarm-scan" />
                <span class="rv-swarm-tag num">
                  {agentTag(holders()[0]!.n)}
                  {holders().length > 1 ? ` +${holders().length - 1}` : ""}
                </span>
              </Show>
              <Show when={cell()?.ping} keyed>
                {(ping) => (
                  <span
                    class="rv-swarm-ping"
                    data-kind={ping.kind}
                    style={{ left: `${xOf(props.file, ping.line) * 100}%` }}
                  />
                )}
              </Show>
              <For each={marks()}>
                {(mark) => (
                  <span
                    class="rv-swarm-mark"
                    data-severity={mark.severity}
                    data-verdict={mark.verdict ?? "candidate"}
                    data-testid="swarm-mark"
                    style={{ left: `${xOf(props.file, mark.line) * 100}%` }}
                  />
                )}
              </For>
            </div>
          );
        }}
      </Index>
    </>
  );
}

/** Agents in flight over the run, as a step chart. */
function Concurrency(props: { trace: TraceState; live: boolean }) {
  const end = () => Math.max(1, props.trace.lastT);
  const top = () => Math.max(1, props.trace.peak);
  const path = createMemo(() => {
    const samples = props.trace.samples;
    if (samples.length === 0) return "";
    const x = (t: number) => (t / end()) * 100;
    const y = (n: number) => 40 - (n / top()) * 36;
    let d = `M0 40 L${x(samples[0].t).toFixed(2)} 40`;
    let prev = 0;
    for (const s of samples) {
      d += ` L${x(s.t).toFixed(2)} ${y(prev).toFixed(2)} L${x(s.t).toFixed(2)} ${y(s.active).toFixed(2)}`;
      prev = s.active;
    }
    d += ` L100 ${y(prev).toFixed(2)} L100 40 Z`;
    return d;
  });
  return (
    <figure class="rv-swarm-chart" data-testid="swarm-concurrency">
      <figcaption>
        <span>Agents in flight</span>
        <span class="num muted">
          peak {props.trace.peak}
          {props.trace.concurrency ? ` · ${props.trace.concurrency} per lens` : ""}
        </span>
      </figcaption>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
        <path d={path()} />
      </svg>
      <div class="rv-swarm-axis num muted">
        <span>00:00</span>
        <span>{clock(props.trace.lastT)}</span>
      </div>
    </figure>
  );
}

function Feed(props: { lines: FeedLine[]; lenses: string[]; live: boolean }) {
  const recent = () => props.lines.slice(-7);
  return (
    <div class="rv-swarm-feed" data-testid="swarm-feed">
      <div class="rv-swarm-feed-head">
        <span>{props.live ? "Live trace" : "Last steps"}</span>
        <Show when={props.live}>
          <i class="rv-swarm-dot" />
        </Show>
      </div>
      <ol>
        <KeyedFor
          each={recent()}
          by={(line) => line.seq}
          fallback={<li class="muted">Waiting for the first agent…</li>}
        >
          {(line) => (
            <li data-tone={line().tone}>
              <span class="rv-swarm-t num">{clock(line().t)}</span>
              <Show when={line().agent}>
                <span class="rv-swarm-who num">{agentTag(line().agent)}</span>
              </Show>
              <Show
                when={
                  line().lens !== undefined &&
                  props.lenses.length > line().lens! &&
                  line().tone !== "phase"
                }
              >
                <span class="rv-swarm-lens">
                  {lensTitle(props.lenses[line().lens!], line().lens!)}
                </span>
              </Show>
              <span class="rv-swarm-verb">{line().verb}</span>
              <Show when={line().target}>
                <code>{line().target}</code>
              </Show>
              <Show
                when={line().severity && (line().tone === "finding" || line().tone === "posted")}
              >
                <span class="rv-sev" data-severity={line().severity}>
                  <i />
                  {line().severity}
                </span>
              </Show>
            </li>
          )}
        </KeyedFor>
      </ol>
    </div>
  );
}

/**
 * One chip per sub-agent, by lens, and one per candidate the verifier takes:
 * the size of the swarm at a glance. A chip's title names the slice it holds.
 */
function Roster(props: { trace: TraceState }) {
  const byLens = createMemo(() => {
    const rows: TraceAgent[][] = props.trace.lenses.map(() => []);
    for (const id of props.trace.agentOrder) {
      const agent = props.trace.agents[id];
      // An agent outside the declared lenses would leave holes in the rows.
      if (agent && agent.lens >= 0 && agent.lens < rows.length) rows[agent.lens]!.push(agent);
    }
    return rows;
  });
  return (
    <div class="rv-swarm-roster" aria-hidden="true" data-testid="swarm-roster">
      <Index each={byLens()}>
        {(agents, lens) => (
          <Show when={agents().length > 0}>
            <div class="rv-swarm-roster-row">
              <span class="rv-swarm-roster-lens">{lensTitle(props.trace.lenses[lens], lens)}</span>
              <div class="rv-swarm-chips">
                <KeyedFor each={agents()} by={(a) => a.id}>
                  {(agent) => (
                    <span
                      class="rv-swarm-chip num"
                      data-state={agent().state}
                      data-testid="swarm-chip"
                      title={`${agentTag(agent().n)} · ${agent().paths.join(", ")}${agent().outcome ? ` · ${agent().outcome}` : ""}`}
                    >
                      {agentTag(agent().n)}
                    </span>
                  )}
                </KeyedFor>
              </div>
            </div>
          </Show>
        )}
      </Index>
      <Show when={props.trace.candidates.some((c) => c.verdict !== undefined)}>
        <div class="rv-swarm-roster-row">
          <span class="rv-swarm-roster-lens">Verifier</span>
          <div class="rv-swarm-chips">
            <KeyedFor
              each={props.trace.candidates.filter((c) => c.verdict !== undefined)}
              by={(c) => c.key}
            >
              {(candidate) => (
                <span
                  class="rv-swarm-chip rv-swarm-verdict"
                  data-verdict={candidate().verdict ?? "candidate"}
                  data-severity={candidate().severity}
                  title={`${candidate().path ? `${candidate().path}:${candidate().line}` : "a candidate"} · ${candidate().severity} · ${candidate().verdict ?? "waiting"}${candidate().confidence !== undefined ? ` · ${candidate().confidence}%` : ""}`}
                >
                  <i />
                </span>
              )}
            </KeyedFor>
          </div>
        </div>
      </Show>
    </div>
  );
}

/**
 * A finished run's trace with a Replay control: the recorded events folded
 * again on a compressed clock, so the swarm can be watched after the fact.
 */
export function RecordedSwarm(props: {
  trace: TraceState;
  events: () => ReviewTraceEvent[];
  compact?: boolean;
}) {
  const [replay, setReplay] = createStore<TraceState>(emptyTrace());
  const [playing, setPlaying] = createSignal(false);
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
    setPlaying(false);
  };
  onCleanup(stop);
  const play = () => {
    stop();
    const events = [...props.events()].sort((a, b) => a.seq - b.seq);
    if (events.length === 0) return;
    // A reduce, not a spread: thousands of events must not become arguments.
    const total = events.reduce((max, e) => Math.max(max, e.t ?? 0), 1);
    // Any run plays back in at most about twenty seconds.
    const speed = Math.max(1, total / 20);
    const started = performance.now();
    let next = 0;
    setReplay(reconcile(emptyTrace()));
    setPlaying(true);
    timer = setInterval(() => {
      const now = ((performance.now() - started) / 1000) * speed;
      const due: ReviewTraceEvent[] = [];
      while (next < events.length && (events[next]!.t ?? 0) <= now) due.push(events[next++]!);
      if (due.length) setReplay(produce((state) => applyEvents(state, due)));
      if (next >= events.length) stop();
    }, 50);
  };
  return (
    <div class="stack-sm">
      <Show when={props.events().length > 0}>
        <div class="rv-swarm-replay">
          <Pill
            size="sm"
            icon={playing() ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
            data-testid="swarm-replay"
            aria-pressed={playing()}
            onClick={() => (playing() ? stop() : play())}
          >
            {playing() ? "Stop replay" : "Replay the review"}
          </Pill>
          <span class="tiny muted" hidden={props.compact && !playing()}>
            {playing()
              ? "Replaying the recorded trace, sped up."
              : "Watch the agents again, sped up."}
          </span>
        </div>
      </Show>
      <ReviewSwarm
        trace={playing() ? replay : props.trace}
        live={playing()}
        announce={false}
        compact={props.compact}
      />
    </div>
  );
}
