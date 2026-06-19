const INFERENCE_TOKENS_PER_DOLLAR = 1_000_000_000
const TOKEN_SUFFIXES = [
  { threshold: 1_000_000_000_000_000, suffix: "Q" },
  { threshold: 1_000_000_000_000, suffix: "T" },
  { threshold: 1_000_000_000, suffix: "B" },
  { threshold: 1_000_000, suffix: "M" },
  { threshold: 1_000, suffix: "K" },
] as const

export function formatDollarBalance(balance?: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    style: "currency",
  }).format((balance ?? 0) / INFERENCE_TOKENS_PER_DOLLAR)
}

export function formatTokenBalance(balance?: number) {
  const tokens = balance ?? 0
  const absoluteTokens = Math.abs(tokens)
  const suffix =
    TOKEN_SUFFIXES.find((candidate) => absoluteTokens >= candidate.threshold) ??
    null
  const displayValue = suffix ? tokens / suffix.threshold : tokens
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(displayValue)

  return `${formatted}${suffix?.suffix ?? ""} tokens`
}

export function formatSubscriptionStatus(status?: string) {
  if (!status) return "Free"
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}
