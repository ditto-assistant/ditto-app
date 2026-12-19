import { type SpendPeriod, spendPeriodLabel } from "@heyditto/api-client";
import { creditsTitle, formatCreditsUsd, isUnlimitedCredits } from "@heyditto/console-core";

/**
 * `$2.40 / $1.00 · resets monthly` (or `Unlimited`), in dollars like the
 * limit is set; exact credits in the tooltip.
 */
export function spendLabel(endpoint: {
  spentTokens: number;
  spendLimitTokens: number | null;
  spendPeriod: SpendPeriod;
}) {
  const unlimited = isUnlimitedCredits(endpoint.spendLimitTokens);
  const title = unlimited
    ? `${formatCreditsUsd(endpoint.spentTokens, { precise: true })} spent · ${creditsTitle(endpoint.spentTokens)}`
    : `${formatCreditsUsd(endpoint.spentTokens, { precise: true })} of ${formatCreditsUsd(endpoint.spendLimitTokens!)} · ${creditsTitle(endpoint.spendLimitTokens!)}`;
  return (
    <span title={title}>
      {unlimited
        ? "Unlimited"
        : `${formatCreditsUsd(endpoint.spentTokens, { precise: true })} / ${formatCreditsUsd(endpoint.spendLimitTokens!)} · ${spendPeriodLabel(endpoint.spendPeriod)}`}
    </span>
  );
}

/** At or past its spend limit: the Router refuses its calls. */
export const overSpendLimit = (endpoint: {
  spentTokens?: number | null;
  spendLimitTokens?: number | null;
}) =>
  !isUnlimitedCredits(endpoint.spendLimitTokens) &&
  (endpoint.spentTokens ?? 0) >= (endpoint.spendLimitTokens ?? 0);
