import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CodeModeScript, createCodeModePreparation } from "./CodeModeScript"
import * as scriptHighlighter from "@/lib/highlightCodeModeScript"
import * as scriptFormatter from "@/lib/formatCodeModeScript"
import { copyTextToClipboard } from "@/lib/clipboard"

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(async () => true),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function PreparedScript(props: { source: string; enabled?: boolean }) {
  const ready = createCodeModePreparation(
    () => props.source,
    () => props.enabled !== false
  )
  return (
    <Show when={props.enabled !== false && ready()}>
      {(result) => (
        <CodeModeScript source={props.source} tokens={result().tokens} />
      )}
    </Show>
  )
}

describe("CodeModeScript", () => {
  it("publishes only the current source with its colors, then reuses it on reopen", async () => {
    const pending = new Map<string, (text: string) => void>()
    const format = vi
      .spyOn(scriptFormatter, "formatCodeModeScript")
      .mockImplementation(
        (source) => new Promise((resolve) => pending.set(source, resolve))
      )
    const [source, setSource] = createSignal("return 1;")
    const [enabled, setEnabled] = createSignal(true)
    render(() => <PreparedScript source={source()} enabled={enabled()} />)
    expect(screen.queryByTestId("code-mode-source")).toBeNull()
    await waitFor(() => expect(pending.has("return 1;")).toBe(true))
    setSource("return 2;")
    flush()
    await waitFor(() => expect(pending.has("return 2;")).toBe(true))
    pending.get("return 1;")!("return 1;")
    await Promise.resolve()
    expect(screen.queryByTestId("code-mode-source")).toBeNull()
    pending.get("return 2;")!("return 2;")
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source")).toHaveTextContent(
        "return 2;"
      )
    )
    expect(
      screen
        .getByTestId("code-mode-source")
        .querySelector('span[class*="--cm-keyword"]')
    ).not.toBeNull()
    setEnabled(false)
    flush()
    setEnabled(true)
    flush()
    expect(screen.getByTestId("code-mode-source")).toHaveTextContent(
      "return 2;"
    )
    await Promise.resolve()
    expect(format).toHaveBeenCalledTimes(2)
  })

  it("cancels queued work and ignores in-flight results when disabled", async () => {
    let finish: ((text: string) => void) | undefined
    const format = vi
      .spyOn(scriptFormatter, "formatCodeModeScript")
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
    const highlight = vi.spyOn(scriptHighlighter, "highlightCodeModeScript")
    const [enabled, setEnabled] = createSignal(true)
    render(() => <PreparedScript source="return 42;" enabled={enabled()} />)
    setEnabled(false)
    flush()
    await Promise.resolve()
    expect(format).not.toHaveBeenCalled()
    setEnabled(true)
    flush()
    await waitFor(() => expect(finish).toBeDefined())
    setEnabled(false)
    flush()
    finish!("return 42;")
    await Promise.resolve()
    expect(highlight).not.toHaveBeenCalled()
    expect(screen.queryByTestId("code-mode-script")).toBeNull()
  })

  it("copies the formatted text shown in the block without highlighting markup", async () => {
    const source =
      'const r=mcp.search({queries:["long memory query", "another long query"],limit:30});return r;'
    render(() => <PreparedScript source={source} />)
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source").textContent).toContain(
        "\nreturn r;"
      )
    )
    fireEvent.click(screen.getByRole("button", { name: "Copy script" }))
    flush()
    const displayed = screen.getByTestId("code-mode-source").textContent
    expect(displayed).not.toBe(source)
    expect(displayed).toContain("\nreturn r;")
    expect(copyTextToClipboard).toHaveBeenCalledWith(displayed)
  })

  it("renders raw streams immediately without either parser and copies exact text", () => {
    const format = vi.spyOn(scriptFormatter, "formatCodeModeScript")
    const highlight = vi.spyOn(scriptHighlighter, "highlightCodeModeScript")
    const source = 'const r = mcp.search({query: "<img src=x onerror=alert(1)>'
    const { container } = render(() => <CodeModeScript source={source} />)
    expect(screen.getByTestId("code-mode-source").textContent).toBe(source)
    expect(screen.getByTestId("code-mode-source")).toHaveClass(
      "whitespace-pre-wrap",
      "[overflow-wrap:anywhere]"
    )
    expect(container.querySelector("img")).toBeNull()
    expect(format).not.toHaveBeenCalled()
    expect(highlight).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Copy script" }))
    flush()
    expect(copyTextToClipboard).toHaveBeenCalledWith(source)
  })

  it("retains invalid snippets and renders code containing fences as text", async () => {
    const source = 'return "```\\n<img src=x onerror=alert(1)>";'
    const [code, setCode] = createSignal(source)
    const { container } = render(() => <PreparedScript source={code()} />)
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source").textContent).toContain(
        "<img src=x"
      )
    )
    expect(container.querySelector('span[class*="--cm-string"]')).not.toBeNull()
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("script")).toBeNull()
    setCode("const r = mcp.search({")
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source").textContent).toBe(
        "const r = mcp.search({"
      )
    )
  })
})
