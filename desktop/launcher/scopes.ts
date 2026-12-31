/** Where the bar looks: everywhere, or one Space, organization or account. */
import type { LauncherAgent } from "./model"

export const EVERYWHERE = "everywhere"

export const SCOPE_COLORS = [
  "teal",
  "violet",
  "amber",
  "pink",
  "green",
  "blue",
  "orange",
] as const
export type ScopeColor = (typeof SCOPE_COLORS)[number]

export type ScopeKind = "space" | "org" | "account"

/** One the signed-in Ditto window says there is. */
export interface LauncherScope {
  id: string
  kind: ScopeKind
  name: string
  /** The agent asked by default there. Empty when it has no main agent. */
  main: string
  /** The Space open in Ditto is in it, so Ditto's own search covers it. */
  open: boolean
}

/** What the person chose for one. Kept on this Mac. */
export interface SavedScope {
  kind: ScopeKind
  name: string
  main: string
  color: ScopeColor
  /** An Electron accelerator, or null for none. */
  shortcut: string | null
}

export interface ShownScope extends LauncherScope {
  color: ScopeColor
  shortcut: string | null
  /** False when another app has its shortcut. */
  shortcutActive: boolean
}

export interface ScopePatch {
  id: string
  color?: ScopeColor
  shortcut?: string | null
}

const MAX_SCOPES = 300

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : ""
const isKind = (value: unknown): value is ScopeKind =>
  value === "space" || value === "org" || value === "account"
export const isScopeColor = (value: unknown): value is ScopeColor =>
  SCOPE_COLORS.includes(value as ScopeColor)

function parseScope(value: unknown): Omit<LauncherScope, "id" | "open"> | null {
  const row = (value ?? {}) as Record<string, unknown>
  const name = text(row.name, 200).trim()
  if (!name || !isKind(row.kind)) return null
  return { kind: row.kind, name, main: text(row.main, 1024) }
}

export function parseScopes(value: unknown): LauncherScope[] {
  const found = new Map<string, LauncherScope>()
  for (const raw of Array.isArray(value) ? value.slice(0, MAX_SCOPES) : []) {
    const id = text((raw as { id?: unknown } | null)?.id, 1024)
    const scope = parseScope(raw)
    if (!id || id === EVERYWHERE || !scope) continue
    found.set(id, { id, ...scope, open: (raw as LauncherScope).open === true })
  }
  return [...found.values()]
}

/** Saved ones, without any that share a shortcut. */
export function parseSavedScopes(
  entries: readonly [string, unknown][]
): Record<string, SavedScope> {
  const saved: Record<string, SavedScope> = {}
  const taken = new Set<string>()
  for (const [id, raw] of entries.slice(-MAX_SCOPES)) {
    const scope = parseScope(raw)
    const { color, shortcut } = (raw ?? {}) as Record<string, unknown>
    if (!scope || !isScopeColor(color)) continue
    const own = isAccelerator(shortcut) && !taken.has(shortcut)
    if (own) taken.add(shortcut)
    saved[id] = { ...scope, color, shortcut: own ? shortcut : null }
  }
  return saved
}

/**
 * What is saved, brought up to date with what there is now. Each new one gets
 * the color fewest of the others have. Returns the same object when nothing
 * changed. Those that are gone stay: an account may only be signed out.
 */
export function adoptScopes(
  saved: Record<string, SavedScope>,
  live: readonly LauncherScope[]
): Record<string, SavedScope> {
  let next = saved
  for (const { id, kind, name, main } of live) {
    const old = next[id]
    if (old?.kind === kind && old.name === name && old.main === main) continue
    next = {
      ...next,
      [id]: {
        kind,
        name,
        main,
        color: old?.color ?? freeColor(next),
        shortcut: old?.shortcut ?? null,
      },
    }
  }
  return next
}

