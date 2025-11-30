// formatLargeNumber formats an integer into a string representation using K, M, B, T, Q suffixes.
export function formatLargeNumber(n: number): string {
  if (n < 0) {
    return "-" + formatLargeNumber(-n)
  }

  if (n < 1000) {
    return n.toString()
  }

  const suffixes = ["", "K", "M", "B", "T", "Q"]
  let value = n
  let index = 0

  while (value >= 1000 && index < suffixes.length - 1) {
    value /= 1000
    index++
  }

  // Round to two decimal places
  const rounded = Math.round(value * 100) / 100

  return `${rounded.toFixed(2)}${suffixes[index]}`
}
