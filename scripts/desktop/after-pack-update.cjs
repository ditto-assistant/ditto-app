const { execFileSync } = require("node:child_process")
const { join } = require("node:path")

// electron-builder 26 enables NSAllowsArbitraryLoads for its Squirrel proxy.
// Keep its localhost exceptions, but do not disable ATS for arbitrary hosts.
// afterPack runs before signing, so the resulting Info.plist is signed.
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return
  const plist = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents",
    "Info.plist"
  )
  const buddy = "/usr/libexec/PlistBuddy"
  execFileSync(buddy, [
    "-c",
    "Set :NSAppTransportSecurity:NSAllowsArbitraryLoads false",
    plist,
  ])
  const value = execFileSync(
    buddy,
    ["-c", "Print :NSAppTransportSecurity:NSAllowsArbitraryLoads", plist],
    { encoding: "utf8" }
  ).trim()
  if (value !== "false")
    throw new Error("Desktop app must not allow arbitrary network loads")
  for (const key of [
    "NSAllowsLocalNetworking",
    "NSExceptionDomains:localhost:NSTemporaryExceptionAllowsInsecureHTTPLoads",
    "NSExceptionDomains:127.0.0.1:NSTemporaryExceptionAllowsInsecureHTTPLoads",
  ]) {
    const local = execFileSync(
      buddy,
      ["-c", `Print :NSAppTransportSecurity:${key}`, plist],
      { encoding: "utf8" }
    ).trim()
    if (local !== "true")
      throw new Error(`Desktop update proxy needs a loopback exception: ${key}`)
  }

  // On macOS, Castlabs EVS VMP signing must run BEFORE Apple Developer ID
  // codesign and notarization so codesign seals the generated `.sig` files
  // inside Ditto.app and Squirrel.Mac auto-updates validate cleanly.
  if (
    process.env.DITTO_DESKTOP_RELEASE === "true" &&
    process.env.DITTO_DESKTOP_MAC_SIGNING === "true"
  ) {
    const { runEvsVmpSign } = require("./evs-vmp-sign.cjs")
    runEvsVmpSign({ appOutDir: context.appOutDir, platform: "darwin" })
  }
}
