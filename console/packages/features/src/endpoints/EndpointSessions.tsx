import { Bot, Download } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  harnessLabel,
  type InferenceEndpoint,
  inferenceAPI,
  type InferenceTrace,
  queryKeys,
} from "@heyditto/api-client";
import {
  cacheHitTitle,
  cacheReported,
  costProvenance,
  createQuery,
  createRetainedQuery,
  creditsTitle,
  formatBytes,
  formatCacheHitRate,
  formatCreditsUsd,
  formatDateTime,
  formatNumber,
  formatRelative,
  formatUsd,
  splitInputTokens,
  summarizeCache,
  summarizeTurnCosts,
  turnCostBreakdown,
} from "@heyditto/console-core";
import { Chip, errorMessage, IconButton, LoadingRows, toast } from "@heyditto/console-ui";
import { CostBreakdownCard, costBreakdownTitle } from "./CostBreakdownCard";
import { shortServiceUid } from "../service-accounts/ServiceAccountsPanel";

export function EndpointSessions(props: { endpoint: InferenceEndpoint }) {
  const sessions = createQuery(() => ({
    queryKey: queryKeys.endpointSessions(props.endpoint.id),
    queryFn: () => inferenceAPI.sessions(props.endpoint.id),
  }));
  const retained = createRetainedQuery({ query: sessions, scope: () => props.endpoint.id });
  const [openSession, setOpenSession] = createSignal("");
  return (
    <div class="stack">
      <p class="muted small">
        Every client session mirrors into a Ditto thread. Coding-agent sessions (Claude Code, Codex)
        get their own nested thread.
      </p>
      <Show
        when={retained.isReady()}
        fallback={
          <Show when={sessions.isError} fallback={<LoadingRows />}>
            <p role="alert">Could not load sessions.</p>
          </Show>
        }
      >
        <Show
          when={(retained.data()?.length ?? 0) > 0}
          fallback={
            <p class="muted small">
              No sessions yet. Send a request through this endpoint and it appears here.
            </p>
          }
        >
          <div class="rows">
            <For each={(retained.data() ?? []).map((session) => session.id)}>
              {(sessionId) => {
                const session = createMemo(() =>
                  (retained.data() ?? []).find((row) => row.id === sessionId),
                );
                return (
                  <Show when={session()}>
                    {(current) => (
                      <>
                        <button
                          type="button"
                          class="row compact"
                          onClick={() =>
                            setOpenSession(openSession() === sessionId ? "" : sessionId)
                          }
                          style={{
                            width: "100%",
                            "text-align": "left",
                            background: "none",
                            border: "0",
                            cursor: "pointer",
                          }}
                        >
                          <span class="avatar paper">
                            {harnessLabel(current().harness).slice(0, 2).toUpperCase()}
                          </span>
                          <span class="lead">
                            <strong>
                              {harnessLabel(current().harness)} ·{" "}
                              {current().model || props.endpoint.model}
                            </strong>
                            <small>
                              {current().turnCount} turns · {formatBytes(current().traceBytes)} ·
                              last seen {formatRelative(current().lastSeenAt)}
                            </small>
                          </span>
                          <span class="trail">
                            <Show when={current().principalKind === "service"}>
                              <span data-testid="session-principal">
                                <Chip
                                  tone="blue"
                                  title={`Attributed to service account ${current().principalUid}`}
                                >
                                  <Bot aria-hidden="true" />{" "}
                                  {current().principalName ||
                                    shortServiceUid(current().principalUid)}
                                </Chip>
                              </span>
                            </Show>
                            <span class="meta">{current().sessionKey.slice(0, 12)}</span>
                          </span>
                        </button>
                        <Show when={openSession() === sessionId}>
                          <div style={{ padding: "0 18px 16px" }}>
                            <SessionTraces sessionId={sessionId} />
                          </div>
                        </Show>
                      </>
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

export function SessionTraces(props: { sessionId: string }) {
  const traces = createQuery(() => ({
    queryKey: queryKeys.sessionTraces(props.sessionId),
    queryFn: () => inferenceAPI.traces(props.sessionId),
  }));
  const retained = createRetainedQuery({ query: traces, scope: () => props.sessionId });
  const download = async (traceId: string) => {
    try {
      const link = await inferenceAPI.traceDownload(traceId);
      window.open(link.url, "_blank", "noopener");
    } catch (cause) {
      toast.error(errorMessage(cause, "Could not get a download link"));
    }
  };
  return (
    <Show
      when={retained.isReady()}
      fallback={
        <Show when={traces.isError} fallback={<LoadingRows rows={2} />}>
          <p role="alert">{errorMessage(traces.error, "Could not load traces")}</p>
        </Show>
      }
    >
      <Show
        when={(retained.data()?.traces.length ?? 0) > 0}
        fallback={
          <p class="tiny muted">
            No traces recorded for this session. Turn on raw traces to keep request bodies.
          </p>
        }
      >
        <SessionCacheSummary traces={retained.data()?.traces ?? []} />
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Turn</th>
                <th>Model</th>
                <th>Input: fresh / cached</th>
                <th>Output</th>
                <th>Cost</th>
                <th>Memory</th>
                <th>Tools</th>
                <th>When</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <For each={retained.data()?.traces}>
                {(trace) => (
                  <tr>
                    <td class="mono">#{trace.turnIndex}</td>
                    <td class="mono">
                      {trace.model}
                      <Show when={trace.requestedModel && trace.requestedModel !== trace.model}>
                        <div class="tiny muted">requested {trace.requestedModel}</div>
                      </Show>
                    </td>
                    <td class="tiny">
                      <Show
                        when={cacheReported(trace)}
                        fallback={
                          <>
                            {formatNumber(trace.promptTokens)} input
                            <div class="muted">cache not reported</div>
                          </>
                        }
                      >
                        {formatNumber(splitInputTokens(trace).fresh)} fresh
                        <div class="muted">
                          {[
                            `${formatNumber(splitInputTokens(trace).cached)} cached`,
                            splitInputTokens(trace).written > 0
                              ? `${formatNumber(splitInputTokens(trace).written)} written`
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </Show>
                    </td>
                    <td class="tiny">{formatNumber(trace.completionTokens)}</td>
                    <td class="tiny">
                      <span
                        title={[
                          creditsTitle(trace.dittoTokenCost),
                          costProvenance(trace.costBasis).detail,
                          turnBreakdownTitle(trace),
                        ]
                          .filter(Boolean)
                          .join("\n")}
                      >
                        {formatCreditsUsd(trace.dittoTokenCost, { precise: true })}
                      </span>
                      <div class="muted">{costProvenance(trace.costBasis).label}</div>
                    </td>
                    <td class="tiny">+{trace.memoryInjected}</td>
                    <td class="tiny">{trace.toolCalls}</td>
                    <td class="tiny muted">{formatDateTime(trace.createdAt)}</td>
                    <td class="end">
                      <Show when={trace.bytes > 0}>
                        <IconButton
                          label="Download trace"
                          size="sm"
                          onClick={() => void download(trace.id)}
                        >
                          <Download aria-hidden="true" />
                        </IconButton>
                      </Show>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </Show>
  );
}

/**
 * Session totals: the token picture, the cache hit rate, the recorded cost
 * with its provenance, and the upstream cost by component.
 *
 * A turn whose provider reported nothing about the cache is UNKNOWN, not
 * uncached, so the hit rate is computed over the reporting turns only and the
 * denominator lives in the tooltip. The component breakdown covers the turns
 * that carry a rate card and is absent — not zero — when none do.
 */
function SessionCacheSummary(props: { traces: InferenceTrace[] }) {
  const summary = createMemo(() => summarizeCache(props.traces));
  const costs = createMemo(() => summarizeTurnCosts(props.traces));
  const dittoCost = createMemo(() =>
    props.traces.reduce((sum, trace) => sum + (trace.dittoTokenCost ?? 0), 0),
  );
  const bases = createMemo(() => [
    ...new Set(props.traces.map((trace) => costProvenance(trace.costBasis).label)),
  ]);
  const anyEstimated = createMemo(() =>
    props.traces.some((trace) => costProvenance(trace.costBasis).estimated),
  );
  return (
    <Show when={props.traces.length > 0}>
      <div class="stack" style={{ gap: "10px" }}>
        <div class="stack" style={{ gap: "2px" }}>
          <p class="tiny muted" style={{ margin: 0 }}>
            <strong>{formatNumber(summary().freshInputTokens)}</strong> fresh input ·{" "}
            <strong>{formatNumber(summary().cachedInputTokens)}</strong> cached ·{" "}
            <strong>{formatNumber(summary().cacheWriteInputTokens)}</strong> written ·{" "}
            <strong>{formatNumber(summary().completionTokens)}</strong> output, over{" "}
            {formatNumber(summary().totalTurns)} recorded{" "}
            {summary().totalTurns === 1 ? "turn" : "turns"}
          </p>
          <p class="tiny muted" style={{ margin: 0 }}>
            Cache hit{" "}
            <strong
              title={cacheHitTitle(
                summary().cachedInputTokens,
                summary().reportedTurns > 0 ? summary().reportedPromptTokens : 0,
                "No recorded turn reported cache usage, so the hit rate is unknown — not zero.",
              )}
            >
              {formatCacheHitRate(summary().hitRate)}
            </strong>
            {" · "}
            <strong title={creditsTitle(dittoCost())}>
              {formatCreditsUsd(dittoCost(), { precise: true })}
            </strong>{" "}
            <span
              title={[
                ...new Set(props.traces.map((trace) => costProvenance(trace.costBasis).detail)),
              ].join("\n")}
            >
              {bases().join(" / ")}
            </span>
            <Show when={anyEstimated()}>
              {" "}
              <span title="An estimate is priced at list and was not debited from a Ditto balance.">
                (estimate, not billed)
              </span>
            </Show>
          </p>
        </div>
        <Show when={costs()}>
          {(breakdown) => (
            <CostBreakdownCard breakdown={breakdown()} title="Upstream cost by component" />
          )}
        </Show>
      </div>
    </Show>
  );
}

/** Tooltip lines for one turn's cost cell: its components at the recorded card, or why there are none. */
function turnBreakdownTitle(trace: InferenceTrace): string {
  const breakdown = turnCostBreakdown(trace);
  if (breakdown) return costBreakdownTitle(breakdown);
  return trace.providerCostUsd !== undefined
    ? `No rate card was recorded for this turn. Provider reported ${formatUsd(trace.providerCostUsd, { precise: true })} (upstream expense).`
    : "No rate card was recorded for this turn.";
}
