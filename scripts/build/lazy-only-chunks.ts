/**
 * Chunks a build emits only for a lazily loaded feature, so the service
 * worker can leave them out of its precache.
 *
 * Pay with TAO loads `@polkadot/api` and `@polkadot/util-crypto` (about
 * 1.7 MB) with `import()` from one Settings card. Rollup/Rolldown splits that
 * graph into several hashed chunks, and the shared ones get unpredictable
 * names, so a filename glob cannot find them all. Instead this walks the
 * bundle graph from the entries and does not cross a dynamic import into a
 * gated chunk; whatever is left unreached belongs to the gated feature only.
 * A chunk the rest of the app also reaches stays precached.
 */

export type BundleChunk = {
  type: "chunk"
  fileName: string
  isEntry: boolean
  imports: string[]
  dynamicImports: string[]
  facadeModuleId: string | null
  /** Every module in the chunk. A merged chunk has no facade but has these. */
  moduleIds?: string[]
}

type BundleItem = BundleChunk | { type: "asset"; fileName: string }

const PAY_WITH_TAO_MODULE =
  /[\\/](src[\\/]lib[\\/]chainGamma[\\/]polkadotChain\.ts|node_modules[\\/]@polkadot[\\/])/

/**
 * A dynamic-import target belonging to Pay with TAO's chain client. Checks
 * every module, not only the facade: Rolldown can merge the
 * `import("@polkadot/util-crypto")` entry into a shared chunk that has no
 * facade at all.
 */
export const isPayWithTaoEntry = (chunk: BundleChunk): boolean =>
  [chunk.facadeModuleId ?? "", ...(chunk.moduleIds ?? [])].some((id) =>
    PAY_WITH_TAO_MODULE.test(id)
  )

/** Any Polkadot package module, by resolved id. */
export const POLKADOT_MODULE = /[\\/]node_modules[\\/]@polkadot[\\/]/

/**
 * Chunks outside `excluded` that contain a module matching `pattern`, by
 * module id (facade, `moduleIds`, `modules`), never by emitted code, which
 * the bundler rewrites into relative chunk imports.
 */
export function chunksContaining(
  bundle: Record<string, BundleItem>,
  pattern: RegExp,
  excluded: ReadonlySet<string>
): string[] {
  return Object.values(bundle).flatMap((item) => {
    if (item.type !== "chunk" || excluded.has(item.fileName)) return []
    const modules = (item as { modules?: Record<string, unknown> }).modules
    const ids = [
      item.facadeModuleId ?? "",
      ...(item.moduleIds ?? []),
      ...Object.keys(modules ?? {}),
    ]
    return ids.some((id) => pattern.test(id)) ? [item.fileName] : []
  })
}

export function lazyOnlyChunks(
  bundle: Record<string, BundleItem>,
  isGatedEntry: (chunk: BundleChunk) => boolean
): Set<string> {
  const chunks = new Map<string, BundleChunk>()
  for (const item of Object.values(bundle)) {
    if (item.type === "chunk") chunks.set(item.fileName, item)
  }
  const reached = new Set<string>()
  const queue = [...chunks.values()].filter((chunk) => chunk.isEntry)
  for (const entry of queue) reached.add(entry.fileName)
  while (queue.length > 0) {
    const chunk = queue.pop()!
    const next = [
      ...chunk.imports,
      ...chunk.dynamicImports.filter((name) => {
        const target = chunks.get(name)
        return !target || !isGatedEntry(target)
      }),
    ]
    for (const name of next) {
      const target = chunks.get(name)
      if (!target || reached.has(name)) continue
      reached.add(name)
      queue.push(target)
    }
  }
  return new Set([...chunks.keys()].filter((name) => !reached.has(name)))
}
