import { describe, expect, test } from "vitest"
import { parseComposioActionProposal } from "./ComposioActionApprovalCard"

describe("parseComposioActionProposal", () => {
  test("accepts a durable destructive action proposal", () => {
    expect(
      parseComposioActionProposal({
        kind: "composio_action_proposal",
        status: "awaiting_confirmation",
        message: "Action not run.",
        spec: {
          proposalId: "proposal-1",
          appName: "Notion",
          toolkitSlug: "notion",
          actionName: "Delete page",
          toolSlug: "NOTION_DELETE_PAGE",
          account: "Work",
          arguments: { page_id: "page-1" },
          expiresAt: "2026-09-02T12:00:00Z",
          target: {
            id: "page-1",
            name: "Planning notes",
            kind: "file",
          },
        },
      })
    ).not.toBeNull()
  })

  test("rejects a display-only result without a proposal id", () => {
    expect(
      parseComposioActionProposal({
        kind: "composio_action_proposal",
        status: "awaiting_confirmation",
        spec: {
          appName: "Notion",
          toolkitSlug: "notion",
          actionName: "Delete page",
          toolSlug: "NOTION_DELETE_PAGE",
          arguments: { page_id: "page-1" },
          expiresAt: "2026-09-02T12:00:00Z",
        },
      })
    ).toBeNull()
  })

  test.each(["approved", "denied", "failed", "expired"])(
    "accepts persisted %s history state",
    (status) => {
      expect(
        parseComposioActionProposal({
          kind: "composio_action_proposal",
          status,
          spec: {
            proposalId: "proposal-1",
            appName: "Google Drive",
            toolkitSlug: "googledrive",
            actionName: "Delete file",
            toolSlug: "GOOGLEDRIVE_DELETE_FILE",
            arguments: { fileId: "file-1" },
            expiresAt: "2026-09-02T12:00:00Z",
          },
        })
      ).not.toBeNull()
    }
  )
})
