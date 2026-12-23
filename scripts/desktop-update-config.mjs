import { stringify } from "yaml"

/**
 * Builds the `desktop/runtime/update-config.yml` payload bundled into the
 * packaged Electron app. On signed Windows releases, `NsisUpdater` only
 * verifies Authenticode publisher identity when `publisherName` is present in
 * this runtime config file, so staging fails closed if it is missing.
 */
export function buildDesktopUpdateConfig({
  isWin,
  release,
  signing,
  publisherName,
}) {
  const trimmedPublisher =
    typeof publisherName === "string" ? publisherName.trim() : ""
  if (isWin && release && signing && !trimmedPublisher) {
    throw new Error(
      "Signed Windows release requires WIN_PUBLISHER_NAME for runtime Authenticode publisher verification."
    )
  }
  const updateConfig = {
    updaterCacheDirName: "ditto-desktop-updater",
  }
  if (isWin && release && signing) {
    updateConfig.publisherName = [trimmedPublisher]
  }
  return stringify(updateConfig)
}
