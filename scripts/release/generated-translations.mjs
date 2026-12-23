/** Data-only scope shared by publication and the trusted auto-merge controller. */
import { createHash } from "node:crypto"
import { translationValueProblem } from "./translation-quality.mjs"
export function isTranslationFile(file, config) {
  // This controller is intentionally scoped to the app's current layout.
  // A directory migration needs an explicit scope/publisher update; it must
  // never turn an unrecognized catalog into an unchecked generated file.
  if (
    config.localesDir !== undefined &&
    !["src/locales", "./src/locales"].includes(config.localesDir)
  )
    throw new Error(
      "Release automation requires localesDir src/locales; update the publisher and merge scope together"
    )
  return (
    file === "src/locales/.solid-translate.lock" ||
    [config.sourceLocale, ...config.targetLocales].some(
      (locale) => file === `src/locales/${locale}.json`
    )
  )
}
const dictionary = (value) =>
  value &&
  !Array.isArray(value) &&
  typeof value === "object" &&
  Object.values(value).every(
    (text) => typeof text === "string" && text.trim().length > 0
  )

/**
 * @param {{ filename: string, status: string }[]} files
 * @param {Record<string, any>} contents
 * @param {{ sourceLocale: string, targetLocales: string[], localesDir?: string }} config
 * @param {Record<string, Record<string, unknown>> | null} [baseContents]
 */
export function translationProblem(
  files,
  contents,
  config,
  baseContents = null
) {
  const changed = files.filter((file) =>
    isTranslationFile(file.filename, config)
  )
  for (const file of changed) {
    if (!["added", "modified"].includes(file.status))
      return `invalid translation status: ${file.filename}`
    const value = contents[file.filename]
    if (file.filename.endsWith(".json") && !dictionary(value))
      return `invalid translation dictionary: ${file.filename}`
  }
  if (!changed.length) return null
  // Inspect all catalogs, including unchanged ones: a partial translation must
  // never auto-merge merely because its changed files look like valid JSON.
  const source = contents[`src/locales/${config.sourceLocale}.json`]
  const lock = contents["src/locales/.solid-translate.lock"]
  if (!dictionary(source) || !Object.keys(source).length)
    return "missing source catalog"
  if (
    lock?.version !== 1 ||
    lock.sourceLocale !== config.sourceLocale ||
    !lock.keys ||
    Array.isArray(lock.keys)
  )
    return "invalid translation lock"
  if (
    Object.keys(source).sort().join("\0") !==
    Object.keys(lock.keys).sort().join("\0")
  )
    return "source and lock keys differ"
  for (const [key, text] of Object.entries(source)) {
    const entry = lock.keys[key]
    if (
      !entry ||
      entry.source !== text ||
      entry.hash !==
        createHash("sha256").update(text).digest("hex").slice(0, 16) ||
      Object.keys(entry).some(
        (field) => !["hash", "source", "context"].includes(field)
      ) ||
      (entry.context !== undefined && typeof entry.context !== "string")
    )
      return `invalid translation lock entry: ${key}`
  }
  for (const locale of config.targetLocales) {
    const filename = `src/locales/${locale}.json`
    const target = contents[filename]
    if (
      !dictionary(target) ||
      Object.keys(target).length !== Object.keys(source).length ||
      Object.keys(source).some((key) => !Object.hasOwn(target, key))
    )
      return `incomplete translation catalog: ${locale}`
    // When the caller supplies base catalogs (e.g. publish-time check against
    // HEAD), reject quality defects in any newly added or modified entry so
    // corrupted translations never open a doomed PR.
    if (baseContents) {
      const baseTarget = baseContents[filename] ?? {}
      for (const [key, text] of Object.entries(source)) {
        if (baseTarget[key] === target[key]) continue
        const quality = translationValueProblem(locale, text, target[key])
        if (quality) return `invalid translation (${locale}): ${quality}`
      }
    }
  }
  return null
}
