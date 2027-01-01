import ExcelJS from "exceljs"
import { type CellRange, columnName } from "./workbookEngine"
import { formatNumber } from "./workbookNumbers"
import { sheetNameTaken } from "./workbookSheets"

export function parseRangeAddress(input: string): CellRange | null {
  const match = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(
    input.trim()
  )
  if (!match) return null
  const column = (label: string) =>
    [...label.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
  const left = column(match[1]),
    top = Number(match[2]),
    right = column(match[3] ?? match[1]),
    bottom = Number(match[4] ?? match[2])
  if (
    Math.min(top, bottom) < 1 ||
    Math.max(top, bottom) > 5000 ||
    Math.max(left, right) > 100
  )
    return null
  return {
    top: Math.min(top, bottom),
    bottom: Math.max(top, bottom),
    left: Math.min(left, right),
    right: Math.max(left, right),
  }
}

/** Translate relative A1 references, preserving absolute references and quoted strings. */
export function translateFormula(
  formula: string,
  rows: number,
  columns: number
): string {
  return formula.replace(
    /\[[^\]]*\]|"(?:[^"]|"")*"|'(?:[^']|'')*'!|(\$?)([A-Z]{1,3})(\$?)([1-9]\d*)\b/gi,
    (
      token,
      fixedColumn: string | undefined,
      label: string,
      fixedRow: string,
      row: string,
      offset: number
    ) => {
      if (
        fixedColumn === undefined ||
        /[A-Z0-9_.]/i.test(formula[offset - 1] ?? "") ||
        /^\s*[(!]/.test(formula.slice(offset + token.length))
      )
        return token
      const base = [...label.toUpperCase()].reduce(
        (n, c) => n * 26 + c.charCodeAt(0) - 64,
        0
      )
      const nextColumn = base + (fixedColumn ? 0 : columns),
        nextRow = Number(row) + (fixedRow ? 0 : rows)
      return nextColumn < 1 ||
        nextColumn > 16384 ||
        nextRow < 1 ||
        nextRow > 1048576
        ? "#REF!"
        : `${fixedColumn}${columnName(nextColumn)}${fixedRow}${nextRow}`
    }
  )
}

export function fillCellRange(
  sheet: ExcelJS.Worksheet,
  range: CellRange,
  direction: "down" | "right"
): void {
  if (
    (sheet as ExcelJS.Worksheet & { sheetProtection?: { sheet?: boolean } })
      .sheetProtection?.sheet
  )
    throw new Error("This worksheet is protected.")
  // Validate first, so merged ranges cannot produce a partial fill.
  for (let row = range.top; row <= range.bottom; row++)
    for (let col = range.left; col <= range.right; col++) {
      if (sheet.getCell(row, col).isMerged)
        throw new Error("Unmerge the selected cells before filling.")
    }
  const formulaSources = new Map<string, string>()
  const sourceCells =
    direction === "down"
      ? Array.from({ length: range.right - range.left + 1 }, (_, index) =>
          sheet.getCell(range.top, range.left + index)
        )
      : Array.from({ length: range.bottom - range.top + 1 }, (_, index) =>
          sheet.getCell(range.top + index, range.left)
        )
  for (const source of sourceCells) {
    if (source.type !== ExcelJS.ValueType.Formula) continue
    let formula: string | undefined
    try {
      formula = source.formula
    } catch {
      // ExcelJS can recurse through invalid shared-formula master references.
    }
    if (!formula)
      throw new Error(
        `Cannot fill from an unresolved shared formula at ${source.address}.`
      )
    formulaSources.set(source.address, formula)
  }
  for (let row = range.top; row <= range.bottom; row++)
    for (let col = range.left; col <= range.right; col++) {
      const sourceRow = direction === "down" ? range.top : row,
        sourceColumn = direction === "right" ? range.left : col
      if (row === sourceRow && col === sourceColumn) continue
      const source = sheet.getCell(sourceRow, sourceColumn),
        target = sheet.getCell(row, col)
      target.value =
        source.type === ExcelJS.ValueType.Formula
          ? {
              formula: translateFormula(
                formulaSources.get(source.address)!,
                row - sourceRow,
                col - sourceColumn
              ),
            }
          : structuredClone(source.value)
      target.style = structuredClone(source.style)
      target.dataValidation = structuredClone(source.dataValidation)
    }
}

/** Group the first selected column and total numeric columns into an editable summary sheet. */
export function summarizeRange(
  book: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  range: CellRange,
  calculated: Map<string, unknown>
): ExcelJS.Worksheet {
  if (range.bottom <= range.top || range.right <= range.left)
    throw new Error("Select a header row and data with at least two columns.")
  const display = (cell: ExcelJS.Cell): string => {
    const source = cell.isMerged ? cell.master : cell
    if (source.type === ExcelJS.ValueType.Formula) {
      const key = `${sheet.name}!${source.address}`
      if (calculated.has(key)) {
        const value = calculated.get(key)
        return value == null
          ? ""
          : (formatNumber(value, source.numFmt) ?? String(value))
      }
    }
    return formatNumber(source.value, source.numFmt) ?? source.text
  }
  const groups = new Map<string, { count: number; values: number[] }>()
  for (let row = range.top + 1; row <= range.bottom; row++) {
    const hasData = Array.from(
      { length: range.right - range.left + 1 },
      (_, index) => sheet.getCell(row, range.left + index).value
    ).some((value) => value !== null && value !== undefined && value !== "")
    if (!hasData) continue
    const label = display(sheet.getCell(row, range.left))
    const group = groups.get(label) ?? {
      count: 0,
      values: Array.from({ length: range.right - range.left }, () => 0),
    }
    group.count++
    for (let col = range.left + 1; col <= range.right; col++) {
      const cell = sheet.getCell(row, col),
        value =
          cell.type === ExcelJS.ValueType.Formula
            ? calculated.get(`${sheet.name}!${cell.address}`)
            : cell.value
      if (typeof value === "number" && Number.isFinite(value))
        group.values[col - range.left - 1] += value
    }
    groups.set(label, group)
  }
  if (!groups.size) throw new Error("The selected range has no data rows.")
  let index = 1
  while (sheetNameTaken(book, `Summary ${index}`)) index++
  const summary = book.addWorksheet(`Summary ${index}`)
  summary.addRow([
    display(sheet.getCell(range.top, range.left)) || "Group",
    "Count",
    ...Array.from(
      { length: range.right - range.left },
      (_, i) =>
        `Sum of ${display(sheet.getCell(range.top, range.left + i + 1)) || columnName(range.left + i + 1)}`
    ),
  ])
  for (const [label, group] of groups)
    summary.addRow([label, group.count, ...group.values])
  summary.getRow(1).font = { bold: true }
  summary.views = [{ state: "frozen", ySplit: 1, xSplit: 0 }]
  summary.columns.forEach((column) => {
    column.width = 20
  })
  return summary
}
