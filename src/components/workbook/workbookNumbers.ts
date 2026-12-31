import ExcelJS from "exceljs"
import { workbookText } from "./workbookCompatibility"

export interface FormattedNumber {
  value: number
  numFmt: string
}

// Thousands separators must sit in the right places, and a leading zero means
// a code, not an amount, so "1,20" and "$0012" both stay text.
const DIGITS = String.raw`(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)?(?:\.(\d+))?`
const MONEY = new RegExp(
  String.raw`^(?:(-)?([$£€¥₹])(-)?${DIGITS}|(\()([$£€¥₹])${DIGITS}\))$`
)
const PERCENT = new RegExp(`^(-)?${DIGITS}%$`)
const GROUPED = /^(-)?([1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d+))?$/

function formatted(
  negative: boolean,
  whole = "",
  decimals = "",
  look: { symbol?: string; percent?: boolean; parentheses?: boolean } = {}
): FormattedNumber | undefined {
  if (!whole && !decimals) return undefined
  const digits = whole.replace(/,/g, "")
  // More digits than a number can hold would change the value.
  if (`${digits}${decimals}`.length > 15) return undefined
  // "€1.200" is 1200 in much of Europe. Never guess at another amount.
  if (look.symbol && look.symbol !== "$" && decimals.length > 2)
    return undefined
  const amount = Number(
    `${digits || "0"}.${decimals || "0"}${look.percent ? "e-2" : ""}`
  )
  // "$5" says nothing about separators, so later amounts in the cell get them.
  const grouped = whole.includes(",") || (!!look.symbol && digits.length < 4)
  const symbol = !look.symbol || look.symbol === "$" ? look.symbol : undefined
  const pattern = `${symbol ?? (look.symbol ? `"${look.symbol}"` : "")}${grouped ? "#,##0" : "0"}${decimals ? `.${"0".repeat(decimals.length)}` : ""}${look.percent ? "%" : ""}`
  return {
    value: negative && amount !== 0 ? -amount : amount,
    numFmt: look.parentheses ? `${pattern};(${pattern})` : pattern,
  }
}

/** Reads money, percentages and numbers with thousands separators, as typed. */
export function parseFormattedNumber(
  text: string
): FormattedNumber | undefined {
  // Copied accounting cells are padded with spaces.
  const input = text.trim()
  const money = MONEY.exec(input)
  if (money) {
    if (money[1] && money[3]) return undefined
    return money[6]
      ? formatted(true, money[8], money[9], {
          symbol: money[7],
          parentheses: true,
        })
      : formatted(!!(money[1] || money[3]), money[4], money[5], {
          symbol: money[2],
        })
  }
  const percent = PERCENT.exec(input)
  if (percent)
    return formatted(!!percent[1], percent[2], percent[3], { percent: true })
  const grouped = GROUPED.exec(input)
  return grouped ? formatted(!!grouped[1], grouped[2], grouped[3]) : undefined
}

function parseNumberFormat(numFmt: string | undefined) {
  const [positive, negative, ...rest] = (numFmt ?? "").split(";")
  const match = /^(?:"?([$£€¥₹])"?)?(#,##0|0)(?:\.(0+))?(%)?$/.exec(positive)
  if (
    !match ||
    rest.length ||
    (negative !== undefined && negative !== `(${positive})`)
  )
    return undefined
  return {
    symbol: match[1] ?? "",
    grouped: match[2] !== "0",
    decimals: match[3]?.length ?? 0,
    percent: !!match[4],
    parentheses: negative !== undefined,
  }
}

export function isPercentCell(cell: ExcelJS.Cell): boolean {
  return !!parseNumberFormat(cell.numFmt)?.percent
}

/** The number as its format shows it, for the formats this editor knows. */
export function formatNumber(
  value: unknown,
  numFmt: string | undefined
): string | undefined {
  if (typeof value !== "number" || !numFmt || !parseNumberFormat(numFmt))
    return undefined
  return workbookText(value, numFmt, false)
}

/** Whether a cell's own format already shows everything that was typed. */
function showsEverything(current: string | undefined, typed: string): boolean {
  const now = parseNumberFormat(current),
    next = parseNumberFormat(typed)
  return (
    !!now &&
    !!next &&
    now.symbol === next.symbol &&
    now.percent === next.percent &&
    now.parentheses === next.parentheses &&
    now.decimals >= next.decimals &&
    (now.grouped || !next.grouped)
  )
}

export function setFormattedNumber(
  cell: ExcelJS.Cell,
  { value, numFmt }: FormattedNumber
): void {
  cell.value = value
  // A dropdown cell has to keep showing the option that was chosen.
  if (
    cell.dataValidation?.type === "list" ||
    !showsEverything(cell.numFmt, numFmt)
  )
    // Cells read from a file can share one style object, so replace it.
    cell.style = { ...cell.style, numFmt }
}

/**
 * Text that reads back as the cell's exact number, look included. Undefined
 * when there is none, such as money shown rounded to whole dollars.
 */
export function formattedCellText(cell: ExcelJS.Cell): string | undefined {
  const { value, numFmt } = cell
  if (typeof value !== "number") return undefined
  const shown = formatNumber(value, numFmt)
  if (shown === undefined) return undefined
  if (parseFormattedNumber(shown)?.value === value) return shown
  if (!isPercentCell(cell)) return undefined
  const exact = `${Number((value * 100).toPrecision(15))}%`
  return parseFormattedNumber(exact)?.value === value ? exact : undefined
}
