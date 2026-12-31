import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  ANALYTICS_PATH_HEADS,
  ANALYTICS_PATH_WORDS,
  ANALYTICS_PROP_KEYS,
  redactAnalyticsPath,
  sanitizeAnalyticsProps,
  sanitizeFirstPartyEvent,
} from "@/lib/analytics"
import { VIEW_PATH_HEADS } from "@/lib/viewRoutes"

// ============================================================================
// DITTO-2772 guard: nothing personal or joinable goes to Plausible.
//
// Scans every `track()` call in src/ and fails on a prop key outside the
// allowlist, a key that names personal data, or a value expression that reads
// an id, an email, a user-chosen name, a path, a fact topic, or an error's
// message or stack. track() also drops such props at runtime
// (analytics.test.ts); this test makes a leak fail review instead of being
// silently dropped.
// ============================================================================

const SRC = resolve("src")

/** Keys that name personal or joinable data. Never valid, even if allowlisted. */
const FORBIDDEN_KEY =
  /^(e_?mail|name|names|topic|topics|message|stack|error|folder|project|alias|path|token|uid|id|ids|title|phone|address|url|query)$|(_id|_ids|Id|ID|Ids|_email|Email|_name|Name|_path|Path|_token|Token)$/

/**
 * Value expressions that read personal or joinable data: an id, an email, a
 * user-chosen name or path, a fact topic, an error's text.
 */
const FORBIDDEN_VALUE: ReadonlyArray<[RegExp, string]> = [
  [/e-?mail/i, "email"],
  [/\.(message|stack)\b/, "error message/stack"],
  [/\bgetErrorMessage\b/, "error message"],
  [
    /\.(id|uid|alias|topic|path|name|username|handle|title|slug|projectDir|folder|project|phone|address|url|token)\b/i,
    "object field",
  ],
  [/\b[a-z]\w*(Id|ID|Ids|Path|Dir|Name|Email|Token)\b/, "id/name identifier"],
  [
    /\b(id|uid|path|name|username|handle|alias|topic|token|title)\b/i,
    "id/name identifier",
  ],
]

/**
 * Value expressions that match FORBIDDEN_VALUE but read a product catalog
 * label, not user data. Keyed `file::expression`; each needs a reason.
 */
const ALLOWED_VALUES: Readonly<Record<string, string>> = {
  "src/components/model-preferences/ModelList.tsx::model.name":
    "model catalog name",
  "src/components/model-preferences/ModelList.tsx::family.name":
    "model catalog family",
  "src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx::assessment.name":
    "built-in assessment name",
  "src/components/QuickSearch.tsx::setting.id": "Settings tab id",
  "src/components/QuickSearch.tsx::feature.id": "capability manifest id",
  "src/components/modals/Settings/Settings.tsx::tabId": "Settings tab id",
  "src/components/modals/Settings/GoogleWorkspacePanel.tsx::app.id":
    "Google Workspace product id",
  "src/components/Login.tsx::inbox.id": "webmail provider id",
  "src/components/auth/EmailLinkPanels.tsx::inbox.id": "webmail provider id",
  "src/components/modals/Settings/MCPKeysTabContent.tsx::`setup_${activeIntegration().id}`":
    "integration catalog id",
  "src/components/apps/useOfficialMcpApps.ts::app.id":
    "branded connector registry id (backend pkg/mcp/connectors)",
  "src/components/ChatFeedErrorBoundary.tsx::name":
    "static lazy widget boundary name",
}

/**
 * Event names that are not literals. Each must be a product constant passed
 * down, never data. Keyed `file::expression`.
 */
const ALLOWED_EVENT_NAMES: Readonly<Record<string, string>> = {
  "src/screens/connect/ConnectShell.tsx::props.trackEvent":
    "per-brand constant (connect_openclaw, …)",
  "src/screens/connect/ConnectShell.tsx::props.brand.trackEvent":
    "per-brand constant (connect_openclaw, …)",
  "src/components/auth/EmailLinkPanels.tsx::props.inboxEvent":
    "fixed event name chosen by Login.tsx",
}

