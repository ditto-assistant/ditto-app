/**
 * Seam maps: the module swaps that turn an app into its simulator.
 *
 * A seam is `{ find, replacement }`: in simulator mode, imports of `find`
 * resolve to `replacement` (the app's API client to a fixture router, its auth
 * SDK to a signed-in stub, …). `noop` seams are the opposite: applied only
 * OUTSIDE simulator mode, they point the simulator's entry point at an empty
 * module so production builds never bundle simulator code.
 */

export interface Seam {
  /** Module specifier or absolute path, or a RegExp over the specifier. */
  find: string | RegExp
  /** Absolute path, or a path relative to the project root. */
  replacement: string
}

/** A seam as stored in `seams.json`: a RegExp is `{ find, regex: true }`. */
export interface SeamJSON {
  find: string
  replacement: string
  regex?: boolean
  flags?: string
}

export interface SeamConfig {
  /** Applied in simulator mode only. */
  seams?: readonly Seam[]
  /** Applied outside simulator mode only (keeps simulator code out). */
  noop?: readonly Seam[]
}

/** Parse `seams.json` content (an array, or `{ seams, noop }`). */
export function parseSeams(input: unknown): Required<SeamConfig> {
  const toSeam = (raw: unknown, index: number): Seam => {
    const entry = raw as Partial<SeamJSON> | null
    if (
      !entry ||
      typeof entry.find !== "string" ||
      typeof entry.replacement !== "string"
    )
      throw new Error(
        `[sim-runtime] seam #${index} needs string "find" and "replacement"`
      )
    return {
      // No `g`/`y`: a stateful RegExp (lastIndex) shared by the bundler's
      // alias matcher would alternate between matching and not matching.
      find: entry.regex
        ? new RegExp(entry.find, (entry.flags ?? "").replace(/[gy]/g, ""))
        : entry.find,
      replacement: entry.replacement,
    }
  }
  if (Array.isArray(input)) return { seams: input.map(toSeam), noop: [] }
  const config = input as { seams?: unknown; noop?: unknown } | null
  if (!config || typeof config !== "object")
    throw new Error("[sim-runtime] seams must be an array or { seams, noop }")
  const list = (value: unknown, field: string) => {
    if (value === undefined) return []
    if (!Array.isArray(value))
      throw new Error(`[sim-runtime] "${field}" must be an array`)
    return value.map(toSeam)
  }
  return { seams: list(config.seams, "seams"), noop: list(config.noop, "noop") }
}

/**
 * The aliases for one build: `seams` in simulator mode, `noop` otherwise,
 * with each replacement passed through `resolvePath`. Put them BEFORE any
 * broad alias (such as `@` → `src`) so they win.
 */
export function simulatorAliases(
  enabled: boolean,
  config: SeamConfig,
  resolvePath: (path: string) => string = (path) => path
): Seam[] {
  const active = (enabled ? config.seams : config.noop) ?? []
  return active.map(({ find, replacement }) => ({
    find,
    replacement: resolvePath(replacement),
  }))
}
