import { describe, expect, it } from "vitest"
import {
  activeContextMentions,
  workflowMentionToken,
} from "@/lib/contextMentions"
import {
  resolveContextMentionDisplay,
  serializedContextMentionPattern,
} from "@/lib/contextMentionPresentation"
import { mentionAllowedByPolicy } from "@/lib/mentionToolPolicy"

const id = "1a2b3c4d-0000-4000-8000-000000000000"

describe("a workflow picked in the composer", () => {
  it("has a readable token that still tells two same-named workflows apart", () => {
    const token = workflowMentionToken("Weekly Review!", id)
    expect(token).toBe("@workflow:weekly-review-1a2b3c4d")
    expect(token).not.toMatch(/\s/)
    expect(workflowMentionToken("Weekly Review!", "9z9z9z9z-0000")).not.toBe(
      token
    )
    expect(workflowMentionToken("日付", id)).toBe("@workflow:workflow-1a2b3c4d")
  })

  it("is sent only while its token is still in the message", () => {
    const token = workflowMentionToken("Weekly review", id)
    const mention = { type: "workflow" as const, id, token }
    expect(activeContextMentions(`${token} please`, [mention])).toEqual([
      mention,
    ])
    expect(activeContextMentions("please", [mention])).toEqual([])
  })

  it("shows as a chip named after the workflow in a sent message", () => {
    const token = workflowMentionToken("Weekly review, with questions", id)
    const match = [...`${token} go`.matchAll(serializedContextMentionPattern)]
    expect(match).toHaveLength(1)
    expect(match[0][2]).toBe("workflow")
    const display = resolveContextMentionDisplay("workflow", match[0][3])
    expect(display.label).toBe("Weekly review with questions")
    expect(display.accessibleLabel).toBe(
      "Workflow: Weekly review with questions"
    )
  })

  it("is offered to an unrestricted agent only", () => {
    const target = { kind: "workflow" as const, id }
    expect(mentionAllowedByPolicy(target, { kind: "unrestricted" })).toBe(true)
    expect(mentionAllowedByPolicy(target, { kind: "pending" })).toBe(false)
    expect(
      mentionAllowedByPolicy(target, {
        kind: "restricted",
        connections: new Set(["github-app"]),
      })
    ).toBe(false)
  })
})
