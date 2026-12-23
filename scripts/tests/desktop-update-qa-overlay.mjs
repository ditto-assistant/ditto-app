// Runs only in the disposable CI checkout. Nothing it generates is committed or
// uploaded: the signed QA apps are deliberately not distributable builds.
import { readFileSync, writeFileSync } from "node:fs"

const replace = (path, from, to) => {
  const source = readFileSync(path, "utf8")
  if (source.split(from).length !== 2)
    throw new Error(`QA patch mismatch: ${path}`)
  writeFileSync(path, source.replace(from, to))
}
const port = "39784"
replace(
  "desktop/update.ts",
  '"https://api.github.com/repos/ditto-assistant/ditto-desktop-releases/releases/latest"',
  `"http://127.0.0.1:${port}/latest"`
)
replace(
  "desktop/update.ts",
  "options.appOrigin !== BUNDLED_APP_ORIGIN",
  `options.appOrigin !== "http://127.0.0.1:${port}"`
)
replace(
  "desktop/update.ts",
  'import { selectUpdateRelease } from "./updateRelease"',
  'import { selectUpdateRelease } from "./updateRelease"\nimport { qaMessageBox, qaInit, qaRetry, qaError } from "./qaUpdateHarness"'
)
replace(
  "desktop/update.ts",
  "  let updater: MacUpdater | NsisUpdater | undefined",
  "  qaInit()\n  const originalLogError = options.logError\n  options.logError = (message, error) => { qaError(message, error); originalLogError(message, error) }\n  let updater: MacUpdater | NsisUpdater | undefined"
)
replace(
  "desktop/update.ts",
  "  setTimeout(() => void run(false),",
  "  qaRetry(() => void run(true))\n  setTimeout(() => void run(false),"
)
const path = "desktop/update.ts"
let update = readFileSync(path, "utf8")
if ((update.match(/dialog\.showMessageBox/g) || []).length < 4)
  throw new Error("QA dialog patch mismatch")
update = update
  .replaceAll("dialog.showMessageBox", "qaMessageBox")
  .replace("30_000).unref()", "500).unref()")
writeFileSync(path, update)
replace(
  "desktop/updateRelease.ts",
  '"https://github.com/ditto-assistant/ditto-desktop-releases/releases/download"',
  `"http://127.0.0.1:${port}/download"`
)
replace(
  "electron-builder.yml",
  "appId: ai.omniaura.ditto.desktop",
  "appId: ai.omniaura.ditto.desktop.updateqa"
)
writeFileSync(
  "desktop/qaUpdateHarness.ts",
  `
import { app } from "electron"
import { appendFileSync, existsSync, unlinkSync } from "node:fs"
import { join } from "node:path"
const dir = process.env.DITTO_UPDATE_QA_DIR!
const record = (event: string) => appendFileSync(join(dir, "events.jsonl"), JSON.stringify({event, version: app.getVersion()}) + "\\n")
export function qaError(message: string, error: unknown) { appendFileSync(join(dir, "events.jsonl"), JSON.stringify({event:"error", message, detail:String(error)}) + "\\n") }
const wait = async (name: string) => { while (!existsSync(join(dir, name))) await new Promise(resolve => setTimeout(resolve, 100)) }
export function qaInit() { record("started") }
export function qaRetry(check: () => void) { setInterval(() => { const file=join(dir,"retry"); if (existsSync(file)) { unlinkSync(file); check() } }, 100).unref() }
export async function qaMessageBox(options: { message?: string; [key: string]: unknown }) {
  record(options.message || "unknown")
  if (options.message?.includes("is available")) { await wait("consent"); return { response: 1 } }
  if (options.message === "Update ready") { await wait("quit"); setImmediate(() => app.quit()) }
  return { response: 0 }
}
`
)
