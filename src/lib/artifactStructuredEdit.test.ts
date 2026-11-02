import { describe, expect, it } from "vitest"
import {
  applyArtifactEditPlan,
  parseArtifactEditPlan,
  parseArtifactMarkdown,
  serializeArtifactMarkdown,
} from "@/lib/artifactStructuredEdit"

describe("artifactStructuredEdit", () => {
  it("parses markdown into operation-friendly blocks", () => {
    const document = parseArtifactMarkdown(`# Title

Intro text.

## Plan

- One
- Two

\`\`\`
const value = 1
\`\`\``)

    expect(document.blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "list",
      "code",
    ])
    expect(document.blocks[2].headingPath).toEqual(["Title", "Plan"])
  })

  it("applies replacement and insertion operations", () => {
    const document = parseArtifactMarkdown(`# Memo

Old intro.

## Next Steps

- Call partner`)
    const intro = document.blocks.find(
      (block) => block.markdown === "Old intro."
    )
    const heading = document.blocks.find((block) =>
      block.markdown.startsWith("## Next Steps")
    )

    const updated = applyArtifactEditPlan(document, {
      artifactId: "artifact-1",
      baseRevision: 2,
      operations: [
        {
          type: "replace_block",
          blockId: intro!.id,
          markdown: "Warmer intro.",
        },
        {
          type: "insert_after",
          blockId: heading!.id,
          markdown: "Add launch owner before shipping.",
        },
      ],
      summary: "Updated intro and next steps.",
    })

    expect(serializeArtifactMarkdown(updated)).toBe(`# Memo

Warmer intro.

## Next Steps

Add launch owner before shipping.

- Call partner`)
  })

  it("rejects operations against unknown block IDs", () => {
    const document = parseArtifactMarkdown("Hello")

    expect(() =>
      applyArtifactEditPlan(document, {
        artifactId: "artifact-1",
        baseRevision: 1,
        operations: [
          {
            type: "replace_block",
            blockId: "missing",
            markdown: "Nope",
          },
        ],
      })
    ).toThrow("unknown block")
  })

  it("accepts numeric block positions from model edit plans", () => {
    const document = parseArtifactMarkdown(`# Memo

Old intro.`)

    const updated = applyArtifactEditPlan(document, {
      artifactId: "artifact-1",
      baseRevision: 1,
      operations: [
        {
          type: "replace_block",
          blockId: "2",
          markdown: "New intro.",
        },
      ],
    })

    expect(serializeArtifactMarkdown(updated)).toBe(`# Memo

New intro.`)
  })

  it("creates content from numeric replacement plans for empty documents", () => {
    const document = parseArtifactMarkdown("")

    const updated = applyArtifactEditPlan(document, {
      artifactId: "artifact-1",
      baseRevision: 1,
      operations: [
        {
          type: "replace_block",
          blockId: "0",
          markdown: "First draft.",
        },
      ],
    })

    expect(serializeArtifactMarkdown(updated)).toBe("First draft.")
  })

  it("parses fenced JSON edit plans", () => {
    const plan = parseArtifactEditPlan(`\`\`\`json
{
  "type": "artifact.edit_plan",
  "artifactId": "artifact-1",
  "baseRevision": 1,
  "operations": [{ "type": "append", "markdown": "Done" }]
}
\`\`\``)

    expect(plan.operations[0]).toEqual({ type: "append", markdown: "Done" })
  })

  it("normalizes backend tool edit plan operation fields", () => {
    const plan = parseArtifactEditPlan(
      JSON.stringify({
        type: "artifact.edit_plan",
        artifact_id: "artifact-1",
        agent_id: "main",
        base_revision: 1,
        operations: [
          {
            type: "replace_block",
            block_id: "block-1",
            content: "Updated",
          },
          {
            type: "append",
            content: "Tail",
          },
        ],
      })
    )

    expect(plan.artifactId).toBe("artifact-1")
    expect(plan.agentId).toBe("main")
    expect(plan.baseRevision).toBe(1)
    expect(plan.operations).toEqual([
      { type: "replace_block", blockId: "block-1", markdown: "Updated" },
      { type: "append", markdown: "Tail" },
    ])
  })

  it("parses edit plans from backend tool result envelopes", () => {
    const plan = parseArtifactEditPlan({
      data: {
        id: "tool-call-1",
        output: {
          ok: true,
          type: "artifact.edit_plan",
          artifactId: "artifact-1",
          baseRevision: 1,
          operations: [{ type: "append", content: "Wrapped" }],
        },
      },
    })

    expect(plan.operations).toEqual([{ type: "append", markdown: "Wrapped" }])
  })

  it("parses edit plans embedded in response text", () => {
    const plan = parseArtifactEditPlan(`Here is the edit plan:
{
  "type": "artifact.edit_plan",
  "artifactId": "artifact-1",
  "baseRevision": 1,
  "operations": [{ "type": "append", "markdown": "From prose" }]
}`)

    expect(plan.summary).toBeUndefined()
    expect(plan.operations[0]).toEqual({
      type: "append",
      markdown: "From prose",
    })
  })
})
