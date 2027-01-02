import ExcelJS from "exceljs"
import JSZip from "jszip"
import SSF from "fast-formula-parser/ssf/ssf.js"
import { sheetQualifier } from "./workbookSheets"
import { WorkbookError } from "./workbookError"

const addressRange =
  /^(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/

/** ExcelJS discards names whose definitions are expressions. Keep them in the
 * normal model so persistence, undo, copying and XLSX export retain them. */
export function compatibleWorkbook(): ExcelJS.Workbook {
  const book = new ExcelJS.Workbook()
  const names = book.definedNames
  const descriptor = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(names),
    "model"
  )!
  let expressions: ExcelJS.DefinedNamesModel = []
  Object.defineProperty(names, "model", {
    get: () => [
      // ExcelJS leaves names such as 2026 or Q1 bare, which Excel can't read.
      ...(descriptor.get!.call(names) as ExcelJS.DefinedNamesModel).map(
        (entry) => ({
          ...entry,
          ranges: entry.ranges.map((range) =>
            range.replace(
              /^([A-Za-z0-9]+)!/,
              (_match, sheet: string) => `${sheetQualifier(sheet)}!`
            )
          ),
        })
      ),
      ...expressions,
    ],
    set: (model: ExcelJS.DefinedNamesModel = []) => {
      expressions = model
        .filter(
          (entry) =>
            entry.ranges.some((range) => !addressRange.test(range)) ||
            "localSheetId" in entry
        )
        .map((entry) => ({ ...entry, ranges: [...entry.ranges] }))
      descriptor.set!.call(
        names,
        model.filter(
          (entry) =>
            !expressions.some(
              (expression) =>
                expression.name === entry.name &&
                (expression as { localSheetId?: number }).localSheetId ===
                  (entry as { localSheetId?: number }).localSheetId
            )
        )
      )
    },
  })
  return book
}

function columnIndex(letters: string): number {
  return [...letters].reduce(
    (value, letter) => value * 26 + letter.charCodeAt(0) - 64,
    0
  )
}
function columnName(index: number): string {
  let name = ""
  for (; index > 0; index = Math.floor((index - 1) / 26))
    name = String.fromCharCode(65 + ((index - 1) % 26)) + name
  return name
}

export function expandWorkbookFormula(
  book: ExcelJS.Workbook,
  formula: string,
  sheetName: string,
  visiting = new Set<string>()
): string {
  // Quoted strings and sheet qualifiers are tokens, never replacement targets.
  return formula.replace(
    /"(?:[^"]|"")*"|'(?:[^']|'')*'!|[A-Za-z_\\][A-Za-z0-9_.\\]*(?:\[[^\]]+\])?/g,
    (token, offset: number) => {
      if (token.startsWith('"') || token.endsWith("!")) return token
      if (
        /^\s*[(!:]/.test(formula.slice(offset + token.length)) ||
        /:\s*$/.test(formula.slice(0, offset))
      )
        return token
      const tableMatch = token.match(/^([^[]+)\[([^\]]+)\]$/)
      if (tableMatch) {
        for (const sheet of book.worksheets) {
          const table = (sheet.getTables() as unknown as ExcelJS.Table[]).find(
            (table) => table.name.toLowerCase() === tableMatch[1].toLowerCase()
          )
          if (!table) continue
          // The public Table type omits the underlying imported OOXML model.
          const model = (
            table as unknown as {
              table: {
                tableRef: string
                columns: Array<{ name: string }>
                headerRow?: boolean
                totalsRow?: boolean
              }
            }
          ).table
          const range = model.tableRef.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/)
          const index = model.columns.findIndex(
            (column) =>
              column.name.toLowerCase() === tableMatch[2].toLowerCase()
          )
          if (!range || index < 0) throw new Error("#REF!")
          const col = columnName(columnIndex(range[1]) + index)
          const top = Number(range[2]) + (model.headerRow === false ? 0 : 1)
          const bottom = Number(range[4]) - (model.totalsRow ? 1 : 0)
          if (bottom < top) throw new Error("#REF!")
          return `'${sheet.name.replace(/'/g, "''")}'!$${col}$${top}:$${col}$${bottom}`
        }
        throw new Error("#REF!")
      }
      const definitions = book.definedNames.model as Array<
        ExcelJS.DefinedNamesRanges & { localSheetId?: number }
      >
      const sheetIndex = book.worksheets.findIndex(
        (sheet) => sheet.name === sheetName
      )
      const matching = definitions.filter(
        (entry) => entry.name.toLowerCase() === token.toLowerCase()
      )
      const defined =
        matching.find((entry) => entry.localSheetId === sheetIndex) ??
        matching.find((entry) => entry.localSheetId === undefined)
      if (!defined || defined.ranges.length !== 1) return token
      if (addressRange.test(defined.ranges[0])) return defined.ranges[0]
      const key = `${defined.localSheetId ?? "global"}:${defined.name.toLowerCase()}`
      if (visiting.has(key)) throw new Error("#CIRC!")
      if (visiting.size >= 100) throw new Error("#LIMIT!")
      visiting.add(key)
      try {
        return `(${expandWorkbookFormula(book, defined.ranges[0].replace(/^=/, ""), sheetName, visiting)})`
      } finally {
        visiting.delete(key)
      }
    }
  )
}