/** Spreads of a variable into props; each source must be a closed type. */
const ALLOWED_SPREADS: ReadonlySet<string> = new Set([
  // WorkflowEvent is a closed union of literal actions and enums.
  "src/lib/workflowEvents.ts::props",
  // CrossToolClientEvent props: SetupTool, ConnectionFailureReason and setup
  // step enums (src/api/crossTool.ts); no ids.
  "src/hooks/useCrossTool.ts::props",
  // campaignOfDestination returns only utm_campaign, utm_content and intent.
  "src/components/Login.tsx::campaign",
])

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "test") continue
      listSourceFiles(full, out)
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(full)
    }
  }
  return out
}

/** Index just past the closing quote of the string starting at `start`. */
function skipString(text: string, start: number): number {
  const quote = text[start]
  let i = start + 1
  while (i < text.length && text[i] !== quote) i += text[i] === "\\" ? 2 : 1
  return i + 1
}

/** Index just past the closing backtick of the template starting at `start`. */
function skipTemplate(text: string, start: number): number {
  let i = start + 1
  while (i < text.length && text[i] !== "`") {
    if (text[i] === "\\") i += 2
    else if (text[i] === "$" && text[i + 1] === "{") i = matchClose(text, i + 2)
    else i++
  }
  return i + 1
}

/**
 * Index just past the bracket that closes the one opened before `start`.
 * Skips strings, template literals and comments, so a `)` inside them does
 * not end the call early.
 */
function matchClose(src: string, start: number): number {
  let depth = 1
  let i = start
  while (i < src.length) {
    const c = src[i]!
    const next = src[i + 1]
    if (c === "/" && next === "/") {
      const newline = src.indexOf("\n", i)
      i = newline === -1 ? src.length : newline
      continue
    }
    if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2)
      i = end === -1 ? src.length : end + 2
      continue
    }
    if (c === '"' || c === "'") {
      i = skipString(src, i)
      continue
    }
    if (c === "`") {
      i = skipTemplate(src, i)
      continue
    }
    if (c === "(" || c === "[" || c === "{") depth++
    else if (c === ")" || c === "]" || c === "}") {
      depth--
      if (depth === 0) return i + 1
    }
    i++
  }
  return i
}

/** Split at commas that are not nested inside brackets, strings or templates. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let last = 0
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '"' || c === "'") {
      i = skipString(text, i)
      continue
    }
    if (c === "`") {
      i = skipTemplate(text, i)
      continue
    }
    if (c === "/" && text[i + 1] === "/") {
      const newline = text.indexOf("\n", i)
      i = newline === -1 ? text.length : newline
      continue
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2)
      i = end === -1 ? text.length : end + 2
      continue
    }
    if (c === "(" || c === "[" || c === "{") depth++
    else if (c === ")" || c === "]" || c === "}") depth--
    else if (c === "," && depth === 0) {
      parts.push(text.slice(last, i))
      last = i + 1
    }
    i++
  }
  parts.push(text.slice(last))
  return parts.map((part) => part.trim()).filter((part) => part !== "")
}

/**
 * Separate an expression's string literal text from its code. Literal text is
 * a fixed label (checked for `@` only); template interpolations are code.
 */
function splitLiterals(expr: string): { code: string; literals: string[] } {
  let code = ""
  const literals: string[] = []
  let i = 0
  while (i < expr.length) {
    const c = expr[i]!
    if (c === '"' || c === "'") {
      const end = skipString(expr, i)
      literals.push(expr.slice(i + 1, end - 1))
      code += '""'
      i = end
      continue
    }
    if (c === "`") {
      const end = skipTemplate(expr, i)
      let j = i + 1
      let text = ""
      while (j < end - 1) {
        if (expr[j] === "$" && expr[j + 1] === "{") {
          const close = matchClose(expr, j + 2)
          const inner = splitLiterals(expr.slice(j + 2, close - 1))
          code += ` ${inner.code} `
          literals.push(...inner.literals)
          j = close
          continue
        }
        text += expr[j]
        j++
      }
      literals.push(text)
      code += '""'
      i = end
      continue
    }
    code += c
    i++
  }
  return { code, literals }
}

