import { describe, expect, it } from "vitest"
import {
  canAutoApplyDocumentProposal,
  type DocumentAssistantSubmission,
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
