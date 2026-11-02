/**
 * Returns true if a file matches a comma-separated HTML `accept` list of
 * extensions (e.g. ".zip,.jex") or MIME types. An empty list accepts anything.
 *
 * Used to reject a single dropped non-archive file (e.g. a stray .pdf) that the
 * folder-import path would otherwise upload as-is, bypassing the note filter.
 */
export function fileMatchesAccept(file: File, accept: string): boolean {
  const tokens = accept
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  if (tokens.length === 0) return true
  const name = file.name.toLowerCase()
  const type = file.type.toLowerCase()
  return tokens.some((t) => (t.startsWith(".") ? name.endsWith(t) : type === t))
}
