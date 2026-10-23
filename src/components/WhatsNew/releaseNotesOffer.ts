import { VERSION_COMPONENTS_BY_VERSION } from "./versionsList"

/**
 * Release notes can reach users after the release itself: the deploy ships a
 * new tagged version immediately, while its What's New JSON lands later via
 * the reviewed release-notes PR (which keeps the same version). So the "Ditto
 * updated" notification may fire before there is anything to show.
 *
 * This decides when to offer the notes: right away when they exist, otherwise
 * remember the version and offer it once on a later load that has them.
 */

const PENDING_KEY = "whats-new-pending-version"

export interface ReleaseNotesOfferInput {
  /** This load is the first one on a newly installed version. */
  justUpdated: boolean
  currentVersion: string
  /** Version still waiting for notes, from a previous load. */
  pendingVersion: string | null
  hasNotes: (version: string) => boolean
}

export interface ReleaseNotesOffer {
  /** Show the "See what's new" call to action for currentVersion. */
  offer: boolean
  /** What to remember as still waiting for notes (null clears it). */
  pendingVersion: string | null
}

export function decideReleaseNotesOffer({
  justUpdated,
  currentVersion,
  pendingVersion,
  hasNotes,
}: ReleaseNotesOfferInput): ReleaseNotesOffer {
  const notesReady = hasNotes(currentVersion)
  if (justUpdated) {
    return notesReady
      ? { offer: true, pendingVersion: null }
      : { offer: false, pendingVersion: currentVersion }
  }
  if (pendingVersion === null) return { offer: false, pendingVersion: null }
  const order = currentVersion.localeCompare(pendingVersion, undefined, {
    numeric: true,
  })
  // A tab still on an older build must not clear a newer build's offer.
  if (order < 0) return { offer: false, pendingVersion }
  // A newer install superseded the pending version.
  if (order > 0) return { offer: false, pendingVersion: null }
  return notesReady
    ? { offer: true, pendingVersion: null }
    : { offer: false, pendingVersion }
}

export const hasReleaseNotes = (version: string): boolean =>
  version in VERSION_COMPONENTS_BY_VERSION

export function readPendingReleaseNotesVersion(): string | null {
  try {
    return localStorage.getItem(PENDING_KEY)
  } catch {
    return null
  }
}

/**
 * Stores `version` only if the stored value is still `expected`, the value the
 * decision was made from. Another tab may have stored a newer version since;
 * a decision based on the older value must not replace it.
 */
export function replacePendingReleaseNotesVersion(
  expected: string | null,
  version: string | null
): void {
  try {
    if (localStorage.getItem(PENDING_KEY) !== expected) return
    if (version === null) localStorage.removeItem(PENDING_KEY)
    else localStorage.setItem(PENDING_KEY, version)
  } catch {
    // Storage can be unavailable (private mode); the offer is best-effort.
  }
}
