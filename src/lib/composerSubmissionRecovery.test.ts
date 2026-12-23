import { describe, expect, it } from "vitest"
import {
  cancellationWasConfirmed,
  createComposerRevisionTracker,
  type SubmissionDraft,
} from "./composerSubmissionRecovery"

const draft = (messageText = "Original"): SubmissionDraft => ({
  messageText,
  images: [],
  documents: [],
  audios: [],
  mentions: [],
})

describe("composer submission ownership", () => {
  it("recovers only the same untouched draft revision", () => {
    const tracker = createComposerRevisionTracker()
    const lease = tracker.observe("account/graph/chat", draft())
    expect(
      tracker.owns(lease, tracker.observe("account/graph/chat", draft()))
    ).toBe(true)
    expect(
      tracker.owns(
        lease,
        tracker.observe("account/graph/chat", draft("Follow-up"))
      )
    ).toBe(false)
  })
  it("does not mistake typing and clearing for an untouched empty composer", () => {
    const tracker = createComposerRevisionTracker()
    const emptyLease = tracker.observe("scope", draft(""))
    tracker.observe("scope", draft("New text"))
    expect(tracker.owns(emptyLease, tracker.observe("scope", draft("")))).toBe(
      false
    )
  })
  it.each([
    "other-account/graph/chat",
    "account/other-graph/chat",
    "account/graph/other-chat",
    "account/graph/chat/other-surface",
  ])("rejects restoration after changing to %s", (scope) => {
    const tracker = createComposerRevisionTracker()
    const lease = tracker.observe("account/graph/chat", draft())
    expect(tracker.sameScope(lease, tracker.observe(scope, draft()))).toBe(
      false
    )
    expect(
      tracker.sameScope(lease, tracker.observe("account/graph/chat", draft()))
    ).toBe(false)
  })
  it("consumes unchanged fields without consuming a new attachment", () => {
    const tracker = createComposerRevisionTracker()
    const first = draft()
    const lease = tracker.observe("scope", first)
    const newer = tracker.observe("scope", { ...first, images: ["new.png"] })
    expect(tracker.ownsField(lease, newer, "messageText")).toBe(true)
    expect(tracker.ownsField(lease, newer, "images")).toBe(false)
    expect(tracker.owns(lease, newer)).toBe(false)
  })
  it("tracks attachment removal and reattachment as a new revision", () => {
    const tracker = createComposerRevisionTracker()
    const initial = { ...draft(), images: ["image.png"] }
    const lease = tracker.observe("scope", initial)
    tracker.observe("scope", draft())
    expect(
      tracker.ownsField(lease, tracker.observe("scope", initial), "images")
    ).toBe(false)
  })
  it("tracks reply target changes independently from message text", () => {
    const tracker = createComposerRevisionTracker()
    const initial = { ...draft(), replyTo: "pair-1:assistant" }
    const lease = tracker.observe("scope", initial)
    const replaced = tracker.observe("scope", {
      ...initial,
      replyTo: "pair-2:user",
    })
    expect(tracker.ownsField(lease, replaced, "messageText")).toBe(true)
    expect(tracker.ownsField(lease, replaced, "replyTo")).toBe(false)
    expect(tracker.owns(lease, replaced)).toBe(false)
  })
})

describe("cancellation acknowledgement", () => {
  it.each(["canceled", "cancelled", "stopped"])(
    "recognizes terminal %s evidence",
    (status) => {
      expect(
        cancellationWasConfirmed({
          command: { disposition: status },
          event: null,
        })
      ).toBe(true)
      expect(
        cancellationWasConfirmed({ command: null, event: { status } })
      ).toBe(true)
    }
  )
  it.each(["accepted", "stopping", "running", "", "complete"])(
    "does not claim a terminal stop from %s",
    (status) => {
      expect(
        cancellationWasConfirmed({
          command: { disposition: status },
          event: { status },
        })
      ).toBe(false)
    }
  )
  it("does not treat a fire-and-forget socket send as confirmation", () => {
    expect(cancellationWasConfirmed({ command: null, event: null })).toBe(false)
  })
})
