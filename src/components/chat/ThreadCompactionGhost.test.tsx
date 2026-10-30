import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ThreadCompactionEntry } from "@/api/threadCompaction"
import {
  CompactionDrawerEntry,
  CompactionLiveIndicator,
  CompactionMarker,
  CompactionSummaryDialog,
  formatCompactedAt,
} from "./ThreadCompactionGhost"
import type { JSX } from "@solidjs/web"

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronLeft: Icon,
    ChevronRight: Icon,
    Layers: Icon,
    Loader2: Icon,
    XIcon: Icon,
  }
})

const older: ThreadCompactionEntry = {
  id: 1,
  createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
  foldedPairs: 12,
  anchorPairID: "pair-12",
  anchorTimestamp: new Date(Date.now() - 2 * 3600_000 - 5000).toISOString(),
  compactedState: {
    currentObjective: "Plan the Lisbon trip",
    knowledgeDiff: "Dates fixed to October",
    activeConstraints: "Budget under 2k",
    summary: "We compared flights and picked October.",
  },
}
const newer: ThreadCompactionEntry = {
  id: 2,
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  foldedPairs: 12,
  anchorPairID: "pair-19",
  anchorTimestamp: new Date(Date.now() - 5 * 60_000 - 5000).toISOString(),
  compactedState: {
    currentObjective: "Book the hotel",
    knowledgeDiff: "Alfama chosen",
    activeConstraints: "Budget under 2k",
    summary: "Hotel shortlist narrowed to two.",
  },
}
const entries = [newer, older]

