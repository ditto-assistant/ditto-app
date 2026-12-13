import { Flame, Hourglass, Route } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  inferenceAPI,
  type InferenceEndpoint,
  type InferenceSavings,
  type CacheKeepalive,
  type InferenceSavingsLine,
  queryKeys,
} from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  formatCompact,
  formatNumber,
} from "@heyditto/console-core";
import { ErrorText, LoadingRows, Segmented } from "@heyditto/console-ui";
import { PlaceLink } from "./endpointNav";

/** Trailing windows the panel offers; the API accepts 1–365 days. */
export const SAVINGS_WINDOWS = [7, 30, 90] as const;
export type SavingsWindow = (typeof SAVINGS_WINDOWS)[number];

/** Human copy for each savings strategy the gateway records. */
export const SAVING_STRATEGIES: Record<string, { label: string; hint: string }> = {
  system_prompt_rewrite: {
    label: "Shorter system prompts",
    hint: "A shorter custom Codex or Claude Code prompt was used in place of stock. Estimated tokens avoided on completed provider rounds also contribute to session headroom. Tracking starts with new traffic; earlier edits are not backfilled.",
  },
  kind_route: {
    label: "Rerouted to a cheaper model",
    hint: "Side requests such as titles, summaries and classification went to a cheaper model than the one the harness asked for.",
  },
  subagent_route: {
    label: "Sub-agents on cheaper models",
    hint: "A coding harness's sub-agents ran on the model a sub-agent rule named instead of the one they asked for, while the main session kept its model.",
  },
  context_compaction: {
    label: "Compacted old tool results",
    hint: "Tool output from earlier turns was replaced with a short digest once the conversation moved on.",
  },
  tool_compression: {
    label: "Compressed tool descriptions",
    hint: "Verbose tool schemas were rewritten into tighter descriptions before every call.",
  },
  result_compression: {
    label: "Compressed tool results",
    hint: "Large tool outputs were trimmed before being sent back to the model.",
  },
  precompaction: {
    label: "Compactions served from snapshots",
    hint: "A harness compaction was answered from a saved snapshot instead of a fresh model call.",
  },
  speculative_compaction: {
    label: "Idle sessions compacted while warm",
    hint: "An idle session was summarised before its prompt cache went cold, so a returning turn read from cache instead of paying a full cold write.",
  },
  cache_keepalive: {
    label: "Idle sessions kept warm",
    hint: "While a Claude Code session sat idle, Ditto Router re-read its prompt cache just before it would expire. Counted net: the prefix rewrite avoided when the session came back, minus every keep-warm read, including those for sessions that never came back.",
  },
  memory_ledger: {
    label: "Recall skipped on tool rounds",
    hint: "Memory recall ran once per turn instead of on every tool round.",
  },
  provider_discount: {
    label: "Provider discount vs list price",
    hint: "A native provider served the vendor's model below its list price. Wholesale pricing, not a Ditto optimization.",
  },
};

export const PROVIDER_DISCOUNT = "provider_discount";

export function strategyLabel(strategy: string) {
  return SAVING_STRATEGIES[strategy]?.label ?? strategy.replaceAll("_", " ");
}

/**
 * Split a savings report into Ditto's own optimizations and the wholesale
 * provider discount. The discount is arbitrage (a native provider serving a
 * vendor model under list price), not something Ditto did to the request, so
 * it is kept out of the headline share and shown on its own line.
 */
export function splitSavings(data: InferenceSavings) {
  const provider = data.byStrategy.find((l) => l.strategy === PROVIDER_DISCOUNT) ?? null;
  const optimizations = data.byStrategy
    .filter((l) => l.strategy !== PROVIDER_DISCOUNT && l.usdSaved > 0)
    .sort((a, b) => b.usdSaved - a.usdSaved);
  const saved = Math.max(0, data.usdSaved - (provider?.usdSaved ?? 0));
  const tokens = Math.max(0, data.tokensSaved - (provider?.tokensSaved ?? 0));
  const wouldBe = saved + data.usdBilled;
  const share = wouldBe > 0 ? saved / wouldBe : 0;
  return { provider, optimizations, saved, tokens, wouldBe, share };
}

const USD_WHOLE = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `$4,817.26`; amounts under a dollar keep three decimals (`$0.937`) so small lines stay legible. */
export function formatSavingsUsd(usd: number) {
  if (!Number.isFinite(usd) || usd <= 0) return USD_WHOLE.format(0);
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return USD_WHOLE.format(usd);
}

