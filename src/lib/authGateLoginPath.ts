import {
  getDevAPIBaseOptionByURL,
  readDevAPIBaseURLFromSearch,
} from "@/lib/apiBase"

type AuthGateReason = "email-verification-required" | "signed-out"

export function buildAuthGateLoginPath(
  reason: AuthGateReason,
  currentSearch = typeof window === "undefined" ? "" : window.location.search
): string {
  const params = new URLSearchParams({ authReason: reason })
  const selectedAPIBaseURL = readDevAPIBaseURLFromSearch(currentSearch)
  const selectedAPIBaseOption = selectedAPIBaseURL
    ? getDevAPIBaseOptionByURL(selectedAPIBaseURL)
    : undefined

  if (selectedAPIBaseOption) {
    params.set("stagingApi", selectedAPIBaseOption.queryValue)
  }

  return `/login?${params.toString()}`
}
