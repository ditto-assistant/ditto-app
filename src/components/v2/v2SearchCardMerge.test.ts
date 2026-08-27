import { describe, expect, it } from "vitest"
import { GenUICardTransportSchema } from "@/components/chat-message/genUIProtocol"
import {
  answerCardFromText,
  type InstantGroup,
  instantGroupsToSections,
  mergeInstantResultsIntoCard,
  PROVISIONAL_CARD_UI_ID,
  provisionalInstantCard,
} from "./v2SearchCardMerge"

const section = (title: string) => ({
  type: "facts" as const,
  title,
  body: "",
  items: [
    {
      id: "a",
      label: "A",
      value: "",
      description: "",
      status: "complete" as const,
    },
  ],
})

const dittoCard = (sectionCount = 1) =>
  JSON.stringify({
    kind: "gen_ui",
    version: "1",
    uiId: "ui_answer",
    placement: "inline",
    presentation: "status",
    state: "complete",
    eyebrow: "DITTO",
    title: "Here is what I found",
    summary: "Three memories mention it.",
    sections: Array.from({ length: sectionCount }, (_, i) =>
      section(`Ditto ${i}`)
    ),
    actions: [],
  })

const group = (title: string, hitCount = 1): InstantGroup => ({
  title,
  hits: Array.from({ length: hitCount }, (_, i) => ({
    id: `${title}-${i}`,
    label: `${title} hit ${i}`,
    description: "desc",
  })),
})

describe("v2SearchCardMerge", () => {
  it("appends instant groups after Ditto's own sections", () => {
    const merged = mergeInstantResultsIntoCard(dittoCard(), [group("Chats")])
    expect(merged).not.toBeNull()

    const parsed = GenUICardTransportSchema.parse(JSON.parse(merged!))
    expect(parsed.sections.map((s) => s.title)).toEqual(["Ditto 0", "Chats"])
  })

  // The whole point of the merge: whatever comes out must still validate, or
  // renderGenerativeCard returns null and the user sees an empty panel.
  it("produces a card that still passes the transport schema", () => {
    const merged = mergeInstantResultsIntoCard(dittoCard(2), [
      group("Chats", 12),
      group("Files", 3),
    ])
    expect(() =>
      GenUICardTransportSchema.parse(JSON.parse(merged!))
    ).not.toThrow()
  })

  it("never exceeds the five-section ceiling", () => {
    const merged = mergeInstantResultsIntoCard(dittoCard(3), [
      group("Chats"),
      group("People"),
      group("Files"),
      group("Memories"),
      group("Settings"),
    ])
    const parsed = GenUICardTransportSchema.parse(JSON.parse(merged!))
    expect(parsed.sections).toHaveLength(5)
    // Ditto's sections are the ones that survive.
    expect(parsed.sections.slice(0, 3).map((s) => s.title)).toEqual([
      "Ditto 0",
      "Ditto 1",
      "Ditto 2",
    ])
  })

  it("returns the card untouched when Ditto already used all five sections", () => {
    const full = dittoCard(5)
    expect(mergeInstantResultsIntoCard(full, [group("Chats")])).toBe(full)
  })

  it("truncates a group to the eight-item ceiling", () => {
    const [only] = instantGroupsToSections([group("Chats", 30)])
    expect(only.items).toHaveLength(8)
  })

  it("fills the required value and description fields", () => {
    const [only] = instantGroupsToSections([
      { title: "Chats", hits: [{ id: "c", label: "Only label" }] },
    ])
    expect(only.items[0]).toMatchObject({ value: "", description: "" })
  })

  it("drops empty groups", () => {
    expect(instantGroupsToSections([{ title: "Chats", hits: [] }])).toEqual([])
  })

  it("returns null for output that is not a valid card, so the caller can fall back", () => {
    expect(mergeInstantResultsIntoCard("not json", [group("Chats")])).toBeNull()
    expect(
      mergeInstantResultsIntoCard(JSON.stringify({ kind: "other" }), [
        group("Chats"),
      ])
    ).toBeNull()
  })

  // A newer backend may add fields this frontend's schema does not know about.
  // Re-serializing only the parsed shape would drop them.
  it("preserves unknown top-level fields from the backend", () => {
    const withExtra = JSON.parse(dittoCard())
    withExtra.futureField = { keep: "me" }
    const merged = mergeInstantResultsIntoCard(JSON.stringify(withExtra), [
      group("Chats"),
    ])
    expect(JSON.parse(merged!).futureField).toEqual({ keep: "me" })
  })

  describe("provisionalInstantCard", () => {
    it("is a valid card so the waiting state uses the same shape", () => {
      const provisional = provisionalInstantCard("nasa", [group("Chats")])
      expect(provisional).not.toBeNull()
      expect(() =>
        GenUICardTransportSchema.parse(JSON.parse(provisional!))
      ).not.toThrow()
    })

    // The schema requires at least one section, so an empty placeholder would
    // fail validation and render as nothing.
    it("returns null when there is nothing to show yet", () => {
      expect(provisionalInstantCard("nasa", [])).toBeNull()
      expect(
        provisionalInstantCard("nasa", [{ title: "Chats", hits: [] }])
      ).toBeNull()
    })
  })
})

