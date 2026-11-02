#!/usr/bin/env bun
/**
 * unv2 — drop the "V2" naming from ditto-app (DITTO-1756 phase 2).
 *
 * V2 has been the only shell since DITTO-22, so the prefix no longer
 * distinguishes anything. This codemod is meant to be rerun on a fresh main
 * right before merge, so the diff it produces is never hand-edited:
 *
 *   bun scripts/codemods/unv2.ts --dry-run   # print the plan and checks
 *   bun scripts/codemods/unv2.ts             # git mv, rewrite, lint --fix, format
 *
 * Add `--map <file>` to keep the class rename map, then prove no selector was
 * orphaned with scripts/codemods/unv2-class-diff.ts against a build of main.
 *
 * What it does
 *   1. Moves src/components/v2/* into src/components/{shell,files,workbook,
 *      notifications}/ (see GROUPS) and drops the V2/v2 prefix from every
 *      V2-named file in the app, rewriting every path literal that resolved
 *      to a moved file (imports, vi.mock, readFileSync, catalog source refs,
 *      bare `src/...` paths in comments, docs and shell globs).
 *   2. Drops `v2-` from CSS classes and @keyframes defined in the app's CSS,
 *      and from `--v2-*` custom properties, wherever the token appears
 *      (.css, class/classList strings, selectors in tests and harnesses).
 *   3. Drops the V2/v2 prefix from compound identifiers (V2Shell, useV2Foo,
 *      v2Notifications, V2_FOO_BAR, upsertV2Notification).
 *
 * What it leaves alone, on purpose
 *   - `/api/v2/...` routes, and identifiers that appear in src/api (wire
 *     fields such as `v2Cosine`), plus trailing-version names (`ContentV2`).
 *   - Persisted keys: `ditto:v2:*`, `ditto.v2.*`, and every `v2-*` token that
 *     is not a CSS class (ids, test ids, preference keys, harness scenario
 *     names such as `v2-connector-hover-geometry` that CI selects by name).
 *   - The bare word v2/V2 (feature flag "v2", `data-app-shell="v2"`, prose,
 *     `compareVersions(v1, v2)`).
 *
 * Every rename is checked for collisions before anything is written: a new
 * file path that already exists, an identifier whose new name already occurs
 * in a file that uses the old one, a class or custom property whose new name
 * is already defined or is a Tailwind utility. A collision without an entry in
 * the OVERRIDES tables below aborts the run.
 */
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, posix, resolve } from "node:path"

const ROOT = resolve(import.meta.dir, "../..")
const args = new Set(process.argv.slice(2))
const DRY_RUN = args.has("--dry-run")
const VERBOSE = args.has("--verbose")
const flagValue = (name: string) => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : undefined
}
const REPORT = flagValue("--report")
/** Writes the class rename map for scripts/codemods/unv2-class-diff.ts. */
const MAP = flagValue("--map")

const SHELL_DIR = "src/components/v2/"

