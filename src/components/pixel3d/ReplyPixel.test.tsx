import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  applyChatEmoteEvent,
  beginDraftEmoteRequest,
  invalidateDraftEmote,
  resetChatEmotes,
} from "@/lib/chatEmote"
import { TypingPixelLookContext } from "./PixelTyping"
import ReplyPixel, { createPixelPlace } from "./ReplyPixel"
import { selectableReply } from "./selectedReply"
import { createWaiting, useWaiting, WaitingContext } from "./waiting"

const activity = () => screen.getByTestId("reply-pixel").dataset.activity
const face = () =>
  screen.getByTestId("reply-pixel").querySelector<HTMLElement>(".pixel-avatar")!
    .dataset

describe("ReplyPixel", () => {
  afterEach(() => {
    resetChatEmotes()
    vi.useRealTimers()
    vi.unstubAllGlobals()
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
        <ReplyPixel agentId="research" latest />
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
      <ReplyPixel
        graphId="kg"
        sessionId="chat"
        streaming={streaming()}
        latest
      />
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

  it("feels along with what is being typed, beside the newest reply only", () => {
    render(() => (
      <>
        <ReplyPixel graphId="kg" sessionId="chat" latest />
        <ReplyPixel graphId="kg" sessionId="chat" streaming />
      </>
    ))
    const faces = () => {
      flush()
      return screen
        .getAllByTestId("reply-pixel")
        .map(
          (slot) =>
            slot.querySelector<HTMLElement>(".pixel-avatar")!.dataset.pixelFace
        )
    }
    const [calm, busy] = faces()
    beginDraftEmoteRequest("kg", "chat")
    applyChatEmoteEvent("chat", "kg", { mood: "sad", phase: "draft" })
    const [typed, other] = faces()
    expect(typed).not.toBe(calm)
    expect(other).toBe(busy)
    // The draft was sent or deleted.
    invalidateDraftEmote("kg", "chat")
    expect(faces()).toEqual([calm, busy])
  })

  it("stands beside the newest reply and the selected one only", () => {
    const Reply = (props: { id: string; latest?: boolean }) => (
      <div ref={(element) => selectableReply(element, () => props.id)}>
        <ReplyPixel replyId={props.id} latest={props.latest} />
        <p>{props.id}</p>
        <button type="button">copy {props.id}</button>
      </div>
    )
    render(() => (
      <>
        <Reply id="old" />
        <Reply id="older" />
        <Reply id="new" latest />
        <p>elsewhere</p>
      </>
    ))
    const pixels = () => {
      flush()
      return screen
        .getAllByTestId("reply-pixel")
        .map((slot) => !!slot.querySelector(".pixel-avatar"))
    }
    expect(pixels()).toEqual([false, false, true])
    fireEvent.click(screen.getByText("old"))
    expect(pixels()).toEqual([true, false, true])
    // Tabbing to a reply's buttons selects it too.
    screen.getByText("copy older").focus()
    expect(pixels()).toEqual([false, true, true])
    fireEvent.click(screen.getByText("elsewhere"))
    expect(pixels()).toEqual([false, false, true])
  })

  it.each([
    ["on a wide screen", false, undefined, true],
    ["on a phone", true, true, true],
    ["but not on any other narrow screen", true, false, false],
  ])(
    "goes under a reply while its name is out of view, %s",
    (_, narrow, phone, moves) => {
      let report: (ratio: number) => void = () => {}
      vi.stubGlobal("matchMedia", () => ({
        matches: narrow,
        addEventListener() {},
        removeEventListener() {},
      }))
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(private callback: (entries: object[]) => void) {}
          observe(element: Element) {
            // Every avatar watches itself as well.
            if (element.matches(".reply-pixel"))
              report = (intersectionRatio) =>
                this.callback([{ intersectionRatio }])
          }
          unobserve() {}
          disconnect() {}
        }
      )
      const Reply = () => {
        const place = createPixelPlace(() => !!phone)
        return (
          <>
            <ReplyPixel
              latest
              onSlot={place.onSlot}
              away={!place.nameInView()}
            />
            <ReplyPixel latest away={place.nameInView()} />
          </>
        )
      }
      render(() => <Reply />)
      const pixels = () => {
        flush()
        return screen
          .getAllByTestId("reply-pixel")
          .map((slot) => !!slot.querySelector(".pixel-avatar"))
      }
      expect(pixels()).toEqual([true, false])
      report(0)
      expect(pixels()).toEqual([!moves, moves])
      report(1)
      expect(pixels()).toEqual([true, false])
    }
  )
})
