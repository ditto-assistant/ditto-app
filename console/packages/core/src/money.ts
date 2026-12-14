/**
 * Ditto credits ↔ USD, for display only.
 *
 * The API speaks in credits (Ditto tokens). The backend fixes their value in
 * `tokens_per_unit` (`name = 'dollar'`, seeded to 1,000,000,000 in
 * `20260325100006_seed_reference_data.sql`), and derives `balanceMillicents`
 * from it. Both consoles show USD first and keep the exact credit count in a
 * tooltip, so this is the one place that number lives on the client.
 */

/** Credits per US dollar: mirrors the backend `tokens_per_unit('dollar')` row. */
export const CREDITS_PER_USD = 1_000_000_000;

/** Millicents per US dollar (the backend's `balanceMillicents` unit). */
export const MILLICENTS_PER_USD = 100_000;

export function creditsToUsd(credits: number) {
  return credits / CREDITS_PER_USD;
}

/** Whole credits for a USD amount; the API contract stays in credits. */
export function usdToCredits(usd: number) {
  if (!Number.isFinite(usd)) return 0;
  return Math.round(usd * CREDITS_PER_USD);
}

export function millicentsToUsd(millicents: number) {
  return millicents / MILLICENTS_PER_USD;
}

/**
 * Unlimited is spelled three ways across the API: `null` (no allowance limit),
 * `-1` (entitlements) and `0` (endpoint and key spend limits).
 */
export function isUnlimitedCredits(limit: number | null | undefined): boolean {
  return limit === null || limit === undefined || !Number.isFinite(limit) || limit <= 0;
}

export type FormatUsdOptions = {
  /** Shown for null/undefined/NaN. */
  fallback?: string;
  /**
   * Small amounts are usually per-call costs or per-token rates. By default a
   * sub-cent amount prints as "<$0.01"; `precise` prints anything under ten
   * cents with three significant digits instead ("$0.0000229", "$0.0105").
   */
  precise?: boolean;
};

const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `$12.40`; negative amounts as `-$1.00`; sub-cent amounts as `<$0.01` (or precise). */
export function formatUsd(usd: number | null | undefined, options: FormatUsdOptions = {}) {
  const { fallback = "—", precise = false } = options;
  if (usd === null || usd === undefined || Number.isNaN(usd)) return fallback;
  if (usd === 0) return USD.format(0);
  const abs = Math.abs(usd);
  const sign = usd < 0 ? "-" : "";
  if (precise && abs < 0.1) {
    if (abs < 1e-12) return `${sign}<$0.000000000001`;
    const digits = Number(abs.toPrecision(3)).toString();
    return `${sign}$${digits.includes("e") ? abs.toFixed(12).replace(/0+$/, "") : digits}`;
  }
  if (abs < 0.005) return `${sign}<$0.01`;
  return `${sign}${USD.format(abs)}`;
}

/** USD for a credit amount: `formatCreditsUsd(12_400_000_000)` → `$12.40`. */
export function formatCreditsUsd(
  credits: number | null | undefined,
  options: FormatUsdOptions = {},
) {
  if (credits === null || credits === undefined || Number.isNaN(credits)) {
    return options.fallback ?? "—";
  }
  return formatUsd(creditsToUsd(credits), options);
}

const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const EXACT = new Intl.NumberFormat("en-US");

/** The exchange note shown in tooltips: "1B credits = $1.00". */
export const CREDITS_RATE_NOTE = `${COMPACT.format(CREDITS_PER_USD)} credits = ${USD.format(1)}`;

/** `12.4B`, `900M`, `5K`, `0` — the number only, so callers can choose the noun. */
export function compactCredits(credits: number) {
  return COMPACT.format(credits);
}

/** `12.4B credits` — the muted secondary line beside a USD amount. */
export function formatCreditsCompact(credits: number | null | undefined, fallback = "—") {
  if (credits === null || credits === undefined || Number.isNaN(credits)) return fallback;
  return `${compactCredits(credits)} credits`;
}

/** `12,400,000,000 credits` */
export function formatCreditsExact(credits: number | null | undefined, fallback = "—") {
  if (credits === null || credits === undefined || Number.isNaN(credits)) return fallback;
  return `${EXACT.format(credits)} credits`;
}

