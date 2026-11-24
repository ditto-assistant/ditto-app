/** Reuse verified, complete translations from an immutable generated PR. */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { translationValueProblem } from "./translation-quality.mjs"

type Entry = { source: string; hash: string; context?: string }
type Lock = {
  version: number
  sourceLocale: string
  keys: Record<string, Entry>
}
export interface RecoveryCache {
  recovery: {
    number: number
    head: string
    branch: string
    mode?: "regenerate" | "supersede"
  }
  config: { sourceLocale: string; targetLocales: string[] }
  translations: Record<string, unknown>
  /** Locale -> keys flagged by unresolved review threads that must be retranslated. */
  excludedTranslations?: Record<string, string[]>
  /** Locales with unmappable unresolved review threads: reuse no cached keys for these locales. */
  excludedLocales?: string[]
  /** Locale -> key -> verified single-key suggestion from Ditto Review bot. */
  suggestedTranslations?: Record<string, Record<string, string>>
}
const valid = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, 16)
const current = (entry: Entry | undefined, source: string) =>
  entry?.source === source && entry.hash === hash(source)

export function reuseReleaseTranslations(
  cache: RecoveryCache,
  cwd = process.cwd()
): number {
  const config = JSON.parse(
    readFileSync(join(cwd, "solid-translate.config.json"), "utf8")
  )
  if (cache.config.sourceLocale !== config.sourceLocale)
    throw new Error("Recovery source locale changed")
  const directory = join(cwd, config.localesDir ?? "src/locales")
  const read = (name: string) =>
    JSON.parse(readFileSync(join(directory, name), "utf8"))
  const source = read(`${config.sourceLocale}.json`) as Record<string, string>
  const lock = read(".solid-translate.lock") as Lock
  const old = cache.translations["src/locales/.solid-translate.lock"] as Lock
  if (!old) return 0 // Legacy notes-only PRs have no translation cache.
  if (
    old?.version !== 1 ||
    old.sourceLocale !== config.sourceLocale ||
    !old.keys
  )
    throw new Error("Invalid recovery translation lock")
  const targets = Object.fromEntries(
    config.targetLocales.map((locale: string) => [
      locale,
      existsSync(join(directory, `${locale}.json`))
        ? read(`${locale}.json`)
        : {},
    ])
  )
  const excludedLocales = new Set(cache.excludedLocales ?? [])
  const excludedByLocale = new Map<string, Set<string>>(
    Object.entries(cache.excludedTranslations ?? {}).map(([locale, keys]) => [
      locale,
      new Set(keys),
    ])
  )
  const candidateFor = (locale: string, key: string, text: string): unknown => {
    const suggested = cache.suggestedTranslations?.[locale]?.[key]
    if (
      valid(suggested) &&
      translationValueProblem(locale, text, suggested) === null
    )
      return suggested
    if (excludedLocales.has(locale) || excludedByLocale.get(locale)?.has(key))
      return undefined
    const raw = (
      cache.translations[`src/locales/${locale}.json`] as
        | Record<string, unknown>
        | undefined
    )?.[key]
    if (!valid(raw) || translationValueProblem(locale, text, raw) !== null)
      return undefined
    return raw
  }
  let reused = 0
  for (const [key, text] of Object.entries(source)) {
    const entry = old.keys[key]
    if (!valid(text) || !current(entry, text)) continue
    const mainEntry = lock.keys[key]
    if (mainEntry && mainEntry.context !== entry.context) continue
    const cached = Object.fromEntries(
      config.targetLocales.map((locale: string) => [
        locale,
        candidateFor(locale, key, text),
      ])
    )
    if (current(mainEntry, text)) {
      // Main wins. Repair only holes or entries failing quality checks; never
      // overwrite a clean, current main translation unless a verified bot
      // suggestion explicitly repairs a flagged defect.
      for (const locale of config.targetLocales) {
        const currentValue = targets[locale][key]
        const needsRepair =
          !valid(currentValue) ||
          translationValueProblem(locale, text, currentValue) !== null
        if (needsRepair && valid(cached[locale])) {
          targets[locale][key] = cached[locale]
          reused++
        }
      }
    } else if (
      config.targetLocales.every((locale: string) => valid(cached[locale]))
    ) {
      // Advance the shared lock only when every target is verified and clean.
      for (const locale of config.targetLocales) {
        targets[locale][key] = cached[locale]
        reused++
      }
      lock.keys[key] = {
        source: text,
        hash: hash(text),
        ...(entry.context === undefined ? {} : { context: entry.context }),
      }
    }
  }
  if (reused) {
    for (const [locale, values] of Object.entries(targets))
      writeFileSync(
        join(directory, `${locale}.json`),
        JSON.stringify(values, null, 2) + "\n"
      )
    writeFileSync(
      join(directory, ".solid-translate.lock"),
      JSON.stringify(lock, null, 2) + "\n"
    )
  }
  return reused
}
