export interface AuthHandoffParams {
  code: string
  next: string
}

export function parseAuthHandoffURL(
  hash: string,
  search = ""
): AuthHandoffParams {
  const fragment = hash.startsWith("#") ? hash.slice(1) : hash
  const searchParams = new URLSearchParams(search)
  const fragmentParams = new URLSearchParams(fragment)
  const rawCode =
    fragmentParams.get("code") ??
    searchParams.get("code") ??
    (fragment && !fragment.includes("=") ? fragment : "")
  const rawNext = fragmentParams.get("next") ?? searchParams.get("next")

  return {
    code: (rawCode ?? "").trim(),
    next: normalizeAuthHandoffNext(rawNext),
  }
}

export function normalizeAuthHandoffNext(rawNext: string | null | undefined) {
  const next = (rawNext ?? "").trim()
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return "/"
  }
  if (next === "/auth/handoff" || next.startsWith("/auth/handoff?")) {
    return "/"
  }
  return next
}
