/** Trusted publish-job runner. No agent code or GitHub write token here. */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { prepareReleaseI18n } from "./prepare-release-i18n"
import { reuseReleaseTranslations } from "./reuse-release-translations"
import { findTranslationQualityIssues } from "./translation-quality.mjs"

const MAX_QUALITY_REPAIR_PASSES = 2

export interface TranslationConfig {
  sourceLocale: string
  targetLocales: string[]
  localesDir?: string
}

/**
 * Remove keys with deterministic quality defects from their target catalogs and
 * the lockfile so solid-translate's incremental pass re-translates only those
 * entries cleanly. Returns the detected issues.
 */
export function purgeDefectiveTranslations(
  config: TranslationConfig,
  cwd = process.cwd()
): { locale: string; key: string; reason: string }[] {
  const dir = join(cwd, config.localesDir ?? "src/locales")
  const source = JSON.parse(
    readFileSync(join(dir, `${config.sourceLocale}.json`), "utf8")
  ) as Record<string, string>
  const targets: Record<string, Record<string, unknown>> = {}
  for (const locale of config.targetLocales) {
    const file = join(dir, `${locale}.json`)
    if (existsSync(file))
      targets[locale] = JSON.parse(readFileSync(file, "utf8")) as Record<
        string,
        unknown
      >
  }
  const issues = findTranslationQualityIssues(source, targets)
  if (!issues.length) return []

  const lockFile = join(dir, ".solid-translate.lock")
  const lock = existsSync(lockFile)
    ? (JSON.parse(readFileSync(lockFile, "utf8")) as {
        version: number
        sourceLocale: string
        keys: Record<string, unknown>
      })
    : null
  const dirtyLocales = new Set<string>()
  for (const { locale, key } of issues) {
    delete targets[locale]?.[key]
    dirtyLocales.add(locale)
    if (lock?.keys) delete lock.keys[key]
  }
  for (const locale of dirtyLocales) {
    writeFileSync(
      join(dir, `${locale}.json`),
      JSON.stringify(targets[locale], null, 2) + "\n"
    )
  }
  if (lock) {
    writeFileSync(lockFile, JSON.stringify(lock, null, 2) + "\n")
  }
  return issues
}

function readHeadCatalog(locale: string, cwd = process.cwd()) {
  try {
    return JSON.parse(
      execFileSync("git", ["show", `HEAD:src/locales/${locale}.json`], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
    ) as Record<string, unknown>
  } catch {
    return {}
  }
}

if (import.meta.main) {
  const tools = resolve(process.argv[2])
  const configFile = "solid-translate.config.json"
  const original = readFileSync(configFile, "utf8")
  const parsedConfig = JSON.parse(original) as TranslationConfig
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
  const configureProvider = () => {
    if (process.env.DITTO_TRANSLATE_KEY) {
      writeFileSync(
        configFile,
        JSON.stringify({
          ...parsedConfig,
          provider: "openai-compatible",
          baseURL: "https://router.heyditto.ai/v1",
          apiKeyEnv: "DITTO_TRANSLATE_KEY",
          model: "translation",
        })
      )
    }
  }
  try {
    prepareReleaseI18n()
    const report = checkReport()
    const preExistingIssues = purgeDefectiveTranslations(parsedConfig)
    if (preExistingIssues.length) {
      console.log(
        `Queued ${preExistingIssues.length} defective translation(s) for targeted repair: ${preExistingIssues.map((i) => `${i.locale}:${i.reason}`).join("; ")}`
      )
    }
    if (!report.fresh || preExistingIssues.length > 0) {
      configureProvider()
      if (run("extract").status !== 0)
        throw new Error("Source extraction failed")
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

      // Post-translation quality guard: if the LLM produced script bleed or
      // broken placeholders on any key, purge just those keys and re-translate.
      for (let pass = 1; pass <= MAX_QUALITY_REPAIR_PASSES; pass++) {
        const issues = purgeDefectiveTranslations(parsedConfig)
        if (!issues.length) break
        console.log(
          `Repair pass ${pass}/${MAX_QUALITY_REPAIR_PASSES} for ${issues.length} translation defect(s): ${issues.map((i) => `${i.locale} "${i.key.slice(0, 60)}" (${i.reason})`).join("; ")}`
        )
        if (run("translate").status !== 0)
          throw new Error(
            "Translation quality repair failed; refusing to publish"
          )
      }

      // Fail closed if any changed or newly added translation is still defective.
      const dir = parsedConfig.localesDir ?? "src/locales"
      const source = JSON.parse(
        readFileSync(join(dir, `${parsedConfig.sourceLocale}.json`), "utf8")
      ) as Record<string, string>
      const targets: Record<string, Record<string, unknown>> = {}
      const changedKeysByLocale: Record<string, string[]> = {}
      for (const locale of parsedConfig.targetLocales) {
        const current = JSON.parse(
          readFileSync(join(dir, `${locale}.json`), "utf8")
        ) as Record<string, unknown>
        targets[locale] = current
        const head = readHeadCatalog(locale)
        changedKeysByLocale[locale] = Object.keys(source).filter(
          (key) => current[key] !== head[key]
        )
      }
      const remaining = findTranslationQualityIssues(
        source,
        targets,
        changedKeysByLocale
      )
      if (remaining.length) {
        throw new Error(
          `Refusing to publish defective translations after ${MAX_QUALITY_REPAIR_PASSES} repair passes: ${remaining.map((i) => `${i.locale} (${i.reason})`).join("; ")}`
        )
      }

      const final = checkReport()
      if (final.status !== 0 || !final.fresh)
        throw new Error("Generated translations are stale")
    }
  } finally {
    // Provider routing is job-local and must never enter the generated PR.
    writeFileSync(configFile, original)
  }
}
