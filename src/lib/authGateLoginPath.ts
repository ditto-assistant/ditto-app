import {
  getDevAPIBaseOptionByURL,
  readDevAPIBaseURLFromSearch,
} from "@/lib/apiBase"

type AuthGateReason = "email-verification-required" | "signed-out"

function getAPIBaseOptionFromSearch(search: string) {
  const selectedAPIBaseURL = readDevAPIBaseURLFromSearch(search)
  return selectedAPIBaseURL
    ? getDevAPIBaseOptionByURL(selectedAPIBaseURL)
    : undefined
}

export function appendAuthAPIBaseOverride(
  path: string,
  currentSearch = typeof window === "undefined" ? "" : window.location.search
): string {
  const selectedAPIBaseOption = getAPIBaseOptionFromSearch(currentSearch)
  if (!selectedAPIBaseOption) return path

  try {
    const isAbsolute = /^https?:\/\//i.test(path)
    const url = new URL(
      path,
      typeof window === "undefined"
        ? "https://ditto.local"
        : window.location.origin
    )
    url.searchParams.set("stagingApi", selectedAPIBaseOption.queryValue)
    if (isAbsolute) return url.toString()
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    const separator = path.includes("?") ? "&" : "?"
    return `${path}${separator}stagingApi=${encodeURIComponent(
      selectedAPIBaseOption.queryValue
    )}`
  }
}

export function buildAuthGateLoginPath(
  reason: AuthGateReason,
  currentSearch = typeof window === "undefined" ? "" : window.location.search
): string {
  const params = new URLSearchParams({ authReason: reason })
  return appendAuthAPIBaseOverride(`/login?${params.toString()}`, currentSearch)
}
