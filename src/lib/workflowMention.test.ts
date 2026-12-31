import { describe, expect, it } from "vitest"
import {
  activeComposerContextMentions,
  activeContextMentions,
  addComposerMention,
  composerMentionDisplayToken,
  serializeComposerMentions,
  workflowForMention,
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

  it("is found again by its token, or by its id after a rename", () => {
    const sent = workflowMentionToken("QA <plan> & text", id).slice(
      "@workflow:".length
    )
    const flow = { id, name: "QA <plan> & text" }
    const other = { id: "9f8e7d6c-0000", name: "QA <plan> & text" }
    expect(workflowForMention(sent, [other, flow])).toBe(flow)
    const renamed = { id, name: "Weekly plan" }
    expect(workflowForMention(sent, [other, renamed])).toBe(renamed)
    expect(workflowForMention(sent, [other])).toBeUndefined()
    // Two that share the id part: no guess.
    const twin = { id: "1a2b3c4d-ffff", name: "Twin" }
    expect(workflowForMention(sent, [renamed, twin])).toBeUndefined()
  })

  // Both read "@Weekly review" in the composer, so only one of them can be
  // what that text means: the one picked last.
  it("replaces a same-named workflow picked before it", () => {
    const other = "9f8e7d6c-0000-4000-8000-000000000000"
    const pick = (workflowId: string) => {
      const token = workflowMentionToken("Weekly review", workflowId)
      return {
        mention: { type: "workflow" as const, id: workflowId, token },
        displayToken: composerMentionDisplayToken("Weekly review"),
      }
    }
    const picked = addComposerMention(
      addComposerMention([], pick(id)),
      pick(other)
    )
    const text = "@Weekly review and @Weekly review"
    expect(
      activeComposerContextMentions(text, picked).map((m) => m.mention.id)
    ).toEqual([other])
    const sent = serializeComposerMentions(text, picked)
    expect(sent).toContain(pick(other).mention.token)
    expect(sent).not.toContain(pick(id).mention.token)
    // Picking the same one again keeps one of it.
    expect(addComposerMention(picked, pick(other))).toHaveLength(1)
    // An app that reads the same as a workflow is another mention: picking
    // the workflow does not drop it, nor the other way round.
    const app = {
      mention: {
        type: "app" as const,
        id: "weekly-review",
        token: "@app:weekly-review",
      },
      displayToken: composerMentionDisplayToken("Weekly review"),
    }
    expect(
      addComposerMention(addComposerMention([], app), pick(id)).map(
        (m) => m.mention.type
      )
    ).toEqual(["app", "workflow"])
    expect(
      addComposerMention(addComposerMention([], pick(id)), app).map(
        (m) => m.mention.type
      )
    ).toEqual(["workflow", "app"])
    // A different name is a different mention.
    const named = {
      ...pick(id),
      displayToken: composerMentionDisplayToken("Daily brief"),
    }
    expect(addComposerMention(picked, named)).toHaveLength(2)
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