describe("provisional card identity", () => {
  // The placeholder is a real, answerable card. The Search surface claims
  // replies typed against it by this id — without that, replying while Ditto
  // was still working surfaced "The active composer is not ready".
  it("uses the exported id so replies can be claimed while working", () => {
    const provisional = provisionalInstantCard("nasa", [
      { title: "Chats", hits: [{ id: "c", label: "One" }] },
    ])
    expect(JSON.parse(provisional!).uiId).toBe(PROVISIONAL_CARD_UI_ID)
  })
})

describe("provisional card phase", () => {
  const groups = [{ title: "Chats", hits: [{ id: "c", label: "One" }] }]

  // It used to hardcode "working", so it claimed Ditto was still looking even
  // after the turn failed — and it sits above the error state in the panel,
  // which hid the failure entirely.
  it("does not claim Ditto is working when it is not", () => {
    const idle = JSON.parse(provisionalInstantCard("nasa", groups, "idle")!)
    expect(idle.state).not.toBe("working")
    expect(idle.summary).not.toMatch(/still looking/i)

    const failed = JSON.parse(provisionalInstantCard("nasa", groups, "failed")!)
    expect(failed.state).toBe("failed")
    expect(failed.summary).toMatch(/could not answer/i)
  })

  it("still reports working while the turn runs", () => {
    const working = JSON.parse(
      provisionalInstantCard("nasa", groups, "working")!
    )
    expect(working.state).toBe("working")
  })

  it("stays a valid card in every phase", () => {
    for (const phase of ["idle", "working", "failed"] as const) {
      const card = provisionalInstantCard("nasa", groups, phase)
      expect(() =>
        GenUICardTransportSchema.parse(JSON.parse(card!))
      ).not.toThrow()
    }
  })
})

describe("answerCardFromText", () => {
  // The surface has no bubble to fall back on, so a prose answer would simply
  // be discarded. Piping it into a card is what makes Search always end in one
  // regardless of whether the model honored the forced tool choice.
  it("turns a prose answer into a valid card", () => {
    const card = answerCardFromText("what is bittensor", "It is a network.")
    expect(card).not.toBeNull()
    const parsed = GenUICardTransportSchema.parse(JSON.parse(card!))
    expect(parsed.state).toBe("complete")
    expect(parsed.sections[0].body).toContain("It is a network.")
  })

  it("splits paragraphs into sections instead of one wall of text", () => {
    const card = answerCardFromText("q", "First para.\n\nSecond para.")
    const parsed = GenUICardTransportSchema.parse(JSON.parse(card!))
    expect(parsed.sections).toHaveLength(2)
  })

  // Section count is capped, so a long answer must fold rather than overflow
  // the schema and render as nothing.
  it("keeps a long answer inside the section cap without losing text", () => {
    const many = Array.from({ length: 9 }, (_, i) => `Para ${i}.`).join("\n\n")
    const card = answerCardFromText("q", many)
    const parsed = GenUICardTransportSchema.parse(JSON.parse(card!))
    expect(parsed.sections.length).toBeLessThanOrEqual(5)
    expect(JSON.stringify(parsed)).toContain("Para 8.")
  })

  it("still fits the instant matches alongside the answer", () => {
    const card = answerCardFromText("q", "Short answer.", [
      { title: "Chats", hits: [{ id: "c", label: "One" }] },
    ])
    const parsed = GenUICardTransportSchema.parse(JSON.parse(card!))
    expect(parsed.sections.map((s) => s.title)).toContain("Chats")
  })

  it("returns null when there is no answer to wrap", () => {
    expect(answerCardFromText("q", "   ")).toBeNull()
  })
})
