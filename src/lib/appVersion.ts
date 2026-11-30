// Public fork CI canary.
import { version as packageJsonVersion } from "../../package.json"

// Strict semver: X.Y.Z with numbers only (matches updateService validation).
const STRICT_SEMVER = /^\d+\.\d+\.\d+$/

const envVersion: string | undefined = import.meta.env.VITE_APP_VERSION

/**
 * The app version, resolved once at build time.
 *
 * Production deploys inject VITE_APP_VERSION from the newest release tag cut
 * by semantic-release (see the `release` job in
 * .github/workflows/firebase-hosting-merge.yml). Dev, preview, and simulator
 * builds leave it unset and fall back to package.json, which the release-notes
 * PR brings up to each tagged version.
 */
export const APP_VERSION: string =
  typeof envVersion === "string" && STRICT_SEMVER.test(envVersion)
    ? envVersion
    : packageJsonVersion
