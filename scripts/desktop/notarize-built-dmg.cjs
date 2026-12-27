// electron-builder artifactBuildCompleted hook (DITTO-2435).
//
// Notarize and staple the DMG as soon as it is built and signed. The update ZIP
// is still being compressed then, so Apple's check overlaps that work instead
// of starting after it. electron-builder waits for this hook and fails the
// build if it rejects.
const { spawn } = require("node:child_process")
const path = require("node:path")

const NOTARIZE = path.join(__dirname, "notarize-dmg.mjs")

module.exports = async function artifactBuildCompleted(
  { file },
  { script = NOTARIZE } = {}
) {
  if (!file?.endsWith(".dmg")) return
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, file], { stdio: "inherit" })
    child.on("error", () => reject(new Error("Could not run DMG notarization")))
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`DMG notarization failed (exit ${code})`))
    )
  })
}
