interface ToolSearchResult {
  signature: string
  description?: string
}

export interface ToolSearchResults {
  tools: ToolSearchResult[]
}

const TOOL_SEARCH_HEADER = /^(\d+) tool\(s\)\./

const TOOL_SIGNATURE = /^(?:mcp|tools)(?:\.|\[).+\):\s*\S+$/

const TOOL_DESCRIPTION = /^\s*\/\/\s?(.*)$/

export function parseToolSearchResults(
  value: unknown
): ToolSearchResults | null {
  if (typeof value !== "string") return null

  const output = value.trim()
  if (output.startsWith("No tools matched.")) return { tools: [] }

  const lines = output.split("\n")
  const header = lines[0]?.match(TOOL_SEARCH_HEADER)
  if (!header) return null

  const declaredCount = Number(header[1])
  const tools: ToolSearchResult[] = []

  for (const line of lines.slice(1)) {
    const trimmed = line.trim()
    if (!trimmed) continue

    if (TOOL_SIGNATURE.test(trimmed)) {
      tools.push({ signature: trimmed })
      continue
    }

    const description = line.match(TOOL_DESCRIPTION)?.[1]?.trim()
    if (description && tools.length > 0) {
      tools[tools.length - 1]!.description = description
    }
  }

  return tools.length === declaredCount ? { tools } : null
}

export function parseToolSearchQuery(value: unknown): string {
  let args = value
  if (typeof args === "string") {
    try {
      args = JSON.parse(args)
    } catch {
      return ""
    }
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) return ""
  const query = (args as Record<string, unknown>).query
  return typeof query === "string" ? query.trim() : ""
}
