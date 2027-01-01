import ExcelJS from "exceljs"

const sameName = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase()

/** Whether a sheet, hidden ones too, has this name. Letter case doesn't count. */
export function sheetNameTaken(book: ExcelJS.Workbook, name: string): boolean {
  return book.worksheets.some((sheet) => sameName(sheet.name, name))
}

/** Why a sheet can't have this name, in words for the person, if it can't. */
function sheetNameProblem(
  book: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  name: string
): string | undefined {
  if (!name) return "Enter a sheet name."
  if (name.length > 31) return "Use a sheet name of up to 31 characters."
  if (/[*?:/\\[\]]/.test(name))
    return "A sheet name can't contain any of these characters: * ? : / \\ [ ]"
  if (name.startsWith("'") || name.endsWith("'"))
    return "A sheet name can't start or end with an apostrophe."
  if (sameName(name, "History"))
    return "Excel keeps the name “History” for itself. Choose another name."
  const other = book.worksheets.find(
    (candidate) => candidate !== sheet && sameName(candidate.name, name)
  )
  if (!other) return undefined
  return other.state === "visible"
    ? `Another sheet is already named “${other.name}”. Choose another name.`
    : `A hidden sheet is already named “${other.name}”. Choose another name.`
}

/** Names that would read as a cell, such as Q1 or R1C1, need quotes too. */
const needsQuotes = (name: string): boolean =>
  !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ||
  /^[A-Za-z]{1,3}\d+$/.test(name) ||
  /^(?:r\d*)?(?:c\d*)?$/i.test(name) ||
  /^(?:true|false)$/i.test(name)

/** Sheet names as a formula writes them before the "!". */
export function sheetQualifier(...names: string[]): string {
  const joined = names.join(":")
  return names.some(needsQuotes) ? `'${joined.replace(/'/g, "''")}'` : joined
}

const NAME = String.raw`[^\s!"'#()+\-*/^&=<>,;:{}[\]%@$|]+`
// Text, error values, [brackets] (a table column, or another workbook together
// with its sheet), then the sheet names themselves: 'quoted'! or plain!, either
// of them possibly a span of sheets such as Jan:Mar!
const TOKENS = new RegExp(
  String.raw`"(?:[^"]|"")*"|#[A-Za-z0-9/]+[!?]?|\[[^\]]*\](?:${NAME}!)?|'((?:[^']|'')*)'!|(?:(${NAME}):)?(${NAME})!`,
  "g"
)

/** A formula with each reference to one sheet changed to its new name. */
export function renameSheetInFormula(
  formula: string,
  from: string,
  to: string,
  isSheet: (name: string) => boolean
): string {
  const renamed = (name: string) => (sameName(name, from) ? to : name)
  return formula.replace(
    TOKENS,
    (token: string, quoted?: string, first?: string, last?: string) => {
      if (quoted !== undefined) {
        const names = quoted.replace(/''/g, "'").split(":")
        // A "[" is another workbook's sheet, which keeps its name.
        if (quoted.includes("[") || !names.some((name) => sameName(name, from)))
          return token
        return `${sheetQualifier(...names.map(renamed))}!`
      }
      if (last === undefined) return token
      if (first === undefined)
        return sameName(last, from) ? `${sheetQualifier(to)}!` : token
      if (!sameName(first, from) && !sameName(last, from)) return token
      // In A1:Sheet1!B2 the colon joins two cells, not two sheets.
      return isSheet(first) && !needsQuotes(first)
        ? `${sheetQualifier(renamed(first), renamed(last))}!`
        : `${first}:${sheetQualifier(renamed(last))}!`
    }
  )
}