const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock("@/hooks/useMediaQuery", () => ({
  useReducedMotion: () => () => motion.reduced,
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  motion.reduced = false
})

describe("formatCompactedAt", () => {
  it("renders relative time and tolerates bad input", () => {
    const now = Date.parse("2026-09-06T12:00:00Z")
    expect(formatCompactedAt("2026-09-06T11:58:00Z", now)).toMatch(/2 minutes/)
    expect(formatCompactedAt("2026-09-05T12:00:00Z", now)).toMatch(
      /yesterday|1 day/
    )
    expect(formatCompactedAt("garbage", now)).toBe("")
    expect(formatCompactedAt(null, now)).toBe("")
  })
})

describe("CompactionDrawerEntry", () => {
  it("offers the saved summary from the composer drawer", () => {
    const onOpen = vi.fn()
    render(() => (
      <CompactionDrawerEntry latest={newer} live={null} onOpen={onOpen} />
    ))
    const button = screen.getByRole("button", { name: "Conversation summary" })
    expect(button).toHaveAttribute(
      "aria-controls",
      "v2-composer-summary-drawer"
    )
    fireEvent.click(button)
    flush()
    expect(onOpen).toHaveBeenCalledWith("compaction:2")
  })

  it("announces live phases from the active compact drawer entry only", () => {
    const [live, setLive] = createSignal<
      import("@/hooks/useThreadCompaction").LiveCompaction
    >({ status: "running", scope: "thread", pairs: 12, at: Date.now() })
    render(() => (
      <>
        <CompactionDrawerEntry
          latest={newer}
          live={live()}
          compact
          enabled
          onOpen={() => {}}
        />
        <CompactionDrawerEntry
          latest={newer}
          live={live()}
          compact
          enabled={false}
          onOpen={() => {}}
        />
      </>
    ))
    expect(screen.getAllByRole("status")).toHaveLength(1)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Compacting conversation"
    )
    setLive({ ...live(), status: "failed" })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Compaction didn't finish"
    )
    setLive({ ...live(), status: "completed" })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Compacted 12 turns")
  })

  it("announces compaction in the drawer before a summary exists", () => {
    render(() => (
      <CompactionDrawerEntry
        latest={null}
        live={{ status: "running", scope: "thread", pairs: 12, at: Date.now() }}
        onOpen={() => {}}
      />
    ))
    expect(screen.getByRole("status")).toHaveTextContent(
      "Compacting conversation"
    )
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("CompactionMarker", () => {
  it("renders a dashed ghost pill keyed by the entry and reports clicks", () => {
    const onOpen = vi.fn()
    render(() => <CompactionMarker entry={older} onOpen={onOpen} />)
    const marker = screen.getByTestId("compaction-marker")
    expect(marker.getAttribute("data-compaction-key")).toBe("compaction:1")
    expect(marker.closest(".message-pair")).toBeNull()
    const button = screen.getByRole("button", {
      name: /earlier conversation compacted/i,
    })
    expect(button.className).toContain("border-dashed")
    expect(button.textContent).toContain("12 turns")
    fireEvent.click(button)
    flush()
    expect(onOpen).toHaveBeenCalledWith("compaction:1")
  })
})

describe("CompactionSummaryDialog", () => {
  const pointer = (
    target: HTMLElement,
    type: string,
    x: number,
    y: number,
    extra: Record<string, unknown> = {}
  ) => {
    const event = new Event(type, { bubbles: true })
    Object.assign(event, {
      pointerType: "touch",
      pointerId: 1,
      isPrimary: true,
      clientX: x,
      clientY: y,
      ...extra,
    })
    fireEvent(target, event)
    flush()
  }
  const swipe = (target: HTMLElement, from: number, to: number) => {
    pointer(target, "pointerdown", from, 250)
    pointer(target, "pointermove", to, 252)
    pointer(target, "pointerup", to, 252)
  }
  const renderPager = (pages = entries, initial = "compaction:2") => {
    const [activeKey, setActiveKey] = createSignal(initial)
    const onChange = vi.fn(setActiveKey)
    const [open, setOpen] = createSignal(true)
    render(() => (
      <CompactionSummaryDialog
        open={open()}
        onOpenChange={setOpen}
        entries={pages}
        activeKey={activeKey()}
        onActiveKeyChange={onChange}
      />
    ))
    return { onChange, setOpen }
  }

  it("swipes right to older and left to newer, resetting only the summary scroll", async () => {
    const { onChange } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    const body = screen.getByTestId("compaction-summary-body")
    body.scrollTop = 150
    swipe(body, 100, 220)
    expect(dialog).toHaveTextContent("Compaction 1 of 2")
    expect(dialog).toHaveTextContent("Plan the Lisbon trip")
    expect(body.scrollTop).toBe(0)
    swipe(body, 220, 100)
    expect(dialog).toHaveTextContent("Compaction 2 of 2")
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it("does not wrap at either end", async () => {
    const { onChange } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    swipe(dialog, 220, 100)
    expect(onChange).not.toHaveBeenCalled()
    swipe(dialog, 100, 220)
    swipe(dialog, 100, 220)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("tracks the finger, previews the adjacent page, then commits after settling", async () => {
    const { onChange } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    Object.defineProperty(
      screen.getByTestId("compaction-summary-viewport"),
      "clientWidth",
      { value: 300 }
    )
    const track = screen.getByTestId("compaction-summary-track")
    vi.useFakeTimers()
    pointer(dialog, "pointerdown", 100, 250)
    pointer(dialog, "pointermove", 200, 250)
    expect(track.style.transform).toBe("translate3d(100px, 0, 0)")
    expect(track.style.transition).toBe("none")
    const neighbor = screen.getByTestId("compaction-summary-neighbor")
    expect(neighbor).toHaveTextContent("Plan the Lisbon trip")
    expect(neighbor).toHaveAttribute("aria-hidden", "true")
    expect(onChange).not.toHaveBeenCalled()
    pointer(dialog, "pointerup", 200, 250)
    expect(track.style.transform).toBe("translate3d(300px, 0, 0)")
    expect(track.style.transition).toContain("220ms")
    expect(onChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(260)
    flush()
    expect(onChange).toHaveBeenCalledExactlyOnceWith("compaction:1")
    expect(track.style.transform).toBe("translate3d(0px, 0, 0)")
    expect(screen.queryByTestId("compaction-summary-neighbor")).toBeNull()
  })

  it("commits each of two rapid swipes instead of rewinding the settling page", async () => {
    const latest = { ...newer, id: 3 }
    const { onChange } = renderPager([latest, ...entries], "compaction:3")
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    Object.defineProperty(
      screen.getByTestId("compaction-summary-viewport"),
      "clientWidth",
      { value: 300 }
    )
    const track = screen.getByTestId("compaction-summary-track")
    vi.useFakeTimers()
    swipe(dialog, 100, 200)
    vi.advanceTimersByTime(100)
    flush() // Second touch starts within the 220ms release.
    expect(onChange).not.toHaveBeenCalled()
    pointer(dialog, "pointerdown", 100, 250)
    expect(onChange).toHaveBeenCalledExactlyOnceWith("compaction:2")
    pointer(dialog, "pointermove", 200, 250)
    expect(track.style.transform).toBe("translate3d(100px, 0, 0)")
    expect(screen.getByTestId("compaction-summary-neighbor")).toHaveTextContent(
      "Plan the Lisbon trip"
    )
    pointer(dialog, "pointerup", 200, 250)
    // The first fallback timer must not prematurely finish the second release.
    vi.advanceTimersByTime(160)
    flush()
    expect(onChange).toHaveBeenCalledTimes(1)
    const settled = new Event("transitionend", { bubbles: true })
    Object.assign(settled, { propertyName: "transform" })
    fireEvent(track, settled)
    flush()
    expect(onChange.mock.calls).toEqual([["compaction:2"], ["compaction:1"]])
    expect(dialog).toHaveTextContent("Compaction 1 of 3")
    expect(track.style.transform).toBe("translate3d(0px, 0, 0)")
    vi.advanceTimersByTime(300)
    flush()
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it.each(["short", "cancel", "edge", "close"])(
    "settles a %s drag without navigation",
    async (kind) => {
      const { onChange, setOpen } = renderPager()
      const dialog = await screen.findByTestId("compaction-summary-dialog")
      Object.defineProperty(
        screen.getByTestId("compaction-summary-viewport"),
        "clientWidth",
        { value: 300 }
      )
      const track = screen.getByTestId("compaction-summary-track")
      vi.useFakeTimers()
      const end = kind === "edge" ? 0 : kind === "short" ? 130 : 200
      pointer(dialog, "pointerdown", 100, 250)
      pointer(dialog, "pointermove", end, 250)
      if (kind === "edge") {
        const distance = Math.abs(
          Number(track.style.transform.match(/translate3d\(([-\d.]+)px/)?.[1])
        )
        expect(distance).toBeGreaterThan(0)
        expect(distance).toBeLessThan(32)
        expect(screen.queryByTestId("compaction-summary-neighbor")).toBeNull()
      }
      pointer(
        dialog,
        kind === "cancel" ? "pointercancel" : "pointerup",
        end,
        250
      )
      if (kind === "close") setOpen(false)
      flush()
      vi.advanceTimersByTime(300)
      flush()
      expect(onChange).not.toHaveBeenCalled()
      if (kind === "close") setOpen(true)
      flush()
      expect(
        screen.getByTestId("compaction-summary-track").style.transform
      ).toBe("translate3d(0px, 0, 0)")
    }
  )

  it("keeps paging without spatial motion when Reduce Motion is enabled", async () => {
    motion.reduced = true
    const { onChange } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    Object.defineProperty(
      screen.getByTestId("compaction-summary-viewport"),
      "clientWidth",
      { value: 300 }
    )
    pointer(dialog, "pointerdown", 100, 250)
    pointer(dialog, "pointermove", 200, 250)
    expect(screen.getByTestId("compaction-summary-track").style.transform).toBe(
      "translate3d(0px, 0, 0)"
    )
    expect(screen.queryByTestId("compaction-summary-neighbor")).toBeNull()
    pointer(dialog, "pointerup", 200, 250)
    expect(onChange).toHaveBeenCalledExactlyOnceWith("compaction:1")
  })

  it("survives implicit touch capture moving from a child to the dialog", async () => {
    const { onChange } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    const body = screen.getByTestId("compaction-summary-body")
    pointer(body, "pointerdown", 100, 250)
    pointer(body, "lostpointercapture", 100, 250)
    pointer(dialog, "pointermove", 220, 250)
    pointer(dialog, "pointerup", 220, 250)
    expect(onChange).toHaveBeenCalledWith("compaction:1")
  })

  it("does not page while selecting text", async () => {
    const { onChange } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    const selection = window.getSelection()!
    const range = document.createRange()
    range.selectNodeContents(screen.getByTestId("compaction-summary-body"))
    selection.addRange(range)
    swipe(dialog, 100, 220)
    expect(onChange).not.toHaveBeenCalled()
    selection.removeAllRanges()
  })

  it("discards an unfinished gesture when the dialog closes", async () => {
    const { onChange, setOpen } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    pointer(dialog, "pointerdown", 100, 250)
    pointer(dialog, "pointermove", 220, 250)
    setOpen(false)
    flush()
    setOpen(true)
    flush()
    pointer(
      await screen.findByTestId("compaction-summary-dialog"),
      "pointerup",
      220,
      250
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each([
    "short",
    "vertical",
    "diagonal",
    "cancel",
    "lost capture",
    "multitouch",
    "mouse",
    "backtrack",
  ])("does not navigate for a %s gesture", async (kind) => {
    const { onChange } = renderPager()
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    pointer(
      dialog,
      "pointerdown",
      100,
      250,
      kind === "mouse" ? { pointerType: "mouse" } : {}
    )
    if (kind === "vertical") pointer(dialog, "pointermove", 104, 280)
    if (kind === "diagonal") pointer(dialog, "pointermove", 120, 270)
    pointer(dialog, "pointermove", kind === "short" ? 130 : 220, 252)
    if (kind === "cancel") pointer(dialog, "pointercancel", 220, 252)
    if (kind === "lost capture") pointer(dialog, "lostpointercapture", 220, 252)
    if (kind === "multitouch")
      pointer(dialog, "pointerdown", 220, 252, {
        pointerId: 2,
        isPrimary: false,
      })
    pointer(
      dialog,
      "pointerup",
      ["short", "backtrack"].includes(kind) ? 130 : 220,
      252
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it("ignores gestures on controls and keeps a single large close button", async () => {
    const { onChange } = renderPager()
    await screen.findByTestId("compaction-summary-dialog")
    const close = screen.getByRole("button", { name: /^Close$/ })
    expect(close).toHaveClass("h-11", "w-11", "top-3", "right-3")
    expect(close.style.top).toBe("")
    swipe(close, 100, 220)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(close)
    flush()
    await waitFor(() =>
      expect(
        screen.queryByTestId("compaction-summary-dialog")
      ).not.toBeInTheDocument()
    )
  })

  it("embeds summary history in the bottom drawer without a modal or moving focus", async () => {
    const onClose = vi.fn()
    const [activeKey, setActiveKey] = createSignal("compaction:2")
    const composer = document.createElement("textarea")
    document.body.append(composer)
    composer.focus()
    render(() => (
      <CompactionSummaryDialog
        open
        presentation="drawer"
        onOpenChange={onClose}
        entries={entries}
        activeKey={activeKey()}
        onActiveKeyChange={setActiveKey}
      />
    ))
    const drawer = screen.getByRole("region", { name: "Conversation summary" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(composer)
    expect(drawer).toHaveTextContent("Book the hotel")
    fireEvent.click(screen.getByRole("button", { name: /older compaction/i }))
    flush()
    expect(drawer).toHaveTextContent("Plan the Lisbon trip")
    fireEvent.click(screen.getByRole("button", { name: /newer compaction/i }))
    flush()
    expect(drawer).toHaveTextContent("Book the hotel")
    fireEvent.keyDown(drawer, { key: "Escape" })
    flush()
    expect(onClose).toHaveBeenCalledWith(false)
    composer.remove()
  })

  it.each([
    { fontSize: "80%", spacing: "0.25rem" },
    { fontSize: "100%", spacing: "0.2rem" },
  ])(
    "keeps drawer controls at least 44 CSS pixels with $fontSize text and $spacing density",
    ({ fontSize, spacing }) => {
      const originalFontSize = document.documentElement.style.fontSize
      const originalSpacing =
        document.documentElement.style.getPropertyValue("--spacing")
      document.documentElement.style.fontSize = fontSize
      document.documentElement.style.setProperty("--spacing", spacing)
      try {
        render(() => (
          <CompactionSummaryDialog
            open
            presentation="drawer"
            onOpenChange={() => {}}
            entries={entries}
          />
        ))
        const drawer = screen.getByRole("region", {
          name: "Conversation summary",
        })
        const close = screen.getByRole("button", { name: "Close" })
        const controls = [
          close,
          screen.getByRole("button", { name: "Older compaction" }),
          screen.getByRole("button", { name: "Newer compaction" }),
        ]
        for (const control of controls) {
          const size = getComputedStyle(control)
          expect(Number.parseFloat(size.width)).toBeGreaterThanOrEqual(44)
          expect(Number.parseFloat(size.height)).toBeGreaterThanOrEqual(44)
          expect(size.width).toMatch(/px$/)
          expect(size.height).toMatch(/px$/)
        }
        const heading = drawer.querySelector<HTMLElement>(
          '[data-slot="dialog-header"]'
        )!
        const clearance = Number.parseFloat(
          getComputedStyle(heading).paddingRight
        )
        const closeSize = getComputedStyle(close)
        expect(clearance).toBeGreaterThan(
          Number.parseFloat(closeSize.width) +
            Number.parseFloat(closeSize.right)
        )
      } finally {
        document.documentElement.style.fontSize = originalFontSize
        if (originalSpacing)
          document.documentElement.style.setProperty(
            "--spacing",
            originalSpacing
          )
        else document.documentElement.style.removeProperty("--spacing")
      }
    }
  )

  it("ignores a touch compatibility click retargeted from the drawer trigger", () => {
    const onClose = vi.fn()
    render(() => (
      <CompactionSummaryDialog
        open
        presentation="drawer"
        onOpenChange={onClose}
        entries={entries}
      />
    ))
    const close = screen.getByRole("button", { name: "Close" })
    fireEvent.click(close, { detail: 1 })
    flush()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(close, { pointerType: "touch", pointerId: 7 })
    flush()
    fireEvent.click(close, { detail: 1 })
    flush()
    expect(onClose).toHaveBeenCalledExactlyOnceWith(false)
  })

  it("shows the requested pass and steps through the index", async () => {
    const onActiveKeyChange = vi.fn()
    render(() => (
      <CompactionSummaryDialog
        open
        onOpenChange={() => {}}
        entries={entries}
        activeKey="compaction:1"
        onActiveKeyChange={onActiveKeyChange}
      />
    ))
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    expect(dialog.textContent).toContain("Plan the Lisbon trip")
    expect(dialog.textContent).toContain("Dates fixed to October")
    expect(dialog.textContent).toContain("Budget under 2k")
    expect(dialog.textContent).toContain(
      "We compared flights and picked October."
    )
    expect(dialog.textContent).toContain("Compaction 1 of 2")
    expect(dialog.textContent).toContain("Updated 2 hours ago")
    fireEvent.click(screen.getByRole("button", { name: /newer compaction/i }))
    flush()
    expect(onActiveKeyChange).toHaveBeenCalledWith("compaction:2")
  })

  it("defaults to the newest pass and hides the stepper for a single entry", async () => {
    render(() => (
      <CompactionSummaryDialog
        open
        onOpenChange={() => {}}
        entries={[newer]}
        activeKey={null}
      />
    ))
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    expect(dialog.textContent).toContain("Book the hotel")
    expect(screen.queryByTestId("compaction-index")).toBeNull()
  })
})

describe("CompactionLiveIndicator", () => {
  it("shows progress while a pass is running", () => {
    render(() => (
      <CompactionLiveIndicator
        live={{ status: "running", scope: "thread", pairs: 12, at: Date.now() }}
        latest={null}
        onOpen={() => {}}
      />
    ))
    const row = screen.getByTestId("compaction-live")
    expect(row.getAttribute("data-status")).toBe("running")
    expect(row.textContent).toContain("folding 12 turns")
  })

  it("offers the latest summary on completion and hides skipped passes", () => {
    const onOpen = vi.fn()
    render(() => (
      <CompactionLiveIndicator
        live={{
          status: "completed",
          scope: "thread",
          pairs: 12,
          at: Date.now(),
        }}
        latest={newer}
        onOpen={onOpen}
      />
    ))
    expect(screen.getByTestId("compaction-live").textContent).toContain(
      "Compacted 12 turns"
    )
    fireEvent.click(screen.getByRole("button", { name: /view summary/i }))
    flush()
    expect(onOpen).toHaveBeenCalledWith("compaction:2")
    cleanup()
    render(() => (
      <CompactionLiveIndicator
        live={{ status: "skipped", scope: "thread", pairs: 0, at: Date.now() }}
        latest={null}
        onOpen={() => {}}
      />
    ))
    expect(screen.queryByTestId("compaction-live")).toBeNull()
  })

  it("describes a mid-turn working-context pass without turn counts or a summary link", () => {
    render(() => (
      <CompactionLiveIndicator
        live={{ status: "running", scope: "turn", pairs: 4, at: Date.now() }}
        latest={newer}
        onOpen={() => {}}
      />
    ))
    const row = screen.getByTestId("compaction-live")
    expect(row.getAttribute("data-scope")).toBe("turn")
    expect(row.textContent).toContain("working context")
    expect(row.textContent).not.toContain("folding 4 turns")
    cleanup()
    render(() => (
      <CompactionLiveIndicator
        live={{ status: "completed", scope: "turn", pairs: 4, at: Date.now() }}
        latest={newer}
        onOpen={() => {}}
      />
    ))
    expect(screen.getByTestId("compaction-live").textContent).toMatch(
      /continuing/i
    )
    expect(screen.queryByRole("button", { name: /view summary/i })).toBeNull()
  })
})
