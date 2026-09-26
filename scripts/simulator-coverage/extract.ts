/**
 * Static inventory of every network request the app can make, built with the
 * TypeScript compiler API (never regex over source text).
 *
 * The walk starts from the sanctioned fetch layer (fetchDittoAPI,
 * fetchWithDittoHeaders and friends, fetchEventSource) and follows wrappers
 * automatically: any function that forwards one of its own parameters into a
 * fetch-layer URL (useDittoQuery, a `get(path)` helper, …) becomes a sink in
 * its own right, and its call sites are evaluated instead. URL expressions are
 * evaluated symbolically: template literals, string concatenation, local and
 * imported constants, getters and small URL-builder functions are resolved;
 * anything dynamic becomes a `:param` segment.
 *
 * It also reports "naked" requests: direct `fetch(`, `XMLHttpRequest`,
 * `EventSource`, `WebSocket` and `navigator.sendBeacon` usage outside the
 * sanctioned layer, which the simulator cannot intercept, plus programmatic
 * form posts (`HTMLFormElement.submit()` / `requestSubmit()`), which navigate
 * the page to the form's action and which the demo's CSP blocks outright.
 */
import { relative, sep } from "node:path"
import ts from "typescript"

export type FetchLayer =
  | "fetchDittoAPI"
  | "fetchWithDittoHeaders"
  | "fetchEventSource"
  | "fetch"

export interface SourceSite {
  file: string
  line: number
}

export interface AppEndpoint {
  method: string
  /** Normalized path pattern, e.g. `/api/v5/agents/:agentId/artifacts`. */
  path: string
  layer: FetchLayer
  /** Concrete-ish request paths (with query) the probe should try. */
  variants: string[]
  sites: SourceSite[]
}

export type NakedKind =
  | "fetch"
  | "XMLHttpRequest"
  | "EventSource"
  | "WebSocket"
  | "sendBeacon"
  | "formSubmit"

export interface NakedRequest {
  kind: NakedKind
  file: string
  line: number
  /** The request target as written (whitespace collapsed). */
  target: string
  /** Normalized API path when the target resolves to the Ditto API. */
  path?: string
}

export interface UnresolvedCall {
  file: string
  line: number
  layer: FetchLayer
  text: string
}

export interface ExtractResult {
  endpoints: AppEndpoint[]
  naked: NakedRequest[]
  unresolved: UnresolvedCall[]
  stats: {
    files: number
    sinkCalls: number
    wrappers: string[]
  }
}

export interface PrimitiveSink {
  /** Path relative to rootDir of the module that declares the function. */
  file: string
  name: string
  layer: FetchLayer
  urlArg: number
  optionsArg: number
}

export const DEFAULT_PRIMITIVE_SINKS: PrimitiveSink[] = [
  {
    file: "src/lib/fetchDittoAPI.ts",
    name: "fetchDittoAPI",
    layer: "fetchDittoAPI",
    urlArg: 0,
    optionsArg: 2,
  },
  {
    file: "src/lib/fetchDittoAPI.ts",
    name: "fetchDittoAPIOrThrow",
    layer: "fetchDittoAPI",
    urlArg: 0,
    optionsArg: 2,
  },
  {
    file: "src/lib/fetch.ts",
    name: "fetchWithDittoHeaders",
    layer: "fetchWithDittoHeaders",
    urlArg: 0,
    optionsArg: 1,
  },
  {
    file: "src/lib/fetch.ts",
    name: "fetchWithDittoHeadersForUser",
    layer: "fetchWithDittoHeaders",
    urlArg: 1,
    optionsArg: 2,
  },
  {
    file: "src/lib/fetch-event-source/fetch.ts",
    name: "fetchEventSource",
    layer: "fetchEventSource",
    urlArg: 0,
    optionsArg: 1,
  },
]

/** Files allowed to talk to the network directly. */
export const DEFAULT_SANCTIONED = (rel: string): boolean =>
  rel === "src/lib/fetch.ts" ||
  rel === "src/lib/fetchDittoAPI.ts" ||
  rel.startsWith("src/lib/fetch-event-source/") ||
  rel.startsWith("src/simulator/")

export interface ExtractOptions {
  rootDir: string
  files: string[]
  compilerOptions?: ts.CompilerOptions
  primitiveSinks?: PrimitiveSink[]
  sanctioned?: (rel: string) => boolean
  /** Files whose calls are scanned. Defaults to every non-sanctioned file. */
  scan?: (rel: string) => boolean
}

// --- symbolic values -------------------------------------------------------

interface ParamRef {
  fn: ts.SignatureDeclaration
  index: number
  props: string[]
}

interface Hole {
  hole: string
  base?: boolean
  param?: ParamRef
}

type Part = string | Hole

type Val =
  | { k: "str"; parts: Part[] }
  | { k: "fn"; node: ts.SignatureDeclaration; env: Env }
  | { k: "obj"; node: ts.ObjectLiteralExpression; env: Env }
  | { k: "param"; ref: ParamRef }
  | { k: "undef" }

