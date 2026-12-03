import { describe, expect, it } from "vitest"
import {
  applyCommittedTranscript,
  applyPartialTranscript,
  clearPartialTranscript,
  createDictationTranscript,
  finalizeDictationTranscript,
  joinTranscriptSegment,
  renderDictationTranscript,
} from "./transcriptMerge"

describe("transcriptMerge", () => {
  it("merges partial revisions and committed segments in order", () => {
    let state = createDictationTranscript("")

    state = applyPartialTranscript(state, "hello")
    expect(renderDictationTranscript(state)).toEqual({
      stableText: "",
      interimText: "hello",
      fullText: "hello",
      dictatedText: "hello",
      hasDictatedText: true,
    })

    // Partial revises in place without duplicating earlier partial words
    state = applyPartialTranscript(state, "Hello world")
    expect(renderDictationTranscript(state).fullText).toBe("Hello world")

    // Commit locks the segment and clears interim text
    state = applyCommittedTranscript(state, "Hello world.")
    expect(renderDictationTranscript(state)).toEqual({
      stableText: "Hello world.",
      interimText: "",
      fullText: "Hello world.",
      dictatedText: "Hello world.",
      hasDictatedText: true,
    })

    // Next utterance streams live after the committed sentence
    state = applyPartialTranscript(state, "How are")
    expect(renderDictationTranscript(state)).toEqual({
      stableText: "Hello world.",
      interimText: "How are",
      fullText: "Hello world. How are",
      dictatedText: "Hello world. How are",
      hasDictatedText: true,
    })

    state = applyCommittedTranscript(state, "How are you?")
    expect(renderDictationTranscript(state).fullText).toBe(
      "Hello world. How are you?"
    )
  })

  it("preserves existing composer draft text with clean spacing and newlines", () => {
    let withWord = createDictationTranscript("Remind me to")
    withWord = applyPartialTranscript(withWord, "call Sarah")
    expect(renderDictationTranscript(withWord).fullText).toBe(
      "Remind me to call Sarah"
    )

    let withTrailingSpace = createDictationTranscript("Remind me to ")
    withTrailingSpace = applyCommittedTranscript(
      withTrailingSpace,
      "call Sarah"
    )
    expect(renderDictationTranscript(withTrailingSpace).fullText).toBe(
      "Remind me to call Sarah"
    )

    let withNewline = createDictationTranscript("Agenda:\n")
    withNewline = applyCommittedTranscript(withNewline, "Ship streaming STT")
    expect(renderDictationTranscript(withNewline).fullText).toBe(
      "Agenda:\nShip streaming STT"
    )
  })

  it("handles punctuation and opening/closing quotes without stray or missing spaces", () => {
    expect(joinTranscriptSegment("Hello", ", world")).toBe("Hello, world")
    expect(joinTranscriptSegment("Wait", "...")).toBe("Wait...")
    expect(joinTranscriptSegment("Say (", "hi")).toBe("Say (hi")
    expect(joinTranscriptSegment('He said "hi"', "call Sarah")).toBe(
      'He said "hi" call Sarah'
    )
    expect(joinTranscriptSegment('He said "hi!"', "and left")).toBe(
      'He said "hi!" and left'
    )
    expect(joinTranscriptSegment('Say "', "hello")).toBe('Say "hello')
    expect(joinTranscriptSegment('("', "hello")).toBe('("hello')
    expect(joinTranscriptSegment("It", "'s working")).toBe("It's working")
  })

  it("ignores blank committed segments while clearing stale partial text", () => {
    let state = createDictationTranscript("Draft")
    state = applyPartialTranscript(state, "um")
    state = applyCommittedTranscript(state, "   ")

    expect(state.committedSegments).toEqual([])
    expect(state.partialText).toBe("")
    expect(renderDictationTranscript(state).fullText).toBe("Draft")
  })

  it("clears partial text cleanly on stream interruption without losing committed text", () => {
    let state = createDictationTranscript("")
    state = applyCommittedTranscript(state, "First sentence.")
    state = applyPartialTranscript(state, "incomplete partial")
    state = clearPartialTranscript(state)

    expect(renderDictationTranscript(state)).toEqual({
      stableText: "First sentence.",
      interimText: "",
      fullText: "First sentence.",
      dictatedText: "First sentence.",
      hasDictatedText: true,
    })
  })

  it("promotes remaining partial text when finalizing before server commit", () => {
    let state = createDictationTranscript("Note:")
    state = applyCommittedTranscript(state, "First part.")
    state = applyPartialTranscript(state, "Second part")

    const finalized = finalizeDictationTranscript(state)
    expect(finalized.text).toBe("Note: First part. Second part")
    expect(finalized.state.partialText).toBe("")
    expect(finalized.state.committedSegments).toEqual([
      "First part.",
      "Second part",
    ])
  })
})