/** Signed form for a net that can be a loss: `−$0.412`. */
export function formatSignedUsd(usd: number) {
  // Below the three-decimal display precision it reads as zero, unsigned.
  if (!Number.isFinite(usd) || Math.abs(usd) < 0.0005) return formatSavingsUsd(0);
  return usd < 0 ? `−${formatSavingsUsd(-usd)}` : formatSavingsUsd(usd);
}

function pct(share: number) {
  const value = share * 100;
  if (value > 0 && value < 1) return `${value.toFixed(1)}%`;
  return `${Math.round(value)}%`;
}

function trackingLabel(data: InferenceSavings) {
  if (!data.trackedSince) return `last ${data.windowDays} days`;
  const date = new Date(data.trackedSince);
  if (Number.isNaN(date.getTime())) return `last ${data.windowDays} days`;
  const windowStart = new Date();
  windowStart.setUTCDate(windowStart.getUTCDate() - data.windowDays);
  if (date <= windowStart) return `last ${data.windowDays} days`;
  return `recorded since ${new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date)}`;
}

/**
 * What Ditto Router saved this endpoint over a trailing window, next to what it
 * billed: a hero figure, the would-be spend split into saved and billed, one
 * bar per optimization, the provider discount on its own, and how much longer
 * sessions run on the reclaimed context.
 */
export function EndpointSavings(props: { endpoint: InferenceEndpoint }) {
  const [days, setDays] = createSignal<SavingsWindow>(30);
  const query = createQuery(() => ({
    queryKey: queryKeys.endpointSavings(props.endpoint.id, days()),
    queryFn: () => inferenceAPI.savings(props.endpoint.id, days()),
    staleTime: 30_000,
  }));
  // Scoped to the endpoint only: a range change keeps the previous window on
  // screen while the next loads.
  const retained = createRetainedQuery({ query, scope: () => props.endpoint.id });
  return (
    <section class="savings" data-testid="router-savings" aria-labelledby="router-savings-title">
      <div class="savings-head">
        <div class="stack-sm">
          <span class="kicker">Ditto Router</span>
          <h3 id="router-savings-title">Savings</h3>
        </div>
        <Segmented
          value={String(days())}
          label="Window"
          options={SAVINGS_WINDOWS.map((w) => ({ value: String(w), label: `${w} days` }))}
          onChange={(value) => setDays(Number(value) as SavingsWindow)}
        />
      </div>
      <Show when={query.isError || retained.isReady()} fallback={<LoadingRows rows={3} />}>
        <Show when={!query.isError} fallback={<ErrorText error={query.error} />}>
          <Show when={retained.data()}>{(data) => <SavingsBody data={data()} />}</Show>
        </Show>
      </Show>
      {/* Savings come from routes and the spend limit; say where they are set. */}
      <p class="place-links tiny muted">
        <PlaceLink
          to={{ tab: "behavior", section: "model" }}
          anchor="endpoint-settings-requests"
          data-testid="link-savings-routes"
        >
          Routes that save: Behavior › Model & routing
        </PlaceLink>
        <PlaceLink to={{ tab: "access", section: "budget" }} data-testid="link-savings-budget">
          Spend limit: Access & spend › Budget & billing
        </PlaceLink>
      </p>
    </section>
  );
}