/** The branches of a top-level ternary; its condition never reaches the prop. */
function valueBranches(code: string): string {
  let depth = 0
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!
    if (c === "(" || c === "[" || c === "{") depth++
    else if (c === ")" || c === "]" || c === "}") depth--
    else if (
      c === "?" &&
      depth === 0 &&
      code[i + 1] !== "." &&
      code[i + 1] !== "?" &&
      code[i - 1] !== "?"
    ) {
      return code.slice(i + 1)
    }
  }
  return code
}

interface PropEntry {
  key: string | null
  value: string
  spread: boolean
}

function objectEntries(literal: string): PropEntry[] {
  const body = literal.trim().replace(/^\{/, "").replace(/\}$/, "")
  return splitTopLevel(body).map((raw) => {
    // A comment beside an entry is not part of it.
    const entry = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .trim()
    if (entry.startsWith("...")) {
      return { key: null, value: entry.slice(3).trim(), spread: true }
    }
    const colon = entry.match(/^(["']?)([\w$]+)\1\s*:\s*([\s\S]*)$/)
    if (colon) return { key: colon[2]!, value: colon[3]!, spread: false }
    return { key: entry, value: entry, spread: false }
  })
}

/** Object literals inside a spread expression, e.g. `...(x ? { a: 1 } : {})`. */
function literalsIn(expr: string): string[] {
  const literals: string[] = []
  for (let i = 0; i < expr.length; i++) {
    if (expr[i] !== "{") continue
    const end = matchClose(expr, i + 1)
    literals.push(expr.slice(i, end))
    i = end - 1
  }
  return literals
}

/**
 * Whether a spread can produce something other than the object literals in it:
 * `...props`, or `...(cond ? { a: 1 } : props)`. Only a condition may read
 * other values, as in `...(chatsOnly ? { context: "chats" } : {})`.
 */
function spreadReachesNonLiteral(expr: string, literals: string[]): boolean {
  let rest = expr
  for (const literal of literals) rest = rest.replace(literal, "{}")
  rest = rest.trim().replace(/^\(([\s\S]*)\)$/, "$1")
  let branches = valueBranches(rest)
  if (branches === rest && rest.includes("&&")) {
    branches = rest.slice(rest.lastIndexOf("&&") + 2)
  }
  return branches.replace(/[{}():\s]/g, "") !== ""
}

interface TrackCall {
  file: string
  line: number
  text: string
}

const ANALYTICS_IMPORT =
  /import\s*\{([^}]*)\}\s*from\s*["']@\/lib\/analytics["']/g

function scanTrackCalls() {
  const calls: TrackCall[] = []
  const importViolations: string[] = []
  const files = listSourceFiles(SRC)
  let importingFiles = 0
  for (const full of files) {
    const file = relative(resolve("."), full)
    if (file === join("src", "lib", "analytics.ts")) continue
    const src = readFileSync(full, "utf8")
    if (/window\.plausible\b/.test(src)) {
      importViolations.push(`${file}: calls window.plausible directly`)
    }
    if (/import\s*\*\s*as\s+\w+\s+from\s*["']@\/lib\/analytics["']/.test(src)) {
      importViolations.push(`${file}: namespace-imports @/lib/analytics`)
    }
    if (
      /export\s*\*\s*from\s*["']@\/lib\/analytics["']/.test(src) ||
      /export\s*\{[^}]*\btrack\b[^}]*\}/.test(src)
    ) {
      importViolations.push(`${file}: re-exports track`)
    }
    let importsTrack = false
    for (const match of src.matchAll(ANALYTICS_IMPORT)) {
      const names = match[1]!
      if (/\btrack\s+as\b/.test(names)) {
        importViolations.push(`${file}: aliases track; the scan cannot see it`)
      }
      if (/\btrack\b/.test(names)) importsTrack = true
    }
    if (!importsTrack) continue
    importingFiles++
    // `track` handed on as a value (`onClick={track}`, `const t = track`)
    // would be called somewhere this scan does not look.
    const code = src.replace(ANALYTICS_IMPORT, "")
    if (/(?:[=(,[{]|=>)\s*track\s*(?:[,)\]};]|$)/m.test(code)) {
      importViolations.push(`${file}: passes track as a value`)
    }
    for (const match of src.matchAll(/(?<![\w.$])track\(/g)) {
      const open = match.index! + match[0].length
      const close = matchClose(src, open)
      calls.push({
        file,
        line: src.slice(0, match.index).split("\n").length,
        text: src.slice(open, close - 1),
      })
    }
  }
  return { calls, importViolations, importingFiles, filesScanned: files.length }
}

function checkValue(file: string, value: string): string | null {
  const expr = value.trim()
  if (ALLOWED_VALUES[`${file}::${expr}`]) return null
  const { code, literals } = splitLiterals(expr)
  if (literals.some((literal) => literal.includes("@"))) {
    return `literal value contains "@": ${expr}`
  }
  const branches = valueBranches(code).trim()
  // `!x` and `!!x` can only produce a boolean, whatever x holds.
  if (branches.startsWith("!")) return null
  for (const [pattern, label] of FORBIDDEN_VALUE) {
    if (pattern.test(branches)) return `value reads ${label}: ${expr}`
  }
  return null
}

function checkEntries(file: string, entries: PropEntry[]): string[] {
  const problems: string[] = []
  for (const entry of entries) {
    if (entry.spread) {
      const literals = literalsIn(entry.value)
      if (
        !ALLOWED_SPREADS.has(`${file}::${entry.value}`) &&
        spreadReachesNonLiteral(entry.value, literals)
      ) {
        problems.push(`spreads unchecked props: ...${entry.value}`)
      }
      for (const literal of literals) {
        problems.push(...checkEntries(file, objectEntries(literal)))
      }
      continue
    }
    const key = entry.key!
    if (!/^[\w$]+$/.test(key)) {
      problems.push(`computed or unparsable prop: ${key}`)
      continue
    }
    if (FORBIDDEN_KEY.test(key)) problems.push(`forbidden key "${key}"`)
    else if (!(ANALYTICS_PROP_KEYS as readonly string[]).includes(key)) {
      problems.push(`key "${key}" is not in ANALYTICS_PROP_KEYS`)
    }
    const valueProblem = checkValue(file, entry.value)
    if (valueProblem) problems.push(valueProblem)
  }
  return problems
}

/**
 * An event name must be a literal, or a condition choosing between literals:
 * a name built from data (`track(chatId)`) would send that data.
 */
function eventNameProblem(file: string, expr: string): string | null {
  const name = expr.trim()
  if (ALLOWED_EVENT_NAMES[`${file}::${name}`]) return null
  const { code, literals } = splitLiterals(name)
  if (literals.some((literal) => literal.includes("@"))) {
    return `event name contains "@": ${name}`
  }
  if (/\$\{/.test(name)) return `event name is built from data: ${name}`
  const branches = valueBranches(code).replace(/""|[():\s]/g, "")
  return branches === "" ? null : `event name is not a literal: ${name}`
}

function violationsFor(call: TrackCall): string[] {
  const args = splitTopLevel(call.text)
  if (args.length > 2) return ["track() takes an event name and props only"]
  const nameProblem = args[0] ? eventNameProblem(call.file, args[0]) : null
  if (nameProblem) return [nameProblem]
  const props = args[1]
  if (!props) return []
  if (!props.startsWith("{")) {
    return [`props are not an object literal: ${props}`]
  }
  return checkEntries(call.file, objectEntries(props))
}

describe("analytics privacy guard (DITTO-2772)", () => {
  const scan = scanTrackCalls()

  it("inspects every track() call in src", () => {
    // A scan that found nothing would pass vacuously; these floors are well
    // under today's counts (75+ importing files, 260+ calls).
    expect(scan.filesScanned).toBeGreaterThan(500)
    expect(scan.importingFiles).toBeGreaterThan(60)
    expect(scan.calls.length).toBeGreaterThan(200)
  })

  it("keeps track() visible to the scan", () => {
    expect(scan.importViolations).toEqual([])
  })

  it("sends no personal or joinable prop from any call site", () => {
    const violations = scan.calls.flatMap((call) =>
      violationsFor(call).map(
        (problem) => `${call.file}:${call.line} ${problem}`
      )
    )
    expect(violations).toEqual([])
  })

  it("allowlists no key that names personal data", () => {
    expect(
      ANALYTICS_PROP_KEYS.filter((key) => FORBIDDEN_KEY.test(key))
    ).toEqual([])
  })

  it("flags the leaks it exists to catch", () => {
    const sample = (text: string): string[] =>
      violationsFor({ file: "src/x.tsx", line: 1, text })
    expect(sample('"apps", { action, email: account.email }')).not.toEqual([])
    expect(
      sample('"memories", { action: "x", topic: fact.topic }')
    ).not.toEqual([])
    expect(sample('"error", { error: e.message, stack: e.stack }')).not.toEqual(
      []
    )
    expect(
      sample('"recipes", { action: "x", context: vars.runId }')
    ).not.toEqual([])
    expect(
      sample('"apps", { action: "x", teamId: install.teamId }')
    ).not.toEqual([])
    expect(sample('"a", { context: "someone@example.com" }')).not.toEqual([])
    expect(sample('"a", { context: `inline_${name}` }')).not.toEqual([])
    expect(sample('"a", { ...extra }')).not.toEqual([])
    expect(sample('"a", props')).not.toEqual([])
    // A ternary's condition may read an id; only its branches are sent.
    expect(
      sample('"conversation", { action: isBookmarked(pairId) ? "a" : "b" }')
    ).toEqual([])
    // Event names are literals, or a condition choosing between them.
    expect(sample('chatId, { action: "view" }')).not.toEqual([])
    expect(sample("`open_${threadId}`")).not.toEqual([])
    expect(
      sample(
        'mode === "meeting" ? "Meeting Mode Started" : "Live Mode Started"'
      )
    ).toEqual([])
    // A comma in a comment beside a prop is not a separator.
    expect(
      sample('"a", {\n  // why: chosen, not derived\n  action: "x",\n}')
    ).toEqual([])
    // A negation sends a boolean, not the id it tests.
    expect(sample('"apps", { action: "x", set: !!kgID }')).toEqual([])
    // A spread may only add literals; a variable branch is unchecked.
    expect(
      sample(
        '"search", { action: "view", ...(only ? { context: "chats" } : {}) }'
      )
    ).toEqual([])
    expect(
      sample('"a", { action: "x", ...(cond ? { context: "y" } : someProps) }')
    ).not.toEqual([])
    expect(sample('"a", { action: "x", context: item.folder }')).not.toEqual([])
    expect(sample('"a", { action: "x", context: row.phone }')).not.toEqual([])
    expect(sample('"a", { action: "x", context: user.username }')).not.toEqual(
      []
    )
    expect(sample('"a", { action: "x", context: ID }')).not.toEqual([])
  })
})

describe("first-party transport gets only sanitized events (DITTO-3472)", () => {
  const files = listSourceFiles(SRC).map((full) => ({
    file: relative(resolve("."), full),
    src: readFileSync(full, "utf8"),
  }))

  it("is reached only through @/lib/analytics", () => {
    // Anything that imports the transport could enqueue unsanitized events;
    // only analytics.ts may (tests are outside this scan).
    const importers = files
      .filter(({ src }) =>
        /from\s*["'](?:\.\/|@\/lib\/)analyticsFirstParty["']/.test(src)
      )
      .map(({ file }) => file)
      .sort()
    expect(importers).toEqual([join("src", "lib", "analytics.ts")])
  })

  it("enqueues only what sanitizeFirstPartyEvent returned", () => {
    const src = readFileSync(join(SRC, "lib", "analytics.ts"), "utf8")
    const enqueues = [...src.matchAll(/\.enqueue\(([^)]*)\)/g)].map((match) =>
      match[1]!.trim()
    )
    expect(enqueues).toEqual(["event"])
    expect(src).toMatch(/const event = sanitizeFirstPartyEvent\(/)
  })

  it("applies the Plausible rules to every first-party field", () => {
    const leaks = {
      action: "x",
      ...({
        email: "person@example.com",
        teamId: "T01ABCDEF",
        stack: "Error: x",
      } as object),
      context: "someone@example.com",
      provider: "3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60",
    }
    const event = sanitizeFirstPartyEvent(
      "apps",
      "https://assistant.heyditto.ai/companies/join/tok123?code=oauth&graph=app_1_u&utm_source=x#h",
      leaks,
      "https://mail.example.com/inbox/123?q=me@example.com"
    )
    expect(event).toEqual({
      name: "apps",
      url: "https://assistant.heyditto.ai/companies/join/:token?utm_source=x",
      referrer: "https://mail.example.com",
      props: sanitizeAnalyticsProps(leaks),
    })
    expect(event?.props).toEqual({ action: "x" })
    expect(
      sanitizeFirstPartyEvent("person@example.com", "https://a.b/")
    ).toBeNull()
    expect(sanitizeFirstPartyEvent("apps", "capacitor://localhost/")).toBeNull()
    expect(
      sanitizeFirstPartyEvent(
        "apps",
        "https://a.b/",
        undefined,
        "android-app://x"
      )
    ).toEqual({ name: "apps", url: "https://a.b/" })
  })

  it("caps first-party props at the endpoint's 20", () => {
    const many = Object.fromEntries(
      ANALYTICS_PROP_KEYS.slice(0, 25).map((key) => [key, "x"])
    )
    const event = sanitizeFirstPartyEvent("apps", "https://a.b/", many)
    expect(Object.keys(event?.props ?? {})).toHaveLength(20)
  })
})

/** The app's route tables; App.tsx mounts one or the other. */
const APP_ROUTE_TABLES = ["src/FullApp.tsx", "src/OnboardingApp.tsx"]

/**
 * Every `path:` in the app's route tables. Each one must be a string literal
 * or an array of them; anything else (a template, a variable) makes the
 * coverage tests below fail rather than skip that route.
 */
function fullAppRoutePaths(): {
  paths: string[]
  declared: number
  parsed: number
} {
  const paths: string[] = []
  let parsed = 0
  let declared = 0
  const literal =
    /path:\s*(\[\s*(?:(["'])[^"'`$]*\2\s*,?\s*)+\]|(["'])[^"'`$]*\3)/g
  for (const table of APP_ROUTE_TABLES) {
    const src = readFileSync(resolve(table), "utf8")
    declared += [...src.matchAll(/\bpath:/g)].length
    for (const match of src.matchAll(literal)) {
      parsed++
      for (const quoted of match[1]!.matchAll(/["']([^"']*)["']/g)) {
        paths.push(quoted[1]!)
      }
    }
  }
  return { paths, declared, parsed }
}

describe("pageview path redaction covers every route (DITTO-2772)", () => {
  const table = fullAppRoutePaths()
  const routes = table.paths.filter((p) => p !== "/" && p !== "*")

  it("reads every path in the route tables", () => {
    expect(routes.length).toBeGreaterThan(20)
    expect(routes).toContain("/companies/join/:token")
    expect(routes).toContain("/oauth/desktop-sign-in")
    // A router outside APP_ROUTE_TABLES would escape these checks.
    const routers = listSourceFiles(SRC)
      .map((full) => relative(resolve("."), full))
      .filter((file) => !/^src\/(simulator|catalog)\//.test(file))
      .filter((file) => /\bcreateRouter\(/.test(readFileSync(file, "utf8")))
    expect(routers.sort()).toEqual([...APP_ROUTE_TABLES].sort())
    // A template literal or variable path would be skipped silently.
    expect(table.parsed).toBe(table.declared)
  })

  it("redacts every route parameter", () => {
    const leaks = routes
      .filter((route) => route.includes(":"))
      .map((route) => {
        const sample = route.replace(/:\w+/g, "secretvalue")
        return { route, sent: redactAnalyticsPath(sample) }
      })
      .filter(({ sent }) => sent.includes("secretvalue"))
    expect(leaks).toEqual([])
  })

  it("keeps every static route readable", () => {
    const changed = routes
      .filter((route) => !route.includes(":"))
      .filter((route) => redactAnalyticsPath(route) !== route)
    expect(changed).toEqual([])
  })

  it("keeps every route word the app uses below a head", () => {
    const read = (path: string) => readFileSync(resolve(path), "utf8")
    const quoted = (text: string) =>
      [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)
    const home = read("src/hooks/useHomeScreen.ts")
    const settings = home.slice(
      home.indexOf("export const normalizeSettingsSurfaceTab")
    )
    const settingsBody = settings.slice(0, settings.indexOf("\n}\n"))
    const files = read("src/components/files/filesState.ts")
    const categories = files.slice(
      files.indexOf("export type FileCategory ="),
      files.indexOf("export type FileSort")
    )
    const words = new Set([
      ...routes.flatMap((route) =>
        route.split("/").filter((s) => s && !s.startsWith(":"))
      ),
      // Settings tabs and their legacy aliases (normalizeSettingsSurfaceTab).
      ...[...settingsBody.matchAll(/case "([^"]+)":/g)].map((m) => m[1]!),
      ...quoted(home.match(/export type MemoriesTab =(.*?)\n\n/s)![1]!),
      ...quoted(categories),
      ...[...read("src/lib/viewRoutes.ts").matchAll(/sub === "([^"]+)"/g)].map(
        (m) => m[1]!
      ),
    ])
    expect(words.size).toBeGreaterThan(80)
    expect(
      [...words].filter((word) => !ANALYTICS_PATH_WORDS.has(word))
    ).toEqual([])
  })

  it("redacts a word no route uses", () => {
    expect(redactAnalyticsPath("/files/quarterly-plan")).toBe("/files/:id")
    expect(redactAnalyticsPath("/settings/my-secret-project")).toBe(
      "/settings/:id"
    )
  })

  it("redacts dynamic slots even when they match static Settings labels", () => {
    expect(redactAnalyticsPath("/settings/security-keys")).toBe(
      "/settings/security-keys"
    )
    expect(redactAnalyticsPath("/build/security-keys")).toBe("/build/:id")
    expect(redactAnalyticsPath("/chat/security-keys")).toBe("/chat/:id")
    expect(redactAnalyticsPath("/settings/apps/approvals")).toBe(
      "/settings/apps/:app"
    )
  })

  it("knows every routed and shell path head", () => {
    const heads = new Set([
      ...routes.map((route) => route.split("/")[1]!),
      ...[...VIEW_PATH_HEADS].filter((head) => head !== ""),
    ])
    const missing = [...heads].filter((head) => !ANALYTICS_PATH_HEADS.has(head))
    expect(missing).toEqual([])
  })
})
