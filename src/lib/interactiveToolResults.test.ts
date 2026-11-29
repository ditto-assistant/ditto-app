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

  it("resolves github_access_prompt once live access or configuration completes", () => {
    const oauthPrompt = {
      kind: "github_access_prompt",
      status: "action_required",
      state: "not_connected",
    }
    expect(isUnresolvedInteractiveResult(oauthPrompt)).toBe(true)
    reportGitHubOAuthConnected(true)
    flush()
    expect(isUnresolvedInteractiveResult(oauthPrompt)).toBe(false)

    const installPrompt = {
      kind: "github_access_prompt",
      status: "action_required",
      state: "repository_not_selected",
    }
    expect(isUnresolvedInteractiveResult(installPrompt)).toBe(true)
    markGitHubAccessActionTaken("repository_not_selected")
    flush()
    expect(isUnresolvedInteractiveResult(installPrompt)).toBe(false)
  })
})