function SavingsBody(props: { data: InferenceSavings }) {
  const split = createMemo(() => splitSavings(props.data));
  const maxLine = createMemo(() =>
    Math.max(
      split().provider?.usdSaved ?? 0,
      ...split().optimizations.map((l) => l.usdSaved),
      Number.EPSILON,
    ),
  );
  const savedWidth = () => {
    const share = split().share;
    if (share <= 0) return 0;
    return Math.max(0.6, Math.min(100, share * 100));
  };
  const idle = () => props.data.requests === 0;
  const actualOnly = () => props.data.actualRequests === props.data.requests;
  const spendLabel = () =>
    (props.data.unpricedRequests ?? 0) > 0
      ? "Spend (incomplete)"
      : actualOnly()
        ? "Actual cost (tracked)"
        : "Spend (includes estimates)";
  return (
    <div class="savings-body">
      <Show
        when={!idle()}
        fallback={
          <div class="savings-idle">
            <Route aria-hidden="true" />
            <div class="stack-sm">
              <strong>No traffic in the last {props.data.windowDays} days.</strong>
              <p class="muted small">
                Point a harness at this endpoint and Ditto Router starts rerouting side requests,
                compacting old tool results and compressing tool traffic on the first call. Savings
                show up here per request.
              </p>
            </div>
          </div>
        }
      >
        <div class="savings-hero">
          <div class="savings-figure">
            <span class="k">Ditto Router saved</span>
            <span class="v" data-testid="router-savings-saved">
              {formatSavingsUsd(split().saved)}
            </span>
            <span class="s" data-testid="router-savings-summary">
              of <strong>{formatSavingsUsd(split().wouldBe)}</strong> would-be spend ·{" "}
              <strong>{pct(split().share)}</strong> · {trackingLabel(props.data)}
            </span>
          </div>
          <dl class="savings-facts">
            <div>
              <dt>Requests</dt>
              <dd>{formatNumber(props.data.requests)}</dd>
            </div>
            <div>
              <dt>Tokens removed or repriced</dt>
              <dd>{formatCompact(split().tokens)}</dd>
            </div>
            <div>
              <dt>{spendLabel()}</dt>
              <dd>{formatSavingsUsd(props.data.usdBilled)}</dd>
            </div>
          </dl>
        </div>

        <div class="savings-spend">
          <div
            class="savings-bar"
            role="img"
            aria-label={`Saved ${formatSavingsUsd(split().saved)}, ${spendLabel()} ${formatSavingsUsd(props.data.usdBilled)}`}
          >
            <Show when={savedWidth() > 0}>
              <i class="saved" style={{ width: `${savedWidth()}%` }} />
            </Show>
            <i class="billed" />
          </div>
          <div class="savings-legend">
            <span>
              <i class="swatch saved" /> Saved by Ditto{" "}
              <span class="mono">{formatSavingsUsd(split().saved)}</span>
            </span>
            <span>
              <i class="swatch billed" /> {spendLabel()}{" "}
              <span class="mono">{formatSavingsUsd(props.data.usdBilled)}</span>
            </span>
          </div>
        </div>

        <p class="muted small" data-testid="router-cost-coverage">
          <Show
            when={props.data.actualRequests !== undefined}
            fallback={<>Older costs may be estimates.</>}
          >
            {formatNumber(props.data.actualRequests ?? 0)} requests with actual costs
            <Show when={(props.data.estimatedRequests ?? 0) > 0}>
              {" · "}
              {formatNumber(props.data.estimatedRequests ?? 0)} estimated (
              {formatSavingsUsd(props.data.estimatedUsd ?? 0)})
            </Show>
            <Show when={(props.data.unpricedRequests ?? 0) > 0}>
              {" · "}
              {formatNumber(props.data.unpricedRequests ?? 0)} without a known cost; total is
              incomplete
            </Show>
            .
          </Show>{" "}
          Savings are estimates. Keep-warm requests are shown separately.
        </p>

        <Show
          when={split().optimizations.length > 0}
          fallback={
            <p class="muted small savings-none">
              Nothing to remove yet — no savings were recorded in this window. Reroutes, compaction
              and compression appear here as soon as they fire.
            </p>
          }
        >
          <ul class="savings-lines" data-testid="router-savings-lines">
            <For each={split().optimizations}>
              {(line) => <SavingsLine line={line} max={maxLine()} />}
            </For>
          </ul>
        </Show>

        <Show when={split().provider}>
          {(provider) => (
            <div class="savings-discount" data-testid="router-provider-discount">
              <ul class="savings-lines">
                <SavingsLine line={provider()} max={maxLine()} tone="discount" />
              </ul>
              <p class="muted tiny">
                Wholesale pricing, shown separately — a native provider served the model below list
                price. Not counted in the headline.
              </p>
            </div>
          )}
        </Show>

        <Show when={props.data.cacheKeepalive}>
          {(keepalive) => <KeepaliveLedger keepalive={keepalive()} />}
        </Show>

        <Longevity data={props.data} />
      </Show>
    </div>
  );
}

function SavingsLine(props: { line: InferenceSavingsLine; max: number; tone?: "discount" }) {
  const width = () => Math.max(0.8, Math.min(100, (props.line.usdSaved / props.max) * 100));
  return (
    <li class="savings-line" classList={{ discount: props.tone === "discount" }}>
      <div class="savings-line-head">
        <span class="label" title={SAVING_STRATEGIES[props.line.strategy]?.hint}>
          {strategyLabel(props.line.strategy)}
        </span>
        <span class="value mono">
          {formatSavingsUsd(props.line.usdSaved)}
          <span class="muted"> · {formatNumber(props.line.requests)}×</span>
        </span>
      </div>
      <div class="savings-track" aria-hidden="true">
        <i style={{ width: `${width()}%` }} />
      </div>
      <span class="savings-line-sub muted tiny">
        {formatCompact(props.line.tokensSaved)} tokens
      </span>
    </li>
  );
}

