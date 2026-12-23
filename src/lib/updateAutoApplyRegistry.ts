/**
 * Dependency-free seam for shell subsystems (active streams, Live Mode, open
 * drawers/dialogs) to block silent background-resume service worker updates.
 *
 * Mirrors `draftFlushRegistry.ts`: `updateService.ts` runs during early boot
 * before providers mount and must not import Solid contexts or API clients.
 */

type AutoUpdateBlocker = () => boolean

const blockers = new Set<AutoUpdateBlocker>()

/**
 * Registers a predicate that returns true while an automatic update reload
 * would interrupt active user work. Returns an unregister callback.
 */
export const registerAutoUpdateBlocker = (
  blocker: AutoUpdateBlocker
): (() => void) => {
  blockers.add(blocker)
  return () => {
    blockers.delete(blocker)
  }
}

/** True when any registered subsystem says silent auto-apply must wait. */
export const hasAutoUpdateBlocker = (): boolean => {
  for (const blocker of blockers) {
    try {
      if (blocker()) return true
    } catch {
      // Fail safe: if a guard check throws, do not reload silently.
      return true
    }
  }
  return false
}
