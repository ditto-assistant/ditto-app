import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { createStore, produce, reconcile } from "solid-js/store";
import { APIError, streamDitto } from "@heyditto/console-core";
import {
  reviewAPI,
  type ReviewResult,
  type ReviewRunStatus,
  type ReviewTraceEvent,
} from "@heyditto/api-client";
import { applyEvents, emptyTrace, traceFromResult, type TraceState } from "./trace";

/**
 * - `connecting`: the first frame has not arrived yet.
 * - `live`: the stream is open.
 * - `ended`: the backend said the run is over and sent everything it kept.
 * - `unsupported`: the backend has no events endpoint (it predates it).
 * - `offline`: the stream keeps failing; the page still polls the run.
 */
export type TraceConnection = "connecting" | "live" | "ended" | "unsupported" | "offline";

/** Frames from the events endpoint (backend pkg/api/v5 review events). */
type EventsFrame = { events?: ReviewTraceEvent[] };
type StatusFrame = { status?: ReviewRunStatus | string };

const TERMINAL_STATUSES = new Set([
  "completed",
  "partial",
  "failed",
  "superseded",
  "cancelled",
  "skipped",
]);

/**
 * The run's agent trace: the live event stream while it runs, the recorded
 * events once it is over, and the result's timings for a run that has no
 * events. Events are folded once per frame, so a burst of tool calls repaints
 * the swarm once.
 */
