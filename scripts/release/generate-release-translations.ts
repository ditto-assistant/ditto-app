/** Trusted publish-job runner. No agent code or GitHub write token here. */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { reuseReleaseTranslations } from "./reuse-release-translations"
import { prepareReleaseI18n } from "./prepare-release-i18n"

const tools = resolve(process.argv[2])
const configFile = "solid-translate.config.json"
const original = readFileSync(configFile, "utf8")
const cli = join(tools, "node_modules/solid-translate/dist/cli.js")
const run = (command: string, capture = false) => {
  const result = spawnSync(
    process.execPath,
    [cli, command, ...(capture ? ["--json"] : [])],
    {
      encoding: "utf8",
      stdio: capture ? "pipe" : "inherit",
      timeout: 25 * 60_000,
      // check --json includes every source key and can exceed Node's 1 MiB
      // default even before the first release-note backfill is translated.
      maxBuffer: 16 * 1024 * 1024,
    }
  )
  if (result.error) throw result.error
  return result
}
const checkReport = () => {
  const check = run("check", true)
  if (![0, 1].includes(check.status ?? -1))
    throw new Error(`Translation check failed: ${check.stderr}`)
  let report
  try {
    report = JSON.parse(check.stdout)
  } catch {
    throw new Error(
      `Translation check produced no JSON report (exit ${check.status}): ${check.stderr}`
    )
  }
  if (!report || typeof report.fresh !== "boolean")
    throw new Error("Invalid translation freshness report")
  return { fresh: report.fresh as boolean, status: check.status }
}
try {
  prepareReleaseI18n()
  const report = checkReport()
  if (!report.fresh) {
    if (process.env.DITTO_TRANSLATE_KEY) {
      writeFileSync(
        configFile,
        JSON.stringify({
          ...JSON.parse(original),
          provider: "openai-compatible",
          baseURL: "https://router.heyditto.ai/v1",
          apiKeyEnv: "DITTO_TRANSLATE_KEY",
          model: "translation",
        })
      )
    }
    if (run("extract").status !== 0) throw new Error("Source extraction failed")
    const cache = process.env.RELEASE_TRANSLATION_CACHE
    if (cache && existsSync(cache))
      console.log(
        `Reused ${reuseReleaseTranslations(JSON.parse(readFileSync(cache, "utf8")))} verified translation values`
      )
    // A complete cache needs no provider. Partial caches leave real gaps for
    // solid-translate's per-locale incremental scheduler.
    const cached = checkReport()
    // The library owns bounded retries/splits. Never repeat the entire run
    // four times, which retranslates successful locales for failed keys.
    if (!cached.fresh && run("translate").status !== 0)
      throw new Error("Translation incomplete; refusing to publish")
    const final = checkReport()
    if (final.status !== 0 || !final.fresh)
      throw new Error("Generated translations are stale")
  }
} finally {
  // Provider routing is job-local and must never enter the generated PR.
  writeFileSync(configFile, original)
}
