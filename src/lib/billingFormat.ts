const INFERENCE_TOKENS_PER_DOLLAR = 1_000_000_000

export function formatDollarBalance(balance?: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    style: "currency",
  }).format((balance ?? 0) / INFERENCE_TOKENS_PER_DOLLAR)
}

export function formatSubscriptionStatus(status?: string) {
  if (!status) return "Free"
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}
