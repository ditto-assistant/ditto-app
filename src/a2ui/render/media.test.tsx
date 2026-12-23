/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createSurface } from "../runtime/surface"
import type { A2UIComponent } from "../runtime/types"
import { type FileRefHost, linkDomain } from "../runtime/fileRefs"
import { A2UISurface } from "./A2UIRenderer"

afterEach(cleanup)

const FILE = {
  fileId: "f_1",
  url: "blob:host-issued/f_1",
  name: "Standup.mp3",
  mime: "audio/mpeg",
  sizeBytes: 2_516_582,
}

const host: FileRefHost = {
  resolve: (id) => (id === "f_1" ? FILE : undefined),
  open: vi.fn(),
}

/**
 * Build a one-shot surface from a component list. `files` is passed through
 * verbatim — no default — so a test can assert the no-host behaviour.
 */
function mount(components: A2UIComponent[], files?: FileRefHost) {
  const surface = createSurface()
  surface.apply({
    version: "v0.9",
    createSurface: { surfaceId: "s", catalogId: "c" },
  })
  surface.apply({
    version: "v0.9",
    updateComponents: { surfaceId: "s", components },
  })
  const result = render(() => <A2UISurface surface={surface} files={files} />)
  return { surface, ...result }
}

describe("file references", () => {
  it("resolves a user-owned file rather than a model-authored URL", () => {
    const { container } = mount(
      [{ id: "root", component: "MediaPlayer", fileId: "f_1" }],
      host
    )
    const audio = container.querySelector("audio")
    expect(audio?.getAttribute("src")).toBe(FILE.url)
  })

  it("renders an inert placeholder when the viewer cannot access the file", () => {
    const { container } = mount(
      [{ id: "root", component: "MediaPlayer", fileId: "f_does_not_exist" }],
      host
    )
    // Nothing is fetched and no player is offered.
    expect(container.querySelector("audio")).toBeNull()
    expect(container.querySelector("video")).toBeNull()
    expect(screen.getByText(/unavailable/i)).toBeTruthy()
  })

  it("resolves nothing at all when no host is provided", () => {
    // Docs, exports and tests must never reach the network.
    const { container } = mount([
      { id: "root", component: "MediaPlayer", fileId: "f_1" },
    ])
    expect(container.querySelector("audio")).toBeNull()
  })

  it("never autoplays and fetches nothing until the user presses play", () => {
    const { container } = mount(
      [{ id: "root", component: "MediaPlayer", fileId: "f_1" }],
      host
    )
    const audio = container.querySelector("audio")
    expect(audio?.hasAttribute("autoplay")).toBe(false)
    // `preload="none"` is what keeps a card in the transcript from costing
    // bandwidth (and from telling the host it was rendered).
    expect(audio?.getAttribute("preload")).toBe("none")
  })

  it("never invents a duration it does not know", () => {
    // preload="none" means metadata is absent until the user presses play, so
    // the element reports 0. Claiming "0:00 / 0:00" told the user the track
    // was empty and left a dead-looking scrubber.
    mount([{ id: "root", component: "MediaPlayer", fileId: "f_1" }], host)
    expect(screen.getByText(/—:—/)).toBeTruthy()
    const scrub = screen.getByLabelText(/^Seek/) as HTMLInputElement
    expect(scrub.disabled, "unknown length must not be scrubbable").toBe(true)
  })

  it("uses the host-supplied duration before playback starts", () => {
    const withDuration: FileRefHost = {
      resolve: () => ({ ...FILE, durationMs: 754_000 }),
    }
    mount(
      [{ id: "root", component: "MediaPlayer", fileId: "f_1" }],
      withDuration
    )
    // 754s = 12:34, known without fetching a byte.
    expect(screen.getByText(/12:34/)).toBeTruthy()
    const scrub = screen.getByLabelText(/^Seek/) as HTMLInputElement
    expect(scrub.disabled).toBe(false)
  })

  it("exposes a keyboard-operable scrubber, not a bare div", () => {
    mount([{ id: "root", component: "MediaPlayer", fileId: "f_1" }], host)
    const scrub = screen.getByLabelText(/^Seek/) as HTMLInputElement
    // A real range input means arrows/Home/End and screen readers work for
    // free, rather than being reimplemented (badly) on a div.
    expect(scrub.tagName).toBe("INPUT")
    expect(scrub.type).toBe("range")
  })

  it("renders a clickable transcript that can seek the player", () => {
    mount(
      [
        {
          id: "root",
          component: "MediaPlayer",
          fileId: "f_1",
          transcript: [
            { timeMs: 0, text: "Intro" },
            { timeMs: 62_000, text: "Budget" },
          ],
        },
      ],
      host
    )
    expect(screen.getByText("Budget")).toBeTruthy()
    // Cue times are shown as clock time, not raw milliseconds.
    expect(screen.getByText("1:02")).toBeTruthy()
  })

  it("routes Image through a fileId, so no model URL can be loaded", () => {
    const { container } = mount(
      [{ id: "root", component: "Image", fileId: "f_1", alt: "Cover" }],
      host
    )
    expect(container.querySelector("img")?.getAttribute("src")).toBe(FILE.url)
  })

  it("opens a file reference in the product rather than a new tab", () => {
    mount(
      [{ id: "root", component: "FileRefCard", fileId: "f_1", label: "Notes" }],
      host
    )
    screen.getByRole("button", { name: /Notes/ }).click()
    expect(host.open).toHaveBeenCalledWith("f_1")
  })
})

