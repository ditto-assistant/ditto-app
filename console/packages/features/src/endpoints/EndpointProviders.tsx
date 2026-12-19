import { Activity } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import { type InferenceEndpoint, inferenceAPI, queryKeys } from "@heyditto/api-client";
import {
  breakdownFromFigures,
  cacheHitTitle,
  createQuery,
  createRetainedQuery,
  formatCacheHitRate,
  formatNumber,
  formatRatePer1M,
  formatUsd,
  millicentsToUsd,
  ratePer1MTitle,
} from "@heyditto/console-core";
import { KeyedFor, LoadingRows, Select } from "@heyditto/console-ui";
import { CostBreakdownCard } from "./CostBreakdownCard";
import { ImpalaCosts } from "./ImpalaCosts";

/** Observed provider behaviour behind this endpoint: what the router sees when it picks fast or cheap. */
export function EndpointProviders(props: { endpoint: InferenceEndpoint }) {
  const [hours, setHours] = createSignal(24);
  const stats = createQuery(() => ({
    queryKey: queryKeys.endpointStats(props.endpoint.id, hours()),
    queryFn: () => inferenceAPI.stats(props.endpoint.id, hours()),
  }));
  const retained = createRetainedQuery({
    query: stats,
    // The window is not an identity boundary: keep the previous window on
    // screen while the next one loads.
    scope: () => props.endpoint.id,
  });
  const rows = createMemo(() => [...(retained.data() ?? [])].sort((a, b) => b.calls - a.calls));
  // One card per provider × model that recorded a priced turn in the window;
  // a pair with nothing recorded gets no card rather than a card of zeros.
  const breakdowns = createMemo(() =>
    rows().flatMap((row) => {
      const breakdown = breakdownFromFigures(row.costBreakdown);
      return breakdown ? [{ row, breakdown }] : [];
    }),
  );
  const windowLabel = () =>
    hours() === 1 ? "last hour" : hours() === 24 ? "last 24 hours" : `last ${hours() / 24} days`;
  const errorRate = (calls: number, errors: number) =>
    calls > 0 ? `${((errors / calls) * 100).toFixed(1)}%` : "—";
  return (
    <div class="stack" style={{ gap: "14px" }}>
      <div class="between" style={{ "flex-wrap": "wrap", gap: "10px" }}>
        <p class="muted small" style={{ margin: 0 }}>
          <Activity aria-hidden="true" /> Measured on every call through this endpoint. Routing mode{" "}
          <strong>{props.endpoint.routingMode}</strong> ranks providers by{" "}
          {props.endpoint.routingMode === "fast"
            ? "time to first token, then throughput"
            : props.endpoint.routingMode === "balanced"
              ? "price and latency together"
              : "effective price per token"}
          .
        </p>
        <Select
          value={String(hours())}
          aria-label="Window"
          onChange={(event) => setHours(Number(event.currentTarget.value))}
          options={[
            { value: "1", label: "Last hour" },
            { value: "24", label: "Last 24 hours" },
            { value: "168", label: "Last 7 days" },
          ]}
        />
      </div>
      <Show
        when={retained.isReady()}
        fallback={
          <Show when={stats.isError} fallback={<LoadingRows rows={2} />}>
            <p role="alert">Could not load provider statistics.</p>
          </Show>
        }
      >
        <Show
          when={rows().length > 0}
          fallback={
            <p class="muted small">
              No calls in this window yet. Once traffic flows, each provider × model pair shows its
              first-byte timing, tokens per second, error rate and average cost.
            </p>
          }
        >
          <p class="muted small" style={{ margin: 0 }}>
            Attempts include retries and fallbacks; local deferrals did not reach the provider.
            First-byte timing covers successful streamed attempts; buffered timing covers completed
            non-streaming attempts. These measurements start collecting after this update. Different
            request sizes, streaming mode and cache use can affect comparisons. Older calls may
            count unreported cache usage as zero.
          </p>
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Model</th>
                  <th>Calls</th>
                  <th>Call duration p50 / p95</th>
                  <th>Call errors</th>
                  <th>Attempts / failures</th>
                  <th>Local deferrals</th>
                  <th>p50 first byte</th>
                  <th>p95 first byte</th>
                  <th>Buffered p50 / p95</th>
                  <th>Tokens/s</th>
                  <th>Input: uncached / cached</th>
                  <th>Cache hit</th>
                  <th>Output</th>
                  <th>Upstream cost</th>
                </tr>
              </thead>
              <tbody>
                <For each={rows()}>
                  {(row) => (
                    <tr>
                      <td>
                        <strong>{row.provider}</strong>
                      </td>
                      <td class="mono tiny">{row.providerModel}</td>
                      <td>{formatNumber(row.calls)}</td>
                      <td class="tiny">
                        {row.durationSamples
                          ? `${formatNumber(row.p50DurationMs)} / ${formatNumber(row.p95DurationMs)} ms`
                          : "—"}
                        <div class="muted">
                          {row.durationSamples
                            ? `${formatNumber(row.durationSamples)} samples`
                            : "no samples"}
                        </div>
                      </td>
                      <td class="tiny">{errorRate(row.calls, row.errors)}</td>
                      <td class="tiny">
                        <Show when={row.attempts} fallback="—">
                          {(attempts) => (
                            <>
                              {formatNumber(attempts().attempts)} /{" "}
                              {formatNumber(attempts().failures)}
                              <div class="muted">
                                {formatNumber(attempts().rateLimited)} rate limited ·{" "}
                                {formatNumber(attempts().timeouts)} timed out
                              </div>
                            </>
                          )}
                        </Show>
                      </td>
                      <td class="tiny">
                        {row.attempts ? formatNumber(row.attempts.localAdmissionsDenied) : "—"}
                      </td>
                      <td class="tiny">
                        {row.attempts?.ttftSamples
                          ? `${formatNumber(row.attempts.p50TtftMs)} ms`
                          : "—"}
                        <div class="muted">
                          {!row.attempts
                            ? "unavailable"
                            : row.attempts.ttftSamples
                              ? `${formatNumber(row.attempts.ttftSamples)} samples`
                              : "no samples"}
                        </div>
                      </td>
                      <td class="tiny muted">
                        {row.attempts?.ttftSamples
                          ? `${formatNumber(row.attempts.p95TtftMs)} ms`
                          : "—"}
                      </td>
                      <td class="tiny">
                        {row.attempts?.bufferedSamples
                          ? `${formatNumber(row.attempts.p50BufferedMs)} / ${formatNumber(row.attempts.p95BufferedMs)} ms`
                          : "—"}
                        <div class="muted">
                          {!row.attempts
                            ? "unavailable"
                            : row.attempts.bufferedSamples
                              ? `${formatNumber(row.attempts.bufferedSamples)} samples`
                              : "no samples"}
                        </div>
                      </td>
                      <td class="tiny">{row.p50TokensPerS ? row.p50TokensPerS.toFixed(1) : "—"}</td>
                      {/* Telemetry has no cache-write count, so its uncached
                          figure is fresh input PLUS writes; the breakdown card
                          below is where the two are told apart. A row with no
                          calls is a recorded pair telemetry never saw: its
                          cells are unknown, not zero. */}
                      <td class="tiny">
                        <Show when={row.calls > 0} fallback="—">
                          <Show
                            when={row.cachedTokensCalls > 0}
                            fallback={`${formatNumber(row.promptTokens)} input · cache not reported`}
                          >
                            {formatNumber(
                              Math.max(0, row.cachedTokensPromptTokens - row.cachedTokens),
                            )}{" "}
                            uncached
                            <div class="muted">{formatNumber(row.cachedTokens)} cached</div>
                            <Show when={row.promptTokens > row.cachedTokensPromptTokens}>
                              <div class="muted">
                                {formatNumber(row.promptTokens - row.cachedTokensPromptTokens)}{" "}
                                input · cache unknown
                              </div>
                            </Show>
                          </Show>
                        </Show>
                      </td>
                      <td
                        class="tiny"
                        title={cacheHitTitle(
                          row.cachedTokens,
                          row.cachedTokensCalls > 0 ? row.cachedTokensPromptTokens : 0,
                        )}
                      >
                        {formatCacheHitRate(
                          row.cachedTokensCalls > 0 && row.cachedTokensPromptTokens > 0
                            ? row.cachedTokens / row.cachedTokensPromptTokens
                            : null,
                        )}
                        <div class="muted">
                          {row.cachedTokensCalls > 0
                            ? `${formatNumber(row.cachedTokensCalls)} of ${formatNumber(row.calls)} calls reported`
                            : "not reported"}
                        </div>
                      </td>
                      <td class="tiny">
                        {row.calls > 0 ? formatNumber(row.completionTokens) : "—"}
                      </td>
                      <td
                        class="tiny"
                        title={
                          row.costCalls > 0
                            ? `Upstream expense the provider reported for these calls${row.avgCostMillicentsPer1k ? ` · ${ratePer1MTitle(row.avgCostMillicentsPer1k)}` : ""}. Not what was billed; the breakdown below says where it went.`
                            : "The provider reported no cost for these calls, so upstream expense is unknown."
                        }
                      >
                        {row.costCalls > 0
                          ? formatUsd(millicentsToUsd(row.costMillicents), { precise: true })
                          : "—"}
                        <div class="muted">{formatRatePer1M(row.avgCostMillicentsPer1k)}</div>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
          <For each={rows().filter((row) => row.impalaCosts)}>
            {(row) => (
              <ImpalaCosts
                report={row.impalaCosts!}
                label={`${row.provider} · ${row.providerModel}`}
              />
            )}
          </For>
          <Show when={breakdowns().length > 0}>
            <div class="stack" style={{ gap: "10px" }}>
              <p class="muted small" style={{ margin: 0 }}>
                Where the upstream cost went, from the turns this endpoint recorded: each line is
                tokens the provider reported at the rate it published when the turn ran, summed
                against what the provider itself reported for the same turns.
              </p>
              <div class="costs-grid">
                <KeyedFor
                  each={breakdowns()}
                  by={(item) => `${item.row.provider}\u0000${item.row.providerModel}`}
                >
                  {(item) => (
                    <CostBreakdownCard
                      breakdown={item().breakdown}
                      title={`${item().row.provider} · ${item().row.providerModel}`}
                      scope={windowLabel()}
                    />
                  )}
                </KeyedFor>
              </div>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
