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

export function parseDittoLink(href?: string | null): ParsedDittoLink | null {
  if (!href) return null

  let url: URL
  try {
    url = new URL(href)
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