export function useRunTrace(props: {
  companyId: () => string;
  runId: () => string;
  /** Whether the run is still queued, running or publishing. */
  live: () => boolean;
  result: () => ReviewResult | undefined;
  /**
   * The attempt the page shows (1-based, like the events' `attempt` rows).
   * Events are stored per run, so a newer attempt that never started the
   * engine (a budget skip) would otherwise draw the previous attempt's swarm.
   */
  attempt?: () => number;
  /** A status change the stream announced: refetch the run now instead of at the next poll. */
  onStatus?: (status: string) => void;
}) {
  const [trace, setTrace] = createStore<TraceState>(emptyTrace());
  const [connection, setConnection] = createSignal<TraceConnection>("connecting");
  let pending: ReviewTraceEvent[] = [];
  /** Every event this attempt sent, for a replay (the backend caps a run at 8,000). */
  let recorded: ReviewTraceEvent[] = [];
  const [recordedCount, setRecordedCount] = createSignal(0);
  let frame = 0;
  let timer = 0;

  const cancelFrame = () => {
    if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
  };
  const flush = () => {
    cancelFrame();
    clearTimeout(timer);
    frame = 0;
    timer = 0;
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    for (const event of batch) {
      if (event.type === "attempt") recorded = [];
      recorded.push(event);
    }
    setRecordedCount(recorded.length);
    setTrace(produce((state) => applyEvents(state, batch)));
  };
  const schedule = () => {
    if (frame || timer) return;
    // A hidden tab gets no frames; the timer still folds the backlog.
    if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(flush);
    timer = window.setTimeout(flush, 250);
  };

  // A run that goes live again on this page (a retry, a re-review of the
  // head) gets a fresh stream, resumed after what is already drawn: the new
  // attempt's first event starts the picture over. Until it arrives the old
  // attempt's swarm is stale and is not drawn as if it were running.
  const [generation, setGeneration] = createSignal(0);
  const [staleAttempt, setStaleAttempt] = createSignal<number | null>(null);
  createEffect(
    on(
      props.live,
      // Not deferred: a deferred `on` never records its first input, so the
      // first change would see no previous value.
      (live, wasLive) => {
        if (live && wasLive === false && connection() !== "unsupported") {
          if (trace.source === "events") setStaleAttempt(trace.attempt);
          setGeneration((n) => n + 1);
        }
      },
    ),
  );
  createEffect(() => {
    const stale = staleAttempt();
    if (stale !== null && trace.attempt > stale) setStaleAttempt(null);
  });
  // A string memo: the run detail refetches every few seconds and hands out
  // a new object each time, which must not reopen the stream.
  const stream = createMemo(() => `${props.companyId()}\u0000${props.runId()}`);
  let drawn = "";
  createEffect(
    on([stream, generation], ([key]) => {
      const [companyId, runId] = key.split("\u0000") as [string, string];
      const controller = new AbortController();
      if (key !== drawn) {
        drawn = key;
        pending = [];
        recorded = [];
        setRecordedCount(0);
        setStaleAttempt(null);
        setTrace(reconcile(emptyTrace()));
      }
      setConnection("connecting");
      let ended = false;
      let failures = 0;
      /** Streams that ended within seconds without `done`, in a row. */
      let quickEnds = 0;
      /** The one extra read after a run ended without `done`. */
      let finalRead = false;
      const connect = (): void => {
        const opened = Date.now();
        void streamDitto(reviewAPI.eventsPath(companyId, runId, trace.lastSeq), {
          signal: controller.signal,
          onOpen: () => {
            failures = 0;
            setConnection("live");
          },
          onEvent: (event, data) => {
            if (event === "events") {
              const frame = parse<EventsFrame>(data);
              if (frame?.events?.length) {
                pending.push(...frame.events);
                schedule();
              }
            } else if (event === "status" || event === "done") {
              const status = parse<StatusFrame>(data)?.status;
              if (event === "done") {
                ended = true;
                flush();
                setConnection("ended");
              }
              if (status) props.onStatus?.(status);
            }
          },
          onError: (error) => {
            if (error instanceof APIError && [404, 405, 501].includes(error.status)) {
              setConnection("unsupported");
              throw error;
            }
            // Too many open streams (the backend caps them per person) or a
            // timeout: transient, so wait longer and try again.
            if (error instanceof APIError && (error.status === 429 || error.status === 408)) {
              failures += 1;
              if (!props.live() && failures >= 3) {
                setConnection("offline");
                throw error;
              }
              return Math.min(60_000, 5000 * 2 ** Math.min(failures - 1, 4));
            }
            if (error instanceof APIError && error.status >= 400 && error.status < 500) {
              setConnection("offline");
              throw error;
            }
            failures += 1;
            if (failures >= 3) setConnection("offline");
            // A finished run's trace is a nicety: stop asking a failing API.
            if (failures >= 3 && !props.live()) throw error;
            return Math.min(15_000, 1000 * 2 ** Math.min(failures - 1, 4));
          },
        })
          .then(() => {
            flush();
            if (ended || controller.signal.aborted) return;
            if (!props.live()) {
              // Over, but the stream closed without `done` (a deploy, its
              // cap): read once more so the last events make the picture;
              // the server sends the backlog and `done` straight away.
              if (!finalRead) {
                finalRead = true;
                window.setTimeout(() => !controller.signal.aborted && connect(), 500);
              } else setConnection("ended");
              return;
            }
            // The server closes a long stream (its 35-minute cap, a deploy)
            // without `done`: pick it up again while the run is going, backing
            // off when it keeps closing straight away.
            quickEnds = Date.now() - opened < 5000 ? quickEnds + 1 : 0;
            const delay = quickEnds ? Math.min(30_000, 1000 * 2 ** quickEnds) : 1000;
            window.setTimeout(() => !controller.signal.aborted && connect(), delay);
          })
          .catch(() => {
            // onError already said why (unsupported/offline).
          });
      };
      connect();
      onCleanup(() => {
        controller.abort();
        // What already arrived is drawn, so the next stream resumes after it.
        flush();
      });
    }),
  );

  /**
   * What the page draws: the events when they show agents, else the
   * result's timings. A stale attempt's swarm is not drawn while the new
   * attempt runs, and gives way to the timings once it is over.
   */
  const view = createMemo<TraceState>(() => {
    const live = props.live();
    if (staleAttempt() !== null) return live ? EMPTY : traceFromResult(props.result());
    // The events are an older attempt's (DITTO-694: a skipped retry has no
    // events of its own): they are not this attempt's picture. An unnumbered
    // trace (no attempt row, an older backend) is taken as the current one.
    const current = props.attempt?.() ?? 0;
    if (trace.source === "events" && trace.attempt > 0 && trace.attempt < current)
      return live ? EMPTY : traceFromResult(props.result());
    // While the run is live only its own events are drawn: a previous
    // result's timings would show finished agents as working.
    if (live) return trace.source === "events" ? trace : EMPTY;
    if (trace.source === "events" && trace.agentOrder.length > 0) return trace;
    const recordedTrace = traceFromResult(props.result());
    return recordedTrace.agentOrder.length > 0 || trace.source !== "events" ? recordedTrace : trace;
  });
  /** The events behind the picture, for a replay; empty when it came from timings. */
  const events = () =>
    recordedCount() && view() === trace && trace.agentOrder.length ? recorded : [];
  return { trace: view, connection, events };
}

const EMPTY = emptyTrace();

function parse<T>(data: string): T | undefined {
  try {
    return JSON.parse(data) as T;
  } catch {
    return undefined;
  }
}

export const isTerminalStatus = (status: string) => TERMINAL_STATUSES.has(status);
