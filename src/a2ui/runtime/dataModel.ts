/**
 * A2UI v0.9 data-model binding.
 *
 * Bindings are JSON Pointers (RFC 6901). A leading "/" is absolute; anything
 * else is relative to the current scope, which `List` sets to the item being
 * templated (so `firstName` inside a list over `/users` resolves to
 * `/users/0/firstName`).
 */

import type { Binding, Dynamic } from "./types"

/** RFC 6901 unescaping: ~1 → "/", ~0 → "~" (order matters). */
function unescapeToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~")
}

export function parsePointer(pointer: string): string[] {
  if (pointer === "" || pointer === "/") return []
  const body = pointer.startsWith("/") ? pointer.slice(1) : pointer
  return body.split("/").map(unescapeToken)
}

export function isAbsolute(pointer: string): boolean {
  return pointer.startsWith("/")
}

/**
 * Resolve a pointer against the data model.
 * `scope` is the pointer prefix applied to relative paths (set by List).
 */
export function getAtPointer(
  data: unknown,
  pointer: string,
  scope = ""
): unknown {
  const full = isAbsolute(pointer) ? pointer : joinPointer(scope, pointer)
  let current = data
  for (const token of parsePointer(full)) {
    if (current == null) return undefined
    if (Array.isArray(current)) {
      const index = Number(token)
      // Guard against `arr["length"]` and other prototype leaks.
      current = Number.isInteger(index) ? current[index] : undefined
    } else if (typeof current === "object") {
      // Read FIRST, then apply the own-property guard.
      //
      // Order matters for reactivity: `data` is a Solid store proxy, and only
      // an actual property read registers a dependency. Checking
      // `hasOwnProperty` first and bailing out meant a binding to a path that
      // did not exist YET (`/open` before anything sets it — the normal case
      // for a `visible` flag or an unselected choice) never subscribed, so the
      // node stayed frozen when the value later arrived.
      //
      // The guard itself is unchanged: inherited keys still resolve to
      // undefined, so agent input can never walk the prototype chain. Reading
      // a key is side-effect free; pollution is a concern for writes, which
      // `setAtPointer` guards separately.
      const raw = (current as Record<string, unknown>)[token]
      current = Object.prototype.hasOwnProperty.call(current, token)
        ? raw
        : undefined
    } else {
      return undefined
    }
  }
  return current
}

export function joinPointer(scope: string, relative: string): string {
  if (!scope) return relative.startsWith("/") ? relative : `/${relative}`
  if (!relative) return scope
  return `${scope}/${relative}`
}

/**
 * Immutably set a value at a pointer, creating intermediate containers.
 * Returns a new root so Solid's reactivity sees a fresh reference.
 */
export function setAtPointer<T>(data: T, pointer: string, value: unknown): T {
  const tokens = parsePointer(pointer)
  if (tokens.length === 0) return value as T

  const clone = (node: unknown, depth: number): unknown => {
    const token = tokens[depth]
    const last = depth === tokens.length - 1
    const index = Number(token)
    const wantsArray = Number.isInteger(index) && index >= 0

    if (Array.isArray(node)) {
      const next = node.slice()
      next[index] = last ? value : clone(node[index], depth + 1)
      return next
    }

    const source =
      node && typeof node === "object" ? (node as Record<string, unknown>) : {}
    // Only synthesise an array when the container doesn't already exist.
    if (wantsArray && (node == null || Array.isArray(node))) {
      const next: unknown[] = Array.isArray(node) ? node.slice() : []
      next[index] = last ? value : clone(next[index], depth + 1)
      return next
    }
    return {
      ...source,
      [token]: last ? value : clone(source[token], depth + 1),
    }
  }

  return clone(data, 0) as T
}

/** True when a value is a `{ path }` binding rather than a literal. */
export function isBinding(value: unknown): value is Binding {
  return (
    typeof value === "object" &&
    value !== null &&
    "path" in value &&
    typeof (value as Binding).path === "string"
  )
}

/**
 * Resolve a possibly-bound value, then interpolate `${...}` templates so
 * `"Hello, ${/user/name}"` works in any DynamicString.
 */
export function resolve<T>(
  value: Dynamic<T> | undefined,
  data: unknown,
  scope = ""
): T | undefined {
  if (value === undefined) return undefined
  if (isBinding(value)) return getAtPointer(data, value.path, scope) as T
  if (typeof value === "string") {
    return interpolate(value, data, scope) as unknown as T
  }
  return value as T
}

export function resolveString(
  value: Dynamic<string> | undefined,
  data: unknown,
  scope = ""
): string {
  const resolved = resolve(value, data, scope)
  if (resolved === undefined || resolved === null) return ""
  return String(resolved)
}

export function resolveBoolean(
  value: Dynamic<boolean> | undefined,
  data: unknown,
  scope = ""
): boolean {
  return Boolean(resolve(value, data, scope))
}

export function resolveNumber(
  value: Dynamic<number> | undefined,
  data: unknown,
  scope = ""
): number {
  const resolved = resolve(value, data, scope)
  const n = Number(resolved)
  return Number.isFinite(n) ? n : 0
}

/** Replace `${/absolute}` and `${relative}` templates with data-model values. */
export function interpolate(
  template: string,
  data: unknown,
  scope = ""
): string {
  if (!template.includes("${")) return template
  return template.replace(/\$\{([^}]*)\}/g, (_match, pointer: string) => {
    const value = getAtPointer(data, pointer.trim(), scope)
    return value === undefined || value === null ? "" : String(value)
  })
}