/** First match wins; anything unmatched lands in src/components/shell/. */
const GROUPS: Array<[RegExp, string]> = [
  [/^(v2)?(Workbook|workbook|legacyWorkbook)/i, "src/components/workbook/"],
  [
    /^(V2|v2)?(Notification|notification|AttentionCard|attentionCard|CardReceipt)/,
    "src/components/notifications/",
  ],
  [
    /^v2Notifications|^notificationActionLabel/,
    "src/components/notifications/",
  ],
  [
    /^(V2|v2)(File|Files|Folder|Library|MemoryGraphFiles|DirectorySearch|DocumentWorkspace|RecentFile|CardSurface|ArtifactMatches)/,
    "src/components/files/",
  ],
  [
    /^v2(FileIcons|FilePreviewChrome|FilesState|LibraryModel)/,
    "src/components/files/",
  ],
  [/^testdata\//, "src/components/files/"],
]
const DEFAULT_GROUP = "src/components/shell/"

/** Explicit new names where stripping the prefix would collide. */
const FILE_OVERRIDES: Record<string, string> = {
  "src/components/v2/v2.css": "src/components/shell/app.css",
  // codeGate.ts already exists, and macOS paths are case-insensitive.
  "src/components/code/V2CodeGate.tsx": "src/components/code/CodeGateCard.tsx",
}
const IDENT_OVERRIDES: Record<string, string> = {
  // `Icon` is lucide's type and a local name in the asset catalog.
  V2Icon: "BrandIcon",
  // `notifications` is a feature-flag key and a common local name.
  v2Notifications: "notificationList",
  // Callers keep a local `displayName` / `initials` beside these helpers.
  v2DisplayName: "identityDisplayName",
  v2Initials: "identityInitials",
  // Wraps the API's own `dismissNotification`.
  dismissV2Notification: "dismissInboxNotification",
  // v2CardSurfaceState.test.ts only has `selectedCardID` as the persisted
  // state key; the module's own signal is renamed by LOCAL_OVERRIDES.
  v2SelectedCardID: "selectedCardID",
}
/** Per-file renames of a name the global rename would otherwise shadow. */
const LOCAL_OVERRIDES: Record<string, Record<string, string>> = {
  "src/components/modals/Settings/DittoCodeTabContent.tsx": {
    SettingsGroup: "DittoCodeSettingsGroup",
  },
  "src/catalog/ElementFixtures.tsx": {
    DirectorySearch: "DirectorySearchFixture",
  },
  "src/components/v2/v2CardSurfaceState.ts": {
    cardSurfaceView: "cardSurfaceViewSignal",
    cardAttentionCount: "cardAttentionCountSignal",
    selectedCardID: "selectedCardIDSignal",
    cardReturnTarget: "cardReturnTargetSignal",
  },
  "src/components/SendMessage.tsx": {
    openV2ModelSwitch: "openComposerModelSwitch",
  },
  "src/components/SubjectSurface.tsx": {
    v2SubjectKeys: "surfaceSubjectKeys",
    v2SubjectsByKey: "surfaceSubjectsByKey",
  },
  "src/components/v2/V2AppsStyle.test.ts": { v2Shell: "shellSource" },
  // Only an object key of the mocked module shares the name.
  "src/components/v2/V2StudioSidebar.test.tsx": {
    showAllV2Chats: "showAllChats",
  },
}
const CLASS_OVERRIDES: Record<string, string> = {
  // `.icon` and `.glyph` are already styled elsewhere.
  "v2-icon": "brand-icon",
  "v2-glyph": "brand-glyph",
  // `.skeleton-pulse` is a ChatFeed class, and tailwind.config.ts declares a
  // skeleton-pulse animation with different keyframes.
  "v2-skeleton-pulse": "shell-skeleton-pulse",
}

/** Compound identifiers that are API/wire names, not the shell. */
const IDENT_KEEP = new Set<string>([])

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|css|html|json)$/
const PATH_ONLY_EXT = /\.(md|sh|ya?ml)$/
/** Native harnesses that query the web view by class. */
const CLASS_ONLY_EXT = /\.(swift|java|kt)$/
const EXCLUDE = [
  /^\.agents\//,
  /^\.claude\//,
  // Captured design inventories: historical data, not code.
  /^docs\/.*\.(js|json|html)$/,
  /^simulator\/snapshots\/.*\.html$/,
  /^public\//,
  /^ios\//,
  /^android\/(?!app\/src\/androidTest\/)/,
  /^bun\.lock$/,
  /^scripts\/codemods\/unv2\.ts$/,
  /\.(png|jpe?g|gif|webp|mp4|ttf|woff2?|ico|pdf)$/,
]

const git = (...a: string[]) =>
  execFileSync("git", a, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 })

