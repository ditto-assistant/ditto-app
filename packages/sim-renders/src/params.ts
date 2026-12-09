/**
 * Render parameters. Each kind declares fictional defaults; callers override
 * any of them. In a URL (`/__ditto_sim/render/<kind>?…`), a string, number or
 * boolean parameter is its own query key, and an array or object is JSON.
 * This is the same encoding as `renderRoute` in `@heyditto/sim-runtime`.
 */

export class RenderParamError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RenderParamError"
  }
}

/** Query keys every render reads, beside its own parameters. */
export const RESERVED_QUERY_KEYS = [
  "theme",
  "brandAssets",
  "illustrationLabel",
] as const

/** One query value from a JS value (undefined and null are left out). */
export function encodeParam(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  return JSON.stringify(value)
}

/** Query string for a set of parameters, in insertion order. */
export function encodeQuery(params: Record<string, unknown>): string {
  const q = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    const encoded = encodeParam(value)
    if (encoded !== undefined) q.append(key, encoded)
  }
  return q.toString()
}

function parseBoolean(key: string, raw: string): boolean {
  if (raw === "1" || raw === "true") return true
  if (raw === "0" || raw === "false") return false
  throw new RenderParamError(`${key} must be true or false`)
}

/**
 * Parses query values against a kind's defaults: each value takes the type of
 * its default. Unknown keys are an error, so a typo never renders silently
 * with the default.
 */
export function paramsFromQuery<P extends object>(
  defaults: P,
  query: URLSearchParams
): Partial<P> {
  const out: Record<string, unknown> = {}
  for (const [key, raw] of query) {
    if ((RESERVED_QUERY_KEYS as readonly string[]).includes(key)) continue
    if (!Object.prototype.hasOwnProperty.call(defaults, key)) {
      throw new RenderParamError(`unknown parameter "${key}"`)
    }
    const fallback = (defaults as Record<string, unknown>)[key]
    if (typeof fallback === "number") {
      const n = Number(raw)
      if (raw.trim() === "" || !Number.isFinite(n)) {
        throw new RenderParamError(`${key} must be a number`)
      }
      out[key] = n
    } else if (typeof fallback === "boolean") {
      out[key] = parseBoolean(key, raw)
    } else if (typeof fallback === "string") {
      out[key] = raw
    } else {
      try {
        out[key] = JSON.parse(raw)
      } catch {
        throw new RenderParamError(`${key} must be JSON`)
      }
      if (Array.isArray(fallback) !== Array.isArray(out[key])) {
        throw new RenderParamError(
          `${key} must be a JSON ${Array.isArray(fallback) ? "array" : "object"}`
        )
      }
    }
  }
  return out as Partial<P>
}

/** Merges overrides onto defaults, refusing keys the kind does not have. */
export function withDefaults<P extends object>(
  defaults: P,
  params: Partial<P> | undefined
): P {
  for (const key of Object.keys(params ?? {})) {
    if (!Object.prototype.hasOwnProperty.call(defaults, key)) {
      throw new RenderParamError(`unknown parameter "${key}"`)
    }
  }
  return { ...defaults, ...params }
}

/**
 * A link or form target on the render. It must stay on the simulator's own
 * origin: a path starting with one `/`, or empty for none. Absolute and
 * protocol-relative URLs are refused, so a render can never point off-box.
 */
export function localHref(key: string, value: unknown): string {
  const href = String(value ?? "")
  if (href === "") return ""
  if (!href.startsWith("/") || href.startsWith("//") || href.includes("\\")) {
    throw new RenderParamError(
      `${key} must be a same-origin path starting with "/"`
    )
  }
  return href
}

/** A JSON array parameter as an array of objects (anything else is dropped). */
export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (v): v is Record<string, unknown> =>
          typeof v === "object" && v !== null && !Array.isArray(v)
      )
    : []
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => String(v ?? "")) : []
}
