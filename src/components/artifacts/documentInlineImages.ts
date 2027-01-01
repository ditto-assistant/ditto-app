/** A picture within a line of Markdown, as the document editor keeps it. */
export interface InlineImage {
  src: string
  alt: string
  title: string | null
}

// Pictures travel through the line-by-line Markdown code as a number between
// these two characters, which it treats like a word. They are private-use
// characters that no keyboard types; `usesImageMarkers` finds a file with them.
const markerStart = "\uEFF1"
const markerEnd = "\uEFF2"
const marker = new RegExp(`${markerStart}(\\d+)${markerEnd}`, "g")

export const usesImageMarkers = (text: string): boolean =>
  text.includes(markerStart) || text.includes(markerEnd)

export const imageMarker = (index: number): string =>
  `${markerStart}${index}${markerEnd}`

export const replaceImageMarkers = (
  text: string,
  replace: (index: number) => string
): string => text.replace(marker, (_, index: string) => replace(Number(index)))

const imagePattern =
  /^!\[((?:\\[\s\S]|[^\\[\]]|\[(?:\\[\s\S]|[^\\[\]])*\])*)\]\([ \t]*(?:<((?:\\.|[^\\<>\n])*)>|((?:\\[^\s]|[^\\\s()<]|\((?:\\[^\s]|[^\\\s()])*\))(?:\\[^\s]|[^\\\s()]|\((?:\\[^\s]|[^\\\s()])*\))*))(?:\s+(?:"((?:\\[\s\S]|[^\\"])*)"|'((?:\\[\s\S]|[^\\'])*)'|\(((?:\\[\s\S]|[^\\()])*)\)))?\s*\)/

const unescapeMarkdown = (text: string): string =>
  text.replace(/\\([!-/:-@[-`{-~])/g, "$1")

/** Text of one line: a line break within it is a space in Markdown. */
const oneLine = (text: string): string =>
  unescapeMarkdown(text).replace(/\s*\n\s*/g, " ")

interface FoundImage {
  start: number
  raw: string
  image: InlineImage
}

/** The pictures in `markdown`, leaving out those in code or after a backslash. */
const findImages = (markdown: string): FoundImage[] => {
  const found: FoundImage[] = []
  let index = 0
  while (index < markdown.length) {
    const character = markdown[index]
    if (character === "\\") {
      index += 2
      continue
    }
    if (character === "`") {
      const run = /^`+/.exec(markdown.slice(index))![0]
      const rest = markdown.slice(index + run.length)
      const end = Array.from(rest.matchAll(/`+/g)).find(
        (match) => match[0].length === run.length
      )
      index += run.length + (end ? end.index + run.length : 0)
      continue
    }
    const match =
      character === "!" && markdown[index + 1] === "["
        ? imagePattern.exec(markdown.slice(index))
        : null
    // A blank line ends the paragraph, and with it anything left open.
    if (!match || /\n[ \t]*\n/.test(match[0])) {
      index += 1
      continue
    }
    const title = match[4] ?? match[5] ?? match[6]
    found.push({
      start: index,
      raw: match[0],
      image: {
        alt: oneLine(match[1]!),
        src: unescapeMarkdown(match[2] ?? match[3]!),
        title: title ? oneLine(title) : null,
      },
    })
    index += match[0].length
  }
  return found
}

/** `markdown` with a marker in place of every picture. */
export function markInlineImages(markdown: string): {
  text: string
  images: Array<{ raw: string; image: InlineImage }>
  /** The text is one picture and nothing else. */
  alone: boolean
} {
  const images = markdown.includes("![") ? findImages(markdown) : []
  let text = ""
  let end = 0
  images.forEach(({ start, raw }, index) => {
    text += markdown.slice(end, start) + imageMarker(index)
    end = start + raw.length
  })
  text += markdown.slice(end)
  return { text, images, alone: text.trim() === imageMarker(0) }
}

export const inlineImageMarkdown = ({
  src,
  alt,
  title,
}: InlineImage): string => {
  const label = alt.replace(/[\\[\]`]/g, "\\$&")
  // An address with spaces or a single bracket is written between < and >.
  const address = /^(?:[^\s()<>\\]|\([^\s()<>\\]*\))+$/.test(src)
    ? src
    : `<${src.replace(/[\\<>]/g, "\\$&")}>`
  const suffix = title ? ` "${title.replace(/[\\"]/g, "\\$&")}"` : ""
  return `![${label}](${address}${suffix})`
}

/**
 * Put the pictures back into the HTML made from marked text. Where the marker
 * ended up in code or in an attribute, its Markdown was text after all.
 */
export function insertInlineImages(
  root: HTMLElement,
  images: Array<{ raw: string; image: InlineImage }>
): void {
  const raw = (index: number) => images[index]?.raw ?? ""
  const texts: Text[] = []
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  for (const text of texts) {
    if (!usesImageMarkers(text.data)) continue
    if (text.parentElement?.closest("code,pre")) {
      text.data = replaceImageMarkers(text.data, raw)
      continue
    }
    const parts = text.data.split(marker)
    text.replaceWith(
      ...parts.flatMap((part, index): Array<string | HTMLElement> => {
        if (index % 2 === 0) return part ? [part] : []
        const { src, alt, title } = images[Number(part)]!.image
        const element = root.ownerDocument.createElement("img")
        element.dataset.documentInlineImage = ""
        element.dataset.markdownSrc = src
        element.alt = alt
        if (title) element.title = title
        return [element]
      })
    )
  }
  for (const element of root.querySelectorAll("*"))
    for (const { name, value } of Array.from(element.attributes))
      if (usesImageMarkers(value))
        element.setAttribute(name, replaceImageMarkers(value, raw))
}
