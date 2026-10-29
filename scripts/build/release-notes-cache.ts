/** Release JSON chunks have their own directory so PWA policy follows ownership. */
export const releaseNotesChunkFileName = (moduleId: string | null): string =>
  /\/components\/WhatsNew\/versions\/\d+\.\d+\.\d+\.json$/.test(moduleId ?? "")
    ? "assets/release-notes/[name]-[hash].js"
    : "assets/[name]-[hash].js"

/** Keep the installed version offline without downloading the entire archive. */
export const releaseNotesPrecache = <T extends { url: string }>(
  entries: T[],
  currentVersion: string
): T[] =>
  entries.filter(
    (entry) =>
      !entry.url.startsWith("assets/release-notes/") ||
      entry.url.startsWith(`assets/release-notes/${currentVersion}-`)
  )
