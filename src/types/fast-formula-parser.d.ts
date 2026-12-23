declare module "fast-formula-parser" {
  interface Reference {
    sheet?: string
    row: number
    col: number
  }
  interface RangeReference {
    sheet?: string
    from: Reference
    to: Reference
  }
  export default class FormulaParser {
    static FormulaError: {
      new (error: string): Error & { readonly error: string }
    }
    constructor(options: {
      onCell: (reference: Reference) => unknown
      onRange: (reference: RangeReference) => unknown[][]
      onVariable?: (name: string) => Reference | RangeReference | null
      functions?: Record<string, (...args: unknown[]) => unknown>
    })
    parse(formula: string, position: Reference): unknown
  }
}

declare module "fast-formula-parser/ssf/ssf.js" {
  const SSF: {
    parse_date_code(
      value: number,
      options: { date1904: boolean }
    ): { y: number; m: number; d: number } | null
    format(
      format: string,
      value: number,
      options: { date1904: boolean }
    ): string
  }
  export default SSF
}
