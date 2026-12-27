/**
 * Which build output the service worker downloads ahead of time.
 *
 * The precache holds the app shell only: the code a signed-in home screen
 * needs before it can render. Everything behind a further `import()`
 * (Settings, PDF and spreadsheet engines, Pay with TAO, ...) is fetched when
 * it is first used and cached then (lazyAssetRoute in app-navigation.ts).
 *
 * This is an allowlist walked from the bundle graph, not a filename glob:
 * shared chunks get unpredictable names, and a new lazy feature must stay out
 * of every user's install without anyone remembering to exclude it.
 */

export type BundleChunk = {
  type: "chunk"
  fileName: string
  isEntry: boolean
  imports: string[]
  facadeModuleId: string | null
  /** Every module in the chunk. A merged chunk has no facade but has these. */
  moduleIds?: string[]
  /** Stylesheets Vite loads together with the chunk. */
  viteMetadata?: { importedCss?: Iterable<string> }
}

export type BundleItem = BundleChunk | { type: "asset"; fileName: string }

/**
 * Dynamic imports the app always makes on the way to its first screen:
 * App.tsx loads FullApp, and the update service loads the worker client.
 */
export const SHELL_MODULES = [
  /[\\/]src[\\/]FullApp\.tsx$/,
  /[\\/]workbox-window[\\/]build[\\/]workbox-window\.prod\.es5\.mjs$/,
]

/** Shell images index.html and the home screen show; public/, so unhashed. */
export const SHELL_IMAGES = [
  "assets/brand-kit/svg/ditto-app-icon-tide-dark.svg",
  "assets/v2-onboarding/user-avatar.svg",
]

const moduleIdsOf = (chunk: BundleChunk): string[] => [
  chunk.facadeModuleId ?? "",
  ...(chunk.moduleIds ?? []),
]

/**
 * The entries, `shellModules`, everything they import statically, and those
 * chunks' stylesheets. Throws when a shell module matches no chunk, so a
 * renamed file cannot silently drop the app out of its own offline shell.
 */
export function appShellFiles(
  bundle: Record<string, BundleItem>,
  shellModules: readonly RegExp[] = SHELL_MODULES
): Set<string> {
  const chunks = new Map<string, BundleChunk>()
  for (const item of Object.values(bundle)) {
    if (item.type === "chunk") chunks.set(item.fileName, item)
  }
  const queue = [...chunks.values()].filter((chunk) => chunk.isEntry)
  for (const pattern of shellModules) {
    const matches = [...chunks.values()].filter((chunk) =>
      moduleIdsOf(chunk).some((id) => pattern.test(id))
    )
    if (matches.length === 0) {
      throw new Error(`no chunk holds the app shell module ${pattern}`)
    }
    queue.push(...matches)
  }
  const files = new Set<string>()
  while (queue.length > 0) {
    const chunk = queue.pop()!
    if (files.has(chunk.fileName)) continue
    files.add(chunk.fileName)
    for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css)
    for (const name of chunk.imports) {
      const target = chunks.get(name)
      if (target) queue.push(target)
    }
  }
  return files
}

/** Any Polkadot package module, by resolved id. */
export const POLKADOT_MODULE = /[\\/]node_modules[\\/]@polkadot[\\/]/

/**
 * Chunks among `files` that contain a module matching `pattern`, by module id,
 * never by emitted code, which the bundler rewrites into relative imports.
 */
export function chunksContaining(
  bundle: Record<string, BundleItem>,
  pattern: RegExp,
  files: ReadonlySet<string>
): string[] {
  return Object.values(bundle).flatMap((item) =>
    item.type === "chunk" &&
    files.has(item.fileName) &&
    moduleIdsOf(item).some((id) => pattern.test(id))
      ? [item.fileName]
      : []
  )
}