function Longevity(props: { data: InferenceSavings }) {
  const sl = () => props.data.sessionLongevity;
  const turnsAdded = () => Math.round(sl()?.estimatedTurnsAdded ?? 0);
  const percent = () => Math.round(sl()?.percentLonger ?? 0);
  const perTurnK = () => Math.round((sl()?.tokensPerTurn ?? 0) / 1000);
  const reclaimedK = () => Math.round((sl()?.reclaimedContextTokens ?? 0) / 1000);
  const visible = () => turnsAdded() >= 1 || percent() >= 1;
  const runway = () => {
    const observed = sl()?.observedTurns ?? 0;
    const added = sl()?.estimatedTurnsAdded ?? 0;
    const total = observed + added;
    return total > 0 ? Math.max(1, Math.min(100, (added / total) * 100)) : 0;
  };
  const title = () =>
    sl()?.usingObserved
      ? `Measured from this endpoint's own traffic: ${formatNumber(reclaimedK())}k context tokens reclaimed ÷ ~${perTurnK()}k tokens per turn (average over ${formatNumber(sl()?.tracedTurns ?? 0)} recorded turns), across ${formatNumber(sl()?.observedTurns ?? 0)} turns in ${formatNumber(sl()?.observedSessions ?? 0)} sessions.`
      : `Estimated: ${formatNumber(reclaimedK())}k context tokens reclaimed ÷ ~${perTurnK()}k tokens per turn (heuristic — record traces to measure this endpoint's own turns).`;
  return (
    <Show when={visible()}>
      <div class="savings-longevity" data-testid="router-session-longevity" title={title()}>
        <Hourglass aria-hidden="true" />
        <div class="stack-sm">
          <p>
            <Show
              when={percent() >= 1}
              fallback={
                <>
                  Reclaimed context kept sessions going about{" "}
                  <strong>{formatNumber(turnsAdded())} more turns</strong>.
                </>
              }
            >
              <strong>Sessions run about {percent()}% longer</strong> — roughly{" "}
              {formatNumber(turnsAdded())} more turns of headroom
            </Show>
            <Show when={sl()?.usingObserved}>
              <span class="muted">
                {" "}
                · measured on this endpoint's own turns (~{perTurnK()}k tokens each)
              </span>
            </Show>
          </p>
          <Show when={runway() > 0}>
            <div class="savings-runway" aria-hidden="true">
              <i class="run" />
              <i class="added" style={{ width: `${runway()}%` }} />
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
}

/**
 * The keepalive's own ledger: what the kept-warm sessions that came back saved,
 * against what every keep-warm read cost. Shown even when the net is a loss,
 * because the headline only counts lines that saved money.
 */
function KeepaliveLedger(props: { keepalive: CacheKeepalive }) {
  const k = () => props.keepalive;
  const loss = () => k().netUsd < 0;
  return (
    <div class="savings-keepalive" data-testid="router-cache-keepalive">
      <Flame aria-hidden="true" />
      <div class="stack-sm">
        <p>
          <strong>Kept {formatNumber(k().episodes)} idle sessions warm</strong>
          <span class="muted">
            {" "}
            · {formatNumber(k().rescued)} came back after their cache would have expired
            {k().resumed > k().rescued ? `, ${formatNumber(k().resumed - k().rescued)} before` : ""}
            {k().episodes > k().resumed
              ? `, ${formatNumber(k().episodes - k().resumed)} never came back`
              : ""}
          </span>
        </p>
        <dl class="savings-keepalive-sum">
          <div>
            <dt>Rewrites avoided</dt>
            <dd class="mono">{formatSavingsUsd(k().gainUsd)}</dd>
          </div>
          <div>
            <dt>Keep-warm reads ({formatNumber(k().replays)})</dt>
            <dd class="mono">{formatSignedUsd(-k().replayUsd)}</dd>
          </div>
          <div classList={{ loss: loss() }}>
            <dt>Net</dt>
            <dd class="mono" data-testid="router-cache-keepalive-net">
              {formatSignedUsd(k().netUsd)}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
