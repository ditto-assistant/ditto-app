import { type JSX, Show, splitProps } from "solid-js";
import {
  CREDITS_RATE_NOTE,
  creditsToUsd,
  describeCredits,
  formatCreditsCompact,
  usdToCredits,
} from "@heyditto/console-core";
import { Input } from "./primitives";

/**
 * One credit amount, USD first: `$12.40` with a muted `12.4B credits` beside
 * (or below, `stacked`) and the exact count in the tooltip.
 */
export function CreditAmount(props: {
  credits: number | null | undefined;
  /** Treat null/0/-1 as "Unlimited" (allowance, key and endpoint spend limits). */
  limit?: boolean;
  /** Three significant digits under a cent, for per-call rows. */
  precise?: boolean;
  stacked?: boolean;
  /** Hide the compact credits line (the tooltip keeps the exact count). */
  usdOnly?: boolean;
  class?: string;
}) {
  // Limits are precise by default: a $0.002 cap should never read as "<$0.01".
  const display = () =>
    describeCredits(props.credits, { limit: props.limit, precise: props.precise ?? props.limit });
  return (
    <span
      class={`credit-amount ${props.class ?? ""}`}
      classList={{ stacked: props.stacked, unlimited: display().unlimited }}
      title={display().title}
    >
      <span class="credit-usd">{display().usd}</span>
      <Show when={!props.usdOnly}>
        <span class="credit-sub muted">{display().compact}</span>
      </Show>
    </span>
  );
}

/** Live "≈ 5B credits" note for a USD figure the user is typing. */
export function creditsEquivalent(usd: number | null | undefined, unlimited = "no limit") {
  if (usd === null || usd === undefined || !Number.isFinite(usd) || usd <= 0) return unlimited;
  return `≈ ${formatCreditsCompact(usdToCredits(usd))}`;
}

/**
 * A USD amount field whose value the caller converts to credits on submit.
 * Shows the credit equivalent underneath so developers keep the exact figure.
 */
export function UsdInput(
  props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "value" | "onInput" | "type"> & {
    /** USD; `null` renders empty (unlimited when `allowEmpty`). */
    usd: number | null;
    onUsd: (usd: number | null) => void;
    /** Empty means "no limit" instead of zero. */
    allowEmpty?: boolean;
    emptyLabel?: string;
    hideEquivalent?: boolean;
  },
) {
  const [local, rest] = splitProps(props, [
    "usd",
    "onUsd",
    "allowEmpty",
    "emptyLabel",
    "hideEquivalent",
    "class",
    "style",
  ]);
  const shown = () => (local.usd === null || (local.allowEmpty && local.usd <= 0) ? "" : local.usd);
  return (
    <span class={`usd-input ${local.class ?? ""}`} style={local.style}>
      <span class="usd-input-row">
        <span class="usd-prefix" aria-hidden="true">
          $
        </span>
        <Input
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          {...rest}
          value={shown()}
          onInput={(event) => {
            const raw = event.currentTarget.value.trim();
            if (raw === "") {
              local.onUsd(local.allowEmpty ? null : 0);
              return;
            }
            const next = Number(raw);
            local.onUsd(Number.isFinite(next) ? next : 0);
          }}
        />
      </span>
      <Show when={!local.hideEquivalent}>
        <span class="usd-input-equiv tiny muted" title={CREDITS_RATE_NOTE}>
          {creditsEquivalent(local.usd, local.emptyLabel ?? "no limit")}
        </span>
      </Show>
    </span>
  );
}

/** USD for a stored credit amount, for seeding an input from the API. */
export function usdFromCredits(credits: number | null | undefined): number | null {
  if (credits === null || credits === undefined || credits <= 0) return null;
  return Number(creditsToUsd(credits).toFixed(9));
}
