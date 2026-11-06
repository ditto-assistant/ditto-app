import { createRoot, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createVirtualRows } from "./virtualRows"
import { revealElement } from "./scrollController"

vi.mock("./scrollController", () => ({ revealElement: vi.fn() }))

let emit: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void

class Observer {
  constructor(callback: IntersectionObserverCallback) {
    emit = (entries) =>
      callback(
        entries as IntersectionObserverEntry[],
        this as unknown as IntersectionObserver
      )
  }
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

afterEach(() => {
  document.body.innerHTML = ""
  document.getSelection()?.removeAllRanges()
  vi.unstubAllGlobals()
})

describe("experimental virtual turn window", () => {
  it("holds the measured wrapper height and keeps focus and selected rows mounted", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    const root = document.createElement("div")
    document.body.append(root)
    const element = document.createElement("div")
    const input = document.createElement("button")
    const rail = document.createElement("div")
    rail.className = "response-actions"
    rail.append(input)
    const text = document.createTextNode("selected message")
    element.append(rail, text)
    root.append(element)
    element.getBoundingClientRect = () => ({ height: 345 }) as DOMRect

    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("turn-1")
      turn.ref(element)
      const detach = windowing.attach(root)

      input.focus()
      emit([{ target: element, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(true)

      input.blur()
      await Promise.resolve()
      await flush()
      expect(turn.mounted()).toBe(false)
      expect(turn.height()).toBe(345)

      emit([{ target: element, isIntersecting: true }])
      await flush()
      expect(turn.mounted()).toBe(true)
      const range = document.createRange()
      range.selectNodeContents(text)
      document.getSelection()?.addRange(range)
      emit([{ target: element, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(true)

      document.getSelection()?.removeAllRanges()
      document.dispatchEvent(new Event("selectionchange"))
      await Promise.resolve()
      await flush()
      expect(turn.mounted()).toBe(false)
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("never unmounts the latest turn, including after it leaves the overscan area", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    const root = document.createElement("div")
    const row = document.createElement("div")
    document.body.append(root)
    root.append(row)
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("latest")
      turn.ref(row)
      const detach = windowing.attach(root)
      windowing.setTail("latest")
      emit([{ target: row, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(true)
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("keeps media, an editable card, and ineligible turns mounted offscreen", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    const root = document.createElement("div")
    document.body.append(root)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const rows = [
        document.createElement("div"),
        document.createElement("div"),
        document.createElement("div"),
      ]
      rows[0].append(document.createElement("img"))
      rows[1].append(document.createElement("textarea"))
      for (const row of rows) {
        root.append(row)
        row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
      }
      const turns = rows.map((row, index) => {
        const turn = windowing.register(`row-${index}`, () => index !== 2)
        turn.ref(row)
        return turn
      })
      const detach = windowing.attach(root)
      emit(rows.map((target) => ({ target, isIntersecting: false })))
      await flush()
      expect(turns.map((turn) => turn.mounted())).toEqual([true, true, true])
      detach()
      turns.forEach((turn) => turn.dispose())
      dispose()
    })
  })

  it("pins interactive Markdown and a message-action row after interaction", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    const root = document.createElement("div")
    const markdown = document.createElement("div")
    const actionRow = document.createElement("div")
    markdown.className = actionRow.className = "message-pair"
    const markdownButton = document.createElement("button")
    markdown.append(markdownButton)
    const rail = document.createElement("div")
    rail.className = "response-actions"
    const actionButton = document.createElement("button")
    rail.append(actionButton)
    actionRow.append(rail)
    for (const row of [markdown, actionRow])
      row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    root.append(markdown, actionRow)
    document.body.append(root)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const richTurn = windowing.register("markdown")
      const actionTurn = windowing.register("action")
      richTurn.ref(markdown)
      actionTurn.ref(actionRow)
      const detach = windowing.attach(root)
      emit([
        { target: markdown, isIntersecting: false },
        { target: actionRow, isIntersecting: false },
      ])
      await flush()
      expect(richTurn.mounted()).toBe(true)
      expect(actionTurn.mounted()).toBe(false)
      emit([{ target: actionRow, isIntersecting: true }])
      await flush()
      actionButton.dispatchEvent(new MouseEvent("click", { bubbles: true }))
      emit([{ target: actionRow, isIntersecting: false }])
      await flush()
      expect(actionTurn.mounted()).toBe(true)
      detach()
      richTurn.dispose()
      actionTurn.dispose()
      dispose()
    })
  })

  it("ignores an always-mounted hidden menu but pins rows for a visible one", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    const root = document.createElement("div")
    const row = document.createElement("div")
    const menu = document.createElement("div")
    menu.setAttribute("role", "menu")
    menu.setAttribute("aria-hidden", "true")
    menu.getClientRects = () => ({ length: 1 }) as DOMRectList
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    document.body.append(root, menu)
    root.append(row)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("row")
      turn.ref(row)
      const detach = windowing.attach(root)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(false)
      menu.removeAttribute("aria-hidden")
      root.dispatchEvent(new Event("focusin", { bubbles: true }))
      await Promise.resolve()
      await flush()
      expect(turn.mounted()).toBe(true)
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("does not rescan turns for selection changes outside the feed", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    const root = document.createElement("div")
    const row = document.createElement("div")
    const selectionRow = document.createElement("div")
    const outside = document.createElement("div")
    row.textContent = "feed text"
    selectionRow.textContent = "selected feed text"
    outside.textContent = "outside text"
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    root.append(row, selectionRow)
    document.body.append(root, outside)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const mayUnmount = vi.fn(() => true)
      const turn = windowing.register("row", mayUnmount)
      turn.ref(row)
      const detach = windowing.attach(root)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      mayUnmount.mockClear()
      const selection = document.getSelection()!
      const range = document.createRange()
      range.selectNodeContents(outside)
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
      await Promise.resolve()
      expect(mayUnmount).not.toHaveBeenCalled()
      range.selectNodeContents(selectionRow)
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
      await Promise.resolve()
      expect(mayUnmount).toHaveBeenCalled()
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("rebuilds its observer only when the overscan height changes", () => {
    let resize: (() => void) | undefined
    let observerCount = 0
    class CountingObserver extends Observer {
      constructor(callback: IntersectionObserverCallback) {
        super(callback)
        observerCount++
      }
    }
    class Resize {
      constructor(callback: ResizeObserverCallback) {
        resize = () => callback([], this as unknown as ResizeObserver)
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", CountingObserver)
    vi.stubGlobal("ResizeObserver", Resize)
    const root = document.createElement("div")
    let height = 600
    Object.defineProperty(root, "clientHeight", { get: () => height })
    document.body.append(root)
    createRoot((dispose) => {
      const windowing = createVirtualRows(true)
      const detach = windowing.attach(root)
      expect(observerCount).toBe(1)
      resize?.()
      expect(observerCount).toBe(1)
      height = 700
      resize?.()
      expect(observerCount).toBe(2)
      detach()
      dispose()
    })
  })

  it("does not restore a find match over a newer user interaction", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    let frame: FrameRequestCallback | undefined
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frame = callback
      return 1
    })
    const root = document.createElement("div")
    const row = document.createElement("div")
    row.className = "message-pair"
    row.textContent = "searchable text"
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    document.body.append(root)
    root.append(row)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("row")
      turn.ref(row)
      const detach = windowing.attach(root)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      const proxy = document.createElement("span")
      proxy.setAttribute("data-virtual-find-proxy", "")
      proxy.textContent = "searchable text"
      row.replaceChildren(proxy)
      const selection = document.getSelection()!
      const range = document.createRange()
      range.selectNodeContents(proxy)
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
      expect(frame).toBeDefined()
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "x" }))
      selection.removeAllRanges()
      row.textContent = "searchable text"
      frame?.(0)
      expect(selection.toString()).toBe("")
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("does not replace a selected proxy when an observer runs before selectionchange", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    const root = document.createElement("div")
    const row = document.createElement("div")
    row.className = "message-pair"
    row.textContent = "searchable text"
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    document.body.append(root)
    root.append(row)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("row")
      turn.ref(row)
      const detach = windowing.attach(root)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      const proxy = document.createElement("span")
      proxy.setAttribute("data-virtual-find-proxy", "")
      proxy.textContent = "searchable text"
      row.replaceChildren(proxy)
      const selection = document.getSelection()!
      const range = document.createRange()
      range.selectNodeContents(proxy)
      selection.removeAllRanges()
      selection.addRange(range)
      emit([{ target: row, isIntersecting: true }])
      await flush()
      expect(turn.mounted()).toBe(true)
      expect(turn.retainedProxy()).toBe(true)
      expect(selection.toString()).toBe("searchable text")
      const overlay = document.createElement("div")
      const button = document.createElement("button")
      const actions = document.createElement("div")
      actions.className = "response-actions"
      overlay.className = "message-pair"
      actions.append(button)
      overlay.append(actions)
      root.append(overlay)
      turn.overlayRef(overlay)
      button.focus()
      // Focusing a button clears a DOM selection in jsdom. Restore it to
      // exercise the offscreen selection path, then explicitly release it.
      selection.removeAllRanges()
      selection.addRange(range)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(true)
      expect(selection.toString()).toBe("searchable text")
      selection.removeAllRanges()
      document.dispatchEvent(new Event("selectionchange"))
      await flush()
      expect(turn.retainedProxy()).toBe(true)
      expect(document.activeElement).toBe(button)
      button.blur()
      selection.removeAllRanges()
      selection.addRange(range)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(false)
      expect(turn.retainedProxy()).toBe(false)
      expect(selection.toString()).toBe("searchable text")
      expect(row.firstChild).toBe(proxy)
      turn.overlayRef(undefined)
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("restores the selected occurrence when the same find text appears twice", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    let frame: FrameRequestCallback | undefined
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frame = callback
      return 1
    })
    const root = document.createElement("div")
    const row = document.createElement("div")
    row.className = "message-pair"
    row.textContent = "repeat repeat"
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    document.body.append(root)
    root.append(row)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("row")
      turn.ref(row)
      const detach = windowing.attach(root)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      const proxy = document.createElement("span")
      proxy.setAttribute("data-virtual-find-proxy", "")
      proxy.textContent = "repeat repeat"
      row.replaceChildren(proxy)
      const selection = document.getSelection()!
      const range = document.createRange()
      range.setStart(proxy.firstChild!, 7)
      range.setEnd(proxy.firstChild!, 13)
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
      row.textContent = "repeat repeat"
      frame?.(0)
      expect(selection.toString()).toBe("repeat")
      expect(selection.getRangeAt(0).startOffset).toBe(7)
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("moves keyboard focus from an offscreen proxy to a real message action", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    let frame: FrameRequestCallback | undefined
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frame = callback
      return 1
    })
    const root = document.createElement("div")
    const row = document.createElement("div")
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    document.body.append(root)
    root.append(row)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("row")
      turn.ref(row)
      const detach = windowing.attach(root)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(false)
      turn.revealForKeyboard()
      await flush()
      const button = document.createElement("button")
      button.getClientRects = () => ({ length: 1 }) as DOMRectList
      row.replaceChildren(button)
      frame?.(0)
      expect(document.activeElement).toBe(button)
      expect(revealElement).toHaveBeenCalledWith(button, { block: "nearest" })
      detach()
      turn.dispose()
      dispose()
    })
  })

  it("refreshes changed offscreen text after an active selection is released", async () => {
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", undefined)
    let frame: FrameRequestCallback | undefined
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frame = callback
      return 1
    })
    const root = document.createElement("div")
    const row = document.createElement("div")
    row.textContent = "old answer"
    row.getBoundingClientRect = () => ({ height: 100 }) as DOMRect
    document.body.append(root)
    root.append(row)
    await createRoot(async (dispose) => {
      const windowing = createVirtualRows(true)
      const turn = windowing.register("row")
      turn.ref(row)
      const detach = windowing.attach(root)
      emit([{ target: row, isIntersecting: false }])
      await flush()
      expect(turn.mounted()).toBe(false)
      expect(turn.searchableText()).toBe("old answer")
      const selection = document.getSelection()!
      const range = document.createRange()
      range.selectNodeContents(row)
      selection.removeAllRanges()
      selection.addRange(range)
      turn.invalidate()
      await flush()
      expect(turn.mounted()).toBe(false)
      expect(selection.toString()).toBe("old answer")
      selection.removeAllRanges()
      document.dispatchEvent(new Event("selectionchange"))
      await Promise.resolve()
      await flush()
      expect(turn.mounted()).toBe(true)
      row.textContent = "updated answer"
      frame?.(0)
      await flush()
      expect(turn.mounted()).toBe(false)
      expect(turn.searchableText()).toBe("updated answer")
      detach()
      turn.dispose()
      dispose()
    })
  })
})