describe("citations", () => {
  it("shows the destination domain without fetching anything", () => {
    const { container } = mount([
      {
        id: "root",
        component: "CitationChip",
        href: "https://www.arxiv.org/abs/1",
        label: "Attention",
      },
    ])
    expect(screen.getByText("arxiv.org")).toBeTruthy()
    // No favicon, preview image, or iframe: rendering a citation must not tell
    // the linked host that this user read this card.
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("iframe")).toBeNull()
    expect(container.querySelector("link[rel=prefetch]")).toBeNull()
  })

  it("refuses to render a link for non-http(s) schemes", () => {
    for (const href of [
      "javascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "file:///etc/passwd",
    ]) {
      const { container, unmount } = mount([
        { id: "root", component: "CitationChip", href, label: "Bad" },
      ])
      expect(container.querySelector("button")).toBeNull()
      expect(screen.getByText(/unsupported link/i)).toBeTruthy()
      unmount()
    }
  })

  it("parses domains defensively", () => {
    expect(linkDomain("https://www.example.com/a?b=c")).toBe("example.com")
    expect(linkDomain("javascript:alert(1)")).toBe("")
    expect(linkDomain("not a url")).toBe("")
  })
})

describe("streaming", () => {
  const partial: A2UIComponent[] = [
    { id: "root", component: "Column", children: ["a", "b"] },
    { id: "a", component: "Text", text: "arrived" },
  ]

  it("shows a placeholder for a child that has not arrived yet", () => {
    const surface = createSurface()
    surface.beginStream()
    surface.apply({
      version: "v0.9",
      createSurface: { surfaceId: "s", catalogId: "c" },
    })
    surface.apply({
      version: "v0.9",
      updateComponents: { surfaceId: "s", components: partial },
    })
    const { container } = render(() => <A2UISurface surface={surface} />)

    expect(screen.getByText("arrived")).toBeTruthy()
    expect(container.querySelector(".dt-node-pending")).toBeTruthy()
    // The half-built card must not shout about its own incompleteness.
    expect(container.querySelector(".dt-render-error")).toBeNull()
  })

  it("turns an unresolved reference into a real error once finalized", () => {
    const surface = createSurface()
    surface.beginStream()
    surface.apply({
      version: "v0.9",
      createSurface: { surfaceId: "s", catalogId: "c" },
    })
    surface.apply({
      version: "v0.9",
      updateComponents: { surfaceId: "s", components: partial },
    })
    const { container } = render(() => <A2UISurface surface={surface} />)
    surface.finalize()
    flush()

    // A reference that never arrived is a genuine bug and must be visible.
    expect(container.querySelector(".dt-render-error")).toBeTruthy()
  })

  it("still fails loudly for one-shot surfaces that never stream", () => {
    const { container } = mount(partial)
    expect(container.querySelector(".dt-render-error")).toBeTruthy()
  })
})

describe("local functions", () => {
  it("updates the data model with no server round-trip", () => {
    const onEvent = vi.fn()
    const surface = createSurface({ onEvent })
    surface.apply({
      version: "v0.9",
      createSurface: { surfaceId: "s", catalogId: "c" },
    })
    surface.apply({
      version: "v0.9",
      updateDataModel: { surfaceId: "s", path: "/open", value: false },
    })

    surface.dispatch({
      functionCall: { call: "toggleData", args: { path: "/open" } },
    })
    flush()
    expect(surface.getData("/open")).toBe(true)

    surface.dispatch({
      functionCall: { call: "setData", args: { path: "/open", value: false } },
    })
    flush()
    expect(surface.getData("/open")).toBe(false)

    // The whole point: the agent is never consulted for local UI state.
    expect(onEvent).not.toHaveBeenCalled()
  })

  it("drives conditional rendering through `visible`", () => {
    const surface = createSurface()
    surface.apply({
      version: "v0.9",
      createSurface: { surfaceId: "s", catalogId: "c" },
    })
    surface.apply({
      version: "v0.9",
      updateComponents: {
        surfaceId: "s",
        components: [
          { id: "root", component: "Column", children: ["detail"] },
          {
            id: "detail",
            component: "Text",
            text: "hidden detail",
            visible: { path: "/open" },
          },
        ],
      },
    })
    render(() => <A2UISurface surface={surface} />)

    expect(screen.queryByText("hidden detail")).toBeNull()
    surface.dispatch({
      functionCall: { call: "toggleData", args: { path: "/open" } },
    })
    flush()
    expect(screen.getByText("hidden detail")).toBeTruthy()
  })
})

it("dispatches the current selection before the deferred render commits", () => {
  const onEvent = vi.fn()
  const surface = createSurface({ onEvent })
  surface.apply({
    version: "v0.9",
    createSurface: { surfaceId: "s", catalogId: "c", sendDataModel: true },
  })
  surface.setData("/selected", "new")
  surface.dispatch({
    event: { name: "choose", context: { selected: { path: "/selected" } } },
  })
  expect(onEvent).toHaveBeenCalledWith({
    surfaceId: "s",
    name: "choose",
    context: { selected: "new" },
    dataModel: { selected: "new" },
  })
})

it("stops the next-item countdown when its surface unmounts", () => {
  vi.useFakeTimers()
  try {
    const { surface, unmount } = mount([
      {
        id: "root",
        component: "WhatsNextItem",
        title: "Next item",
        countdownSeconds: 2,
        openAction: { functionCall: { call: "open" } },
      },
    ])
    const open = vi.fn()
    surface.functions.open = open
    flush()
    vi.advanceTimersByTime(1000)
    flush()
    expect(screen.getByText("Opens in 1s")).toBeTruthy()
    unmount()
    vi.advanceTimersByTime(3000)
    expect(open).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