type Env = Map<ts.Node, Val[]>

const MAX_VALUES = 24
const MAX_DEPTH = 14

const BASE_NAME =
  /^(getAPIBaseURL|getApiBaseUrl|getApiBaseURL|apiBaseURL|apiBaseUrl|BASE_URL|API_BASE|API_BASE_URL|API_URL)$/

const QUERYISH =
  /(query|qs|params|search|suffix|filter|querystring|paramstring)$/i

const USER_PARAM = /^(uid|userId|userID|user_id|ownerUid|currentUserId)$/

interface SinkSpec {
  fn: ts.Node
  label: string
  layer: FetchLayer
  urlIndex: number
  urlProps: string[]
  urlSuffix: Part[]
  method: Array<string | { index: number; props: string[] }>
}

const str = (...parts: Part[]): Val => ({ k: "str", parts })

const lastProp = (ref: ParamRef): string | undefined =>
  ref.props.filter((p) => p !== "()").at(-1)

const isHole = (part: Part): part is Hole => typeof part !== "string"

function cap(values: Val[]): Val[] {
  return values.length > MAX_VALUES ? values.slice(0, MAX_VALUES) : values
}

function sanitize(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_]/g, "")
  return cleaned || "param"
}

function isFunctionLike(node: ts.Node): node is ts.SignatureDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node)
  )
}

function functionBody(fn: ts.SignatureDeclaration): ts.Node | undefined {
  return (fn as ts.FunctionLikeDeclarationBase).body
}

function returnExpressions(fn: ts.SignatureDeclaration): ts.Expression[] {
  const body = functionBody(fn)
  if (!body) return []
  if (!ts.isBlock(body)) return [body as ts.Expression]
  const out: ts.Expression[] = []
  const visit = (node: ts.Node) => {
    if (node !== body && isFunctionLike(node)) return
    if (ts.isReturnStatement(node) && node.expression) out.push(node.expression)
    ts.forEachChild(node, visit)
  }
  visit(body)
  return out
}

function fnLabel(fn: ts.Node, rootDir: string): string {
  let name = "<anonymous>"
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) {
    name = fn.name.getText()
  } else if (ts.isVariableDeclaration(fn.parent) && fn.parent.name) {
    name = fn.parent.name.getText()
  } else if (ts.isPropertyAssignment(fn.parent)) {
    name = fn.parent.name.getText()
  }
  const sf = fn.getSourceFile()
  const rel = relative(rootDir, sf.fileName).split(sep).join("/")
  return `${rel}:${name}`
}

function siteOf(node: ts.Node, rootDir: string): SourceSite {
  const sf = node.getSourceFile()
  return {
    file: relative(rootDir, sf.fileName).split(sep).join("/"),
    line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
  }
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 160)
}

// --- path normalization ----------------------------------------------------

interface Normalized {
  path?: string
  variants?: string[]
  paramHead?: { ref: ParamRef; rest: Part[] }
}

function mergeParts(parts: Part[]): Part[] {
  const out: Part[] = []
  for (const part of parts) {
    const last = out[out.length - 1]
    if (typeof part === "string" && typeof last === "string") {
      out[out.length - 1] = last + part
    } else if (part !== "") {
      out.push(part)
    }
  }
  return out
}

function stripOrigin(parts: Part[]): Part[] | null {
  let rest = mergeParts(parts)
  // Leading base-URL holes (getAPIBaseURL(), BASE_URL, import.meta.env.X).
  while (rest.length > 0 && isHole(rest[0]) && rest[0].base)
    rest = rest.slice(1)
  if (rest.length === 0) return null
  const head = rest[0]
  if (typeof head === "string") {
    const origin = head.match(/^(?:https?|wss?):\/\/[^/]*/)
    if (origin) {
      rest = [head.slice(origin[0].length), ...rest.slice(1)]
    }
  } else if (!head.param) {
    // An unresolved leading hole followed by an API path is a base URL.
    const next = rest[1]
    if (typeof next === "string" && /^\/(api|v1)\//.test(next)) {
      rest = rest.slice(1)
    }
  }
  return mergeParts(rest)
}

export function userParamValue(name: string): string {
  return USER_PARAM.test(name) ? "sim-user-001" : `sim-${name}`
}

