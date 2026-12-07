import { describe, expect, it } from "vitest"
import {
  composerModeFor,
  type DraftState,
  draftStateFor,
  removeAttachment,
  sendControlFor,
  type TurnState,
  turnStateFor,
} from "./composerMachines"

describe("draftStateFor", () => {
  it("is Composing whenever a composition is open", () => {
    expect(draftStateFor({ hasContent: true, composing: true })).toBe(
      "composing"
    )
    expect(draftStateFor({ hasContent: false, composing: true })).toBe(
      "composing"
    )
  })
  it("is Drafting with content and Empty without", () => {
    expect(draftStateFor({ hasContent: true, composing: false })).toBe(
      "drafting"
    )
    expect(draftStateFor({ hasContent: false, composing: false })).toBe("empty")
  })
})

describe("turnStateFor", () => {
  it("lets the server's signals outrank this composer's Submitting", () => {
    const all = { submitting: true, waiting: true, streaming: true }
    expect(turnStateFor(all)).toBe("streaming")
    expect(turnStateFor({ ...all, streaming: false })).toBe("waiting")
    expect(
      turnStateFor({ submitting: true, waiting: false, streaming: false })
    ).toBe("submitting")
    expect(
      turnStateFor({ submitting: false, waiting: false, streaming: false })
    ).toBe("idle")
  })
})

describe("sendControlFor: the button is a function of the pair", () => {
  const drafts: DraftState[] = ["empty", "drafting", "composing"]
  const turns: TurnState[] = ["idle", "submitting", "waiting", "streaming"]
  const expected: Record<DraftState, Record<TurnState, string>> = {
    empty: {
      idle: "live",
      submitting: "stop",
      waiting: "stop",
      streaming: "stop",
    },
    drafting: {
      idle: "send",
      submitting: "send",
      waiting: "send",
      streaming: "send",
    },
    composing: {
      idle: "send",
      submitting: "send",
      waiting: "send",
      streaming: "send",
    },
  }
  for (const draft of drafts) {
    for (const turn of turns) {
      it(`${draft} + ${turn} = ${expected[draft][turn]}`, () => {
        const control = sendControlFor(draft, turn)
        expect(control.action).toBe(expected[draft][turn])
        expect(control.commitsWordFirst).toBe(draft === "composing")
      })
    }
  }

  it("never offers Live while this composer's send is Submitting", () => {
    // The idle flash: the field had cleared but nothing was busy yet.
    const control = sendControlFor("empty", "submitting")
    expect(control.action).toBe("stop")
    expect(composerModeFor(control)).toBe("stop")
  })
})

describe("composerModeFor", () => {
  it("projects onto the data-composer-mode values the capture reads", () => {
    expect(composerModeFor({ action: "live", commitsWordFirst: false })).toBe(
      "idle"
    )
    expect(composerModeFor({ action: "send", commitsWordFirst: true })).toBe(
      "ready"
    )
    expect(composerModeFor({ action: "stop", commitsWordFirst: false })).toBe(
      "stop"
    )
  })
})

describe("removeAttachment", () => {
  it("removes the entry pressed, not the one now at its old position", () => {
    const a = new File(["a"], "a.png")
    const b = new File(["b"], "b.png")
    const c = new File(["c"], "c.png")
    // The first image is removed; the row that rendered `c` at index 2 now
    // sits at index 1. Its remove button must still remove `c`.
    const afterFirst = removeAttachment([a, b, c], a)
    expect(afterFirst).toEqual([b, c])
    expect(removeAttachment(afterFirst, c)).toEqual([b])
  })
  it("removes one copy of a repeated URL and nothing when absent", () => {
    expect(removeAttachment(["u", "v", "u"], "u")).toEqual(["v", "u"])
    expect(removeAttachment(["u"], "w")).toEqual(["u"])
  })
})
