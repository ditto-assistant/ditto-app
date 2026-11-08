// Attribute a V8 .cpuprofile recorded against a production build to original
// sources, using the source maps of an identical `vite build --sourcemap`
// (Vite hashes chunks before appending the map comment, so positions match).
//
//   node --experimental-strip-types scripts/tests/native-ios-perf/symbolize-profile.ts \
//     <profile.cpuprofile> <build-with-maps/assets> [--focus schemas] [--top 40]
//
// Prints inclusive time per original function, overall and for app code
// (src/), and, with --focus, the app frames that sit above samples whose leaf
// is in a chunk whose name contains the focus string.

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"

import { SourceMapConsumer } from "source-map-js"

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    focus: { type: "string" },
    top: { type: "string", default: "40" },
  },
})
const [profilePath, assetsDir] = positionals
if (!profilePath || !assetsDir) throw new Error("usage: <profile> <assetsDir>")
const top = Number(values.top)

type CallFrame = {
  functionName: string
  url: string
  lineNumber: number
  columnNumber: number
}
type ProfileNode = { id: number; callFrame: CallFrame; children?: number[] }
const profile = JSON.parse(readFileSync(profilePath, "utf8")) as {
  nodes: ProfileNode[]
  samples: number[]
  timeDeltas: number[]
}

const consumers = new Map<string, SourceMapConsumer | null>()
function consumerFor(chunk: string) {
  if (!consumers.has(chunk)) {
    const mapPath = join(assetsDir, `${chunk}.map`)
    consumers.set(
      chunk,
      existsSync(mapPath)
        ? new SourceMapConsumer(JSON.parse(readFileSync(mapPath, "utf8")))
        : null
    )
  }
  return consumers.get(chunk)!
}

const labels = new Map<number, { label: string; app: boolean; chunk: string }>()
const parent = new Map<number, number>()
const byId = new Map<number, ProfileNode>()
for (const node of profile.nodes) {
  byId.set(node.id, node)
  for (const child of node.children ?? []) parent.set(child, node.id)
}
function describe(node: ProfileNode) {
  const cached = labels.get(node.id)
  if (cached) return cached
  const { url, lineNumber, columnNumber, functionName } = node.callFrame
  const chunk = url.split("/assets/")[1] ?? ""
  let label = `${functionName || "(anon)"} ${chunk || url || "(native)"}`
  let app = false
  const consumer = chunk ? consumerFor(chunk) : null
  // Module-evaluation frames report lineNumber -1; they stay chunk-labelled.
  if (consumer && lineNumber >= 0) {
    const pos = consumer.originalPositionFor({
      line: lineNumber + 1,
      column: columnNumber,
    })
    if (pos.source) {
      const source = pos.source.replace(/^(\.\.\/)+/, "")
      app = source.startsWith("src/")
      label = `${pos.name ?? functionName ?? "(anon)"} ${source}:${pos.line}`
    }
  }
  const described = { label, app, chunk }
  labels.set(node.id, described)
  return described
}

const inclusive = new Map<string, number>()
const appInclusive = new Map<string, number>()
const focusApp = new Map<string, number>()
let total = 0
let focusTotal = 0
profile.samples.forEach((sampleId, index) => {
  const delta = profile.timeDeltas[index] ?? 0
  total += delta
  const leaf = byId.get(sampleId)
  if (!leaf) return
  const leafChunk = describe(leaf).chunk
  const inFocus = !!values.focus && leafChunk.includes(values.focus)
  if (inFocus) focusTotal += delta
  const seen = new Set<string>()
  let firstApp = true
  for (
    let id: number | undefined = sampleId;
    id !== undefined;
    id = parent.get(id)
  ) {
    const node = byId.get(id)
    if (!node) break
    const { label, app } = describe(node)
    if (seen.has(label)) continue
    seen.add(label)
    inclusive.set(label, (inclusive.get(label) ?? 0) + delta)
    if (app) appInclusive.set(label, (appInclusive.get(label) ?? 0) + delta)
    // The nearest frame outside the focus chunk above a focus-chunk leaf is
    // "who called it" (app code, or a module being evaluated at import).
    const chunk = describe(node).chunk
    if (inFocus && firstApp && chunk && !chunk.includes(values.focus!)) {
      const key = app
        ? label
        : `${label} [${node.callFrame.lineNumber < 0 ? "module eval" : "lib"}]`
      focusApp.set(key, (focusApp.get(key) ?? 0) + delta)
      firstApp = false
    }
  }
})

const print = (title: string, map: Map<string, number>) => {
  console.log(title)
  for (const [label, micros] of [...map]
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)) {
    if (/^\((root|program|idle)\)/.test(label)) continue
    console.log(`  ${(micros / 1000).toFixed(1).padStart(7)} ms  ${label}`)
  }
}
// Busy segments: contiguous runs of non-idle samples (a long-task proxy that
// needs no clock alignment), each attributed to the module being evaluated or
// the nearest app frame, falling back to the leaf chunk.
type Segment = { start: number; duration: number; keys: Map<string, number> }
const segments: Segment[] = []
let clock = 0
let current: Segment | null = null
profile.samples.forEach((sampleId, index) => {
  const delta = profile.timeDeltas[index] ?? 0
  clock += delta
  const leaf = byId.get(sampleId)
  const idle =
    !leaf ||
    /^\((idle|root)\)/.test(
      leaf.callFrame.functionName ? `(${leaf.callFrame.functionName})` : ""
    ) ||
    leaf.callFrame.functionName === "(idle)"
  if (idle) {
    if (current) segments.push(current)
    current = null
    return
  }
  current ??= { start: clock - delta, duration: 0, keys: new Map() }
  current.duration += delta
  let key = ""
  for (
    let id: number | undefined = sampleId;
    id !== undefined;
    id = parent.get(id)
  ) {
    const node = byId.get(id)
    if (!node) break
    const d = describe(node)
    if (d.app) {
      key = d.label.split("\n")[0]
      break
    }
    if (node.callFrame.lineNumber < 0 && d.chunk) {
      key = `${d.chunk.replace(/-[\w-]{8}\.js$/, "")} [module eval]`
      break
    }
  }
  if (!key)
    key = `${describe(leaf).chunk.replace(/-[\w-]{8}\.js$/, "") || leaf.callFrame.functionName || "(native)"} [leaf]`
  current.keys.set(key, (current.keys.get(key) ?? 0) + delta)
})
if (current) segments.push(current)

console.log(`profile total ${(total / 1000).toFixed(0)} ms`)
console.log("busy segments >= 50 ms (start offset into profile):")
for (const segment of segments.filter((s) => s.duration >= 50_000)) {
  console.log(
    `  @${(segment.start / 1000).toFixed(0)} ms  ${(segment.duration / 1000).toFixed(0)} ms`
  )
  for (const [key, micros] of [...segment.keys]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12))
    console.log(
      `      ${(micros / 1000).toFixed(1).padStart(6)} ms  ${key.slice(0, 140)}`
    )
}
print("app-code inclusive time (src/):", appInclusive)
if (values.focus) {
  console.log(
    `\nsamples with leaf in *${values.focus}*: ${(focusTotal / 1000).toFixed(1)} ms`
  )
  print(`nearest app caller of those samples:`, focusApp)
}
