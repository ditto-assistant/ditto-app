export const SPENDING_SCOPE = "credits:spend"
export const TOKENS_PER_USD = 1_000_000_000
export const DEFAULT_DAILY_SPEND_TOKENS = TOKENS_PER_USD
export const MAX_DAILY_SPEND_TOKENS = 1_000 * TOKENS_PER_USD

export function requestsSpending(scope?: string): boolean {
  return (scope ?? "").split(/\s+/).includes(SPENDING_SCOPE)
}

/** An unchecked money permission must never fall back to legacy memory access. */
export function spendingConsentFields(
  scope: string | undefined,
  enabled = false,
  dailyTokens = DEFAULT_DAILY_SPEND_TOKENS
): { scope?: string; spend_limit_tokens?: number } | null {
  if (!requestsSpending(scope)) return { scope }
  const scopes = (scope ?? "").trim().split(/\s+/)
  if (!enabled) {
    return {
      scope:
        scopes.filter((value) => value !== SPENDING_SCOPE).join(" ") ||
        "openid",
    }
  }
  if (
    !Number.isSafeInteger(dailyTokens) ||
    dailyTokens <= 0 ||
    dailyTokens > MAX_DAILY_SPEND_TOKENS
  )
    return null
  return { scope, spend_limit_tokens: dailyTokens }
}

export function formatSpendingUSD(tokens: number): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(tokens / TOKENS_PER_USD)
}
