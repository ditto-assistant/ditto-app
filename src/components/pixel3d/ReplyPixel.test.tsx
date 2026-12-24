import { render, screen } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { applyChatEmoteEvent, resetChatEmotes } from "@/lib/chatEmote"
import { TypingPixelLookContext } from "./PixelTyping"
import ReplyPixel from "./ReplyPixel"
import { createWaiting, useWaiting, WaitingContext } from "./waiting"

const activity = () => screen.getByTestId("reply-pixel").dataset.activity
const face = () =>
  screen.getByTestId("reply-pixel").querySelector<HTMLElement>(".pixel-avatar")!
    .dataset

describe("ReplyPixel", () => {
  afterEach(() => {
    resetChatEmotes()
    vi.useRealTimers()
  })

  it("acts out the reply on its way, then rests beside it", () => {
    const [streaming, setStreaming] = createSignal(true)
    const [written, setWritten] = createSignal(false)
    render(() => <ReplyPixel streaming={streaming()} written={written()} />)
    expect(activity()).toBe("thinking")
    setWritten(true)
    flush()
    expect(activity()).toBe("writing")
    setStreaming(false)
    flush()
    expect(activity()).toBeUndefined()
  })

  it("holds up the question sign until every card is decided", () => {
    const [first, setFirst] = createSignal(true)
    const [second, setSecond] = createSignal(true)
    const Card = (props: { undecided: boolean }) => {
      useWaiting(() => props.undecided)
      return null
    }
    const Reply = () => {
      const cards = createWaiting()
      return (
        <WaitingContext value={cards.join}>
          <ReplyPixel waiting={cards.waiting()} />
          <Card undecided={first()} />
          <Show when={second()}>
            <Card undecided />
          </Show>
        </WaitingContext>
      )
    }
    render(() => <Reply />)
    flush()
    expect(activity()).toBe("question")
    setFirst(false)
    flush()
    expect(activity()).toBe("question")
    // A card that goes away no longer counts.
    setSecond(false)
    flush()
    expect(activity()).toBeUndefined()
  })

  it("wears the look of the agent that wrote the reply", () => {
    render(() => (
      <TypingPixelLookContext
        value={(id) =>
          id === "research"
            ? { color: "coral", shape: "bean" }
            : { color: "tide", shape: "round" }
        }
      >
        <ReplyPixel agentId="research" />
      </TypingPixelLookContext>
    ))
    expect(face().pixelColor).toBe("coral")
    expect(face().pixelShape).toBe("bean")
  })

  it("keeps the mood a reply ended on for a moment, and never on old ones", () => {
    vi.useFakeTimers()
    applyChatEmoteEvent("chat", "kg", { mood: "sad", phase: "response" })
    const [streaming, setStreaming] = createSignal(true)
    render(() => (
      <ReplyPixel graphId="kg" sessionId="chat" streaming={streaming()} />
    ))
    flush()
    const sad = face().pixelFace
    setStreaming(false)
    flush()
    expect(face().pixelFace).toBe(sad)
    vi.advanceTimersByTime(8000)
    flush()
    expect(face().pixelFace).toBe("calm")
  })
})
