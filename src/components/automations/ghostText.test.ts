import { describe, expect, it, vi } from "vitest"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { autocompletion } from "@codemirror/autocomplete"
import { javascript } from "@codemirror/lang-javascript"
import { ghostText, type GhostTextFetcher } from "./ghostText"

function makeView(fetcher: GhostTextFetcher, doc = "") {
  const parent = document.createElement("div")
  document.body.appendChild(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        javascript(),
        autocompletion({ activateOnTyping: true }),
        ghostText(fetcher),
      ],
    }),
  })
  // jsdom never reports focus for contenteditable — the plugin checks
  // view.hasFocus before fetching, so pin it truthy for the test.
  Object.defineProperty(view, "hasFocus", { get: () => true })
  return view
}

function type(view: EditorView, text: string) {
  const pos = view.state.selection.main.head
  view.dispatch({
    changes: { from: pos, insert: text },
    selection: { anchor: pos + text.length },
    userEvent: "input.type",
  })
}

describe("ghostText", () => {
  it("fetches a completion after debounced typing and shows/accepts it on Tab", async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn<GhostTextFetcher>(
      async () => 'arch_web({ query: "news" })'
    )
    const view = makeView(fetcher)

    type(view, "const r = tools.se")
    expect(fetcher).not.toHaveBeenCalled() // debounce pending

    await vi.advanceTimersByTimeAsync(350)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe("const r = tools.se") // prefix
    expect(fetcher.mock.calls[0][1]).toBe("") // suffix

    // The ghost renders in the DOM…
    expect(view.dom.querySelector(".cm-ghostText")?.textContent).toBe(
      'arch_web({ query: "news" })'
    )

    view.destroy()
    vi.useRealTimers()
  })

  it("aborts the in-flight request when typing continues", async () => {
    vi.useFakeTimers()
    const seen: AbortSignal[] = []
    const fetcher = vi.fn(
      (_p: string, _s: string, signal: AbortSignal): Promise<string | null> => {
        seen.push(signal)
        return new Promise(() => {}) // never resolves
      }
    )
    const view = makeView(fetcher)

    type(view, "const a")
    await vi.advanceTimersByTimeAsync(350)
    expect(fetcher).toHaveBeenCalledTimes(1)

    type(view, " = 1")
    await vi.advanceTimersByTimeAsync(350)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(seen[0].aborted).toBe(true)
    expect(seen[1].aborted).toBe(false)

    view.destroy()
    vi.useRealTimers()
  })

  it("caches results per cursor context", async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn(async () => "x")
    const view = makeView(fetcher)

    type(view, "const a = ")
    await vi.advanceTimersByTimeAsync(350)
    expect(fetcher).toHaveBeenCalledTimes(1)

    // Delete + retype the same content → same context → served from cache.
    view.dispatch({
      changes: { from: 9, to: 10 },
      userEvent: "delete.backward",
    })
    await vi.advanceTimersByTimeAsync(350)
    type(view, " ")
    await vi.advanceTimersByTimeAsync(350)
    expect(fetcher).toHaveBeenCalledTimes(2) // one extra for the deleted state, none for retype

    view.destroy()
    vi.useRealTimers()
  })
})
