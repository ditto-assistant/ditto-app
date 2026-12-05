/**
 * Next.js config helper: apply a seam map to webpack and Turbopack in
 * simulator mode only.
 *
 *   // next.config.ts
 *   import { withSimRuntime } from "@heyditto/sim-runtime/next"
 *   export default withSimRuntime({ reactStrictMode: true }, {
 *     seams: ".ditto/simulator/seams.json",
 *   })
 *
 * Runs in the Next config process; never imported by app code.
 */

import { isAbsolute, relative, resolve, sep } from "node:path"
import type { Seam } from "./seams"
import { simulatorAliases } from "./seams"
import { loadSeamConfig } from "./vite"

export interface SimRuntimeNextOptions {
  /** Seams for simulator mode: an array, or a path to `seams.json`. */
  seams?: readonly Seam[] | string
  /** Seams for every other mode (keep the simulator entry out). */
  noop?: readonly Seam[]
  /**
   * Whether this build is the simulator. Defaults to
   * `process.env.NEXT_PUBLIC_DITTO_SIM === "true"`.
   */
  enabled?: boolean
  /** Project root for relative paths. Defaults to `cwd`. */
  root?: string
}

type WebpackConfig = {
  resolve?: { alias?: Record<string, string | false | string[]> | unknown[] }
  plugins?: unknown[]
}

type WebpackContext = {
  webpack?: {
    NormalModuleReplacementPlugin: new (
      pattern: RegExp,
      replacement: string
    ) => unknown
  }
}

/** The fields of a Next config this touches; everything else passes through. */
export type NextConfigLike = {
  env?: Record<string, string | undefined>
  turbopack?: { resolveAlias?: Record<string, unknown>; [key: string]: unknown }
  webpack?:
    | ((config: WebpackConfig, context: WebpackContext) => WebpackConfig)
    | null
  [key: string]: unknown
}

export function withSimRuntime<C extends NextConfigLike>(
  nextConfig: C,
  options: SimRuntimeNextOptions = {}
): C {
  const root = options.root ?? process.cwd()
  const enabled =
    options.enabled ?? process.env.NEXT_PUBLIC_DITTO_SIM === "true"
  const seams = simulatorAliases(
    enabled,
    loadSeamConfig(options.seams, options.noop, root),
    (path) => (isAbsolute(path) ? path : resolve(root, path))
  )
  const exact = seams.filter(
    (seam): seam is Seam & { find: string } => typeof seam.find === "string"
  )
  const patterns = seams.filter(
    (seam): seam is Seam & { find: RegExp } => seam.find instanceof RegExp
  )

  // Turbopack aliases are module specifiers only; a RegExp seam cannot be
  // expressed there, so say so instead of shipping a half-swapped build.
  if (patterns.length > 0)
    console.warn(
      `[sim-runtime] ${patterns.length} RegExp seam(s) apply under webpack only (next build --webpack); Turbopack needs string "find" values.`
    )

  const turboPath = (abs: string) => {
    const rel = relative(root, abs).split(sep).join("/")
    return rel.startsWith(".") ? rel : `./${rel}`
  }
  const userWebpack = nextConfig.webpack

  return {
    ...nextConfig,
    env: {
      ...nextConfig.env,
      NEXT_PUBLIC_DITTO_SIM: enabled ? "true" : "",
    },
    turbopack: {
      ...nextConfig.turbopack,
      resolveAlias: {
        ...nextConfig.turbopack?.resolveAlias,
        ...Object.fromEntries(
          // Turbopack keys are already exact (only a `*` makes a wildcard);
          // webpack's `$` suffix would be read as a literal character.
          exact.map((seam) => [seam.find, turboPath(seam.replacement)])
        ),
      },
    },
    webpack(config: WebpackConfig, context: WebpackContext) {
      const next = userWebpack ? userWebpack(config, context) : config
      next.resolve ??= {}
      const alias = next.resolve.alias
      if (Array.isArray(alias))
        alias.unshift(
          ...exact.map((seam) => ({
            name: seam.find,
            alias: seam.replacement,
            onlyModule: true,
          }))
        )
      else {
        // `$` makes webpack match the specifier exactly, not as a prefix.
        // Seams come first so they beat a user prefix alias (webpack tries
        // aliases in key order), and a colliding user key never replaces one.
        const seamAliases: Record<string, string> = Object.fromEntries(
          exact.map((seam) => [`${seam.find}$`, seam.replacement])
        )
        const userAliases = (alias ?? {}) as Record<string, string>
        next.resolve.alias = {
          ...seamAliases,
          ...Object.fromEntries(
            Object.entries(userAliases).filter(([key]) => !(key in seamAliases))
          ),
        }
      }
      if (patterns.length > 0) {
        const Replace = context.webpack?.NormalModuleReplacementPlugin
        if (!Replace)
          throw new Error(
            "[sim-runtime] RegExp seams need webpack's NormalModuleReplacementPlugin"
          )
        ;(next.plugins ??= []).push(
          ...patterns.map((seam) => new Replace(seam.find, seam.replacement))
        )
      }
      return next
    },
  }
}
