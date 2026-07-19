import { version as packageJsonVersion } from "../../package.json"

// Strict semver: X.Y.Z with numbers only (matches updateService validation).
const STRICT_SEMVER = /^\d+\.\d+\.\d+$/

const envVersion: string | undefined = import.meta.env.VITE_APP_VERSION

/**
 * The app version, resolved once at build time.
 *
 * Production deploys inject VITE_APP_VERSION from the latest release tag cut
 * by semantic-release (see the `release` job in
 * .github/workflows/firebase-hosting-merge.yml). Dev, preview, and simulator
 * builds leave it unset and fall back to package.json's version, so their
 * behavior is unchanged.
 */
export const APP_VERSION: string =
  typeof envVersion === "string" && STRICT_SEMVER.test(envVersion)
    ? envVersion
    : packageJsonVersion

/**
 * True when moving from `previousVersion` to `currentVersion` changes the
 * major or minor component — i.e. anything larger than a patch-only bump.
 *
 * Used to gate the What's New auto-open: with per-merge semantic-release
 * bumps, most deploys are patches; auto-opening the modal for each one would
 * be fatiguing. Patch bumps skip the auto-open (manual open and the About tab
 * history are unaffected).
 *
 * Invalid versions return false (no auto-open).
 */
export function isMinorOrLargerUpdate(
  previousVersion: string,
  currentVersion: string
): boolean {
  if (
    !STRICT_SEMVER.test(previousVersion) ||
    !STRICT_SEMVER.test(currentVersion)
  ) {
    return false
  }
  const [prevMajor, prevMinor] = previousVersion.split(".").map(Number)
  const [currMajor, currMinor] = currentVersion.split(".").map(Number)
  return prevMajor !== currMajor || prevMinor !== currMinor
}
