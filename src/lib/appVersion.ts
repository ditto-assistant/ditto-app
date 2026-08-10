import { version as packageJsonVersion } from "../../package.json"

// Strict semver: X.Y.Z with numbers only (matches updateService validation).
const STRICT_SEMVER = /^\d+\.\d+\.\d+$/

const envVersion: string | undefined = import.meta.env.VITE_APP_VERSION

/**
 * The app version, resolved once at build time.
 *
 * semantic-release updates package.json and exposes the resolved version to
 * the production deploy as VITE_APP_VERSION (see the `release` job in
 * .github/workflows/firebase-hosting-merge.yml). Dev, preview, and simulator
 * builds leave it unset and read the same package.json version directly.
 */
export const APP_VERSION: string =
  typeof envVersion === "string" && STRICT_SEMVER.test(envVersion)
    ? envVersion
    : packageJsonVersion
