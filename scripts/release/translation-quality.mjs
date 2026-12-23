/**
 * Deterministic quality guards for generated release-notes translations.
 *
 * Catches concrete LLM translation corruptions (foreign-script bleed such as
 * Cyrillic inside zh-CN or CJK inside de, broken/invented placeholders) before
 * publication or cache reuse, and strictly parses single-key suggestion blocks
 * from trusted Ditto Review bot comments.
 */

const CJK_IDEOGRAPH = /\p{Script=Han}/u
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const HANGUL = /\p{Script=Hangul}/u

const LATIN_LOCALES = new Set(["es", "fr", "de", "it", "pt-BR"])
const CJK_PLURAL_EXEMPT_LOCALES = new Set(["ja", "ko", "zh-CN"])
const PLACEHOLDER = /\{\{[a-zA-Z0-9_]+\}\}|\{[a-zA-Z0-9_]+\}/g

const SCRIPT_RULES = [
  { name: "Cyrillic", pattern: /\p{Script=Cyrillic}/u },
  { name: "Arabic", pattern: /\p{Script=Arabic}/u },
  { name: "Hebrew", pattern: /\p{Script=Hebrew}/u },
  { name: "Thai", pattern: /\p{Script=Thai}/u },
  { name: "Devanagari", pattern: /\p{Script=Devanagari}/u },
]

/**
 * Returns a concise defect description for a translated target string, or null
 * when it passes deterministic quality checks.
 *
 * @param {string} locale
 * @param {string} source
 * @param {unknown} value
 * @returns {string | null}
 */
export function translationValueProblem(locale, source, value) {
  if (typeof value !== "string" || value.trim().length === 0)
    return "blank translation"
  if (typeof source !== "string") return "missing source text"

  for (const rule of SCRIPT_RULES) {
    if (rule.pattern.test(value) && !rule.pattern.test(source))
      return `unexpected ${rule.name} script in ${locale} translation`
  }

  if (LATIN_LOCALES.has(locale)) {
    if (CJK_IDEOGRAPH.test(value) && !CJK_IDEOGRAPH.test(source))
      return `unexpected CJK characters in ${locale} translation`
    if (KANA.test(value) && !KANA.test(source))
      return `unexpected Japanese kana in ${locale} translation`
    if (HANGUL.test(value) && !HANGUL.test(source))
      return `unexpected Korean Hangul in ${locale} translation`
  } else if (locale === "ja") {
    if (HANGUL.test(value) && !HANGUL.test(source))
      return "unexpected Korean Hangul in ja translation"
  } else if (locale === "ko") {
    if (KANA.test(value) && !KANA.test(source))
      return "unexpected Japanese kana in ko translation"
  } else if (locale === "zh-CN") {
    if (KANA.test(value) && !KANA.test(source))
      return "unexpected Japanese kana in zh-CN translation"
    if (HANGUL.test(value) && !HANGUL.test(source))
      return "unexpected Korean Hangul in zh-CN translation"
  }

  const sourcePlaceholders = new Set(source.match(PLACEHOLDER) ?? [])
  const targetPlaceholders = new Set(value.match(PLACEHOLDER) ?? [])

  for (const placeholder of targetPlaceholders) {
    if (!sourcePlaceholders.has(placeholder))
      return `unexpected placeholder ${placeholder} in ${locale} translation`
  }

  for (const placeholder of sourcePlaceholders) {
    // Allow only a trailing numeric plural suffix (e.g. `file{2}`) to be
    // omitted in CJK locales that have no plural suffix; require every other
    // named and positional placeholder in all target locales.
    const isExemptCjkPluralSuffix =
      placeholder === "{2}" &&
      CJK_PLURAL_EXEMPT_LOCALES.has(locale) &&
      /[A-Za-z]\{2\}/.test(source)
    if (!isExemptCjkPluralSuffix && !targetPlaceholders.has(placeholder))
      return `missing placeholder ${placeholder} in ${locale} translation`
  }

  return null
}

/**
 * Scan target locale catalogs against the source catalog.
 *
 * @param {Record<string, string>} sourceCatalog
 * @param {Record<string, Record<string, unknown>>} targetCatalogs
 * @param {Record<string, Iterable<string>>} [keysByLocale]
 * @returns {{ locale: string, key: string, reason: string }[]}
 */
export function findTranslationQualityIssues(
  sourceCatalog,
  targetCatalogs,
  keysByLocale
) {
  const issues = []
  for (const [locale, catalog] of Object.entries(targetCatalogs)) {
    if (!catalog || typeof catalog !== "object" || Array.isArray(catalog))
      continue
    const keys = keysByLocale?.[locale]
      ? [...keysByLocale[locale]]
      : Object.keys(sourceCatalog)
    for (const key of keys) {
      if (!Object.hasOwn(sourceCatalog, key)) continue
      if (!Object.hasOwn(catalog, key)) continue
      const reason = translationValueProblem(
        locale,
        sourceCatalog[key],
        catalog[key]
      )
      if (reason) issues.push({ locale, key, reason })
    }
  }
  return issues
}

/**
 * Extract the JSON property key defined on a 1-based line of a formatted
 * locale JSON file (e.g. `  "Some key": "Some value",`).
 *
 * @param {string} rawJson
 * @param {number | null | undefined} line
 * @returns {string | null}
 */
export function localeKeyAtLine(rawJson, line) {
  if (typeof rawJson !== "string" || !Number.isSafeInteger(line) || line < 1)
    return null
  const lines = rawJson.split(/\r?\n/)
  const text = lines[line - 1]
  if (typeof text !== "string") return null
  const trimmed = text.trim().replace(/,\s*$/, "")
  if (!trimmed.startsWith('"')) return null
  try {
    const parsed = JSON.parse(`{${trimmed}}`)
    const entries = Object.entries(parsed)
    if (entries.length !== 1 || typeof entries[0][1] !== "string") return null
    return entries[0][0]
  } catch {
    return null
  }
}

/**
 * Strictly parse a single-key GitHub ```suggestion block from a trusted
 * Ditto Review bot comment on a locale JSON file. Fails closed on ambiguity,
 * multi-key edits, invalid JSON, or key mismatch.
 *
 * @param {string} commentBody
 * @param {string} expectedKey
 * @returns {string | null}
 */
export function parseBotTranslationSuggestion(commentBody, expectedKey) {
  if (typeof commentBody !== "string" || typeof expectedKey !== "string")
    return null
  const matches = [
    ...commentBody.matchAll(/```suggestion\r?\n([\s\S]*?)\r?\n```/g),
  ]
  if (matches.length !== 1) return null
  const block = matches[0][1].trim()
  // Only accept single-line property replacements to avoid structural edits.
  if (!block || /[\r\n]/.test(block)) return null
  const withoutComma = block.replace(/,\s*$/, "")
  try {
    const parsed = JSON.parse(`{${withoutComma}}`)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null
    const entries = Object.entries(parsed)
    if (entries.length !== 1) return null
    const [key, value] = entries[0]
    if (key !== expectedKey || typeof value !== "string" || !value.trim())
      return null
    return value
  } catch {
    return null
  }
}
