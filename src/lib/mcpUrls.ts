const MODE = import.meta.env.MODE

export const MCP_URLS = {
  prod: "https://api.heyditto.ai/mcp",
  staging: "https://staging-api.heyditto.ai/mcp",
  local: "http://localhost:3400/mcp",
} as const

export function getCurrentMCPURL(): string {
  switch (MODE) {
    case "development":
      return MCP_URLS.local
    case "staging":
      return MCP_URLS.staging
    case "production":
    default:
      return MCP_URLS.prod
  }
}
