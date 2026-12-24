import { LOCALE_STORAGE_KEY } from "@/i18n"

/** Most languages a dictation request names; more only dilutes detection. */
const MAX_SPEECH_LANGUAGES = 5

function baseLanguage(tag: string | null | undefined): string | null {
  const base = (tag ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? ""
  return /^[a-z]{2,3}$/.test(base) ? base : null
}

function readPersistedLocale(): string | null {
  try {
    return typeof localStorage === "undefined"
      ? null
      : localStorage.getItem(LOCALE_STORAGE_KEY)
  } catch {
    return null
  }
}

/**
 * The languages this user is expected to speak, as ISO-639 base codes with the
 * primary first: the app language they picked, then their browser languages,
 * then the active app language.
 *
 * Dictation sends these so speech-to-text keeps detection inside languages the
 * user actually uses. Without them, muffled earbud audio was auto-detected as
 * Spanish or German and the assistant replied in that language (FB-106,
 * backend#5222). A user can still dictate in any language listed here.
 */
export function getSpeechLanguages(
  nav:
    | Pick<Navigator, "language" | "languages">
    | undefined = typeof navigator === "undefined" ? undefined : navigator,
  persistedLocale: string | null = readPersistedLocale(),
  documentLang: string | null = typeof document === "undefined"
    ? null
    : document.documentElement.lang
): string[] {
  const candidates = [
    persistedLocale,
    ...(nav?.languages?.length ? nav.languages : [nav?.language]),
    documentLang,
  ]
  const out: string[] = []
  for (const candidate of candidates) {
    const base = baseLanguage(candidate)
    if (base && !out.includes(base)) out.push(base)
    if (out.length === MAX_SPEECH_LANGUAGES) break
  }
  return out
}