/** Tooltip text: `12,400,000,000 credits · 1B credits = $1.00`. */
export function creditsTitle(credits: number | null | undefined) {
  if (credits === null || credits === undefined || Number.isNaN(credits)) return CREDITS_RATE_NOTE;
  return `${formatCreditsExact(credits)} · ${CREDITS_RATE_NOTE}`;
}

export type CreditsDisplay = {
  /** Primary: `$12.40`, or `Unlimited` when the amount is a limit and unset. */
  usd: string;
  /** Secondary: `12.4B credits`, or `no limit`. */
  compact: string;
  /** Tooltip: exact count plus the exchange note. */
  title: string;
  unlimited: boolean;
};

/**
 * Everything a component needs to show one credit amount. Pass `limit: true`
 * for allowance, key and endpoint spend limits so null/0/-1 read as unlimited.
 */
export function describeCredits(
  credits: number | null | undefined,
  options: { limit?: boolean; precise?: boolean } = {},
): CreditsDisplay {
  if (options.limit && isUnlimitedCredits(credits)) {
    return { usd: "Unlimited", compact: "no limit", title: CREDITS_RATE_NOTE, unlimited: true };
  }
  const value = credits ?? 0;
  return {
    usd: formatCreditsUsd(value, { precise: options.precise }),
    compact: formatCreditsCompact(value),
    title: creditsTitle(value),
    unlimited: false,
  };
}

/**
 * Provider telemetry reports average cost in millicents per 1k tokens; LLM
 * pricing is quoted per million, so show `$1.05 / 1M`.
 */
export function formatRatePer1M(millicentsPer1k: number | null | undefined, fallback = "—") {
  if (!millicentsPer1k || Number.isNaN(millicentsPer1k)) return fallback;
  return `${formatUsd(millicentsToUsd(millicentsPer1k) * 1000, { precise: true })} / 1M`;
}

/** Tooltip for a per-1M rate: the raw per-1k figure the API returned. */
export function ratePer1MTitle(millicentsPer1k: number) {
  return `${formatUsd(millicentsToUsd(millicentsPer1k), { precise: true })} per 1k tokens · ${EXACT.format(millicentsPer1k)} millicents / 1k`;
}

/**
 * A rate already quoted in USD per million tokens — the rate card a trace
 * stores, as opposed to `formatRatePer1M`, which converts provider telemetry's
 * millicents-per-1k. Mixing the two silently scales a figure by 100,000.
 *
 * `null`/`undefined` means the rate is UNKNOWN (nothing could price the call,
 * or the model publishes no cache-read rate) and renders as the fallback.
 * It does not mean free.
 */
export function formatUsdPer1M(usdPerMillion: number | null | undefined, fallback = "—") {
  if (usdPerMillion === null || usdPerMillion === undefined || Number.isNaN(usdPerMillion)) {
    return fallback;
  }
  // Published rates are quoted to three significant digits ($0.425, $4.25,
  // $0.0167) and a two-decimal currency format would round $0.425 to $0.43 —
  // a different price. Above $10 two decimals suffice; trailing zeros go so a
  // blended $4.00 reads as the $4 it is.
  const abs = Math.abs(usdPerMillion);
  const digits = abs < 10 ? Number(abs.toPrecision(3)) : Number(abs.toFixed(2));
  const text = digits.toString().includes("e")
    ? abs.toFixed(12).replace(/0+$/, "")
    : digits.toString();
  return `${usdPerMillion < 0 ? "-" : ""}$${text} / 1M`;
}

/**
 * Parses a USD input field. Empty or invalid → `null` (unlimited); otherwise
 * the value in whole credits for the API.
 */
export function parseUsdInputToCredits(value: string): number | null {
  const trimmed = value.trim().replace(/^\$/, "");
  if (trimmed === "") return null;
  const usd = Number(trimmed);
  if (!Number.isFinite(usd) || usd <= 0) return null;
  const credits = usdToCredits(usd);
  if (!Number.isSafeInteger(credits) || credits <= 0)
    throw new RangeError("Enter a representable credit amount.");
  return credits;
}
