/**
 * Serializer for the persisted TanStack query cache that keeps Dates as Dates.
 *
 * The default persister uses JSON, so every `z.coerce.date()` value comes back
 * from IndexedDB as an ISO string. Restored data never passes through its
 * schema again, so a cold boot renders strings where the type says Date and
 * any `.getTime()` on them throws (DITTO-3179, DITTO-3228).
 *
 * A JSON.parse reviver would fix that but runs a callback for every value of
 * a multi-megabyte cache on the boot path (~11x slower parse). Instead the
 * Date paths are recorded while serializing (writes are throttled and off the
 * boot path), and only those paths are revived after a plain JSON.parse.
 *
 * Format: `DPC1\n<JSON array of Date paths>\n<JSON value>`. JSON.stringify
 * never emits a raw newline, so the first two newlines are the separators.
 */

const FORMAT_PREFIX = "DPC1\n"

type PathSegment = string

export function serializePersistedCache(value: unknown): string {
  const paths = new Map<object, PathSegment[]>()
  const datePaths: PathSegment[][] = []
  if (value !== null && typeof value === "object") paths.set(value, [])
  const json = JSON.stringify(
    value,
    function (this: Record<string, unknown>, key: string, out: unknown) {
      if (key === "" && this[key] === value) {
        // A root toJSON() may hand back a different object; that is the one
        // JSON.stringify walks next.
        if (out !== null && typeof out === "object") paths.set(out, [])
        return out
      }
      const original = this[key]
      const parent = paths.get(this)
      if (original instanceof Date) {
        if (parent) datePaths.push([...parent, key])
        return out
      }
      if (!parent) return out
      if (original !== null && typeof original === "object") {
        paths.set(original, [...parent, key])
      }
      // Same for a nested toJSON(): track the replacement it returned.
      if (out !== null && typeof out === "object" && out !== original) {
        paths.set(out, [...parent, key])
      }
      return out
    }
  )
  return `${FORMAT_PREFIX}${JSON.stringify(datePaths)}\n${json}`
}

export function deserializePersistedCache<T = unknown>(raw: string): T {
  if (!raw.startsWith(FORMAT_PREFIX)) return JSON.parse(raw) as T
  const headerEnd = raw.indexOf("\n", FORMAT_PREFIX.length)
  if (headerEnd < 0) throw new Error("persisted cache: missing date header")
  const datePaths = JSON.parse(
    raw.slice(FORMAT_PREFIX.length, headerEnd)
  ) as PathSegment[][]
  const value = JSON.parse(raw.slice(headerEnd + 1)) as T
  for (const path of datePaths) {
    if (!Array.isArray(path) || path.length === 0) continue
    let holder: unknown = value
    for (let i = 0; i < path.length - 1; i++) {
      if (holder === null || typeof holder !== "object") break
      holder = (holder as Record<string, unknown>)[path[i]]
    }
    if (holder === null || typeof holder !== "object") continue
    const key = path[path.length - 1]
    const iso = (holder as Record<string, unknown>)[key]
    if (typeof iso !== "string") continue
    const date = new Date(iso)
    if (!Number.isNaN(date.getTime()))
      (holder as Record<string, unknown>)[key] = date
  }
  return value
}