const tracked = git("ls-files").split("\n").filter(Boolean)
const trackedSet = new Set(tracked)
const trackedLower = new Map(tracked.map((f) => [f.toLowerCase(), f]))
const inScope = tracked.filter(
  (f) => !EXCLUDE.some((re) => re.test(f)) && existsSync(join(ROOT, f))
)
const codeFiles = inScope.filter((f) => CODE_EXT.test(f))
const pathOnlyFiles = inScope.filter((f) => PATH_ONLY_EXT.test(f))
const classOnlyFiles = inScope.filter((f) => CLASS_ONLY_EXT.test(f))
const read = (f: string) => readFileSync(join(ROOT, f), "utf8")
const original = new Map<string, string>()
for (const f of [...codeFiles, ...pathOnlyFiles, ...classOnlyFiles]) {
  original.set(f, read(f))
}

const problems: string[] = []
const report: string[] = []

// ---------------------------------------------------------------------------
// Identifier stripping. A V2 prefix is only the shell's when it is fused to a
// following capitalised word: V2Shell, useV2Files, v2Notifications, V2_FOO.
// ---------------------------------------------------------------------------
const IDENT_RE =
  /(?<![A-Za-z0-9_$])(?:[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)*?|[A-Z][A-Z0-9]*_)?(?:V2_(?=[A-Z])|V2(?=[A-Z][a-z0-9])|V2(?=[A-Z]{2})|v2(?=[A-Z]))[A-Za-z0-9_$]*/g

function stripIdent(tok: string): string | null {
  if (IDENT_OVERRIDES[tok]) return IDENT_OVERRIDES[tok]
  let m = /^([A-Z][A-Z0-9]*_)?V2_([A-Z][A-Z0-9_]*)$/.exec(tok)
  if (m) return (m[1] ?? "") + m[2]
  m = /^v2([A-Z][A-Za-z0-9_$]*)$/.exec(tok)
  if (m) {
    const rest = m[1]
    // v2FOO → FOO keeps an acronym intact; v2Foo → foo.
    return /^[A-Z]{2}/.test(rest) ? rest : rest[0].toLowerCase() + rest.slice(1)
  }
  m = /^([A-Za-z0-9_$]*)V2([A-Z][A-Za-z0-9_$]*)$/.exec(tok)
  if (m) return m[1] + m[2]
  return null
}

/** Strips the prefix from a file basename (without directories). */
function stripBasename(base: string): string {
  if (base === "v2.css") return "app.css"
  if (/^v2-/.test(base)) return base.slice(3)
  const dot = base.indexOf(".")
  const stem = dot < 0 ? base : base.slice(0, dot)
  const rest = dot < 0 ? "" : base.slice(dot)
  const stripped = stripIdent(stem)
  return (stripped ?? stem) + rest
}

// ---------------------------------------------------------------------------
// 1. File moves.
// ---------------------------------------------------------------------------
function shellTarget(rel: string): string {
  const group = GROUPS.find(([re]) => re.test(rel))?.[1] ?? DEFAULT_GROUP
  const parts = rel.split("/")
  parts[parts.length - 1] = stripBasename(parts[parts.length - 1])
  return group + parts.join("/")
}

const moves = new Map<string, string>()
const virtualMoves = new Map<string, string>()
for (const f of tracked) {
  let to: string | undefined
  if (f.startsWith(SHELL_DIR)) {
    to = shellTarget(f.slice(SHELL_DIR.length))
  } else if (f.startsWith("src/")) {
    const base = posix.basename(f)
    const stripped = stripBasename(base)
    if (stripped !== base) to = posix.join(posix.dirname(f), stripped)
  }
  if (FILE_OVERRIDES[f]) to = FILE_OVERRIDES[f]
  if (to && to !== f) moves.set(f, to)
}
{
  const targets = new Map<string, string>()
  for (const [from, to] of moves) {
    if (targets.has(to.toLowerCase()))
      problems.push(
        `file collision: ${from} and ${targets.get(to.toLowerCase())} → ${to}`
      )
    targets.set(to.toLowerCase(), from)
    if (
      trackedLower.has(to.toLowerCase()) &&
      !moves.has(trackedLower.get(to.toLowerCase())!)
    )
      problems.push(`file collision: ${from} → ${to} exists`)
  }
}
const newPathOf = (f: string) => moves.get(f) ?? f