function freeColor(saved: Record<string, SavedScope>): ScopeColor {
  // An organization or account shares a color with another only once all are
  // taken, however many Spaces there are. One that is signed out keeps its own.
  const uses = (color: ScopeColor) =>
    Object.values(saved)
      .filter((scope) => scope.color === color)
      .reduce((sum, { kind }) => sum + (kind === "space" ? 1 : 1000), 0)
  return SCOPE_COLORS.reduce((best, color) =>
    uses(color) < uses(best) ? color : best
  )
}

/**
 * The ones to choose from. One with a shortcut is there even before Ditto has
 * opened, so its shortcut always goes to the same place.
 */
export function shownScopes(
  live: readonly LauncherScope[],
  saved: Record<string, SavedScope>,
  active: ReadonlySet<string>
): ShownScope[] {
  const known = new Set(live.map(({ id }) => id))
  const absent = Object.entries(saved)
    .filter(([id, { shortcut }]) => shortcut && !known.has(id))
    .map(([id, { kind, name, main }]) => ({
      id,
      kind,
      name,
      main,
      open: false,
    }))
  return [...live, ...absent].map((scope) => {
    const { color, shortcut } = saved[scope.id] ?? {
      color: SCOPE_COLORS[0],
      shortcut: null,
    }
    return {
      ...scope,
      color,
      shortcut,
      shortcutActive: shortcut !== null && active.has(shortcut),
    }
  })
}

/** The agents in it, with the one it asks by default as the main one. */
export const agentsIn = (
  agents: readonly LauncherAgent[],
  scope: LauncherScope | null
): LauncherAgent[] =>
  agents
    .filter((agent) => agent.scopes.includes(scope?.id ?? EVERYWHERE))
    .map((agent) =>
      scope
        ? { ...agent, main: agent.id === scope.main, elsewhere: false }
        : agent
    )

const MODIFIERS = [
  ["Control", "⌃"],
  ["Alt", "⌥"],
  ["Shift", "⇧"],
  ["Command", "⌘"],
] as const
const KEYS: Record<string, string> = {
  Space: "Space",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
}
const F_KEY = /^F([1-9]|1\d)$/
const isKey = (key: string) =>
  /^[A-Z0-9]$/.test(key) || F_KEY.test(key) || Object.values(KEYS).includes(key)

/**
 * A shortcut that can be taken from every app. ⌘ and one key is what apps use
 * for their own, such as Copy, so that needs another modifier. ⌃
 * and a letter is what terminals use, such as ⌃C to stop a command.
 */
export function isAccelerator(value: unknown): value is string {
  if (typeof value !== "string") return false
  const parts = value.split("+")
  const key = parts.pop()!
  const order = MODIFIERS.map(([name]) => name as string)
  const at = parts.map((part) => order.indexOf(part))
  if (!isKey(key) || at.some((index, i) => index <= (at[i - 1] ?? -1)))
    return false
  if (F_KEY.test(key)) return true
  if (parts.includes("Alt")) return true
  if (parts.includes("Control")) return parts.length > 1 || !/^[A-Z]$/.test(key)
  return parts.includes("Command") && (key === "Space" || parts.length > 1)
}

/** The keys being pressed, which may not make a shortcut that can be used. */
export function acceleratorOf(event: {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}): string | null {
  // The key, not what it types: ⌥1 types "¡".
  const key =
    /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1] ??
    KEYS[event.code] ??
    (F_KEY.test(event.code) ? event.code : null)
  if (!key) return null
  const held = [event.ctrlKey, event.altKey, event.shiftKey, event.metaKey]
  return [
    ...MODIFIERS.filter((_, index) => held[index]).map(([name]) => name),
    key,
  ].join("+")
}

/** "Alt+1" as "⌥ 1". */
export function acceleratorLabel(accelerator: string): string {
  const parts = accelerator.split("+")
  const key = parts.pop()!
  const signs = parts.map(
    (part) => MODIFIERS.find(([name]) => name === part)?.[1] ?? part
  )
  return [signs.join(""), key].filter(Boolean).join(" ")
}
