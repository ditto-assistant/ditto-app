import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PromptSuggestion } from "@/hooks/usePromptSuggestions"
import type { ComposerTextElement } from "@/lib/chat/composerField"
import {
  measureRichPrefixEnd,
  PromptSuggestionGhost,
} from "./PromptSuggestionGhost"

function makeRect(
  left: number,
  top: number,
  width: number,
  height: number
): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON() {
      return {}
    },
  } as DOMRect
}

function makeRichEditor(options: {
  width: number
  height: number
  paddingTop: number
  paddingRight: number
  paddingBottom: number
  paddingLeft: number
  lineHeight: number
  scrollHeight?: number
  scrollTop?: number
}): ComposerTextElement {
  const editor = document.createElement("div") as unknown as ComposerTextElement
  editor.setAttribute("data-composer-rich-text", "true")
  editor.style.fontFamily = '"Ditto Brand Local", sans-serif'
  editor.style.fontSize = "16px"
  editor.style.lineHeight = `${options.lineHeight}px`
  editor.style.paddingTop = `${options.paddingTop}px`
  editor.style.paddingRight = `${options.paddingRight}px`
  editor.style.paddingBottom = `${options.paddingBottom}px`
  editor.style.paddingLeft = `${options.paddingLeft}px`
  editor.style.wordBreak = "break-word"
  editor.style.overflowWrap = "break-word"
  editor.style.whiteSpace = "pre-wrap"
  editor.style.wordSpacing = "0.01px"
  editor.style.maxHeight = "220px"

  Object.defineProperties(editor, {
    value: { configurable: true, writable: true, value: "" },
    selectionStart: { configurable: true, writable: true, value: 0 },
    selectionEnd: { configurable: true, writable: true, value: 0 },
    setSelectionRange: { configurable: true, value: vi.fn() },
    clientWidth: { configurable: true, get: () => options.width },
    clientHeight: { configurable: true, get: () => options.height },
    offsetWidth: { configurable: true, get: () => options.width },
    offsetHeight: { configurable: true, get: () => options.height },
    scrollHeight: {
      configurable: true,
      get: () => options.scrollHeight ?? options.height,
    },
  })
  editor.scrollTop = options.scrollTop ?? 0
  editor.getBoundingClientRect = () =>
    makeRect(100, 500, options.width, options.height)
  return editor
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("measureRichPrefixEnd", () => {
  it("aligns to the live rendered end of inline code and accounts for taller line boxes", () => {
    const editor = makeRichEditor({
      width: 726,
      height: 58,
      paddingTop: 4,
      paddingRight: 10,
      paddingBottom: 6,
      paddingLeft: 10,
      lineHeight: 22,
    })
    const p = document.createElement("p")
    const code = document.createElement("code")
    code.textContent = "bun_run_typecheck_all"
    const tail = document.createTextNode(" now")
    p.append(code, tail)
    editor.append(p)
    document.body.append(editor)

    // Line 1 held an inline code span (24px tall) and line 2 ends at x=225.5.
    p.getBoundingClientRect = () => makeRect(110, 504, 706, 46)
    code.getClientRects = () =>
      [makeRect(110, 533, 185, 16)] as unknown as DOMRectList
    vi.spyOn(document, "createRange").mockImplementation(() => {
      let target: Node | null = null
      return {
        selectNodeContents(node: Node) {
          target = node
        },
        getClientRects() {
          if (target === code.firstChild) {
            return [makeRect(114, 533, 177, 16)] as unknown as DOMRectList
          }
          if (target === tail) {
            return [makeRect(295, 528, 35.5, 22)] as unknown as DOMRectList
          }
          return [] as unknown as DOMRectList
        },
      } as unknown as Range
    })

    const end = measureRichPrefixEnd(editor, 110, 504, 706, 22)
    expect(end).toEqual({ x: 220.5, top: 24 })
    editor.remove()
  })

  it("includes trailing inline code pill padding when the draft ends on code", () => {
    const editor = makeRichEditor({
      width: 726,
      height: 36,
      paddingTop: 4,
      paddingRight: 10,
      paddingBottom: 6,
      paddingLeft: 10,
      lineHeight: 22,
    })
    const p = document.createElement("p")
    const code = document.createElement("code")
    code.textContent = "bun_test"
    p.append(document.createTextNode("Run "), code)
    editor.append(p)
    document.body.append(editor)

    p.getBoundingClientRect = () => makeRect(110, 504, 706, 22)
    code.getClientRects = () =>
      [makeRect(142, 507, 82, 16)] as unknown as DOMRectList
    vi.spyOn(document, "createRange").mockImplementation(() => {
      let target: Node | null = null
      return {
        selectNodeContents(node: Node) {
          target = node
        },
        getClientRects() {
          if (target === p.firstChild) {
            return [makeRect(110, 504, 32, 22)] as unknown as DOMRectList
          }
          if (target === code.firstChild) {
            return [makeRect(146, 507, 74, 16)] as unknown as DOMRectList
          }
          return [] as unknown as DOMRectList
        },
      } as unknown as Range
    })

    // 142 + 82 = 224 (code pill right edge, past text node right 220).
    const end = measureRichPrefixEnd(editor, 110, 504, 706, 22)
    expect(end).toEqual({ x: 114, top: 0 })
    editor.remove()
  })

  it("places the ghost at x=0 on an empty trailing paragraph after a newline", () => {
    const editor = makeRichEditor({
      width: 726,
      height: 54,
      paddingTop: 4,
      paddingRight: 10,
      paddingBottom: 6,
      paddingLeft: 10,
      lineHeight: 22,
    })
    const p1 = document.createElement("p")
    p1.textContent = "First line"
    const p2 = document.createElement("p")
    p2.append(document.createElement("br"))
    editor.append(p1, p2)
    document.body.append(editor)

    p2.getBoundingClientRect = () => makeRect(110, 526, 706, 22)

    const end = measureRichPrefixEnd(editor, 110, 504, 706, 22)
    expect(end).toEqual({ x: 0, top: 22 })
    editor.remove()
  })
})

describe("PromptSuggestionGhost layout sync", () => {
  it("copies explicit longhand typography and padding and positions the rich-text caret spacer without DOM mutations", async () => {
    const row = document.createElement("div")
    row.style.position = "relative"
    row.getBoundingClientRect = () => makeRect(100, 500, 726, 58)
    document.body.append(row)

    const editor = makeRichEditor({
      width: 726,
      height: 58,
      paddingTop: 4,
      paddingRight: 10,
      paddingBottom: 6,
      paddingLeft: 10,
      lineHeight: 22,
    })
    editor.value = "Run `bun_run_typecheck_all` now"
    editor.selectionStart = editor.value.length
    editor.selectionEnd = editor.value.length

    const p = document.createElement("p")
    const code = document.createElement("code")
    code.textContent = "bun_run_typecheck_all"
    const tail = document.createTextNode(" now")
    p.append(code, tail)
    editor.append(p)
    row.append(editor)

    p.getBoundingClientRect = () => makeRect(110, 504, 706, 46)
    code.getClientRects = () =>
      [makeRect(110, 533, 185, 16)] as unknown as DOMRectList
    vi.spyOn(document, "createRange").mockImplementation(() => {
      let target: Node | null = null
      return {
        selectNodeContents(node: Node) {
          target = node
        },
        getClientRects() {
          if (target === code.firstChild) {
            return [makeRect(114, 533, 177, 16)] as unknown as DOMRectList
          }
          if (target === tail) {
            return [makeRect(295, 528, 35.5, 22)] as unknown as DOMRectList
          }
          return [] as unknown as DOMRectList
        },
      } as unknown as Range
    })

    const [suggestion, setSuggestion] = createSignal<PromptSuggestion | null>(
      null
    )
    const onHeight = vi.fn()

    render(
      () => (
        <PromptSuggestionGhost
          suggestion={suggestion()}
          scrollTop={0}
          onAccept={vi.fn()}
          onDismiss={vi.fn()}
          textarea={editor}
          onHeight={onHeight}
        />
      ),
      { container: row }
    )

    const ghost = screen.getByTestId("prompt-suggestion-ghost")
    Object.defineProperty(ghost, "offsetParent", {
      configurable: true,
      get: () => row,
    })

    const structuralMutations: string[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (node instanceof Element) structuralMutations.push(node.outerHTML)
        }
      }
    })
    observer.observe(row, { childList: true, subtree: true })

    setSuggestion({
      mode: "autocomplete",
      prefix: editor.value,
      text: " with all checks green.",
      complete: true,
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(ghost.style.paddingTop).toBe("4px")
    expect(ghost.style.paddingRight).toBe("10px")
    expect(ghost.style.paddingBottom).toBe("6px")
    expect(ghost.style.paddingLeft).toBe("10px")
    expect(ghost.style.fontSize).toBe("16px")
    expect(ghost.style.lineHeight).toBe("22px")
    expect(ghost.style.wordBreak).toBe("break-word")
    expect(ghost.style.wordSpacing).toBe("0.01px")

    const spacer = ghost.querySelector<HTMLElement>(
      ".prompt-suggestion-caret-spacer"
    )!
    const prefixSpan = ghost.querySelector<HTMLElement>(".invisible")!
    const contentDiv = spacer.parentElement as HTMLElement

    expect(contentDiv.style.paddingTop).toBe("24px")
    expect(spacer.style.display).toBe("inline-block")
    expect(spacer.style.width).toBe("220.5px")
    expect(prefixSpan.style.display).toBe("none")
    expect(structuralMutations).toEqual([])

    observer.disconnect()
    row.remove()
  })

  it("defers ResizeObserver and offsetParent reads until a suggestion is active", async () => {
    const row = document.createElement("div")
    row.style.position = "relative"
    document.body.append(row)

    const editor = makeRichEditor({
      width: 726,
      height: 58,
      paddingTop: 4,
      paddingRight: 10,
      paddingBottom: 6,
      paddingLeft: 10,
      lineHeight: 22,
    })
    row.append(editor)

    let offsetParentReads = 0
    Object.defineProperty(editor, "offsetParent", {
      configurable: true,
      get: () => {
        offsetParentReads += 1
        return row
      },
    })

    let constructed = 0
    let observedTargets: Element[] = []
    let disconnected = 0
    const OriginalResizeObserver = globalThis.ResizeObserver
    class MockResizeObserver {
      constructor() {
        constructed += 1
      }
      observe(target: Element) {
        observedTargets.push(target)
      }
      unobserve() {}
      disconnect() {
        disconnected += 1
      }
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver)

    try {
      const [suggestion, setSuggestion] = createSignal<PromptSuggestion | null>(
        null
      )

      render(
        () => (
          <PromptSuggestionGhost
            suggestion={suggestion()}
            scrollTop={0}
            onAccept={vi.fn()}
            onDismiss={vi.fn()}
            textarea={editor}
            onHeight={vi.fn()}
          />
        ),
        { container: row }
      )
      await Promise.resolve()

      expect(constructed).toBe(0)
      expect(offsetParentReads).toBe(0)

      setSuggestion({
        mode: "autocomplete",
        prefix: "",
        text: "Hello",
        complete: false,
      })
      await Promise.resolve()

      expect(constructed).toBe(1)
      expect(offsetParentReads).toBe(1)
      expect(observedTargets).toEqual([editor, row])
      expect(disconnected).toBe(0)

      // Streamed delta must reuse the existing observer.
      setSuggestion({
        mode: "autocomplete",
        prefix: "",
        text: "Hello world",
        complete: true,
      })
      await Promise.resolve()

      expect(constructed).toBe(1)
      expect(offsetParentReads).toBe(1)
      expect(disconnected).toBe(0)

      // Clearing the suggestion disconnects the observer.
      setSuggestion(null)
      await Promise.resolve()

      expect(disconnected).toBe(1)
    } finally {
      vi.stubGlobal("ResizeObserver", OriginalResizeObserver)
      row.remove()
    }
  })
})