/** Whether text a formula turns into a reference or a link names the sheet. */
function namesSheetInText(formula: string, name: string): boolean {
  const indirect = /\bINDIRECT\s*\(/i.test(formula)
  if (!indirect && !/\bHYPERLINK\s*\(/i.test(formula)) return false
  const wanted = name.toLowerCase()
  return (formula.match(/"(?:[^"]|"")*"/g) ?? []).some((literal) => {
    const text = literal.slice(1, -1).replace(/''/g, "'").toLowerCase()
    for (
      let at = text.indexOf(wanted);
      at >= 0;
      at = text.indexOf(wanted, at + 1)
    ) {
      const after = text.slice(at + wanted.length)
      if (
        !/[\p{L}\p{N}_]/u.test(text[at - 1] ?? "") &&
        (indirect ? !/^[\p{L}\p{N}_]/u.test(after) : /^'?!/.test(after))
      )
        return true
    }
    return false
  })
}

type FormulaValue = ExcelJS.CellFormulaValue & {
  ref?: string
  shareType?: string
}

/**
 * Rename a sheet and every reference to it: in cells, named ranges, dropdown
 * sources, conditional formatting and table totals. Throws, in words for the
 * person, when the name can't be used or a reference can't be followed.
 */
export function renameSheet(
  book: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  name: string
): void {
  const from = sheet.name
  if (name === from) return
  const problem = sheetNameProblem(book, sheet, name)
  if (problem) throw new Error(problem)
  const isSheet = (candidate: string) => sheetNameTaken(book, candidate)
  const rewrite = (formula: string) =>
    renameSheetInFormula(formula, from, name, isSheet)
  const rewriteAll = (formulae: unknown[]) =>
    formulae.map((formula) =>
      typeof formula === "string" ? rewrite(formula) : formula
    )

  // Read them all before changing any: a shared formula is read from its first
  // cell. Each changed one is then written out on its own, because ExcelJS
  // would shift a name like 'Q1 plan' as if Q1 were a cell.
  const changes: Array<{ cell: ExcelJS.Cell; formula: string }> = []
  for (const candidate of book.worksheets)
    candidate.eachRow((row) =>
      row.eachCell((cell) => {
        if (cell.type !== ExcelJS.ValueType.Formula || !cell.formula) return
        if (namesSheetInText(cell.formula, from))
          throw new Error(
            `The formula in ${candidate.name}, cell ${cell.address}, has “${from}” written inside quotes, so it would stop working. Change that formula first, then rename the sheet.`
          )
        const formula = rewrite(cell.formula)
        if (formula !== cell.formula) changes.push({ cell, formula })
      })
    )
  for (const { cell, formula } of changes) {
    const { ref, shareType, result } = cell.value as FormulaValue
    cell.value = {
      formula,
      ...(result === undefined ? {} : { result }),
      ...(shareType === "array" ? { ref, shareType } : {}),
    } as ExcelJS.CellFormulaValue
  }

  for (const candidate of book.worksheets) {
    const { dataValidations, conditionalFormattings } =
      candidate as unknown as {
        dataValidations: { model: Record<string, { formulae?: unknown[] }> }
        conditionalFormattings?: Array<{
          rules?: Array<{
            formulae?: unknown[]
            cfvo?: Array<{ value?: unknown }>
          }>
        }>
      }
    for (const rule of Object.values(dataValidations.model))
      if (rule?.formulae) rule.formulae = rewriteAll(rule.formulae)
    for (const rule of (conditionalFormattings ?? []).flatMap(
      (formatting) => formatting.rules ?? []
    )) {
      if (rule.formulae) rule.formulae = rewriteAll(rule.formulae)
      for (const point of rule.cfvo ?? [])
        if (typeof point.value === "string") point.value = rewrite(point.value)
    }
    for (const { table } of candidate.getTables() as unknown as Array<{
      table?: { columns?: Array<{ totalsRowFormula?: string }> }
    }>)
      for (const column of table?.columns ?? [])
        if (column.totalsRowFormula)
          column.totalsRowFormula = rewrite(column.totalsRowFormula)
  }
  const names = book.definedNames.model
  book.definedNames.model = names.map((entry) => ({
    ...entry,
    ranges: entry.ranges.map(rewrite),
  }))

  // ExcelJS counts the sheet itself as a clash when only letter case changes.
  if (sameName(from, name)) sheet.name = `~${sheet.id}~`
  sheet.name = name
}
