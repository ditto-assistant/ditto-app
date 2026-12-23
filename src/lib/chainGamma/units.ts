/**
 * Exact amounts for Pay with TAO (DITTO-2803). TAO is counted in rao and
 * gamma in units, both 1e9 per whole coin, so every amount is a bigint and
 * never a float. 1 gamma is $1 of Ditto credit.
 */

const UNITS_PER_COIN = 1_000_000_000n
export const GAMMA_UNITS_PER_CENT = UNITS_PER_COIN / 100n
const COIN_DECIMALS = 9

/** The chain refuses a spend under 0.1 gamma unless it empties the deposit. */
const MIN_SPEND_UNITS = 100_000_000n

/** mint_gamma fails rather than mint less than this share of the quote. */
const MIN_OUT_PERCENT = 95n

const DECIMAL = /^(\d+)(?:\.(\d*))?$|^\.(\d+)$/

/**
 * "1.5" → 1_500_000_000n. Null for anything that is not a plain non-negative
 * decimal with at most 9 places (no signs, exponents, commas or spaces
 * inside the number).
 */
export function parseCoinUnits(text: string): bigint | null {
  const value = text.trim()
  const match = DECIMAL.exec(value)
  if (!match) return null
  const whole = match[1] ?? "0"
  const fraction = match[2] ?? match[3] ?? ""
  if (fraction.length > COIN_DECIMALS) return null
  return (
    BigInt(whole) * UNITS_PER_COIN +
    BigInt(fraction.padEnd(COIN_DECIMALS, "0") || "0")
  )
}

/** An integer string from the backend ("12500000000") as a bigint, or null. */
export function parseUnitsString(
  text: string | null | undefined
): bigint | null {
  if (typeof text !== "string" || !/^\d+$/.test(text.trim())) return null
  return BigInt(text.trim())
}

/** 1_500_000_000n → "1.5"; whole numbers carry no decimal point. */
export function formatCoinUnits(units: bigint): string {
  const negative = units < 0n
  const value = negative ? -units : units
  const whole = value / UNITS_PER_COIN
  const fraction = (value % UNITS_PER_COIN)
    .toString()
    .padStart(COIN_DECIMALS, "0")
    .replace(/0+$/, "")
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`
}

/**
 * Gamma units as dollars, rounded down to the cent so the app never shows
 * more credit than the chain minted: 12_509_999_999n → "$12.50".
 */
export function formatGammaUsd(units: bigint): string {
  const cents = (units < 0n ? 0n : units) / GAMMA_UNITS_PER_CENT
  const whole = cents / 100n
  const rest = (cents % 100n).toString().padStart(2, "0")
  return `$${whole.toLocaleString("en-US")}.${rest}`
}

/** The min_amount_out for a quote: 95% of it, rounded down. */
export function minAmountOut(quoteUnits: bigint): bigint {
  if (quoteUnits <= 0n) return 0n
  return (quoteUnits * MIN_OUT_PERCENT) / 100n
}

/**
 * Whether a deposit can spend `spendable` now: at least 0.1 gamma, or the
 * deposit's whole balance. A spendable figure above the balance is an
 * inconsistent read, never spent.
 */
export function spendAllowed(spendable: bigint, balance: bigint): boolean {
  if (spendable <= 0n || spendable > balance) return false
  return spendable >= MIN_SPEND_UNITS || spendable === balance
}