/**
 * Doubles a lone `s.0…` seconds token (not part of `ss`) so SSF pads it, and
 * reports whether it did so the caller can strip the padding again. Quoted and
 * backslash-escaped text is left alone.
 *
 * The "not preceded by s" check runs in the callback instead of as a regex
 * lookbehind: iOS Safari before 16.4 cannot parse lookbehind, which would take
 * the whole workbook module down at load (DITTO-1089).
 */
export function markUnpaddedFractions(format: string): {
  normalized: string
  unpaddedFraction: boolean
} {
  let unpaddedFraction = false
  const normalized = format.replace(
    /"(?:[^"]|"")*"|\\.|[sS]\.0+/g,
    (token: string, offset: number, whole: string) => {
      if (!/^[sS]\.0+$/.test(token) || /[sS]/.test(whole[offset - 1] ?? ""))
        return token
      unpaddedFraction = true
      return `s${token}`
    }
  )
  return { normalized, unpaddedFraction }
}

export function workbookText(
  value: unknown,
  format: unknown,
  date1904: boolean
): string {
  if (typeof value !== "number" || typeof format !== "string")
    throw new Error("#VALUE!")
  const { normalized, unpaddedFraction } = markUnpaddedFractions(format)
  const tokens = format.replace(/"(?:[^"]|"")*"|\\./g, "")
  const abbreviatedMeridiem = tokens.includes("a/p")
  const literals: string[] = []
  // Protect literal output before correcting SSF's uppercased a/p marker.
  // The placeholders are emitted from quoted SSF tokens, then restored exactly.
  const protectedFormat = abbreviatedMeridiem
    ? normalized.replace(/"(?:[^"]|"")*"|\\./g, (token) => {
        const index = literals.push(SSF.format(token, value, { date1904 })) - 1
        return `"\uE000${index}\uE001"`
      })
    : normalized
  let formatted = SSF.format(protectedFormat, value, { date1904 })
  if (unpaddedFraction)
    formatted = formatted.replace(/(^|:)0(\d\.\d+)/g, "$1$2")
  // Excel preserves the case of the abbreviated a/p marker; SSF uppercases it.
  if (abbreviatedMeridiem) {
    formatted = formatted.replace(/\b([AP])\b/g, (marker) =>
      marker.toLowerCase()
    )
    formatted = formatted.replace(
      /\uE000(\d+)\uE001/g,
      (_match, index: string) => literals[Number(index)] ?? ""
    )
  }
  return formatted
}

/** Read names before the file engine filters expression definitions out. */
export async function restoreExpressionNames(
  book: ExcelJS.Workbook,
  data: ArrayBuffer
): Promise<void> {
  const zip = await JSZip.loadAsync(data)
  const xml = await zip.file("xl/workbook.xml")?.async("string")
  if (!xml) return
  if (xml.length > 5_000_000)
    throw new WorkbookError("Workbook metadata exceeds the safety limit.")
  const document = new DOMParser().parseFromString(xml, "application/xml")
  if (document.getElementsByTagName("parsererror").length)
    throw new WorkbookError("Invalid workbook metadata.")
  const model = book.definedNames.model
  for (const node of document.getElementsByTagNameNS("*", "definedName")) {
    const name = node.getAttribute("name"),
      expression = node.textContent ?? ""
    if (!name || name.startsWith("_xlnm.")) continue
    const local = node.getAttribute("localSheetId")
    // Range-only names were already parsed accurately by the file engine.
    if (
      local === null &&
      model.some((entry) => entry.name === name && entry.ranges.length)
    )
      continue
    if (expression.length > 10_000)
      throw new WorkbookError("Named formula exceeds the safety limit.")
    const index = model.findIndex(
      (entry) => entry.name === name && !("localSheetId" in entry)
    )
    if (index >= 0 && !model[index].ranges.length) model.splice(index, 1)
    model.push({
      name,
      ranges: [expression],
      ...(local === null ? {} : { localSheetId: Number(local) }),
    })
  }
  book.definedNames.model = model
}

export function calendarFunctions(
  date1904: boolean
): Record<string, (...args: unknown[]) => unknown> {
  const number = (arg: unknown): number => {
    const value =
      arg && typeof arg === "object" && "value" in arg ? arg.value : arg
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new Error("#VALUE!")
    return value
  }
  const parts = (arg: unknown) => {
    const date = SSF.parse_date_code(number(arg), { date1904 })
    if (!date) throw new Error("#NUM!")
    return date
  }
  return {
    YEAR: (...args) => parts(args[0]).y,
    MONTH: (...args) => parts(args[0]).m,
    DAY: (...args) => parts(args[0]).d,
    DATE: (...args) => {
      let year = Math.trunc(number(args[0]))
      if (year < 0 || year > 9999) throw new Error("#NUM!")
      if (year < 1900) year += 1900
      const milliseconds = Date.UTC(
        year,
        Math.trunc(number(args[1])) - 1,
        Math.trunc(number(args[2]))
      )
      const serial = milliseconds / 86_400_000 + (date1904 ? 24_107 : 25_569)
      if (
        year === 1900 &&
        Math.trunc(number(args[1])) === 2 &&
        Math.trunc(number(args[2])) === 29 &&
        !date1904
      )
        return 60
      return !date1904 && serial < 61 ? serial - 1 : serial
    },
  }
}
