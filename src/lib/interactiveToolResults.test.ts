import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { findStructuredOutputRecord } from "./structuredToolOutput"
import {
  isUnresolvedInteractiveResult,
  markGitHubAccessActionTaken,
  reportGitHubOAuthConnected,
  resetGitHubAccessResolutionForTests,
} from "./interactiveToolResults"

afterEach(() => {
  resetGitHubAccessResolutionForTests()
  flush()
})

describe("authoring result compatibility", () => {
  const proposal = {
    kind: "workflow_authoring_proposal",
    proposal: { kind: "recipe_proposal", status: "awaiting_confirmation" },
  }

  it("does not expose a legacy actionable card through transport unwrapping", () => {
    expect(
      findStructuredOutputRecord(
        { result: JSON.stringify(proposal) },
        (record) => record.kind === "recipe_proposal"
      )
    ).toBeNull()
  })

  it("tracks the nested authoritative lifecycle", () => {
    expect(isUnresolvedInteractiveResult(proposal)).toBe(true)
    expect(
      isUnresolvedInteractiveResult({
        ...proposal,
        proposal: { ...proposal.proposal, status: "superseded" },
      })
    ).toBe(false)
  })

  it("resolves github_access_prompt per prompt and ignores in-flight job statuses", () => {
    const oauthPrompt = {
      kind: "github_access_prompt",
      status: "running",
      state: "not_connected",
      repositories: [{ repository: "org-a/repo-1", state: "not_connected" }],
    }
    expect(isUnresolvedInteractiveResult(oauthPrompt)).toBe(true)
    reportGitHubOAuthConnected(true)
    flush()
    expect(isUnresolvedInteractiveResult(oauthPrompt)).toBe(false)
    reportGitHubOAuthConnected(false)
    flush()
    expect(isUnresolvedInteractiveResult(oauthPrompt)).toBe(true)

    const repoOnePrompt = {
      kind: "github_access_prompt",
      status: "action_required",
      state: "repository_not_selected",
      repositories: [
        { repository: "org-a/repo-1", state: "repository_not_selected" },
      ],
    }
    const repoTwoPrompt = {
      kind: "github_access_prompt",
      status: "action_required",
      state: "repository_not_selected",
      repositories: [
        { repository: "org-b/repo-2", state: "repository_not_selected" },
      ],
    }
    expect(isUnresolvedInteractiveResult(repoOnePrompt)).toBe(true)
    expect(isUnresolvedInteractiveResult(repoTwoPrompt)).toBe(true)
    markGitHubAccessActionTaken(repoOnePrompt)
    flush()
    expect(isUnresolvedInteractiveResult(repoOnePrompt)).toBe(false)
    expect(isUnresolvedInteractiveResult(repoTwoPrompt)).toBe(true)

    // Two identical prompts with distinct toolCallIds stay independent.
    expect(isUnresolvedInteractiveResult(repoTwoPrompt, "call-a")).toBe(true)
    expect(isUnresolvedInteractiveResult(repoTwoPrompt, "call-b")).toBe(true)
    markGitHubAccessActionTaken(repoTwoPrompt, "call-a")
    flush()
    expect(isUnresolvedInteractiveResult(repoTwoPrompt, "call-a")).toBe(false)
    expect(isUnresolvedInteractiveResult(repoTwoPrompt, "call-b")).toBe(true)

    // Degenerate empty-state/repo-less prompts never resolve each other.
    const degenerate = { kind: "github_access_prompt" }
    expect(isUnresolvedInteractiveResult(degenerate)).toBe(true)
    markGitHubAccessActionTaken(degenerate)
    flush()
    expect(isUnresolvedInteractiveResult(degenerate)).toBe(true)
  })
})
