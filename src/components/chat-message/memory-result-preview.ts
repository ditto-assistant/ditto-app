interface MemoryPreviewInput {
  title?: string
  description?: string
  content?: string
  prompt?: string
  response?: string
  summary?: string
  preview?: string
}

interface MemoryPreview {
  title: string
  detail?: string
}

const GENERIC_TITLES = new Set(["memory", "memory pair", "untitled"])
const USER_PREFIX = /^(?:user|you):\s*/i
const DITTO_PREFIX = /^(?:ditto|assistant):\s*/i

function cleanMemoryText(value: string | undefined): string {
  if (!value) return ""

  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]\s)\s*/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function truncateAtWord(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value

  const slice = value.slice(0, maxLength + 1)
  const lastSpace = slice.lastIndexOf(" ")
  const end = lastSpace > maxLength * 0.6 ? lastSpace : maxLength
  return `${slice.slice(0, end).trimEnd()}…`
}

function looksLikeIdentifier(value: string): boolean {
  const normalized = value.replace(/^memory\s+/i, "").trim()
  return (
    /^[a-f\d]{8,}$/i.test(normalized) ||
    /^[a-f\d]{8}-[a-f\d-]{20,}$/i.test(normalized) ||
    (/^[a-z\d_-]{12,}$/i.test(normalized) && /\d/.test(normalized))
  )
}

/** A memory's title, or "" when it is a placeholder or an id. */
export function usefulTitle(value: string | undefined): string {
  const cleaned = cleanMemoryText(value)
  if (
    !cleaned ||
    GENERIC_TITLES.has(cleaned.toLowerCase()) ||
    looksLikeIdentifier(cleaned)
  ) {
    return ""
  }
  return cleaned
}

function splitConversationPreview(value: string): MemoryPreview | null {
  const normalized = value.replace(/\r\n/g, "\n").trim()
  const sections = normalized
    .split(/\n\s*\n|\n(?=(?:user|you|ditto|assistant):\s*)/i)
    .map((section) => section.trim())
    .filter(Boolean)

  const user = sections.find((section) => USER_PREFIX.test(section))
  const ditto = sections.find((section) => DITTO_PREFIX.test(section))
  if (!user && !ditto) return null

  const title = cleanMemoryText(
    user?.replace(USER_PREFIX, "") ?? ditto?.replace(DITTO_PREFIX, "")
  )

  if (!title) return null
  return {
    title: truncateAtWord(title, 180),
  }
}

function splitNaturalPreview(value: string): MemoryPreview {
  const cleaned = cleanMemoryText(value)
  if (!cleaned) return { title: "Past conversation" }

  return {
    title: truncateAtWord(cleaned, 180),
  }
}

export function buildMemoryResultPreview(
  result: MemoryPreviewInput
): MemoryPreview {
  const explicitTitle = usefulTitle(result.title)
  const previewText =
    result.summary ||
    result.preview ||
    result.prompt ||
    result.description ||
    result.content ||
    result.response ||
    ""
  const conversation = splitConversationPreview(previewText)

  if (explicitTitle) {
    const detail = cleanMemoryText(
      result.summary ||
        result.preview ||
        result.description ||
        result.prompt ||
        result.response
    )
    return {
      title: truncateAtWord(explicitTitle, 110),
      detail:
        detail && detail !== explicitTitle
          ? truncateAtWord(detail, 180)
          : undefined,
    }
  }

  return conversation ?? splitNaturalPreview(previewText)
}

export function formatMemoryDate(value: string | undefined): string {
  if (!value) return ""

  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return ""

  const [, year, month, day] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  if (Number.isNaN(date.getTime())) return ""

  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date)
}

export function formatMemorySource(value: string | undefined): string {
  // A Router endpoint's memories are stored under "inference:<slug>", and the
  // built-in endpoint's slug in a Space ends in a hash. Neither is a name.
  const source = cleanMemoryText(value)
    .replace(/^inference:\s*/i, "")
    .replace(/^(ditto-code)-[0-9a-f]{8}$/i, "$1")
  if (!source || looksLikeIdentifier(source)) return "Conversation"

  const normalized = source.toLowerCase()
  if (normalized === "ditto" || normalized === "chat") return "Conversation"
  if (normalized === "mcp" || normalized === "external")
    return "Imported memory"

  return source
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}
