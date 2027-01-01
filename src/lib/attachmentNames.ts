import { msg, type useT } from "@/i18n"

const MAX_LISTED = 3
const MAX_NAME_LENGTH = 48

/** Cut the middle of a long name, so that its ending stays readable. */
const shortName = (name: string) => {
  const characters = Array.from(name)
  if (characters.length <= MAX_NAME_LENGTH) return name
  return `${characters.slice(0, 32).join("")}…${characters.slice(-15).join("")}`
}

/** File names for a notice: the first three, then how many more there are. */
export function fileNamesForNotice(
  files: readonly Pick<File, "name">[],
  t: ReturnType<typeof useT>
): string {
  const names = files.slice(0, MAX_LISTED).map((file) => shortName(file.name))
  const rest = files.length - names.length
  if (rest > 0) names.push(t(msg("{{count}} more"), { count: rest }))
  return names.join(", ")
}

/**
 * Whether an attachment sent as Markdown really is Markdown. Plain text
 * (".txt", ".log", ".ini") is sent as Markdown too and keeps its own name.
 * A name without an ending is Markdown that was written or pasted here.
 */
export function isMarkdownFilename(name: string | undefined): boolean {
  const extension = /\.([a-z][a-z0-9]*)$/i.exec(name ?? "")?.[1]
  return !extension || /^(?:md|mdx|mkd|mdown|markdown)$/i.test(extension)
}
