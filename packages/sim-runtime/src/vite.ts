/**
 * Vite plugin: apply a seam map in simulator mode only.
 *
 *   import { simRuntime } from "@heyditto/sim-runtime/vite"
 *   export default defineConfig({ plugins: [simRuntime({ seams: ".ditto/simulator/seams.json" })] })
 *
 * Runs in the Vite config process (Node/Bun); never imported by app code.
 */

import { readFileSync } from "node:fs"
import { isAbsolute, resolve } from "node:path"
import { type RenderHandler, renderMiddleware } from "./render"
import {
  parseSeams,
  type Seam,
  type SeamConfig,
  simulatorAliases,
} from "./seams"

export interface SimRuntimeViteOptions {
  /** Seams for simulator mode: an array, or a path to `seams.json`. */
  seams?: readonly Seam[] | string
  /** Seams for every other mode (keep the simulator entry out). */
  noop?: readonly Seam[]
  /**
   * Whether this build is the simulator. Defaults to
   * `process.env.VITE_SIMULATOR === "true"` or `--mode simulator`.
   */
  enabled?: boolean | ((env: { mode: string; command: string }) => boolean)
  /** Base for relative paths. Defaults to the Vite root, else `cwd`. */
  root?: string
  /**
   * Serves third-party surface renders at `/__ditto_sim/render/<kind>` on the
   * dev and preview servers, in simulator mode only. Pass `handleRender`
   * from `@heyditto/sim-renders`.
   */
  renders?: RenderHandler
}

/** The connect stack a Vite dev or preview server exposes. */
interface MiddlewareServer {
  middlewares: { use(fn: ReturnType<typeof renderMiddleware>): unknown }
}

/** The subset of Vite's Plugin this needs, so Vite is not a dependency. */
export interface SimRuntimeVitePlugin {
  name: string
  enforce: "pre"
  config(
    config: { root?: string },
    env: { mode: string; command: string }
  ): { resolve: { alias: Seam[] }; define: Record<string, string> }
  configureServer(server: MiddlewareServer): void
  configurePreviewServer(server: MiddlewareServer): void
}

export function isSimulatorBuild(
  mode: string,
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.VITE_SIMULATOR === "true" || mode === "simulator"
}

export function loadSeamConfig(
  seams: readonly Seam[] | string | undefined,
  noop: readonly Seam[] | undefined,
  root: string
): Required<SeamConfig> {
  if (typeof seams === "string") {
    const file = isAbsolute(seams) ? seams : resolve(root, seams)
    const parsed = parseSeams(JSON.parse(readFileSync(file, "utf8")))
    return { seams: parsed.seams, noop: [...parsed.noop, ...(noop ?? [])] }
  }
  return { seams: seams ?? [], noop: noop ?? [] }
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Vite matches a string alias as a prefix too (`find` and `find/…`). Seams
 * swap one module, so a string `find` becomes an exact-match RegExp, the
 * same as the webpack and Turbopack aliases in `next.ts`.
 */
export function exactViteAlias(seam: Seam): Seam {
  return typeof seam.find === "string"
    ? { ...seam, find: new RegExp(`^${escapeRegExp(seam.find)}$`) }
    : seam
}

export function simRuntime(
  options: SimRuntimeViteOptions = {}
): SimRuntimeVitePlugin {
  let enabledBuild = false
  const mountRenders = (server: MiddlewareServer) => {
    if (enabledBuild && options.renders) {
      server.middlewares.use(renderMiddleware(options.renders))
    }
  }
  return {
    name: "ditto-sim-runtime",
    enforce: "pre",
    configureServer: mountRenders,
    configurePreviewServer: mountRenders,
    config(config, env) {
      const root = options.root ?? config.root ?? process.cwd()
      const enabled =
        typeof options.enabled === "function"
          ? options.enabled(env)
          : (options.enabled ?? isSimulatorBuild(env.mode))
      enabledBuild = enabled
      const seamConfig = loadSeamConfig(options.seams, options.noop, root)
      // Vite puts a plugin's aliases ahead of the user's, so these win over a
      // broad `@` alias in the app's own config.
      return {
        resolve: {
          alias: simulatorAliases(enabled, seamConfig, (path) =>
            isAbsolute(path) ? path : resolve(root, path)
          ).map(exactViteAlias),
        },
        define: {
          "import.meta.env.VITE_DITTO_SIM": JSON.stringify(
            enabled ? "true" : ""
          ),
        },
      }
    },
  }
}
