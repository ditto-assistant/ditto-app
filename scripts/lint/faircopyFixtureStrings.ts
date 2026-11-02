/**
 * faircopy adapter for prose inside plain `.ts` string literals.
 *
 * `@faircopy/solid` only reads JSX, so copy that lives in TypeScript fixture
 * modules (the simulator's messages, memories, agent output and toasts, all of
 * which the heyditto.ai demo shows to visitors) was never linted. This adapter
 * walks the TypeScript AST, keeps string and template-literal chunks that read
 * like prose, and maps every character of the cooked text back to its offset
 * in the source (escape sequences included) so diagnostics land on the right
 * column.
 */
import ts from "typescript"

/** Structural copy of @faircopy/core's Adapter/ExtractedText contract. */
export interface ExtractedText {
  text: string
  sourceMap: number[]
  meta?: Record<string, unknown>
}

export interface Adapter {
  readonly name: string
  readonly extensions: string[]
  extract(filePath: string, source: string): Promise<ExtractedText[]>
}

export interface FixtureStringsOptions {
  /** Minimum natural-language words for a literal to count as prose. */
  minWords?: number
}

const NATURAL_WORD = /^[("'“‘]*[A-Za-z][A-Za-z'’]*[.,!?;:)"'”’]*$/
const SKIPPED_FILE = /\.(test|spec)\.ts$|\.d\.ts$/

/** True when a literal reads like sentence copy rather than code. */
export function isProse(text: string, minWords = 2): boolean {
  if (!/[A-Za-z]/.test(text) || !/\s/.test(text.trim())) return false
  const tokens = text.split(/\s+/).filter(Boolean)
  const words = tokens.filter((token) => NATURAL_WORD.test(token))
  if (words.length < minWords) return false
  return words.length / tokens.length >= 0.5
}

const SIMPLE_ESCAPES: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  v: "\v",
  0: "\0",
}

/**
 * Cook the raw text of a literal body (between its delimiters), recording the
 * source offset of every produced UTF-16 code unit.
 */
export function cookLiteral(
  raw: string,
  base: number,
  template: boolean
): ExtractedText {
  let text = ""
  const sourceMap: number[] = []
  const push = (value: string, offset: number) => {
    for (let k = 0; k < value.length; k++) {
      text += value[k]
      sourceMap.push(offset)
    }
  }
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i]
    if (ch === "\r" && template) {
      // Template literals normalize CRLF and CR to LF.
      push("\n", base + i)
      i += raw[i + 1] === "\n" ? 2 : 1
      continue
    }
    if (ch !== "\\") {
      push(ch, base + i)
      i++
      continue
    }
    const next = raw[i + 1]
    const start = base + i
    if (next === undefined) {
      i++
      continue
    }
    if (next === "\n" || next === " " || next === " ") {
      i += 2 // line continuation
      continue
    }
    if (next === "\r") {
      i += raw[i + 2] === "\n" ? 3 : 2
      continue
    }
    if (next === "x") {
      push(String.fromCharCode(parseInt(raw.slice(i + 2, i + 4), 16)), start)
      i += 4
      continue
    }
    if (next === "u") {
      if (raw[i + 2] === "{") {
        const close = raw.indexOf("}", i + 3)
        push(String.fromCodePoint(parseInt(raw.slice(i + 3, close), 16)), start)
        i = close + 1
      } else {
        push(String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16)), start)
        i += 6
      }
      continue
    }
    push(SIMPLE_ESCAPES[next] ?? next, start)
    i += 2
  }
  return { text, sourceMap }
}

function literalBody(
  node: ts.Node,
  sf: ts.SourceFile
): { start: number; end: number; template: boolean } | null {
  const start = node.getStart(sf)
  if (ts.isStringLiteral(node))
    return { start: start + 1, end: node.end - 1, template: false }
  if (ts.isNoSubstitutionTemplateLiteral(node))
    return { start: start + 1, end: node.end - 1, template: true }
  if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node))
    return { start: start + 1, end: node.end - 2, template: true }
  if (ts.isTemplateTail(node))
    return { start: start + 1, end: node.end - 1, template: true }
  return null
}

/** Strings that are never shown to a person, whatever they contain. */
function isNonCopyPosition(node: ts.Node): boolean {
  const parent = node.parent
  if (!parent) return true
  if (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isExternalModuleReference(parent) ||
    ts.isLiteralTypeNode(parent) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    ts.isElementAccessExpression(parent)
  )
    return true
  // console.* diagnostics are for developers, not visitors.
  for (let cur: ts.Node | undefined = parent; cur; cur = cur.parent) {
    if (
      ts.isCallExpression(cur) &&
      ts.isPropertyAccessExpression(cur.expression) &&
      ts.isIdentifier(cur.expression.expression) &&
      cur.expression.expression.text === "console"
    )
      return true
    if (ts.isStatement(cur)) break
  }
  return false
}

export function extractFixtureStrings(
  filePath: string,
  source: string,
  options: FixtureStringsOptions = {}
): ExtractedText[] {
  if (SKIPPED_FILE.test(filePath)) return []
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  )
  const out: ExtractedText[] = []
  const visit = (node: ts.Node) => {
    const body = literalBody(node, sf)
    if (body && !isNonCopyPosition(node)) {
      const cooked = cookLiteral(
        source.slice(body.start, body.end),
        body.start,
        body.template
      )
      if (isProse(cooked.text, options.minWords))
        out.push({ ...cooked, meta: { kind: ts.SyntaxKind[node.kind] } })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

export function fixtureStrings(options: FixtureStringsOptions = {}): Adapter {
  return {
    name: "ditto-fixture-strings",
    extensions: [".ts"],
    extract: async (filePath, source) =>
      extractFixtureStrings(filePath, source, options),
  }
}
