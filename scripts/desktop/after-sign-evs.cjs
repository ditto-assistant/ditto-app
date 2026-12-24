"use strict"

const { runEvsVmpSign } = require("./evs-vmp-sign.cjs")

// On Windows, Castlabs EVS VMP signing must run AFTER Authenticode signing of
// win-unpacked/Ditto.exe and BEFORE NSIS packages the installer so the
// Authenticode signature remains intact for NsisUpdater verification.
module.exports = async function afterSign(context) {
  if (context?.electronPlatformName !== "win32") return
  if (
    process.env.DITTO_DESKTOP_RELEASE !== "true" ||
    process.env.DITTO_DESKTOP_WIN_SIGNING !== "true"
  ) {
    return
  }
  runEvsVmpSign({ appOutDir: context.appOutDir, platform: "win32" })
}
