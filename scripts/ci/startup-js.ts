/**
 * Fails when the JavaScript the app must download before it can show itself
 * grows past `STARTUP_JS_LIMIT`.
 *
 *   bun run build && bun run check:startup-js
 *
 * Startup JavaScript is index.html's entry script and the `app-shell` chunk
 * (FullApp) with everything either one imports statically. Dynamic imports are not followed:
 * those load later, which is where code that the first screen does not need
 * belongs. Sizes are Brotli, per file, as the browser downloads them.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"
import { brotliCompressSync } from "node:zlib"

/** Compressed bytes. Raise it only when startup needs the code being added. */
export const STARTUP_JS_LIMIT = 1_000_000

export interface StartupFile {
  file: string
  bytes: number
}

/** The app's scripts, relative to the build directory. */
function startupEntries(buildDir: string): string[] {
  const html = readFileSync(join(buildDir, "index.html"), "utf8")
  const entries = [...html.matchAll(/<script\b[^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => /\btype="module"/.test(tag))
    .flatMap((tag) => /\bsrc="\/?([^"]+\.js)"/.exec(tag)?.[1] ?? [])
  const app = readdirSync(join(buildDir, "assets")).filter((name) =>
    /^app-shell-.+\.js$/.test(name)
  )
  // A renamed chunk must not turn into a smaller, passing measurement.
  if (entries.length === 0) throw new Error("index.html has no module script")
  if (app.length !== 1)
    throw new Error(`Expected one app-shell chunk, found ${app.length}`)
  return [...entries, `assets/${app[0]}`]
}

/** Every file loaded at startup, largest first. */
export function measureStartupJs(buildDir: string): StartupFile[] {
  const transpiler = new Bun.Transpiler({ loader: "js" })
  const files = new Map<string, number>()
  const queue = startupEntries(buildDir)
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue
    const source = readFileSync(join(buildDir, file))
    files.set(file, brotliCompressSync(source).length)
    for (const { kind, path } of transpiler.scanImports(source)) {
      if (kind !== "import-statement") continue
      queue.push(
        path.startsWith("/")
          ? path.slice(1)
          : normalize(join(dirname(file), path))
      )
    }
  }
  return [...files]
    .map(([file, bytes]) => ({ file, bytes }))
    .sort((a, b) => b.bytes - a.bytes)
}

export const totalBytes = (files: readonly StartupFile[]) =>
  files.reduce((total, { bytes }) => total + bytes, 0)

const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`

if (import.meta.main) {
  const buildDir = process.argv[2] ?? "build"
  if (!existsSync(join(buildDir, "index.html"))) {
    console.error(`No build in ${buildDir}. Run \`bun run build\` first.`)
    process.exit(1)
  }
  const files = measureStartupJs(buildDir)
  const total = totalBytes(files)
  console.log(
    `Startup JavaScript: ${kb(total)} compressed in ${files.length} files (limit ${kb(STARTUP_JS_LIMIT)})`
  )
  for (const { file, bytes } of files.slice(0, 10))
    console.log(`  ${kb(bytes).padStart(9)}  ${file}`)
  if (total > STARTUP_JS_LIMIT) {
    console.error(
      `\nOver the limit by ${kb(total - STARTUP_JS_LIMIT)}. Something the first screen does not need is\n` +
        "probably imported statically: load it with `lazy()` or `import()` instead.\n" +
        "src/components/chat-message/feedCards.tsx shows how."
    )
    process.exit(1)
  }
}
