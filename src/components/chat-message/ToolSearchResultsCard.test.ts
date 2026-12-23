import { describe, expect, it } from "vitest"
import {
  parseToolSearchQuery,
  parseToolSearchResults,
} from "./toolSearchResultsCardProtocol"

describe("parseToolSearchResults", () => {
  it("parses the stable Code Mode search response", () => {
    expect(
      parseToolSearchResults(
        [
          "2 tool(s). Call them from run_code, e.g. `const r = mcp.search_web(...)`.",
          "",
          "mcp.search_web({ queries: string[] }): object",
          "  // Search the web.",
          "mcp.github.list_issues({ owner: string, repo: string }): object",
          "  // List issues in a repository.",
        ].join("\n")
      )
    ).toEqual({
      tools: [
        {
          signature: "mcp.search_web({ queries: string[] }): object",
          description: "Search the web.",
        },
        {
          signature:
            "mcp.github.list_issues({ owner: string, repo: string }): object",
          description: "List issues in a repository.",
        },
      ],
    })
  })

  it("recognizes no-match responses", () => {
    expect(
      parseToolSearchResults(
        'No tools matched. Try broader keywords, or call search_tools("") for an overview.'
      )
    ).toEqual({ tools: [] })
  })

  it("falls back when the response is not the known contract", () => {
    expect(parseToolSearchResults("A future response format")).toBeNull()
    expect(
      parseToolSearchResults(
        "2 tool(s). Call them from run_code.\n\nmcp.search_web({}): object"
      )
    ).toBeNull()
  })
})

describe("parseToolSearchQuery", () => {
  it("reads string and object arguments", () => {
    expect(parseToolSearchQuery('{"query":" calendar "}')).toBe("calendar")
    expect(parseToolSearchQuery({ query: "email" })).toBe("email")
  })

  it("ignores malformed arguments", () => {
    expect(parseToolSearchQuery("{")).toBe("")
    expect(parseToolSearchQuery({ query: 3 })).toBe("")
  })
})
