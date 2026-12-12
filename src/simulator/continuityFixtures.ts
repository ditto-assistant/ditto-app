import type { ContinuityRecap, ContinuityScope } from "@/lib/continuity"

/** Synthetic content only. The supplied scope keeps the demo tied to its host chat. */
export function createContinuityFixture(
  scope: ContinuityScope
): ContinuityRecap {
  return {
    schemaVersion: 1,
    id: "sim-continuity-release-note",
    revision: 1,
    scope: { ...scope },
    generatedAt: "2026-11-04T20:15:00.000Z",
    sourceCutoffAt: "2026-11-04T20:12:00.000Z",
    coverage: "partial",
    purpose: {
      text: "Prepare a release note that explains the improved search experience.",
      basis: "explicit",
      sourceIds: ["sim-continuity-request"],
    },
    changed: [
      {
        text: "The draft now leads with the user benefit and keeps technical details below it.",
        basis: "explicit",
        sourceIds: ["sim-continuity-draft"],
      },
      {
        text: "The preview export finished.",
        basis: "explicit",
        sourceIds: ["sim-continuity-export"],
      },
    ],
    stoppingPoint: {
      text: "The draft and preview are ready for review. No publishing decision is recorded.",
      basis: "explicit",
      sourceIds: ["sim-continuity-draft", "sim-continuity-export"],
    },
    nextStep: {
      text: "Review the revised opening before deciding whether to publish.",
      basis: "inferred",
      sourceIds: ["sim-continuity-draft"],
      uncertainty:
        "Suggested from the last exchange; this is not a recorded commitment.",
    },
    sources: [
      {
        id: "sim-continuity-request",
        kind: "message",
        version: "1",
        label: "Your request · sample chat",
        excerpt:
          "Prepare a release note for the improved search experience. Lead with the user benefit and keep technical details below it.",
        occurredAt: "2026-11-04T19:55:00.000Z",
      },
      {
        id: "sim-continuity-draft",
        kind: "message",
        version: "1",
        label: "Assistant reply · sample chat",
        excerpt:
          "The draft now leads with the user benefit, followed by the technical details. It is ready for review; we have not decided to publish it.",
        occurredAt: "2026-11-04T20:10:00.000Z",
      },
      {
        id: "sim-continuity-export",
        kind: "run",
        version: "1",
        label: "Preview export · sample run",
        excerpt:
          "Preview export completed. This run did not review or publish the release note.",
        occurredAt: "2026-11-04T20:12:00.000Z",
      },
    ],
  }
}
