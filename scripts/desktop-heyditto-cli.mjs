// Stages the pinned Ditto CLI (@heyditto/cli) inside the packaged app.
//
// Desktop runs this copy, never a `heyditto` from PATH, the way Claude Desktop
// runs its own Claude Code. The CLI is copied as installed, with its
// production dependency closure, instead of being bundled into one file: it
// hands its own sibling scripts (Claude Code hooks, the stop hook, MCP channel
// and plugin servers) to the harnesses it launches by path, so its file layout
// must survive packaging. Everything lands under the app's `node_modules/`,
// which the stage script unpacks beside the ASAR so harnesses can execute
// those scripts.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

export const HEYDITTO_CLI_PACKAGE = "@heyditto/cli"

/**
 * Files a staged package does not need at run time: TypeScript sources and
 * declarations, source maps and documentation. Notices are copied separately.
 */
const SKIPPED = /\.([cm]?ts|map|tsbuildinfo|md)$/i

/**
 * Packages in the closure that the CLI never loads.
 * - `@polkadot/types-support`: chain metadata fixtures, imported only by the
 *   `@polkadot/rpc-provider/mock` test entry (64 MB installed).
 * - `@substrate/connect`: an embedded light client the caller would have to
 *   pass to `ScProvider`; the CLI talks to a node over WebSocket.
 */
const UNUSED = new Set(["@polkadot/types-support", "@substrate/connect"])

/** Locates `name` the way Node does from `fromDir`, without following exports. */
function findPackageDir(name, fromDir, root) {
  let dir = fromDir
  for (;;) {
    const candidate = join(dir, "node_modules", name)
    if (existsSync(join(candidate, "package.json"))) return candidate
    if (dir === root) return null
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function readPackage(dir) {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
}

/**
 * The CLI package and every package it can load at run time, as directories
 * inside `<root>/node_modules`: dependencies, optional dependencies and peers.
 * Optional ones that are not installed (another platform's prebuild, an
 * optional peer) are skipped; required ones must be present.
 */
export function heydittoCliClosure(root) {
  const modules = resolve(root, "node_modules")
  const cli = findPackageDir(HEYDITTO_CLI_PACKAGE, resolve(root), resolve(root))
  if (!cli)
    throw new Error(
      `${HEYDITTO_CLI_PACKAGE} is not installed. Run bun install before packaging.`
    )
  const seen = new Map()
  const queue = [cli]
  while (queue.length) {
    const dir = queue.shift()
    if (seen.has(dir)) continue
    const info = readPackage(dir)
    seen.set(dir, info)
    // Peers are loaded from the dependent's location too (zod-to-json-schema
    // imports zod); optional peers are staged only when installed.
    const peerMeta = info.peerDependenciesMeta ?? {}
    const peers = Object.keys(info.peerDependencies ?? {})
    const required = [
      ...Object.keys(info.dependencies ?? {}),
      ...peers.filter((name) => !peerMeta[name]?.optional),
    ]
    const optional = [
      ...Object.keys(info.optionalDependencies ?? {}),
      ...peers.filter((name) => peerMeta[name]?.optional),
    ]
    for (const name of [...new Set([...required, ...optional])]) {
      if (UNUSED.has(name)) continue
      const found = findPackageDir(name, dir, resolve(root))
      if (!found) {
        if (required.includes(name) && !optional.includes(name))
          throw new Error(
            `${info.name} needs ${name}, which is not installed. Run bun install before packaging.`
          )
        continue
      }
      if (!found.startsWith(modules))
        throw new Error(`${name} resolved outside node_modules: ${found}`)
      queue.push(found)
    }
  }
  return [...seen].map(([dir, info]) => ({
    dir,
    rel: relative(resolve(root), dir),
    name: info.name,
    version: info.version,
    license: info.license ?? null,
  }))
}

/**
 * Returns the staged `@heyditto/cli` version or throws if the package metadata
 * is missing or empty, so packaging can never silently bypass the afterPack
 * version gate.
 */
export function resolveStagedCliVersion(packages) {
  const entry = packages.find((pkg) => pkg.name === HEYDITTO_CLI_PACKAGE)
  const version = typeof entry?.version === "string" ? entry.version.trim() : ""
  if (!version) {
    throw new Error(
      `Staged ${HEYDITTO_CLI_PACKAGE} package has no version; refusing to package without the version gate.`
    )
  }
  return version
}

/**
 * Copies the closure to `<app>/<same relative path>` and each package's
 * notices to `<licenses>/<name>@<version>/`. Returns the staged packages.
 */
export function stageHeydittoCli({ root, app, licenses }) {
  const packages = heydittoCliClosure(root)
  for (const entry of packages) {
    const target = join(app, entry.rel)
    mkdirSync(dirname(target), { recursive: true })
    cpSync(entry.dir, target, {
      recursive: true,
      dereference: true,
      filter: (source) => {
        const rel = relative(entry.dir, source).replaceAll("\\", "/")
        // Nested node_modules are staged as their own closure entries.
        if (/^node_modules(\/|$)/.test(rel)) return false
        return !SKIPPED.test(rel)
      },
    })
    const notices = readdirSync(entry.dir).filter((name) =>
      /^(licen[cs]e|copying|notice)(\.|$)/i.test(name)
    )
    const noticeDir = join(
      licenses,
      `${entry.name.replaceAll("/", "_")}@${entry.version}`
    )
    for (const name of notices) {
      mkdirSync(noticeDir, { recursive: true })
      cpSync(join(entry.dir, name), join(noticeDir, name))
    }
  }
  return packages
}
