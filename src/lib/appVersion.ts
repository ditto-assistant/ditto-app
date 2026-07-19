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
