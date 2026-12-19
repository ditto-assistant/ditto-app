import { AlertTriangle, CheckCircle2 } from "lucide-solid";
import { For, Show } from "solid-js";
import {
  inferenceAPI,
  type InferenceEndpoint,
  type ProviderHealthStatus,
  queryKeys,
} from "@heyditto/api-client";
import { createQuery, createRetainedQuery } from "@heyditto/console-core";
import { ErrorText, LoadingRows } from "@heyditto/console-ui";

/** Relative time in the coarsest unit that still says something useful. */
export function sinceLabel(iso: string): string {
  if (!iso) return "";
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return "";
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * The window that produced a verdict, in words. "Degraded" on its own does
 * not tell an operator whether to trust it; the counts and the latency
 * against the provider's own baseline do.
 */
export function evidenceLabel(status: ProviderHealthStatus): string {
  const parts = [
    // "Recent": the health window is minutes long, and a bare "9 calls" read
    // as a contradiction of the 30-day request totals beside it.
    `Recent window: ${status.windowCalls} calls`,
    `${status.windowErrors} errors`,
    `${status.windowTimeouts} timeouts`,
  ];
  if (status.p95TtftMs > 0) {
    const baseline =
      status.baselineP95TtftMs > 0 ? ` vs ${status.baselineP95TtftMs}ms baseline` : "";
    parts.push(`p95 first token ${status.p95TtftMs}ms${baseline}`);
  }
  return parts.join(" · ");
}

function StateChip(props: { state: string }) {
  return (
    <Show
      when={props.state !== "healthy"}
      fallback={
        <span class="chip chip-ok">
          <CheckCircle2 size={14} aria-hidden="true" /> Healthy
        </span>
      }
    >
      <span class="chip chip-danger">
        <AlertTriangle size={14} aria-hidden="true" />
        {props.state === "down" ? "Down" : "Degraded"}
      </span>
    </Show>
  );
}

/**
 * The health of everything an endpoint routes to — its model, its archetype
 * routes and every rung of its failover ladder. This is what an operator
 * opens when developers report hanging sessions, so it shows the router's
 * current verdict and the evidence behind it.
 */
export function EndpointHealth(props: { endpoint: InferenceEndpoint }) {
  const query = createQuery(() => ({
    queryKey: queryKeys.endpointHealth(props.endpoint.id),
    queryFn: () => inferenceAPI.health(props.endpoint.id),
    staleTime: 15_000,
    refetchInterval: 30_000,
  }));
  // The panel polls, and a bare read of query.data remounts the section on
  // every refetch — which on this page means the reader's scroll position
  // jumps every 30 seconds (the simulator harness reports it as
  // stability-refetch). createRetainedQuery holds the last good value across
  // the refetch, the same way EndpointSavings does beside it.
  const retained = createRetainedQuery({ query, scope: () => props.endpoint.id });
  return (
    <section class="stack-sm" data-testid="endpoint-health" aria-labelledby="endpoint-health-title">
      <div class="row-between">
        <div class="stack-sm">
          <span class="kicker">Ditto Router</span>
          <h3 id="endpoint-health-title">Provider health</h3>
        </div>
        <Show when={retained.data()?.degraded}>
          <span class="chip chip-danger">
            <AlertTriangle size={14} aria-hidden="true" /> Routing around a problem
          </span>
        </Show>
      </div>
      <ErrorText error={query.error} />
      <Show when={retained.isReady()} fallback={<LoadingRows rows={3} />}>
        <Show
          when={retained.data()?.providers?.length}
          fallback={
            <p class="muted">
              No verdict yet — health is judged from recent calls, so this fills in once the
              endpoint has traffic.
            </p>
          }
        >
          <ul class="stack-sm list-reset">
            <For each={retained.data()?.providers}>
              {(status) => (
                <li class="card card-sm stack-xs">
                  <div class="row-between">
                    <span>
                      <strong>{status.provider}</strong>
                      <span class="muted"> · {status.model}</span>
                    </span>
                    <StateChip state={status.state} />
                  </div>
                  <Show when={status.reason}>
                    <p class="muted small">
                      {status.reason}
                      <Show when={sinceLabel(status.since)}> · {sinceLabel(status.since)}</Show>
                    </p>
                  </Show>
                  <p class="muted small">{evidenceLabel(status)}</p>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={retained.data()?.probes?.length}>
          <details class="muted small">
            <summary>Recent probes</summary>
            <ul class="list-reset stack-xs">
              <For each={retained.data()?.probes}>
                {(probe) => (
                  <li>
                    {probe.provider}
                    {probe.model ? ` · ${probe.model}` : ""} ·{" "}
                    {probe.ok ? "ok" : probe.error || "failed"} · {probe.latencyMs}ms ·{" "}
                    {sinceLabel(probe.probedAt)}
                  </li>
                )}
              </For>
            </ul>
          </details>
        </Show>
      </Show>
    </section>
  );
}
