/**
 * Feature flags as the simulated backend answers them.
 *
 * Every seeded flag is on; `set({ key: false })` turns one off (or back on)
 * for this tab so the off-states can be seen and tested. The overrides are
 * kept in sessionStorage, so a reload boots with the same flags — which is how
 * a cold start with a flag off is tested (nothing may flash and vanish).
 */

export interface SimFlagStoreOptions {
  /** sessionStorage key the overrides persist under. */
  storageKey?: string
  /**
   * Only these flags may be set (the app's real flag registry). Setting an
   * unknown key throws, so a recording can never show a flag that does not
   * exist. Omit to accept any key.
   */
  registry?: readonly string[]
  /** Storage to persist in. Defaults to `globalThis.sessionStorage`. */
  storage?: () => Storage | undefined
}

export interface SimFlagStore {
  /** Turn flags off or back on. Merges into what was set before. */
  set(flags: Record<string, boolean>): void
  /** Every flag back on, and the stored overrides removed. */
  reset(): void
  /** The flags as set by hand, over the seeded ones. */
  overrides(): Readonly<Record<string, boolean>>
  /** A flag as the simulated backend sees it: on unless turned off. */
  isOn(key: string): boolean
  /**
   * Every flag's effective state: each registry key with `isOn`, or (without
   * a registry) the overrides alone, since unlisted flags are on.
   */
  effective(): Readonly<Record<string, boolean>>
}

export const DEFAULT_FLAGS_STORAGE_KEY = "ditto-simulator-flags"

export function createFlagStore(
  options: SimFlagStoreOptions = {}
): SimFlagStore {
  const key = options.storageKey ?? DEFAULT_FLAGS_STORAGE_KEY
  const storage = options.storage ?? (() => globalThis.sessionStorage)
  const registry = options.registry ? new Set(options.registry) : undefined
  let overrides: Record<string, boolean> | undefined

  const load = (): Record<string, boolean> => {
    if (overrides) return overrides
    overrides = {}
    try {
      const stored: unknown = JSON.parse(storage()?.getItem(key) ?? "{}")
      if (stored && typeof stored === "object" && !Array.isArray(stored))
        for (const [flag, value] of Object.entries(stored))
          // A flag removed from the registry since it was stored is dropped.
          if (typeof value === "boolean" && (!registry || registry.has(flag)))
            overrides[flag] = value
    } catch {
      // No storage, or nothing readable in it: no overrides.
    }
    return overrides
  }

  return {
    set(flags) {
      if (registry) {
        const unknown = Object.keys(flags).filter((flag) => !registry.has(flag))
        if (unknown.length > 0)
          throw new Error(
            `[sim-runtime] unknown flag(s): ${unknown.join(", ")}. Only flags from the app's registry can be set.`
          )
      }
      overrides = { ...load(), ...flags }
      try {
        storage()?.setItem(key, JSON.stringify(overrides))
      } catch {
        // Kept in memory for this page.
      }
    },
    reset() {
      overrides = {}
      try {
        storage()?.removeItem(key)
      } catch {
        // Nothing stored.
      }
    },
    overrides: () => load(),
    isOn: (flag) => load()[flag] !== false,
    effective: () => {
      const current = load()
      if (!registry) return { ...current }
      return Object.fromEntries(
        [...registry].map((flag) => [flag, current[flag] !== false])
      )
    },
  }
}
