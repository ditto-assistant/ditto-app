import { createContext } from "solid-js"

/** Values that bind rendered output to the active authenticated session. */
export interface MarkdownCacheScope {
  uid: string | null
  accountID: string
  accountVersion: number
  apiBase: string
}

type CacheEntry = { blocks: readonly string[]; cost: number }

/**
 * Session-local, bounded reuse of already-sanitized Markdown blocks. The byte
 * budget counts UTF-16 code units plus a conservative per-entry/block charge;
 * it is a retained-payload budget, not a browser heap measurement.
 */
export class MarkdownRenderCache {
  private readonly entries = new Map<string, CacheEntry>()
  private cost = 0
  private scope: string | undefined
  private renderer: object | undefined

  constructor(
    private readonly maxBytes = 24 * 1024 * 1024,
    private readonly maxEntries = 16
  ) {}

  clear() {
    this.entries.clear()
    this.cost = 0
    this.scope = undefined
    this.renderer = undefined
  }

  /** Exposes the accounted payload and entry count for boundedness tests. */
  size() {
    return { entries: this.entries.size, bytes: this.cost }
  }

  get(
    scope: MarkdownCacheScope,
    renderer: object,
    mode: string,
    source: string,
    render: () => string[]
  ): string[] {
    const identity = JSON.stringify([
      scope.uid,
      scope.accountID,
      scope.accountVersion,
      scope.apiBase,
    ])
    if (this.scope !== identity || this.renderer !== renderer) {
      this.clear()
      this.scope = identity
      this.renderer = renderer
    }
    // No authenticated session means no retention or reuse.
    if (!scope.uid) return render()
    const key = `${mode}\u0000${source}`
    const hit = this.entries.get(key)
    if (hit) {
      this.entries.delete(key)
      this.entries.set(key, hit)
      return [...hit.blocks]
    }
    const blocks = render()
    const cost =
      2 * (key.length + blocks.reduce((sum, html) => sum + html.length, 0)) +
      64 * blocks.length +
      256
    if (cost > this.maxBytes || this.maxEntries < 1) return blocks
    while (
      this.entries.size >= this.maxEntries ||
      this.cost + cost > this.maxBytes
    ) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.cost -= this.entries.get(oldest)!.cost
      this.entries.delete(oldest)
    }
    this.entries.set(key, { blocks: [...blocks], cost })
    this.cost += cost
    return blocks
  }
}

export const MarkdownRenderCacheContext = createContext<{
  cache: MarkdownRenderCache
  scope: () => MarkdownCacheScope
} | null>(null)
