const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/g
const SECRET_ASSIGNMENT_PATTERN =
  /\b(access[_-]?token|api[_-]?key|auth(?:orization)?|code|id[_-]?token|password|refresh[_-]?token|secret|session(?:[_-]?id)?|state|token)=([^\s&]+)/gi
const SECRET_HEADER_PATTERN =
  /\b(authorization|cookie|set-cookie)\s*:\s*[^\r\n]+/gi

function redactURL(value: string): string {
  try {
    const url = new URL(value)
    url.username = ""
    url.password = ""
    if (url.search) url.search = "?[redacted]"
    if (url.hash) url.hash = "#[redacted]"
    return url.toString()
  } catch {
    return value
  }
}

export function sanitizeDesktopLogValue(value: string): string {
  return value
    .replace(URL_PATTERN, (match) => redactURL(match))
    .replace(SECRET_ASSIGNMENT_PATTERN, "$1=[redacted]")
    .replace(SECRET_HEADER_PATTERN, "$1: [redacted]")
}

export function formatDesktopLogDetail(error?: unknown): string {
  if (error == null) return ""

  if (error instanceof Error) {
    return sanitizeDesktopLogValue(
      `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
    )
  }

  return sanitizeDesktopLogValue(String(error))
}
