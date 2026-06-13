import { DEV_API_BASE_OPTIONS, getAPIBaseURL } from "./apiBase"

export function getMCPURLForAPIBaseURL(apiBaseURL: string): string {
  return `${apiBaseURL.replace(/\/$/, "")}/mcp`
}

export function getCurrentMCPURL(): string {
  return getMCPURLForAPIBaseURL(getAPIBaseURL())
}

export type MCPEndpoint = { label: string; url: string }

/**
 * Endpoints to display on the onboarding screen.
 * - production: prod URL only.
 * - staging:    prod + staging.
 * - dev:        all three.
 */
export function getVisibleMCPEndpoints(): readonly MCPEndpoint[] {
  if (import.meta.env.MODE === "development") {
    return [
      { label: "Production", url: "https://api.heyditto.ai/mcp" },
      { label: "Staging", url: "https://staging-api.heyditto.ai/mcp" },
      { label: "Local", url: "http://localhost:3400/mcp" },
    ]
  }
  if (import.meta.env.MODE === "staging") {
    return DEV_API_BASE_OPTIONS.map((option) => ({
      label: option.label,
      url: getMCPURLForAPIBaseURL(option.url),
    }))
  }
  return [{ label: "Production", url: "https://api.heyditto.ai/mcp" }]
}