function normalize(parts: Part[]): Normalized | null {
  const rest = stripOrigin(parts)
  if (!rest || rest.length === 0) return null
  const head = rest[0]
  if (isHole(head) && head.param) {
    return { paramHead: { ref: head.param, rest: rest.slice(1) } }
  }
  if (typeof head !== "string" || !head.startsWith("/")) return null

  // Split into path + query while tracking holes.
  let pathText = ""
  let probeText = ""
  let inQuery = false
  for (let i = 0; i < rest.length; i++) {
    const part: Part = rest[i]
    if (typeof part === "string") {
      if (inQuery) {
        probeText += part
        continue
      }
      const q = part.search(/[?#]/)
      if (q >= 0) {
        pathText += part.slice(0, q)
        probeText += part.slice(0, q)
        if (part[q] === "?") probeText += part.slice(q)
        inQuery = true
      } else {
        pathText += part
        probeText += part
      }
      continue
    }
    if (inQuery) {
      probeText += "sample"
      continue
    }
    const prev = pathText[pathText.length - 1]
    const next = rest[i + 1]
    const atSegmentStart = prev === "/"
    const endsSegment =
      next === undefined || (typeof next === "string" && /^[/?#]/.test(next))
    if (!atSegmentStart && endsSegment && QUERYISH.test(part.hole)) {
      // `${base}${qs}`: a query-string suffix, not a path segment.
      inQuery = true
      continue
    }
    pathText += `\uE000${sanitize(part.hole)}\uE000`
    probeText += userParamValue(sanitize(part.hole))
  }
  const segments = pathText.split("/").map((segment) => {
    const hole = segment.match(/\uE000([^\uE000]*)\uE000/)
    return hole ? `:${hole[1]}` : segment
  })
  let path = segments.join("/")
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1)
  return { path, variants: [probeText] }
}

// --- extractor --------------------------------------------------------------

export function extractAppRequests(options: ExtractOptions): ExtractResult {
  const rootDir = options.rootDir
  const sanctioned = options.sanctioned ?? DEFAULT_SANCTIONED
  const relOf = (fileName: string) =>
    relative(rootDir, fileName).split(sep).join("/")
  const scan = options.scan ?? ((rel: string) => !sanctioned(rel))
  const program = ts.createProgram(options.files, {
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    ...options.compilerOptions,
  })
  const checker = program.getTypeChecker()
  const sourceFiles = program
    .getSourceFiles()
    .filter(
      (sf) =>
        !sf.isDeclarationFile && !relOf(sf.fileName).startsWith("node_modules")
    )
  const inProject = new Set(options.files.map((f) => relOf(f)))

  const specs = new Map<ts.Node, SinkSpec>()

  const declOf = (node: ts.Node): ts.Declaration | undefined => {
    let sym = checker.getSymbolAtLocation(node)
    if (!sym) return undefined
    if (sym.flags & ts.SymbolFlags.Alias) {
      try {
        sym = checker.getAliasedSymbol(sym)
      } catch {
        return undefined
      }
    }
    return sym.valueDeclaration ?? sym.declarations?.[0]
  }

  const fnOfDecl = (
    decl: ts.Node | undefined
  ): ts.SignatureDeclaration | undefined => {
    if (!decl) return undefined
    if (isFunctionLike(decl)) return decl
    if (
      (ts.isVariableDeclaration(decl) || ts.isPropertyAssignment(decl)) &&
      decl.initializer
    ) {
      let init: ts.Expression = decl.initializer
      while (
        ts.isParenthesizedExpression(init) ||
        ts.isAsExpression(init) ||
        ts.isSatisfiesExpression(init)
      )
        init = init.expression
      if (isFunctionLike(init)) return init
    }
    return undefined
  }

  const calleeNode = (call: ts.CallExpression | ts.NewExpression) => {
    const expr = call.expression
    return ts.isPropertyAccessExpression(expr) ? expr.name : expr
  }

  // Register primitive sinks by name in their declaring module.
  for (const primitive of options.primitiveSinks ?? DEFAULT_PRIMITIVE_SINKS) {
    const sf = sourceFiles.find(
      (file) => relOf(file.fileName) === primitive.file
    )
    if (!sf) continue
    const moduleSym = checker.getSymbolAtLocation(sf)
    const exported = moduleSym
      ? checker
          .getExportsOfModule(moduleSym)
          .find((s) => s.name === primitive.name)
      : undefined
    const fn = fnOfDecl(
      exported?.valueDeclaration ?? exported?.declarations?.[0]
    )
    if (!fn) continue
    specs.set(fn, {
      fn,
      label: `${primitive.file}:${primitive.name}`,
      layer: primitive.layer,
      urlIndex: primitive.urlArg,
      urlProps: [],
      urlSuffix: [],
      method: [{ index: primitive.optionsArg, props: ["method"] }],
    })
  }

  // ---- evaluation ----
  const bindParams = (fn: ts.SignatureDeclaration, env: Env) => {
    fn.parameters.forEach((param, index) => {
      const bindName = (name: ts.BindingName, props: string[]) => {
        if (ts.isIdentifier(name)) {
          env.set(name.parent, [{ k: "param", ref: { fn, index, props } }])
          return
        }
        for (const element of name.elements) {
          if (ts.isOmittedExpression(element)) continue
          const prop =
            element.propertyName?.getText() ??
            (ts.isIdentifier(element.name) ? element.name.text : "")
          if (ts.isIdentifier(element.name)) {
            env.set(element, [
              { k: "param", ref: { fn, index, props: [...props, prop] } },
            ])
          } else {
            bindName(element.name, [...props, prop])
          }
        }
      }
      if (!env.has(param)) bindName(param.name, [])
    })
  }

  const enclosingEnv = (node: ts.Node): Env => {
    const env: Env = new Map()
    for (let cur = node.parent; cur; cur = cur.parent) {
      if (isFunctionLike(cur)) bindParams(cur, env)
    }
    return env
  }

  const holeName = (expr: ts.Expression): string => {
    if (ts.isIdentifier(expr)) return expr.text
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text
    if (ts.isElementAccessExpression(expr)) return holeName(expr.expression)
    if (ts.isCallExpression(expr)) {
      const callee = expr.expression
      const name = holeName(callee)
      if (
        /^(encodeURIComponent|encodeURI|String|toString|trim|toLowerCase)$/.test(
          name
        ) &&
        expr.arguments[0]
      ) {
        return holeName(expr.arguments[0])
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        /^(toString|trim)$/.test(name)
      )
        return holeName(callee.expression)
      return name
    }
    if (ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr))
      return holeName(expr.expression)
    if (ts.isAsExpression(expr)) return holeName(expr.expression)
    return "param"
  }

  const toParts = (value: Val, fallbackName: string): Part[] => {
    switch (value.k) {
      case "str":
        return value.parts
      case "param":
        return [{ hole: lastProp(value.ref) ?? fallbackName, param: value.ref }]
      case "undef":
        return [""]
      default:
        return [{ hole: fallbackName }]
    }
  }

  const concat = (
    left: Val[],
    right: Val[],
    names: [string, string]
  ): Val[] => {
    const out: Val[] = []
    for (const l of left)
      for (const r of right) {
        out.push(str(...toParts(l, names[0]), ...toParts(r, names[1])))
        if (out.length >= MAX_VALUES) return out
      }
    return out
  }

  const baseHole = (name: string): Hole => ({
    hole: name,
    base: BASE_NAME.test(name),
  })

  /**
   * Decide `cond ? a : b` when the condition is a parameter whose argument is
   * known at this call site: `sessionId ? \`/${sessionId}\` : ""` must not
   * produce the collection route for a call that always passes an id.
   */
  const definite = (node: ts.Expression): boolean => {
    try {
      const type = checker.getTypeAtLocation(node)
      const parts = type.isUnion() ? type.types : [type]
      const loose =
        ts.TypeFlags.Undefined |
        ts.TypeFlags.Null |
        ts.TypeFlags.Void |
        ts.TypeFlags.Any |
        ts.TypeFlags.Unknown
      return parts.every((t) => (t.flags & loose) === 0)
    } catch {
      return false
    }
  }

  const truthiness = (cond: ts.Expression, env: Env): boolean | undefined => {
    if (ts.isParenthesizedExpression(cond))
      return truthiness(cond.expression, env)
    if (
      ts.isPrefixUnaryExpression(cond) &&
      cond.operator === ts.SyntaxKind.ExclamationToken
    ) {
      const inner = truthiness(cond.operand, env)
      return inner === undefined ? undefined : !inner
    }
    if (!ts.isIdentifier(cond)) return undefined
    const decl = declOf(cond)
    const bound = decl ? env.get(decl) : undefined
    if (!bound || bound.length === 0) return undefined
    if (bound.every((v) => v.k === "undef")) return false
    if (
      bound.every(
        (v) =>
          (v.k === "str" && v.parts.some((p) => isHole(p) || p !== "")) ||
          v.k === "obj" ||
          v.k === "fn"
      )
    )
      return true
    return undefined
  }

  const evalReturns = (
    fn: ts.SignatureDeclaration,
    args: Array<Val[] | undefined>,
    outer: Env,
    depth: number
  ): Val[] => {
    const env: Env = new Map(outer)
    fn.parameters.forEach((param, index) => {
      const arg = args[index]
      if (ts.isIdentifier(param.name)) {
        env.set(
          param,
          arg ??
            (param.initializer
              ? evaluate(param.initializer, outer, depth + 1)
              : [{ k: "undef" }])
        )
      } else {
        for (const element of param.name.elements) {
          if (ts.isOmittedExpression(element) || !ts.isIdentifier(element.name))
            continue
          const prop = element.propertyName?.getText() ?? element.name.text
          const values = (arg ?? []).flatMap((v) => property(v, prop, depth))
          env.set(
            element,
            values.length > 0 ? values : [str({ hole: element.name.text })]
          )
        }
      }
    })
    const out: Val[] = []
    for (const ret of returnExpressions(fn))
      out.push(...evaluate(ret, env, depth + 1))
    return cap(out)
  }

  const property = (value: Val, prop: string, depth: number): Val[] => {
    if (value.k === "param")
      return [
        {
          k: "param",
          ref: { ...value.ref, props: [...value.ref.props, prop] },
        },
      ]
    if (value.k === "obj") {
      for (const member of value.node.properties) {
        if (
          (ts.isPropertyAssignment(member) ||
            ts.isShorthandPropertyAssignment(member) ||
            ts.isMethodDeclaration(member)) &&
          member.name.getText() === prop
        ) {
          if (ts.isPropertyAssignment(member))
            return evaluate(member.initializer, value.env, depth + 1)
          if (ts.isShorthandPropertyAssignment(member))
            return evaluate(member.name, value.env, depth + 1)
          return [{ k: "fn", node: member, env: value.env }]
        }
        if (
          ts.isGetAccessorDeclaration(member) &&
          member.name.getText() === prop
        )
          return evalReturns(member, [], value.env, depth + 1)
      }
      // Spread of a parameter: `{ ...options, schema }`.
      for (const member of value.node.properties) {
        if (ts.isSpreadAssignment(member)) {
          const spread = evaluate(member.expression, value.env, depth + 1)
          const found = spread.flatMap((v) =>
            v.k === "param" || v.k === "obj" ? property(v, prop, depth + 1) : []
          )
          if (found.length > 0) return found
        }
      }
      return [{ k: "undef" }]
    }
    return [str({ hole: prop })]
  }

  const evaluate = (
    expr: ts.Expression | ts.Node,
    env: Env,
    depth = 0
  ): Val[] => {
    if (depth > MAX_DEPTH) return [str({ hole: "param" })]
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr))
      return [str(expr.text)]
    if (ts.isNumericLiteral(expr)) return [str(expr.text)]
    if (ts.isTemplateExpression(expr)) {
      let acc: Val[] = [str(expr.head.text)]
      for (const span of expr.templateSpans) {
        const inner = evaluate(span.expression, env, depth + 1)
        acc = concat(acc, inner, ["", holeName(span.expression)])
        acc = acc.map((v) =>
          v.k === "str" ? str(...v.parts, span.literal.text) : v
        )
      }
      return cap(acc)
    }
    if (
      ts.isParenthesizedExpression(expr) ||
      ts.isAsExpression(expr) ||
      ts.isNonNullExpression(expr) ||
      ts.isSatisfiesExpression(expr) ||
      ts.isTypeAssertionExpression(expr) ||
      ts.isAwaitExpression(expr)
    )
      return evaluate(expr.expression, env, depth + 1)
    if (ts.isConditionalExpression(expr)) {
      const known = truthiness(expr.condition, env)
      if (known === true) return evaluate(expr.whenTrue, env, depth + 1)
      if (known === false) return evaluate(expr.whenFalse, env, depth + 1)
      return cap([
        ...evaluate(expr.whenTrue, env, depth + 1),
        ...evaluate(expr.whenFalse, env, depth + 1),
      ])
    }
    if (ts.isBinaryExpression(expr)) {
      const op = expr.operatorToken.kind
      if (op === ts.SyntaxKind.PlusToken)
        return cap(
          concat(
            evaluate(expr.left, env, depth + 1),
            evaluate(expr.right, env, depth + 1),
            [holeName(expr.left), holeName(expr.right)]
          )
        )
      if (
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.BarBarToken
      )
        return cap([
          ...evaluate(expr.left, env, depth + 1),
          ...evaluate(expr.right, env, depth + 1),
        ])
      if (op === ts.SyntaxKind.AmpersandAmpersandToken)
        return evaluate(expr.right, env, depth + 1)
      return [str({ hole: "param" })]
    }
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr))
      return [{ k: "fn", node: expr, env }]
    if (ts.isObjectLiteralExpression(expr))
      return [{ k: "obj", node: expr, env }]
    if (ts.isIdentifier(expr)) {
      if (expr.text === "undefined") return [{ k: "undef" }]
      if (/^(BASE_URL|API_BASE|API_BASE_URL|API_URL)$/.test(expr.text))
        return [str({ hole: expr.text, base: true })]
      const decl = declOf(expr)
      if (!decl) return [str(baseHole(expr.text))]
      const bound = env.get(decl)
      if (bound) return bound
      if (ts.isVariableDeclaration(decl)) {
        const isConst =
          ts.isVariableDeclarationList(decl.parent) &&
          (decl.parent.flags & ts.NodeFlags.Const) !== 0
        if (decl.initializer && ts.isIdentifier(decl.name)) {
          const fn = fnOfDecl(decl)
          if (fn) return [{ k: "fn", node: fn, env }]
          const values = evaluate(decl.initializer, env, depth + 1)
          if (isConst) return values
          // `let url = base; url += "?x"`: the initializer names the route.
          return values
        }
        if (ts.isObjectBindingPattern(decl.name))
          return [str(baseHole(expr.text))]
      }
      if (ts.isBindingElement(decl)) {
        // Destructured local: `const { url } = options`.
        const pattern = decl.parent
        const holder = pattern.parent
        if (ts.isVariableDeclaration(holder) && holder.initializer) {
          const prop = decl.propertyName?.getText() ?? expr.text
          return cap(
            evaluate(holder.initializer, env, depth + 1).flatMap((v) =>
              property(v, prop, depth + 1)
            )
          )
        }
        return [str({ hole: expr.text })]
      }
      if (ts.isParameter(decl)) return [str({ hole: expr.text })]
      const fn = fnOfDecl(decl)
      if (fn) return [{ k: "fn", node: fn, env }]
      return [str(baseHole(expr.text))]
    }
    if (ts.isPropertyAccessExpression(expr)) {
      const name = expr.name.text
      // import.meta.env.VITE_*: a build-time base URL.
      if (
        ts.isPropertyAccessExpression(expr.expression) &&
        expr.expression.name.text === "env"
      )
        return [str({ hole: name, base: true })]
      if (name === "href" || name === "pathname")
        return evaluate(expr.expression, env, depth + 1)
      const objectVals = evaluate(expr.expression, env, depth + 1)
      if (objectVals.some((v) => v.k === "param" || v.k === "obj"))
        return cap(objectVals.flatMap((v) => property(v, name, depth + 1)))
      const decl = declOf(expr.name)
      if (decl) {
        if (ts.isGetAccessorDeclaration(decl))
          return evalReturns(decl, [], new Map(), depth + 1)
        if (ts.isPropertyAssignment(decl)) {
          const fn = fnOfDecl(decl)
          if (fn) return [{ k: "fn", node: fn, env: new Map() }]
          return evaluate(decl.initializer, new Map(), depth + 1)
        }
        if (ts.isMethodDeclaration(decl))
          return [{ k: "fn", node: decl, env: new Map() }]
      }
      return [str(baseHole(name))]
    }
    if (ts.isCallExpression(expr)) {
      const callee = expr.expression
      const name = holeName(callee)
      // getAPIBaseURL() and friends are the API origin by definition; never
      // evaluate their bodies (environment switches, localStorage overrides).
      if (BASE_NAME.test(name)) return [str({ hole: name, base: true })]
      if (
        /^(encodeURIComponent|encodeURI|String|join|replace|slice|toLowerCase|toUpperCase|trim)$/.test(
          name
        )
      )
        return [str({ hole: holeName(expr) })]
      if (name === "toString" && ts.isPropertyAccessExpression(callee)) {
        const inner = evaluate(callee.expression, env, depth + 1)
        return inner.every((v) => v.k === "str")
          ? inner
          : [str({ hole: holeName(callee.expression) })]
      }
      const calleeVals = evaluate(callee, env, depth + 1)
      const out: Val[] = []
      for (const cv of calleeVals) {
        if (cv.k === "fn") {
          const args = expr.arguments.map((arg) => {
            const values = evaluate(arg, env, depth + 1)
            // A non-nullable argument (by its TS type) is truthy inside the
            // callee, even when its value is an unknown enclosing parameter.
            return definite(arg)
              ? values.map(
                  (v): Val =>
                    v.k === "param"
                      ? str({
                          hole: lastProp(v.ref) ?? holeName(arg),
                          param: v.ref,
                        })
                      : v
                )
              : values
          })
          out.push(...evalReturns(cv.node, args, cv.env, depth + 1))
        } else if (cv.k === "param") {
          // Calling a URL-builder parameter: `options.url(userId)`.
          out.push({
            k: "param",
            ref: { ...cv.ref, props: [...cv.ref.props, "()"] },
          })
        } else {
          out.push(str(baseHole(name)))
        }
      }
      return cap(out.length > 0 ? out : [str(baseHole(name))])
    }
    if (ts.isNewExpression(expr)) {
      const name = holeName(expr.expression)
      if (name === "URL" && expr.arguments?.[0])
        return evaluate(expr.arguments[0], env, depth + 1)
      return [str({ hole: name })]
    }
    return [str({ hole: "param" })]
  }

  /** Resolve a URL builder (arrow `(userId) => \`…\``) into strings. */
  const materialize = (values: Val[], depth: number): Val[] => {
    const out: Val[] = []
    for (const value of values) {
      if (value.k === "fn") {
        const args = value.node.parameters.map((p) => [
          str({ hole: ts.isIdentifier(p.name) ? p.name.text : "param" }),
        ])
        out.push(
          ...materialize(
            evalReturns(value.node, args, value.env, depth + 1),
            depth + 1
          )
        )
      } else {
        out.push(value)
      }
    }
    return cap(out)
  }

  const argumentProps = (
    call: ts.CallExpression,
    index: number,
    props: string[],
    env: Env
  ): Val[] => {
    const arg = call.arguments[index]
    if (!arg) return [{ k: "undef" }]
    let values = evaluate(arg, env)
    for (const prop of props) {
      if (prop === "()") {
        values = materialize(values, 0).map((v) =>
          v.k === "param"
            ? { k: "param", ref: { ...v.ref, props: [...v.ref.props, "()"] } }
            : v
        )
        continue
      }
      values = values.flatMap((v) => property(v, prop, 0))
    }
    return materialize(values, 0)
  }

  const methodsFor = (
    spec: SinkSpec,
    call: ts.CallExpression,
    env: Env
  ): { methods: string[]; params: Array<{ ref: ParamRef }> } => {
    const methods = new Set<string>()
    const params: Array<{ ref: ParamRef }> = []
    for (const source of spec.method) {
      if (typeof source === "string") {
        methods.add(source)
        continue
      }
      for (const value of argumentProps(
        call,
        source.index,
        source.props,
        env
      )) {
        if (value.k === "undef") methods.add("GET")
        else if (value.k === "param") params.push({ ref: value.ref })
        else if (
          value.k === "str" &&
          value.parts.length === 1 &&
          typeof value.parts[0] === "string"
        )
          methods.add(value.parts[0].toUpperCase())
        else if (value.k === "str" && value.parts.every((p) => p === ""))
          methods.add("GET")
        else methods.add("?")
      }
    }
    if (methods.size === 0 && params.length === 0) methods.add("GET")
    return { methods: [...methods], params }
  }

  const isNamedFn = (fn: ts.SignatureDeclaration) =>
    ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) &&
      !!fn.name) ||
    ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
      (ts.isVariableDeclaration(fn.parent) ||
        ts.isPropertyAssignment(fn.parent)))

  const allCalls: Array<ts.CallExpression> = []
  const naked: NakedRequest[] = []
  const nakedCalls = new Map<ts.CallExpression, NakedRequest>()
  const lib = (decl: ts.Declaration | undefined) =>
    !decl || decl.getSourceFile().isDeclarationFile
  const isFormElementMethod = (decl: ts.Declaration | undefined) =>
    !!decl &&
    decl.getSourceFile().isDeclarationFile &&
    ts.isInterfaceDeclaration(decl.parent) &&
    decl.parent.name.text === "HTMLFormElement"

  for (const sf of sourceFiles) {
    const rel = relOf(sf.fileName)
    if (!inProject.has(rel)) continue
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) allCalls.push(node)
      if (!sanctioned(rel)) {
        if (ts.isCallExpression(node)) {
          const callee = node.expression
          const isGlobalFetch =
            (ts.isIdentifier(callee) &&
              callee.text === "fetch" &&
              lib(declOf(callee))) ||
            (ts.isPropertyAccessExpression(callee) &&
              callee.name.text === "fetch" &&
              ts.isIdentifier(callee.expression) &&
              /^(window|globalThis|self)$/.test(callee.expression.text))
          const isBeacon =
            ts.isPropertyAccessExpression(callee) &&
            callee.name.text === "sendBeacon" &&
            ts.isIdentifier(callee.expression) &&
            callee.expression.text === "navigator"
          if ((isGlobalFetch || isBeacon) && node.arguments[0]) {
            const entry: NakedRequest = {
              kind: isBeacon ? "sendBeacon" : "fetch",
              ...siteOf(node, rootDir),
              target: collapse(node.arguments[0].getText()),
            }
            naked.push(entry)
            if (isGlobalFetch) nakedCalls.set(node, entry)
          }
          // form.submit() / form.requestSubmit() on a DOM form element.
          if (
            ts.isPropertyAccessExpression(callee) &&
            (callee.name.text === "submit" ||
              callee.name.text === "requestSubmit") &&
            isFormElementMethod(declOf(callee.name))
          ) {
            naked.push({
              kind: "formSubmit",
              ...siteOf(node, rootDir),
              target: collapse(callee.expression.getText()),
            })
          }
        }
        if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
          const name = node.expression.text
          if (
            (name === "XMLHttpRequest" ||
              name === "EventSource" ||
              name === "WebSocket") &&
            lib(declOf(node.expression))
          ) {
            naked.push({
              kind: name,
              ...siteOf(node, rootDir),
              target: collapse(node.arguments?.[0]?.getText() ?? ""),
            })
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  const scanned = allCalls.filter((call) =>
    scan(relOf(call.getSourceFile().fileName))
  )

  interface Hit {
    call: ts.CallExpression
    spec: SinkSpec
  }
  const hitsFor = (): Hit[] => {
    const hits: Hit[] = []
    for (const call of allCalls) {
      const fn = fnOfDecl(declOf(calleeNode(call)))
      const spec = fn ? specs.get(fn) : undefined
      if (spec) hits.push({ call, spec })
    }
    return hits
  }

  // Fixpoint: discover wrappers.
  for (let pass = 0; pass < 8; pass++) {
    let added = false
    for (const { call, spec } of hitsFor()) {
      const env = enclosingEnv(call)
      const urls = argumentProps(call, spec.urlIndex, spec.urlProps, env)
      for (const url of urls) {
        const parts =
          url.k === "param"
            ? [{ hole: lastProp(url.ref) ?? "url", param: url.ref } as Hole]
            : url.k === "str"
              ? url.parts
              : []
        const normalized = normalize([...parts, ...spec.urlSuffix])
        const head = normalized?.paramHead
        if (!head || specs.has(head.ref.fn) || !isNamedFn(head.ref.fn)) continue
        const { methods, params } = methodsFor(spec, call, env)
        specs.set(head.ref.fn, {
          fn: head.ref.fn,
          label: fnLabel(head.ref.fn, rootDir),
          layer: spec.layer,
          urlIndex: head.ref.index,
          urlProps: head.ref.props,
          urlSuffix: head.rest,
          method: [
            ...methods.filter((m) => m !== "?"),
            ...params
              .filter((p) => p.ref.fn === head.ref.fn)
              .map((p) => ({ index: p.ref.index, props: p.ref.props })),
          ],
        })
        added = true
      }
    }
    if (!added) break
  }

  // Collect endpoints.
  const byKey = new Map<string, AppEndpoint>()
  const unresolved: UnresolvedCall[] = []
  let sinkCalls = 0
  const record = (
    method: string,
    path: string,
    variants: string[],
    layer: FetchLayer,
    site: SourceSite
  ) => {
    const key = `${method} ${path.replace(/\/:[^/]+/g, "/:")} ${layer}`
    const existing = byKey.get(key)
    if (existing) {
      for (const v of variants)
        if (!existing.variants.includes(v)) existing.variants.push(v)
      if (
        !existing.sites.some(
          (s) => s.file === site.file && s.line === site.line
        )
      )
        existing.sites.push(site)
      return
    }
    byKey.set(key, {
      method,
      path,
      layer,
      variants: [...variants],
      sites: [site],
    })
  }

  const scannedSet = new Set(scanned)
  for (const { call, spec } of hitsFor()) {
    if (!scannedSet.has(call)) continue
    sinkCalls++
    const env = enclosingEnv(call)
    const urls = argumentProps(call, spec.urlIndex, spec.urlProps, env)
    const { methods } = methodsFor(spec, call, env)
    const site = siteOf(call, rootDir)
    let resolvedAny = false
    let forwarded = false
    for (const url of urls) {
      const parts =
        url.k === "param"
          ? [{ hole: lastProp(url.ref) ?? "url", param: url.ref } as Hole]
          : url.k === "str"
            ? url.parts
            : []
      const normalized = normalize([...parts, ...spec.urlSuffix])
      if (normalized?.paramHead) {
        if (specs.has(normalized.paramHead.ref.fn)) forwarded = true
        continue
      }
      if (!normalized?.path) continue
      resolvedAny = true
      for (const method of methods) {
        record(
          method === "?" ? "GET" : method,
          normalized.path,
          normalized.variants ?? [],
          spec.layer,
          site
        )
      }
    }
    if (!resolvedAny && !forwarded) {
      unresolved.push({
        ...site,
        layer: spec.layer,
        text: collapse(call.getText()),
      })
    }
  }

  // Naked fetches that target the Ditto API are endpoints the simulator can
  // never back: the request bypasses every mock.
  for (const [call, entry] of nakedCalls) {
    const env = enclosingEnv(call)
    const urls = materialize(evaluate(call.arguments[0], env), 0)
    const opts = call.arguments[1]
    const methods = new Set<string>()
    if (opts) {
      for (const v of evaluate(opts, env)) {
        const m = property(v, "method", 0)
        for (const mv of m) {
          if (
            mv.k === "str" &&
            mv.parts.length === 1 &&
            typeof mv.parts[0] === "string"
          )
            methods.add(mv.parts[0].toUpperCase())
        }
      }
    }
    if (methods.size === 0) methods.add("GET")
    for (const url of urls) {
      if (url.k !== "str") continue
      const merged = mergeParts(url.parts)
      const first = merged[0]
      const pointsAtApi =
        (isHole(first) && first.base) ||
        (typeof first === "string" && /^\/(api|v1)\//.test(first))
      if (!pointsAtApi) continue
      const normalized = normalize(url.parts)
      if (!normalized?.path) continue
      entry.path = normalized.path
      for (const method of methods)
        record(
          method,
          normalized.path,
          normalized.variants ?? [],
          "fetch",
          siteOf(call, rootDir)
        )
    }
  }

  const endpoints = [...byKey.values()].sort((a, b) =>
    a.path === b.path
      ? a.method.localeCompare(b.method)
      : a.path.localeCompare(b.path)
  )
  const wrappers = [...specs.values()]
    .map((s) => s.label)
    .filter(
      (label) =>
        !(options.primitiveSinks ?? DEFAULT_PRIMITIVE_SINKS).some(
          (p) => label === `${p.file}:${p.name}`
        )
    )
    .sort()
  // Keep naked requests stable-sorted.
  naked.sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)
  )
  return {
    endpoints,
    naked,
    unresolved,
    stats: {
      files: sourceFiles.filter((sf) => inProject.has(relOf(sf.fileName)))
        .length,
      sinkCalls,
      wrappers,
    },
  }
}

/** Parse the repo tsconfig so `@/…` path aliases resolve like the app build. */
export function loadCompilerOptions(rootDir: string): ts.CompilerOptions {
  const configPath = ts.findConfigFile(
    rootDir,
    ts.sys.fileExists,
    "tsconfig.json"
  )
  if (!configPath) return {}
  const config = ts.readConfigFile(configPath, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, rootDir)
  return { ...parsed.options, types: [], noEmit: true }
}
