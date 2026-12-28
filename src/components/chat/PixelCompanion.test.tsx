import { createSignal, flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  applyChatEmoteEvent,
  beginDraftEmoteRequest,
  CHAT_EMOTE_MOODS,
  invalidateDraftEmote,
  resetChatEmotes,
} from "@/lib/chatEmote"
import {
  announceSidebarBurrow,
  resetPixelStage,
  stagedPixelAgentId,
} from "@/lib/pixelStage"
import { resetPixelCompanionPreferenceForTests } from "@/lib/pixelCompanionPreference"
import { PixelCompanion } from "./PixelCompanion"
import { computePixelRenderVals } from "./pixelEngine"

describe("PixelCompanion", () => {
  beforeEach(() => {
    resetChatEmotes()
    resetPixelStage()
    resetPixelCompanionPreferenceForTests()
    flush()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("peeks bashfully on an empty unfocused chat and warms up on focus", () => {
    const { unmount } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={false}
      />
    ))
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "bashful"
    )
    unmount()

    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={true}
        draftText=""
        isStreaming={false}
        hasMessages={false}
      />
    ))
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "warm"
    )
  })

  it("acts out a minimized live call hosted beside it", () => {
    const [liveState, setLiveState] = createSignal<
      "listening" | "speaking" | "tool_calling" | null
    >("listening")
    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={false}
        liveState={liveState()}
      />
    ))
    const pixel = screen.getByTestId("pixel-companion")
    expect(pixel).toHaveAttribute("data-pixel-mood", "curious")
    setLiveState("speaking")
    flush()
    expect(pixel).toHaveAttribute("data-pixel-mood", "chatty")
    setLiveState("tool_calling")
    flush()
    expect(pixel).toHaveAttribute("data-pixel-mood", "thinking")
    setLiveState(null)
    flush()
    expect(pixel).toHaveAttribute("data-pixel-mood", "bashful")
  })

  it("shows determined mood while desktop Computer Use is acting and reacts to in-call chat.emote", () => {
    const [acting, setActing] = createSignal(false)
    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={false}
        liveState="listening"
        liveActing={acting()}
      />
    ))
    const pixel = screen.getByTestId("pixel-companion")
    expect(pixel).toHaveAttribute("data-pixel-mood", "curious")

    setActing(true)
    flush()
    expect(pixel).toHaveAttribute("data-pixel-mood", "determined")

    setActing(false)
    flush()
    applyChatEmoteEvent("main", "", { mood: "celebrate", phase: "response" })
    flush()
    expect(pixel).toHaveAttribute("data-pixel-mood", "celebrate")
  })

  it("reacts live to server chat.emote frames streamed over WebSocket", () => {
    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={true}
        hasMessages={true}
      />
    ))
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "thinking"
    )

    applyChatEmoteEvent("main", "", {
      mood: "determined",
      phase: "response",
      confidence: 0.91,
    })
    flush()

    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "determined"
    )
  })

  it("rests as Scout and renders every chat mood on the same matte head", () => {
    const { container } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={true}
      />
    ))
    const companion = screen.getByTestId("pixel-companion")
    expect(companion.querySelector(".pixel-avatar__face")).not.toBeNull()
    expect(
      container.querySelector("filter, radialGradient, [clip-path]")
    ).toBeNull()
    const head = companion.querySelector(".pixel-companion-head")
    expect(head).toHaveAttribute("fill", "#44D7DF")
    for (const mood of CHAT_EMOTE_MOODS) {
      applyChatEmoteEvent("main", "", { mood, phase: "response" })
      flush()
      expect(companion).toHaveAttribute("data-pixel-mood", mood)
      expect(companion.querySelector(".pixel-companion-head")).toBe(head)
      expect(
        companion.querySelector(".pixel-companion-expression path[d]")
      ).not.toBeNull()
      const eyes = companion.querySelector(".pxeyeopen")
      if (mood === "flat" || mood === "stern") expect(eyes).not.toBeNull()
      if (eyes) {
        expect(eyes.querySelectorAll("path")).toHaveLength(1)
        expect(eyes.querySelector("path")).toHaveAttribute(
          "fill",
          "currentColor"
        )
        expect(eyes.querySelector("path")?.getAttribute("d")).toBeTruthy()
      }
    }
  })

  it("computes 3D projected SVG paths for every key mood including focused book/math", () => {
    const focused = computePixelRenderVals({
      mood: "focused",
      yaw: -14,
      pitch: 6,
      size: 112,
      uid: "test-px",
      animPhaseSeconds: 1.2,
    })
    expect(focused.bookOn).toBe(true)
    expect(focused.mathBits.length).toBeGreaterThan(0)
    expect(focused.gridFront.length).toBeGreaterThan(0)

    const cool = computePixelRenderVals({
      mood: "cool",
      yaw: 0,
      pitch: 0,
      size: 112,
      uid: "test-px2",
      animPhaseSeconds: 0.5,
    })
    expect(cool.fxFace.length).toBeGreaterThan(0)
  })

  it("claims the Pixel stage and runs the burrowed -> zooting -> ready handoff on agent switch", () => {
    vi.useFakeTimers()
    const [agentKey, setAgentKey] = createSignal("main")
    const [shape, setShape] = createSignal<"round" | "ears">("round")
    const [tint, setTint] = createSignal("#5CE1E6")

    const { unmount } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId={agentKey()}
        agentKey={agentKey()}
        shape={shape()}
        tint={tint()}
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={true}
      />
    ))
    expect(stagedPixelAgentId()).toBe("main")
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-stage",
      "ready"
    )
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-shape",
      "round"
    )

    // Phase 1 ("zup!"): user clicks another agent in the sidebar.
    announceSidebarBurrow("agent-ops")
    setAgentKey("agent-ops")
    setShape("ears")
    setTint("#F5C451")
    flush()

    expect(stagedPixelAgentId()).toBe("agent-ops")
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-stage",
      "burrowed"
    )

    // Phase 2 ("zoot!"): after the sidebar dive finishes, Pixel springs up
    // with the newly selected agent's matching head shape.
    vi.advanceTimersByTime(180)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-stage",
      "zooting"
    )
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-shape",
      "ears"
    )

    // Settles back to ready after the spring overshoot completes.
    vi.advanceTimersByTime(460)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-stage",
      "ready"
    )

    unmount()
    flush()
    expect(stagedPixelAgentId()).toBeNull()
  })

  it("swaps immediately on rapid switches while already burrowed without accumulating full delays", () => {
    vi.useFakeTimers()
    const [agentKey, setAgentKey] = createSignal("main")
    const [shape, setShape] = createSignal<"round" | "ears" | "tall">("round")
    const [tint, setTint] = createSignal("#5CE1E6")

    render(() => (
      <PixelCompanion
        graphId=""
        sessionId={agentKey()}
        agentKey={agentKey()}
        shape={shape()}
        tint={tint()}
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={true}
      />
    ))

    // First click: ducks down while keeping the previous agent's silhouette briefly.
    announceSidebarBurrow("agent-ops")
    setAgentKey("agent-ops")
    setShape("ears")
    setTint("#F5C451")
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-stage",
      "burrowed"
    )

    // Second click 40ms later while still burrowed: swaps immediately to the
    // newest agent's shape and pops up promptly instead of waiting another 170ms.
    vi.advanceTimersByTime(40)
    announceSidebarBurrow("agent-code")
    setAgentKey("agent-code")
    setShape("tall")
    setTint("#5AE89A")
    flush()

    expect(stagedPixelAgentId()).toBe("agent-code")
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-shape",
      "tall"
    )
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-stage",
      "burrowed"
    )

    vi.advanceTimersByTime(60)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-stage",
      "zooting"
    )
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-shape",
      "tall"
    )
  })

  it("displays live phase=draft emotes while typing, holds them while draft text stays, and resets when cleared", () => {
    vi.useFakeTimers()
    const [draftText, setDraftText] = createSignal("I am feeling really sad")
    const [focused, setFocused] = createSignal(true)

    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={focused()}
        draftText={draftText()}
        isStreaming={false}
        hasMessages={true}
      />
    ))

    // Before a draft emote arrives, Pixel leans in curiously while typing.
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "curious"
    )

    const seq1 = beginDraftEmoteRequest("", "main")
    applyChatEmoteEvent(
      "main",
      "",
      { mood: "sad", phase: "draft", confidence: 0.94 },
      { draftSeq: seq1 }
    )
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "sad"
    )

    // Draft emote does not expire after the 7.5s post-turn hold window while
    // the unsent draft remains in the composer.
    vi.advanceTimersByTime(10_000)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "sad"
    )

    // Switching sentiment while typing updates Pixel live (e.g. angry -> stern, motivational -> determined).
    setDraftText("I am furious that this keeps breaking")
    const seq2 = beginDraftEmoteRequest("", "main")
    applyChatEmoteEvent(
      "main",
      "",
      { mood: "stern", phase: "draft", confidence: 0.91 },
      { draftSeq: seq2 }
    )
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "stern"
    )

    setDraftText("Let's crush this workout and win today!")
    const seq3 = beginDraftEmoteRequest("", "main")
    applyChatEmoteEvent(
      "main",
      "",
      { mood: "determined", phase: "draft", confidence: 0.93 },
      { draftSeq: seq3 }
    )
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "determined"
    )

    // Emptying the composer clears the draft mood back to warm (focused).
    setDraftText("")
    invalidateDraftEmote("", "main")
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "warm"
    )

    setFocused(false)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "happy"
    )
  })

  it("keeps a blurred draft expression after a previous reply hold expires", () => {
    vi.useFakeTimers()
    const [text, setText] = createSignal("")
    const { container } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText={text()}
        isStreaming={false}
        hasMessages={true}
      />
    ))
    applyChatEmoteEvent("main", "", { mood: "proud", phase: "response" })
    flush()
    setText("A busy day")
    const draftSeq = beginDraftEmoteRequest("", "main")
    applyChatEmoteEvent(
      "main",
      "",
      { mood: "rushed", phase: "draft" },
      { draftSeq }
    )
    flush()
    vi.advanceTimersByTime(8000)
    flush()
    expect(
      container.querySelector(".pixel-companion-expression")
    ).not.toBeNull()
    setText("")
    flush()
    expect(container.querySelector(".pixel-companion-idle")).not.toBeNull()
  })

  it("moves only while there is something going on", () => {
    const [streaming, setStreaming] = createSignal(false)
    const [text, setText] = createSignal("")
    const { container } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="resting"
        composerFocused={true}
        draftText={text()}
        isStreaming={streaming()}
        hasMessages={true}
      />
    ))
    const resting = () => !!container.querySelector("[data-pixel-resting]")
    flush()
    expect(resting()).toBe(true)
    setText("Hi")
    flush()
    expect(resting()).toBe(false)
    setText("")
    setStreaming(true)
    flush()
    expect(resting()).toBe(false)
    setStreaming(false)
    flush()
    expect(resting()).toBe(true)
  })

  it("re-arms the 7.5s turn hold when a second stream finishes without a new emote seq", () => {
    vi.useFakeTimers()
    const [streaming, setStreaming] = createSignal(false)

    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={streaming()}
        hasMessages={true}
      />
    ))

    applyChatEmoteEvent("main", "", { mood: "proud", phase: "response" })
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "proud"
    )

    // First turn hold expires after 7.5s.
    vi.advanceTimersByTime(7600)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "happy"
    )

    // Next stream starts and finishes without emitting a new emote seq -> hold
    // must still expire after 7.5s rather than staying stuck on "proud".
    setStreaming(true)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "proud"
    )
    setStreaming(false)
    flush()
    vi.advanceTimersByTime(7600)
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "happy"
    )
  })

  it("ignores a recent pre-call emote when entering Live Mode until a fresh in-call emote arrives", () => {
    vi.useFakeTimers()
    const [liveState, setLiveState] = createSignal<
      "listening" | "speaking" | undefined
    >(undefined)

    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={true}
        liveState={liveState()}
      />
    ))

    applyChatEmoteEvent("main", "", { mood: "proud", phase: "response" })
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "proud"
    )

    // Advance slightly so liveEnteredAt() is strictly greater than the pre-call emote.
    vi.advanceTimersByTime(50)
    setLiveState("listening")
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "curious"
    )

    // A fresh in-call emote after live entry is displayed.
    vi.advanceTimersByTime(50)
    applyChatEmoteEvent("main", "", { mood: "celebrate", phase: "response" })
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "celebrate"
    )
  })

  it("does not re-query matchMedia or rewrite SVG face paths on every typed character", () => {
    const matchMediaSpy = vi.spyOn(window, "matchMedia")
    const [draftText, setDraftText] = createSignal("")
    const { container } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={true}
        draftText={draftText()}
        isStreaming={false}
        hasMessages={true}
      />
    ))
    // First non-empty character transitions into curious typing gaze once.
    setDraftText("H")
    flush()
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "curious"
    )
    const callsAfterFirstChar = matchMediaSpy.mock.calls.length
    const snapshotPaths = () =>
      Array.from(container.querySelectorAll("svg path")).map((el) =>
        el.getAttribute("d")
      )
    const pathsAfterFirstChar = snapshotPaths()

    // Subsequent keystrokes keep the same 3D projection without touching matchMedia.
    for (const next of ["He", "Hel", "Hell", "Hello", "Hello world typing"]) {
      setDraftText(next)
      flush()
    }
    expect(matchMediaSpy.mock.calls.length).toBe(callsAfterFirstChar)
    expect(snapshotPaths()).toEqual(pathsAfterFirstChar)
    matchMediaSpy.mockRestore()
  })
  it("offers an accessible X that calls onDismiss only when one is given", () => {
    const { unmount } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={false}
      />
    ))
    expect(screen.queryByTestId("pixel-companion-dismiss")).toBeNull()
    unmount()

    const onDismiss = vi.fn()
    const dismissible = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={false}
        onDismiss={onDismiss}
      />
    ))
    const button = screen.getByRole("button", { name: "Hide Pixel" })
    fireEvent.click(button)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    dismissible.unmount()
  })
})
