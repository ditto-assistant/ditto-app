// Inline `import.meta.env.MODE` directly in each branch so Vite's static
// replacement turns the comparisons into literal-vs-literal at build time
// and the minifier dead-code eliminates unreachable branches. Going through
// a `const MODE = import.meta.env.MODE` intermediate variable did NOT fold
// across function scope, leaving staging + localhost URLs in the prod
// bundle. Don't refactor this without re-checking the build output.

export function getCurrentMCPURL(): string {
  if (import.meta.env.MODE === "development") return "http://localhost:3400/mcp"
  if (import.meta.env.MODE === "staging")
    return "https://staging-api.heyditto.ai/mcp"
  return "https://api.heyditto.ai/mcp"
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
    return [
      { label: "Production", url: "https://api.heyditto.ai/mcp" },
      { label: "Staging", url: "https://staging-api.heyditto.ai/mcp" },
    ]
  }
  return [{ label: "Production", url: "https://api.heyditto.ai/mcp" }]
}
