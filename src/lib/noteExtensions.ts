/** Extensions worth including from a notes folder. Everything else (images,
 * app config, attachments) is skipped so the upload stays small and the
 * server-side note parsers don't waste time on binaries. */
export const NOTE_EXTENSIONS = [
  ".md",
  ".markdown",
  ".mdx",
  ".txt",
  ".text",
] as const
