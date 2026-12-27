/**
 * Fail when a change adds untranslated UI strings.
 *
 * `bun run i18n:check` already reports catalog drift, but it is not on the PR
 * fast-gate and `main` currently has a known missing-string set. This ratchet
 * keeps that existing gap and rejects any new missing string.
 *
 *   bun run i18n:ratchet
 */
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export type TranslationCheckReport = {
  fresh: boolean
  lock: { missing: string[]; changed: string[]; orphaned: string[] }
  locales: Record<
    string,
    { missing: string[]; orphaned: string[]; fileExists: boolean }
  >
}

const baselinePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "i18n-missing-baseline.json"
)

export function collectMissingStrings(
  report: TranslationCheckReport
): string[] {
  const missing = new Set(report.lock.missing)
  for (const locale of Object.values(report.locales)) {
    for (const text of locale.missing) missing.add(text)
  }
  return [...missing].sort()
}

export function addedMissingStrings(
  current: string[],
  baseline: string[]
): string[] {
  const allowed = new Set(baseline)
  return current.filter((text) => !allowed.has(text)).sort()
}

export function loadBaseline(path = baselinePath): string[] {
  const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown
  if (
    !Array.isArray(parsed) ||
    parsed.some((item) => typeof item !== "string")
  ) {
    throw new Error(`${path} must be a JSON array of missing source strings`)
  }
  return parsed
}

export function parseTranslationCheckResult(result: {
  status: number | null
  stdout: string
  stderr: string
  error?: Error
}): TranslationCheckReport {
  if (result.error) {
    throw new Error(
      `i18n:check failed operationally: ${result.error.message}${
        result.stderr ? `\n${result.stderr}` : ""
      }`
    )
  }
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(
      `i18n:check failed operationally (exit ${result.status}): ${result.stderr}`
    )
  }
  let report: TranslationCheckReport
  try {
    report = JSON.parse(result.stdout) as TranslationCheckReport
  } catch (error) {
    throw new Error(
      `i18n:check exited ${result.status} without a parseable report: ${result.stderr}`,
      { cause: error }
    )
  }
  if (typeof report?.fresh !== "boolean" || !report.lock || !report.locales) {
    throw new Error("i18n:check --json did not return the expected report")
  }
  return report
}

export function readTranslationCheckReport(
  cwd = process.cwd()
): TranslationCheckReport {
  const result = spawnSync("bun", ["run", "i18n:check", "--json"], {
    cwd,
    encoding: "utf8",
    // check --json includes every source key and can exceed the 1 MiB default.
    maxBuffer: 32 * 1024 * 1024,
  })
  return parseTranslationCheckResult({
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  })
}

export function ratchetMissingStrings(
  report: TranslationCheckReport,
  baseline: string[]
): string[] {
  return addedMissingStrings(collectMissingStrings(report), baseline)
}

if (import.meta.main) {
  const added = ratchetMissingStrings(
    readTranslationCheckReport(),
    loadBaseline()
  )
  if (added.length === 0) {
    console.log("No new untranslated strings.")
    process.exit(0)
  }
  console.error(
    "New untranslated strings landed without catalog entries. Add translations for every locale (`bun run i18n:translate`) or reuse an existing translated msg() string. Existing gaps stay ratcheted in scripts/ci/i18n-missing-baseline.json."
  )
  for (const text of added) console.error(`- ${text}`)
  process.exit(1)
}
