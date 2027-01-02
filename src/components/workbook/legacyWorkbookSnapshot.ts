import ExcelJS from "exceljs"
import { WorkbookError } from "./workbookError"
// Read-only compatibility format for drafts saved by the removed preview engine.
interface LegacyStyle {
  bd?: Partial<
    Record<"t" | "r" | "b" | "l", { s?: number; cl?: { rgb?: string } }>
  >
  bl?: number
  it?: number
  ul?: { s?: number }
  st?: { s?: number }
  ff?: string
  fs?: number
  cl?: { rgb?: string }
  bg?: { rgb?: string }
  n?: { pattern?: string }
  ht?: number
  vt?: number
  tb?: number
}
interface LegacyCell {
  v?: string | number | boolean | null
  f?: string
  s?: string | LegacyStyle
  p?: { body?: { dataStream?: string } }
}
interface LegacyRange {
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}
interface LegacyRule extends LegacyRange {
  type: string
  operator?: string
  formula1?: string
  formula2?: string
  ranges: LegacyRange[]
  allowBlank?: boolean
  showErrorMessage?: boolean
  error?: string
  errorTitle?: string
  showInputMessage?: boolean
  prompt?: string
  promptTitle?: string
}
export interface LegacyWorkbookSnapshot {
  id: string
  sheetOrder: string[]
  styles: Record<string, LegacyStyle>
  resources?: { name: string; data: string }[]
  sheets: Record<
    string,
    {
      name: string
      hidden?: number
      freeze?: { xSplit: number; ySplit: number }
      cellData?: Record<string, Record<string, LegacyCell>>
      columnData?: Record<string, { w?: number; hd?: number }>
      rowData?: Record<string, { h?: number; hd?: number }>
      mergeData?: LegacyRange[]
    }
  >
}
type ValidationWorksheet = ExcelJS.Worksheet & {
  dataValidations: { add(address: string, rule: ExcelJS.DataValidation): void }
}
const borderStyles: ExcelJS.BorderStyle[] = [
  "thin",
  "thin",
  "hair",
  "dotted",
  "dashed",
  "dashDot",
  "dashDotDot",
  "double",
  "medium",
  "mediumDashed",
  "mediumDashDot",
  "mediumDashDotDot",
  "slantDashDot",
  "thick",
]
const borderSides = [
  ["top", "t"],
  ["right", "r"],
  ["bottom", "b"],
  ["left", "l"],
] as const
const recoveryWarnings = new WeakMap<ExcelJS.Workbook, string>()
export function legacyWorkbookRecoveryWarning(
  book: ExcelJS.Workbook
): string | undefined {
  return recoveryWarnings.get(book)
}
export function recoverLegacyWorkbook(
  data: LegacyWorkbookSnapshot
): ExcelJS.Workbook {
  const book = new ExcelJS.Workbook()
  const resource = data.resources?.find(
    (item) => item.name === "SHEET_DATA_VALIDATION_PLUGIN"
  )
  let validation: Record<string, LegacyRule[]> = {}
  if (resource?.data) {
    try {
      const parsed: unknown = JSON.parse(resource.data)
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !Object.values(parsed).every(
          (rules) =>
            Array.isArray(rules) &&
            rules.every(
              (rule) =>
                rule &&
                typeof rule === "object" &&
                Array.isArray(rule.ranges) &&
                rule.ranges.every((range: LegacyRange) =>
                  [
                    range.startRow,
                    range.endRow,
                    range.startColumn,
                    range.endColumn,
                  ].every(Number.isSafeInteger)
                )
            )
        )
      ) {
        throw new Error("Invalid validation metadata")
      }
      validation = parsed as Record<string, LegacyRule[]>
    } catch {
      recoveryWarnings.set(
        book,
        "Some saved validation rules could not be recovered. This spreadsheet is view-only; download the original file to inspect it."
      )
    }
  }
  const skipInvalid = () =>
    recoveryWarnings.set(
      book,
      "Some saved spreadsheet data could not be recovered. This spreadsheet is view-only; download the original file to inspect it."
    )
  const indexOf = (key: string, maximum: number): number | undefined => {
    const value = Number(key)
    if (
      !/^\d+$/.test(key) ||
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value >= maximum
    ) {
      skipInvalid()
      return undefined
    }
    return value + 1
  }
  for (const id of data.sheetOrder) {
    const source = data.sheets[id]
    if (!source) continue
    const sheet = book.addWorksheet(source.name ?? "Sheet")
    if (source.freeze && (source.freeze.xSplit || source.freeze.ySplit))
      sheet.views = [
        {
          state: "frozen",
          xSplit: source.freeze.xSplit,
          ySplit: source.freeze.ySplit,
        },
      ]
    for (const rule of validation[id] ?? []) {
      if (
        !["list", "whole", "decimal", "date", "textLength", "custom"].includes(
          rule.type
        )
      )
        continue
      let first = rule.formula1
      if (rule.type === "list") {
        if (first !== undefined && typeof first !== "string") {
          skipInvalid()
          continue
        }
        if (first?.startsWith("[")) {
          try {
            const values: unknown = JSON.parse(first)
            if (
              !Array.isArray(values) ||
              !values.every((value) => typeof value === "string")
            )
              throw new Error("Invalid list formula")
            first = '"' + values.join(",") + '"'
          } catch {
            skipInvalid()
            continue
          }
        }
      }
      const target: ExcelJS.DataValidation = {
        type: rule.type as ExcelJS.DataValidation["type"],
        operator: rule.operator as ExcelJS.DataValidation["operator"],
        formulae: [first, rule.formula2].filter((value) => value !== undefined),
        allowBlank: rule.allowBlank,
        showErrorMessage: rule.showErrorMessage,
        error: rule.error,
        errorTitle: rule.errorTitle,
        showInputMessage: rule.showInputMessage,
        prompt: rule.prompt,
        promptTitle: rule.promptTitle,
      }
      for (const range of rule.ranges) {
        const address = `${sheet.getCell(range.startRow + 1, range.startColumn + 1).address}:${sheet.getCell(range.endRow + 1, range.endColumn + 1).address}`
        const validationSheet = sheet as ValidationWorksheet
        validationSheet.dataValidations.add(address, target)
      }
    }
    sheet.state =
      source.hidden === 2 ? "veryHidden" : source.hidden ? "hidden" : "visible"
    for (const [row, cells] of Object.entries(source.cellData ?? {}))
      for (const [column, entry] of Object.entries(
        cells as Record<string, LegacyCell>
      )) {
        if (!entry) continue
        const rowIndex = indexOf(row, 5000)
        const columnIndex = indexOf(column, 100)
        if (rowIndex === undefined || columnIndex === undefined) continue
        const cell = sheet.getCell(rowIndex, columnIndex)
        const v =
          entry.v ?? entry.p?.body?.dataStream?.replace(/\r\n$/, "") ?? null
        cell.value = entry.f
          ? {
              formula: entry.f.replace(/^=/, ""),
              result:
                typeof v === "number" ||
                typeof v === "string" ||
                typeof v === "boolean"
                  ? v
                  : undefined,
            }
          : v
        const style =
          typeof entry.s === "string" ? data.styles[entry.s] : entry.s
        if (style) {
          for (const [side, key] of borderSides) {
            const edge = style.bd?.[key]
            if (edge?.s)
              cell.border = {
                ...cell.border,
                [side]: {
                  style: borderStyles[edge.s] ?? "thin",
                  color: {
                    argb: (() => {
                      const color = (edge.cl?.rgb ?? "#000000").replace(
                        /^#/,
                        ""
                      )
                      return color.length === 8 ? color : `FF${color}`
                    })(),
                  },
                },
              }
          }
          cell.font = {
            bold: style.bl === 1,
            italic: style.it === 1,
            underline: style.ul?.s === 1,
            strike: style.st?.s === 1,
            name: style.ff ?? "Arial",
            size: style.fs ?? 11,
            ...(style.cl?.rgb
              ? { color: { argb: `FF${style.cl.rgb.replace(/^#/, "")}` } }
              : {}),
          }
          if (style.bg?.rgb)
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: `FF${style.bg.rgb.replace(/^#/, "")}` },
            }
          cell.numFmt = style.n?.pattern ?? "General"
          cell.alignment = {
            horizontal:
              style.ht === 2 ? "center" : style.ht === 3 ? "right" : "left",
            vertical:
              style.vt === 1 ? "top" : style.vt === 3 ? "bottom" : "middle",
            wrapText: style.tb === 3,
          }
        }
      }
    for (const [column, value] of Object.entries(source.columnData ?? {})) {
      const columnIndex = indexOf(column, 100)
      if (columnIndex === undefined) continue
      const target = sheet.getColumn(columnIndex)
      target.width = (value.w ?? 112) / 7
      target.hidden = value.hd === 1
    }
    for (const [row, value] of Object.entries(source.rowData ?? {})) {
      const rowIndex = indexOf(row, 5000)
      if (rowIndex === undefined) continue
      const target = sheet.getRow(rowIndex)
      target.height = (value.h ?? 33) / 1.33
      target.hidden = value.hd === 1
    }
    for (const merge of source.mergeData ?? [])
      sheet.mergeCells(
        merge.startRow + 1,
        merge.startColumn + 1,
        merge.endRow + 1,
        merge.endColumn + 1
      )
  }
  book.calcProperties.fullCalcOnLoad = true
  return book
}
export function parseLegacyWorkbook(
  content?: string
): LegacyWorkbookSnapshot | undefined {
  const json = content?.match(/```univer\n([\s\S]*?)\n```/)?.[1]
  if (!json) return undefined
  const data = JSON.parse(json) as LegacyWorkbookSnapshot
  if (
    !data ||
    typeof data.id !== "string" ||
    !Array.isArray(data.sheetOrder) ||
    !data.sheetOrder.length ||
    !data.sheets ||
    typeof data.sheets !== "object" ||
    Array.isArray(data.sheets) ||
    !data.styles
  )
    throw new WorkbookError("The saved spreadsheet snapshot is invalid.")
  for (const id of data.sheetOrder)
    if (!data.sheets[id] || typeof data.sheets[id].name !== "string")
      throw new WorkbookError("The saved spreadsheet has an invalid sheet.")
  return data
}