// Resolve a path-like literal to a tracked file, trying import-style suffixes.
const SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".css",
  "/index.ts",
  "/index.tsx",
]
function resolveTracked(p: string): { file: string; suffix: string } | null {
  const norm = posix.normalize(p)
  for (const s of SUFFIXES)
    if (trackedSet.has(norm + s)) return { file: norm + s, suffix: s }
  return null
}

type PathStyle = "relative" | "alias" | "root" | "vite"
function classify(spec: string): PathStyle | null {
  if (spec.startsWith("./") || spec.startsWith("../")) return "relative"
  if (spec.startsWith("@/")) return "alias"
  if (spec.startsWith("/src/")) return "vite"
  if (/^(src|scripts|simulator)\//.test(spec)) return "root"
  return null
}

/** Returns the rewritten spec, or null when it should stay as is. */
function rewriteSpec(spec: string, fromFile: string): string | null {
  const hashAt = spec.search(/[#?]/)
  const body = hashAt < 0 ? spec : spec.slice(0, hashAt)
  const tail = hashAt < 0 ? "" : spec.slice(hashAt)
  const style = classify(body)
  if (!style) return null
  let abs: string
  if (style === "relative") abs = posix.join(posix.dirname(fromFile), body)
  else if (style === "alias") abs = "src/" + body.slice(2)
  else if (style === "vite") abs = body.slice(1)
  else abs = body
  let hit = resolveTracked(abs)
  if (!hit && abs.startsWith(SHELL_DIR)) {
    // A path that no longer (or never) existed, e.g. a fixture in a scope test
    // or a forbidden-import list: point it where such a file would now live.
    hit = { file: abs, suffix: "" }
    virtualMoves.set(abs, shellTarget(abs.slice(SHELL_DIR.length)))
  }
  if (!hit) return null
  const target = virtualMoves.get(hit.file) ?? newPathOf(hit.file)
  const fromNew = newPathOf(fromFile)
  if (target === hit.file && fromNew === fromFile) return null
  const targetSpecPath = hit.suffix
    ? target.slice(0, target.length - hit.suffix.length)
    : target
  let out: string
  if (style === "relative") {
    out = posix.relative(posix.dirname(fromNew), targetSpecPath)
    if (!out.startsWith(".")) out = "./" + out
  } else if (style === "alias") out = "@/" + targetSpecPath.slice(4)
  else if (style === "vite") out = "/" + targetSpecPath
  else out = targetSpecPath
  // A trailing-slash-free import of an index file keeps its directory form.
  if (hit.suffix.startsWith("/index") && targetSpecPath.endsWith("/index"))
    out = out.slice(0, -6)
  return out === body ? null : out + tail
}

const QUOTED =
  /(["'`])((?:\.\.?\/|@\/|\/src\/|(?:src|scripts|simulator)\/)[^"'`\s${}]*)\1/g
const BARE =
  /(?<![A-Za-z0-9_.@-])(?<!(?<!:\/\/[A-Za-z0-9.:-]+)\/)((?:src|scripts|simulator)\/[A-Za-z0-9_./-]*[A-Za-z0-9_])/g

let pathRewrites = 0
function rewritePaths(text: string, file: string, quotedToo: boolean): string {
  if (quotedToo) {
    text = text.replace(QUOTED, (all, q: string, spec: string) => {
      const out = rewriteSpec(spec, file)
      if (out === null) return all
      pathRewrites++
      return q + out + q
    })
  }
  return text.replace(BARE, (all, spec: string) => {
    const out = rewriteSpec(spec, file)
    if (out === null) return all
    pathRewrites++
    return out
  })
}

/** case-pattern globs in shell scripts, e.g. src/components/v2/V2Chat*. */
function rewriteShellGlobs(text: string): string {
  return text.replace(/src\/components\/v2\/[A-Za-z0-9_.*-]+/g, (glob) => {
    const re = new RegExp(
      "^" +
        glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*") +
        "$"
    )
    const hits = tracked.filter((f) => re.test(f))
    if (hits.length === 0) {
      problems.push(`shell glob ${glob} matches no file`)
      return glob
    }
    const newBase = stripBasename(
      posix.basename(glob).replace(/\*/g, "STAR")
    ).replace(/STAR/g, "*")
    const dirs = [
      ...new Set(hits.map((f) => posix.dirname(newPathOf(f)))),
    ].sort()
    pathRewrites++
    return dirs.map((d) => `${d}/${newBase}`).join("|")
  })
}

// ---------------------------------------------------------------------------
// 2. CSS classes, keyframes and custom properties.
// ---------------------------------------------------------------------------
const cssFiles = codeFiles.filter((f) => f.endsWith(".css"))
const classes = new Set<string>()
const otherClasses = new Set<string>()
const props = new Set<string>()
const otherProps = new Set<string>()
for (const f of cssFiles) {
  const s = original.get(f)!.replace(/\/\*[\s\S]*?\*\//g, "")
  // A class can follow another (`.a.b`), so only a digit or `-` before the
  // dot rules it out (`1.5rem`); a word character does not.
  for (const m of s.matchAll(/(?<![\d-])\.(-?[A-Za-z_][\w-]*)/g)) {
    ;(m[1].startsWith("v2-") ? classes : otherClasses).add(m[1])
  }
  for (const m of s.matchAll(/@keyframes\s+([\w-]+)/g)) {
    ;(m[1].startsWith("v2-") ? classes : otherClasses).add(m[1])
  }
  for (const m of s.matchAll(/(--[\w-]+)\s*:/g)) {
    ;(m[1].startsWith("--v2-") ? props : otherProps).add(m[1])
  }
}
// Custom properties are also set from TS (style={{"--v2-x": ...}}).
for (const f of codeFiles) {
  for (const m of original.get(f)!.matchAll(/["'](--[\w-]+)["']\s*[:,]/g)) {
    if (m[1].startsWith("--v2-")) props.add(m[1])
    else otherProps.add(m[1])
  }
}

/** Dynamic prefixes such as `v2-library-tab-${id}` that build defined classes. */
const dynamicPrefixes = new Set<string>()
for (const f of codeFiles) {
  for (const m of original
    .get(f)!
    .matchAll(/(?<![\w-])(v2-[a-z0-9_-]*[-_])(?=\$\{|["'`]\s*\+)/g)) {
    if ([...classes].some((c) => c.startsWith(m[1]))) dynamicPrefixes.add(m[1])
  }
}
/** Class-family prefixes matched by substring, e.g. `.includes("v2-top-drawer")`. */
const familyPrefixes = new Set<string>()
for (const f of codeFiles) {
  for (const m of original
    .get(f)!
    .matchAll(
      /\.(?:includes|startsWith)\(\s*["'`](v2-[a-z0-9_-]*[a-z0-9])["'`]\s*\)/g
    )) {
    if (
      [...classes].some(
        (c) => c.startsWith(m[1] + "-") || c.startsWith(m[1] + "_")
      )
    ) {
      familyPrefixes.add(m[1])
    }
  }
}

/** Tokens CI or persisted data refer to by name; never renamed. */
const protectedTokens = new Set<string>()
for (const f of codeFiles.concat(pathOnlyFiles)) {
  if (!/^scripts\/(tests|ci)\//.test(f)) continue
  for (const m of original
    .get(f)!
    .matchAll(/(?:name|scenario|id):\s*["'`](v2-[\w-]+)/g)) {
    protectedTokens.add(m[1])
  }
  if (f.endsWith(".sh")) {
    for (const m of original.get(f)!.matchAll(/(?<![\w-])(v2-[a-z0-9-]+)/g))
      protectedTokens.add(m[1])
  }
}

function renameClassToken(tok: string): string | null {
  if (CLASS_OVERRIDES[tok]) return CLASS_OVERRIDES[tok]
  if (
    classes.has(tok) ||
    familyPrefixes.has(tok) ||
    [...dynamicPrefixes].some((p) => tok.startsWith(p))
  ) {
    return tok.slice(3)
  }
  return null
}

const classMap = new Map<string, string>()
for (const c of classes) classMap.set(c, renameClassToken(c)!)
for (const [from, to] of classMap) {
  if (protectedTokens.has(from))
    problems.push(`class ${from} is also a protected CI/scenario name`)
  if (from.startsWith("--")) {
    problems.push(`unexpected custom property in class map: ${from}`)
  } else if (otherClasses.has(to) && !CLASS_OVERRIDES[from]) {
    problems.push(`class collision: ${from} → ${to} already defined`)
  }
}
{
  const seen = new Map<string, string>()
  for (const [from, to] of classMap) {
    if (seen.has(to))
      problems.push(`class collision: ${from} and ${seen.get(to)} → ${to}`)
    seen.set(to, from)
  }
}

async function tailwindCollisions(names: string[]): Promise<string[]> {
  const { compile } = await import("@tailwindcss/node")
  const css = `@import "tailwindcss";\n@config "./tailwind.config.ts";\n@plugin "@tailwindcss/typography";\n`
  const compiler = await compile(css, { base: ROOT, onDependency: () => {} })
  const out = compiler.build(names)
  return names.filter((n) =>
    new RegExp(`\\.${n.replace(/[-]/g, "\\-")}(?![\\w-])`).test(out)
  )
}

let classRewrites = 0
function rewriteClasses(text: string): string {
  // Regex alternations in style tests: /\.v2-(?:tab-bar|dock-cluster)/.
  text = text.replace(
    /(?<![\w-])v2-(?=\(\?:([a-z0-9_|-]+)\))/g,
    (tok, alts: string) => {
      if (!alts.split("|").every((a) => classes.has("v2-" + a))) return tok
      classRewrites++
      return ""
    }
  )
  return text.replace(
    /(?<![\w-])v2-[a-z0-9_-]*(?:[a-z0-9_]|-(?=\$\{|["'`]\s*\+))/g,
    (tok) => {
      const to = classMap.get(tok) ?? renameClassToken(tok)
      if (!to) return tok
      classRewrites++
      return to
    }
  )
}

// ---------------------------------------------------------------------------
// 3. Identifiers.
// ---------------------------------------------------------------------------
/**
 * Code with comments and plain string literals blanked out, so collision
 * checks see names, not prose. Template literals are kept: their ${} holes are
 * code, and their text rarely holds a bare identifier.
 */
function codeOnly(text: string): string {
  let out = ""
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const n = text[i + 1]
    if (c === "/" && n === "/") {
      while (i < text.length && text[i] !== "\n") i++
      out += "\n"
    } else if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2)
      i = end < 0 ? text.length : end + 1
      out += " "
    } else if (c === '"' || c === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== c && text[j] !== "\n")
        j += text[j] === "\\" ? 2 : 1
      i = j
      out += '""'
    } else out += c
  }
  return out
}
const isScript = (f: string) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f)

const apiTokens = new Set<string>()
for (const f of codeFiles) {
  if (!f.startsWith("src/api/") || !isScript(f)) continue
  for (const m of codeOnly(original.get(f)!).matchAll(IDENT_RE))
    apiTokens.add(m[0])
}
// `el.dataset.v2FolderSlot` mirrors a `data-v2-folder-slot` attribute, and
// data attributes are not renamed.
for (const f of codeFiles) {
  for (const m of original.get(f)!.matchAll(/dataset\??\.([A-Za-z_$][\w$]*)/g))
    IDENT_KEEP.add(m[1])
}
const identMap = new Map<string, string>()
const identFiles = new Map<string, Set<string>>()
for (const f of codeFiles) {
  const code = isScript(f) ? codeOnly(original.get(f)!) : null
  for (const m of original.get(f)!.matchAll(IDENT_RE)) {
    const tok = m[0]
    if (IDENT_KEEP.has(tok) || apiTokens.has(tok)) continue
    // Base64 and hashes in fixtures are not names.
    if (/\d.*\d.*\d/.test(tok.replace(/V2|v2/, ""))) continue
    const to = stripIdent(tok)
    if (!to || to === tok || !/^[A-Za-z_$]/.test(to)) continue
    identMap.set(tok, to)
    if (!identFiles.has(tok)) identFiles.set(tok, new Set())
    // Collisions only matter where the name is code, not a path or prose.
    if (
      code &&
      new RegExp(`(?<![\\w$])${tok.replace(/\$/g, "\\$")}(?![\\w$])`).test(code)
    ) {
      identFiles.get(tok)!.add(f)
    }
  }
}
{
  const wordsByFile = new Map<string, Set<string>>()
  const words = (f: string) => {
    if (!wordsByFile.has(f)) {
      const text = isScript(f) ? codeOnly(applyLocal(original.get(f)!, f)) : ""
      wordsByFile.set(f, new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? []))
    }
    return wordsByFile.get(f)!
  }
  for (const [from, to] of identMap) {
    if (IDENT_OVERRIDES[from]) continue
    for (const f of identFiles.get(from)!) {
      if (LOCAL_OVERRIDES[f]?.[from]) continue
      if (words(f).has(to)) {
        problems.push(
          `identifier collision: ${from} → ${to} already used in ${f}`
        )
        break
      }
    }
  }
  const seen = new Map<string, string>()
  for (const [from, to] of identMap) {
    const prev = seen.get(to)
    if (
      prev &&
      [...identFiles.get(from)!].some((f) => identFiles.get(prev)!.has(f))
    ) {
      problems.push(
        `identifier collision: ${from} and ${prev} → ${to} in one file`
      )
    }
    seen.set(to, from)
  }
}

function applyLocal(text: string, file: string): string {
  for (const [from, to] of Object.entries(LOCAL_OVERRIDES[file] ?? {})) {
    // Rename bindings only. A member access (`value.x`) or an object or
    // type-literal key (`x: ...`, `x?: T`) is data, often persisted.
    text = text.replace(
      new RegExp(`(?<![\\w$.])(?<!(?<!<)\\/)${from}(?![\\w$])`, "g"),
      (tok, at: number) => {
        const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at)
        const isKey =
          /(^|[{,;])\s*$/.test(before) &&
          /^\s*\??:/.test(text.slice(at + tok.length))
        return isKey ? tok : to
      }
    )
  }
  return text
}

let identRewrites = 0
function rewriteIdents(text: string, file: string): string {
  return applyLocal(text, file).replace(IDENT_RE, (tok) => {
    const to = identMap.get(tok)
    if (!to) return tok
    identRewrites++
    return to
  })
}

// ---------------------------------------------------------------------------
// Plan, checks, apply.
// ---------------------------------------------------------------------------
const twHits = await tailwindCollisions(
  [...classMap.entries()]
    .filter(([f]) => !f.startsWith("--") && !CLASS_OVERRIDES[f])
    .map(([, t]) => t)
)
for (const t of twHits)
  problems.push(`class collision: ${t} is a Tailwind utility`)

const outputs = new Map<string, string>()
for (const [f, text] of original) {
  let next = text
  if (f.endsWith(".sh")) next = rewriteShellGlobs(next)
  next = rewritePaths(next, f, CODE_EXT.test(f))
  if (CODE_EXT.test(f)) next = rewriteIdents(rewriteClasses(next), f)
  else if (CLASS_ONLY_EXT.test(f)) next = rewriteClasses(next)
  if (next !== text || moves.has(f)) outputs.set(f, next)
}

const leftover = [...outputs]
  .filter(([, t]) => /components\/v2\//.test(t))
  .map(([f]) => newPathOf(f))
report.push(
  `files moved/renamed: ${moves.size}`,
  `files rewritten: ${[...outputs].filter(([f, t]) => t !== original.get(f)).length}`,
  `path rewrites: ${pathRewrites}`,
  `class/keyframe tokens renamed: ${classes.size} (+${dynamicPrefixes.size} dynamic prefixes, ${familyPrefixes.size} substring family prefixes), token rewrites: ${classRewrites}`,
  `--v2-* custom properties left as is: ${props.size} (bare names collide with shadcn/brand tokens)`,
  `identifiers renamed: ${identMap.size}, rewrites: ${identRewrites}`,
  `identifiers kept as dataset keys: ${
    [...IDENT_KEEP]
      .filter((t) => /V2|v2/.test(t))
      .sort()
      .join(", ") || "none"
  }`,
  `identifiers kept because they appear in src/api: ${[...apiTokens].sort().join(", ") || "none"}`,
  `protected CI/scenario names (kept): ${protectedTokens.size}`,
  `files still mentioning components/v2/ (stale or forbidden-import lists): ${leftover.join(", ") || "none"}`
)
if (VERBOSE) {
  report.push("", "## moves", ...[...moves].map(([a, b]) => `${a} → ${b}`))
  report.push(
    "",
    "## identifiers",
    ...[...identMap].sort().map(([a, b]) => `${a} → ${b}`)
  )
  report.push(
    "",
    "## classes",
    ...[...classMap].sort().map(([a, b]) => `${a} → ${b}`)
  )
}
console.log(report.join("\n"))
if (REPORT) writeFileSync(REPORT, report.join("\n") + "\n")
if (MAP)
  writeFileSync(
    MAP,
    JSON.stringify(Object.fromEntries(classMap), null, 2) + "\n"
  )

if (problems.length) {
  console.error(`\n${problems.length} problem(s); nothing written:`)
  for (const p of problems) console.error("  " + p)
  process.exit(1)
}
if (DRY_RUN) process.exit(0)

for (const [from, to] of moves) {
  mkdirSync(dirname(join(ROOT, to)), { recursive: true })
  git("mv", from, to)
}
for (const [f, text] of outputs) writeFileSync(join(ROOT, newPathOf(f)), text)
// git mv leaves the emptied directory tree behind.
const shellDir = join(ROOT, SHELL_DIR)
if (
  existsSync(shellDir) &&
  !readdirSync(shellDir, { recursive: true }).some((e) =>
    statSync(join(shellDir, String(e))).isFile()
  )
) {
  rmSync(shellDir, { recursive: true })
}
// Renamed members fall out of alphabetical order (oxlint sort-imports); fix
// that in the files we wrote, then format.
const written = [...outputs.keys()]
  .map(newPathOf)
  .filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f))
const run = (cmd: string, a: string[]) =>
  execFileSync(cmd, a, { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] })
for (let i = 0; i < written.length; i += 200) {
  try {
    run("bunx", [
      "oxlint",
      "-c",
      ".oxlintrc.json",
      "--fix",
      ...written.slice(i, i + 200),
    ])
  } catch {
    // oxlint exits non-zero on remaining diagnostics; `bun run lint` judges.
  }
}
run("bun", ["run", "format"])
console.log(`\nwrote ${outputs.size} files, fixed import order and formatted.`)
