import { describe, expect, it } from "vitest"
import {
  buildDocumentAssistantPrompt,
  canAutoApplyDocumentProposal,
  DOCUMENT_ASSISTANT_SYSTEM_PROMPT,
  type DocumentAssistantContext,
  type DocumentAssistantSubmission,
  documentInstructionAllowsFormatting,
  MAX_EDIT_OPERATIONS,
  parseDocumentAssistantResponse,
} from "./documentAssistant"

const proposal = {
  changedCharacters: 12,
  affectedBlockCount: 1,
  structuralChange: false,
}
const submission = (
  instruction: string,
  before = "I approve",
  after = "I reject"
): DocumentAssistantSubmission => ({
  context: {} as DocumentAssistantSubmission["context"],
  instruction,
  response: {
    type: "proposals",
    message: "Ready",
    requiresReview: false,
    variants: [
      {
        id: "one",
        title: "Edit",
        summary: "Edit",
        operations: [{ type: "replace_text", blockId: "block", before, after }],
      },
    ],
  },
})

describe("document assistant automatic edits", () => {
  it.each(["fix grammar", "fix spelling", "change tone to formal"])(
    "requires review for %s even when the model claims a small correction",
    (instruction) => {
      expect(
        canAutoApplyDocumentProposal(submission(instruction), proposal)
      ).toBe(false)
    }
  )
  it("allows exactly the literal substitution requested by the user", () => {
    expect(
      canAutoApplyDocumentProposal(
        submission('replace "I approve" with "I reject"'),
        proposal
      )
    ).toBe(true)
    expect(
      canAutoApplyDocumentProposal(
        submission(
          'replace the word "approve" with "reject"',
          "approve",
          "reject"
        ),
        proposal
      )
    ).toBe(true)
  })
  it("requires review when the operation differs from the literal request", () => {
    expect(
      canAutoApplyDocumentProposal(
        submission('replace "I approve" with "I accept"'),
        proposal
      )
    ).toBe(false)
  })
})

describe("formatting instruction permission", () => {
  it.each([
    "change the headings",
    "adjust fonts",
    "use different typefaces",
    "change text colours",
    "change font sizes",
    "fix alignments",
  ])("allows %s", (instruction) => {
    expect(documentInstructionAllowsFormatting(instruction)).toBe(true)
  })
  it.each(["replace heading with title", "summarize this paragraph"])(
    "keeps unrelated authority constrained for %s",
    (instruction) => {
      // The explicit singular heading phrase remains compatible with previous permission.
      if (instruction.includes("heading"))
        expect(documentInstructionAllowsFormatting(instruction)).toBe(true)
      else expect(documentInstructionAllowsFormatting(instruction)).toBe(false)
    }
  )
})

describe("assistant bounded document validation", () => {
  it("rejects oversized UTF-8 content locally even when JS character count fits", () => {
    const context = {
      snapshot: {
        selection: { from: 1, to: 1, blockIds: [] },
        blocks: [
          { id: "one", type: "paragraph", text: "界".repeat(55_000), html: "" },
        ],
      },
    } as unknown as DocumentAssistantContext
    expect(() =>
      buildDocumentAssistantPrompt(context, "Summarize", [])
    ).toThrow(/document_too_large/)
  })
  it("rejects an empty proposal description", () => {
    const snapshot = {
      blocks: [{ id: "one" }],
    } as unknown as DocumentAssistantContext["snapshot"]
    expect(() =>
      parseDocumentAssistantResponse(
        JSON.stringify({
          type: "proposals",
          message: "",
          variants: [
            {
              id: "one",
              title: "Edit",
              summary: "Edit",
              operations: [
                {
                  type: "replace_text",
                  blockId: "one",
                  before: "A",
                  after: "B",
                },
              ],
            },
          ],
        }),
        snapshot
      )
    ).toThrow(/response_invalid/)
  })
  it.each([
    '{"type":"answer","message":"Ready"}',
    '```json\n{"type":"answer","message":"Ready"}\n```',
    'Small is 180/500 = 0.36 {per litre}.\n\n{"type":"answer","message":"Ready"}',
    'Here it is:\n```json\n{ "type": "answer", "message": "Ready" }\n```',
    '{"message":"Ready","type":"answer"}',
    '{per litre} is cheaper. {"type":"answer","message":"Ready"}',
  ])("finds the JSON object in %j", (text) => {
    const snapshot = { blocks: [] } as unknown as Parameters<
      typeof parseDocumentAssistantResponse
    >[1]
    expect(parseDocumentAssistantResponse(text, snapshot)).toMatchObject({
      type: "answer",
      message: "Ready",
    })
  })
  it.each([
    [MAX_EDIT_OPERATIONS, undefined],
    [MAX_EDIT_OPERATIONS + 1, /too_many_changes/],
  ])("takes %i changes at once or none", (count, refusal) => {
    const edit = () =>
      parseDocumentAssistantResponse(
        JSON.stringify({
          type: "proposals",
          message: "The first part",
          requiresReview: true,
          variants: [
            {
              id: "one",
              title: "Edit",
              summary: "Edit",
              operations: Array.from({ length: count }, () => ({
                type: "replace_text",
                blockId: "one",
                before: "A",
                after: "B",
              })),
            },
          ],
        }),
        {
          blocks: [{ id: "one" }],
        } as unknown as DocumentAssistantContext["snapshot"]
      )
    if (refusal) expect(edit).toThrow(refusal)
    else
      expect(edit()).toMatchObject({
        variants: [{ operations: { length: count } }],
      })
  })
  it("tells the model the same limit", () => {
    expect(DOCUMENT_ASSISTANT_SYSTEM_PROMPT).toContain(
      `at most ${MAX_EDIT_OPERATIONS} operations`
    )
    expect(DOCUMENT_ASSISTANT_SYSTEM_PROMPT.match(/64/g)).toHaveLength(1)
  })
  it("reads long runs of spaces quickly", () => {
    const start = performance.now()
    expect(() =>
      parseDocumentAssistantResponse(`{"${" ".repeat(200_000)}x`, {
        blocks: [],
      } as unknown as DocumentAssistantContext["snapshot"])
    ).toThrow(/response_incomplete/)
    // Tens of seconds with a pattern that starts over at every space.
    expect(performance.now() - start).toBeLessThan(2_000)
  })
  it.each(["", "No JSON here.", 'Sure. {"type":"answer","message":"Rea'])(
    "still refuses %j",
    (text) => {
      expect(() =>
        parseDocumentAssistantResponse(text, {
          blocks: [],
        } as unknown as DocumentAssistantContext["snapshot"])
      ).toThrow(/response_incomplete/)
    }
  )
})
