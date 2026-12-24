export type DittoLinkKind = "artifact" | "memory" | "subject"

interface ParsedDittoLink {
  kind: DittoLinkKind
  id: string
  agentId?: string
}

const supportedKinds = new Set<DittoLinkKind>(["artifact", "memory", "subject"])

const decodePart = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const isDittoLinkKind = (value: string): value is DittoLinkKind =>
  supportedKinds.has(value as DittoLinkKind)

/**
 * A model sometimes writes `https://` in front of a Ditto link
 * (`https://ditto://artifact/…`, FB-148). No web page lives at that address,
 * so it is read as the Ditto link it was meant to be.
 */
const webSchemeBeforeDittoLink = /^\s*https?:\/\/(?=ditto:)/i

export function parseDittoLink(href?: string | null): ParsedDittoLink | null {
  if (!href) return null

  let url: URL
  try {
    url = new URL(href.replace(webSchemeBeforeDittoLink, ""))
  } catch {
    return null
  }

  if (url.protocol !== "ditto:") return null

  const host = decodePart(url.hostname).toLowerCase()
  const pathParts = url.pathname
    .split("/")
    .filter(Boolean)
    .map((part) => decodePart(part))

  const kindCandidate = host || pathParts.shift()?.toLowerCase() || ""
  if (!isDittoLinkKind(kindCandidate)) return null

  if (kindCandidate === "artifact") {
    const artifactId = pathParts.at(-1) ?? ""
    if (!artifactId) return null
    return {
      kind: "artifact",
      id: artifactId,
      agentId: pathParts.length > 1 ? pathParts[0] : undefined,
    }
  }

  const id = pathParts[0] ?? ""
  if (!id) return null

  return {
    kind: kindCandidate,
    id,
  }
}

interface DittoLinkInCode {
  link: ParsedDittoLink
  /** The markdown label, when the code held a whole `[label](ditto://…)`. */
  label?: string
}

const markdownLinkInCode = /^\[([^[\]\n]+)\]\(\s*<?([^\s<>()]+)>?\s*\)$/
const bareLinkInCode = /^<?((?:https?:\/\/)?ditto:[^\s<>()]+)>?$/i

/**
 * The Ditto link a whole inline code span holds, so a model that wraps
 * `[label](ditto://artifact/…)` or a bare `ditto://…` in backticks still gives
 * the reader something to open (FB-148). Only a code span that is nothing
 * but the link counts, and a placeholder such as `{artifactID}` does not:
 * that is the format being explained, not a file.
 */
export function parseDittoLinkInCode(code: string): DittoLinkInCode | null {
  const text = code.trim()
  if (!text || text.length > 2048) return null
  const markdown = text.match(markdownLinkInCode)
  const href = markdown ? markdown[2] : text.match(bareLinkInCode)?.[1]
  if (!href || /[{}]/.test(href)) return null
  const link = parseDittoLink(href)
  if (!link) return null
  const label = markdown?.[1]?.trim()
  return label ? { link, label } : { link }
}
