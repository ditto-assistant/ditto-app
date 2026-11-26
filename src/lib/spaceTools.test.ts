import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"
import {
  didSpaceMutationSucceed,
  invalidateSpaceQueries,
  isSpaceMutationTool,
} from "./spaceTools"

describe("spaceTools", () => {
  it("recognizes space mutation tools and excludes read-only space tools", () => {
    expect(isSpaceMutationTool("create_space")).toBe(true)
    expect(isSpaceMutationTool("update_space")).toBe(true)
    expect(isSpaceMutationTool("set_space_archived")).toBe(true)
    expect(isSpaceMutationTool("manage_space_member")).toBe(true)
    expect(isSpaceMutationTool("set_space_sharing")).toBe(true)

    expect(isSpaceMutationTool("list_spaces")).toBe(false)
    expect(isSpaceMutationTool("list_space_members")).toBe(false)
    expect(isSpaceMutationTool("search_memories")).toBe(false)
    expect(isSpaceMutationTool(undefined)).toBe(false)
  })

  it("detects completed space mutations while ignoring errors and approval proposals", () => {
    expect(
      didSpaceMutationSucceed(
        "create_space",
        JSON.stringify({
          created: true,
          space: { id: "alpha-123", name: "Alpha" },
        })
      )
    ).toBe(true)
    expect(
      didSpaceMutationSucceed(
        "update_space",
        JSON.stringify({
          changed: true,
          space: { id: "alpha-123", name: "Beta" },
        })
      )
    ).toBe(true)
    expect(
      didSpaceMutationSucceed(
        "update_space",
        JSON.stringify({
          kind: "tool_approval_proposal",
          spec: { approvalId: "ap-1", toolName: "update_space" },
        })
      )
    ).toBe(false)
    expect(
      didSpaceMutationSucceed(
        "update_space",
        JSON.stringify({
          output: {
            kind: "tool_approval_proposal",
            spec: { approvalId: "ap-2", toolName: "update_space" },
          },
        })
      )
    ).toBe(false)
    expect(
      didSpaceMutationSucceed(
        "create_space",
        JSON.stringify({ error: "name is required" })
      )
    ).toBe(false)
    expect(
      didSpaceMutationSucceed(
        "create_space",
        JSON.stringify({ error: true, message: "space quota exceeded" })
      )
    ).toBe(false)
    expect(
      didSpaceMutationSucceed(
        "create_space",
        JSON.stringify({ error: { code: "quota_exceeded" } })
      )
    ).toBe(false)
    expect(
      didSpaceMutationSucceed("create_space", "Error: permission denied")
    ).toBe(false)
    expect(didSpaceMutationSucceed("list_spaces", '{"spaces":[]}')).toBe(false)
  })

  it("invalidates all space switcher and settings query caches", () => {
    const queryClient = new QueryClient()
    const spy = vi.spyOn(queryClient, "invalidateQueries")

    invalidateSpaceQueries(queryClient)

    const keys = spy.mock.calls.map((call) => call[0]?.queryKey)
    expect(keys).toEqual([
      ["accessibleKnowledgeGraphs"],
      ["writableGraphs"],
      ["dedicatedGraphs"],
      ["companyGraphs"],
      ["archivedSpaces"],
      ["billingResources"],
      ["entitlements"],
    ])
  })
})
