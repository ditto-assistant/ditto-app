import { For, Show } from "solid-js";
import {
  type CostBreakdown,
  type CostComponent,
  describeCostComponent,
  formatCompact,
  formatNumber,
  formatUsd,
  formatUsdPer1M,
} from "@heyditto/console-core";

/**
 * Upstream cost, component by component, from recorded turns.
 *
 * Each line is tokens the provider reported times the rate it published on
 * the turn, and the total is the lines summed — nothing else feeds it. The
 * provider's own figure for the same turns sits underneath; whatever it does
 * not explain is named as unattributed, never spread across the lines.
 * Components with no tokens are not drawn: an absent line is "nothing
 * reported", and a $0.00 line would claim otherwise.
 */
export function CostBreakdownCard(props: {
  breakdown: CostBreakdown;
  /** Who and what: `gm · claude-opus-5`, or `Upstream cost` for a session. */
  title: string;
  /** The window or the scope the figures cover, kept short. */
  scope?: string;
}) {
  const lines = () => props.breakdown.components.filter((c) => c.tokens > 0);
  const share = (c: CostComponent) =>
    props.breakdown.totalUsd > 0
      ? Math.max(0.8, Math.min(100, (c.usd / props.breakdown.totalUsd) * 100))
      : 0;
  const unvalued = () => props.breakdown.turns - props.breakdown.pricedTurns;
  const gap = () => props.breakdown.unattributedUsd ?? 0;
  const gapShare = () =>
    props.breakdown.totalUsd > 0 ? `${((gap() / props.breakdown.totalUsd) * 100).toFixed(1)}%` : "";
  return (
    <div class="costs" data-testid="cost-breakdown">
      <div class="costs-head">
        <div class="costs-title">
          <strong>{props.title}</strong>
          <span
            class="muted tiny"
            title={
              unvalued() > 0
                ? `${formatNumber(unvalued())} more recorded ${unvalued() === 1 ? "turn" : "turns"} in this window carried no rate card and ${unvalued() === 1 ? "is" : "are"} not valued here.`
                : undefined
            }
          >
            {formatNumber(props.breakdown.pricedTurns)} valued{" "}
            {props.breakdown.pricedTurns === 1 ? "turn" : "turns"}
            {props.scope ? ` · ${props.scope}` : ""}
          </span>
        </div>
        <div
          class="costs-total"
          title="The lines below, summed. Each turn is valued at the rate card the provider published when it ran, so a price that moved mid-window is applied as published."
        >
          <span class="k">at recorded rates</span>
          <span class="v">{formatUsd(props.breakdown.totalUsd, { precise: true })}</span>
        </div>
      </div>
      <ul class="costs-lines">
        <For each={lines()}>
          {(c) => (
            <li class="costs-line" data-component={c.key}>
              <span class="label" title={componentHint(c, props.breakdown.pricedTurns)}>
                {describeCostComponent(c.key).label}
                <Show when={c.atInputRate && c.key !== "unsplit"}>
                  <span class="muted"> · at input rate</span>
                </Show>
              </span>
              <span class="value mono">{formatUsd(c.usd, { precise: true })}</span>
              <span class="sub muted tiny">
                {formatCompact(c.tokens)} tokens × {formatUsdPer1M(c.ratePerMillion)}
              </span>
              <div class="costs-track" aria-hidden="true">
                <i style={{ width: `${share(c)}%` }} />
              </div>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.breakdown.providerCostUsd !== null}>
        <div class="costs-foot">
          <div
            class="costs-foot-line"
            title={
              props.breakdown.unattributedUsd === null
                ? `The provider reported a charge on ${formatNumber(props.breakdown.providerCostTurns)} of these ${formatNumber(props.breakdown.pricedTurns)} turns, so its total is not compared with the one above.`
                : "What the provider itself reported charging for exactly these turns: upstream expense, not what was billed."
            }
          >
            <span>Provider reported</span>
            <span class="value mono">
              {formatUsd(props.breakdown.providerCostUsd, { precise: true })}
            </span>
          </div>
          <Show when={props.breakdown.unattributedUsd !== null}>
            <div
              class="costs-foot-line muted"
              data-testid="cost-unattributed"
              title="The provider's figure minus the lines above. Left as a remainder on purpose: the recorded card carries no cache-write rate and the provider may round or discount, and guessing which is which would invent an attribution."
            >
              <span>{gap() >= 0 ? "Not attributed to a line" : "Below the recorded rates"}</span>
              <span class="value mono">
                {gap() >= 0 ? "+" : "−"}
                {formatUsd(Math.abs(gap()), { precise: true })}
                {gapShare() ? ` · ${gapShare()}` : ""}
              </span>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** The component's explanation, plus the mixed-rate note when only some turns lacked a read rate. */
function componentHint(c: CostComponent, pricedTurns: number): string {
  const hint = describeCostComponent(c.key).hint;
  if (c.atInputRateTurns === undefined) return hint;
  return `${hint} ${formatNumber(c.atInputRateTurns)} of ${formatNumber(pricedTurns)} turns published no cache-read rate and were valued at the input rate, so the effective rate shown is a blend.`;
}

/**
 * The same breakdown as tooltip text for a single turn's cost cell, one
 * component per line.
 */
export function costBreakdownTitle(breakdown: CostBreakdown): string {
  const lines = breakdown.components
    .filter((c) => c.tokens > 0)
    .map(
      (c) =>
        `${describeCostComponent(c.key).label}${c.atInputRate && c.key !== "unsplit" ? " (at input rate)" : ""}: ${formatNumber(c.tokens)} × ${formatUsdPer1M(c.ratePerMillion)} = ${formatUsd(c.usd, { precise: true })}`,
    );
  lines.push(`At the recorded rate card: ${formatUsd(breakdown.totalUsd, { precise: true })}`);
  if (breakdown.providerCostUsd !== null) {
    let provider = `Provider reported ${formatUsd(breakdown.providerCostUsd, { precise: true })}`;
    if (breakdown.unattributedUsd !== null) {
      const gap = breakdown.unattributedUsd;
      provider += ` (${gap >= 0 ? "+" : "−"}${formatUsd(Math.abs(gap), { precise: true })} not attributed to a line)`;
    }
    lines.push(provider);
  }
  return lines.join("\n");
}
