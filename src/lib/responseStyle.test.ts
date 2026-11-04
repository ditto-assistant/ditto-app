import { describe, expect, it } from "vitest"
import {
  isControlledResponseStyle,
  isResponseStyleKey,
  RESPONSE_STYLE_CONTROLS,
  responseStyleValue,
  withResponseStyle,
} from "./responseStyle"

const control = (key: string) =>
  RESPONSE_STYLE_CONTROLS.find((candidate) => candidate.key === key)!
const entry = (key: string, text: string, overrides = {}) => ({
  key,
  title: key,
  text,
  enabled: true,
  origin: "user" as const,
  updatedAt: "2026-11-01T00:00:00Z",
  evidence: [],
  ...overrides,
})

describe("response style (DITTO-2123)", () => {
  it("offers tone, length, headers and lists, and emoji", () => {
    expect(RESPONSE_STYLE_CONTROLS.map((item) => item.title)).toEqual([
      "Tone",
      "Response length",
      "Headers and lists",
      "Emoji",
    ])
    expect(isResponseStyleKey("writing.emoji")).toBe(true)
    expect(isResponseStyleKey("custom.abc")).toBe(false)
  })

  // These must stay byte-identical to the backend preference catalog
  // (pkg/services/instructions/policy.go) so a learned value reads as a
  // choice here and an explicit choice replaces it under the same key.
  it("matches the backend catalog for tone and length", () => {
    const texts = (key: string) =>
      Object.fromEntries(
        control(key).options.map((option) => [option.value, option.text])
      )
    expect(texts("writing.tone")).toMatchObject({
      formal: "Prefer a formal tone.",
      casual: "Prefer a conversational tone.",
      direct: "Prefer direct, plain language.",
    })
    expect(texts("writing.length")).toEqual({
      concise: "Prefer concise answers.",
      detailed: "Prefer detailed explanations when useful.",
    })
  })

  it("reads Default, a choice, a learned choice and custom text", () => {
    const length = control("writing.length")
    expect(responseStyleValue([], length)).toBe("")
    expect(
      responseStyleValue(
        [entry("writing.length", "Prefer concise answers.")],
        length
      )
    ).toBe("concise")
    expect(
      responseStyleValue(
        [
          entry("writing.length", "Prefer detailed explanations when useful.", {
            origin: "inferred",
          }),
        ],
        length
      )
    ).toBe("detailed")
    // A disabled tombstone is an opt-out: nothing applies, so it reads Default.
    expect(
      responseStyleValue(
        [
          entry("writing.length", "Prefer concise answers.", {
            enabled: false,
          }),
        ],
        length
      )
    ).toBe("")
    expect(
      responseStyleValue([entry("writing.length", "Three words max.")], length)
    ).toBe("custom")
  })

  it("writes an explicit choice under its key and removes it for Default", () => {
    const emoji = control("writing.emoji")
    const other = entry("custom.x", "Explain jargon.")
    const chosen = withResponseStyle([other], emoji, "none", new Date(0))
    expect(chosen).toEqual([
      other,
      {
        key: "writing.emoji",
        title: "Emoji",
        text: "Do not use emoji.",
        enabled: true,
        origin: "user",
        updatedAt: "1970-01-01T00:00:00.000Z",
        evidence: [],
      },
    ])
    // A learned value becomes the person's explicit choice when changed.
    const learned = [
      entry("writing.tone", "Prefer a formal tone.", {
        origin: "inferred",
        evidence: [{ memoryId: "m1" }],
      }),
    ]
    expect(
      withResponseStyle(learned, control("writing.tone"), "warm")[0]
    ).toMatchObject({
      origin: "user",
      text: "Prefer a warm, friendly tone.",
      evidence: [],
    })
    expect(withResponseStyle(chosen, emoji, "")).toEqual([other])
  })

  it("drops a learned entry's upkeep when it becomes an explicit choice", () => {
    const learned = [
      entry("writing.length", "Prefer detailed explanations when useful.", {
        origin: "inferred",
        syncQuery: "how I like answers",
        syncKind: "preference",
        syncStatus: "ok",
        context: [{ memoryId: "m", text: "t", observedAt: "2026-11-01" }],
      }),
    ]
    const [choice] = withResponseStyle(
      learned,
      control("writing.length"),
      "concise"
    )
    expect(choice).toMatchObject({ origin: "user", evidence: [] })
    expect(choice.syncQuery).toBeUndefined()
    expect(choice.syncKind).toBeUndefined()
    expect(choice.syncStatus).toBeUndefined()
    expect(choice.context).toBeUndefined()
  })

  it("leaves custom text under a style key as an editable instruction", () => {
    expect(
      isControlledResponseStyle(entry("writing.tone", "Prefer a formal tone."))
    ).toBe(true)
    expect(
      isControlledResponseStyle(
        entry("writing.tone", "Prefer a formal tone.", { enabled: false })
      )
    ).toBe(true)
    expect(
      isControlledResponseStyle(entry("writing.tone", "Talk like a pirate."))
    ).toBe(false)
    expect(
      isControlledResponseStyle(
        entry("writing.tone", "Talk like a pirate.", { enabled: false })
      )
    ).toBe(false)
    expect(isControlledResponseStyle(entry("custom.x", "Hi"))).toBe(false)
  })
})
