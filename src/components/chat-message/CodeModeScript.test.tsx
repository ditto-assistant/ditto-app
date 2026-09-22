import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CodeModeScript } from "./CodeModeScript"
import * as scriptHighlighter from "@/lib/highlightCodeModeScript"
import * as scriptFormatter from "@/lib/formatCodeModeScript"
import { copyTextToClipboard } from "@/lib/clipboard"

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(async () => true),
}))
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("CodeModeScript", () => {
  it("retains settled height while replacing a script and releases it when ready", async () => {
    let measure: ResizeObserverCallback | undefined
    const disconnect = vi.fn()
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          measure = callback
        }
        observe() {}
        disconnect = disconnect
      }
    )
    const pending = new Map<string, (text: string) => void>()
    vi.spyOn(scriptFormatter, "formatCodeModeScript").mockImplementation(
      (source) => new Promise((resolve) => pending.set(source, resolve))
    )
    const [source, setSource] = createSignal("return 1;")
    const { unmount } = render(() => <CodeModeScript source={source()} />)
    const body = screen.getByTestId("code-mode-body")
    expect(body.style.minHeight).toBe("")
    await waitFor(() => expect(pending.has("return 1;")).toBe(true))
    pending.get("return 1;")!("return 1;")
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source")).toBeInTheDocument()
    )
    measure!(
      [{ contentRect: { height: 420.5 } } as ResizeObserverEntry],
      {} as ResizeObserver
    )
    setSource("return 2;")
    expect(body.style.minHeight).toBe("421px")
    expect(screen.queryByTestId("code-mode-source")).toBeNull()
    // A delayed observer notification for the loader must not replace the
    // remembered settled height.
    measure!(
      [{ contentRect: { height: 64 } } as ResizeObserverEntry],
      {} as ResizeObserver
    )
    expect(body.style.minHeight).toBe("421px")
    await waitFor(() => expect(pending.has("return 2;")).toBe(true))
    pending.get("return 2;")!("return 2;")
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source")).toHaveTextContent(
        "return 2;"
      )
    )
    expect(body.style.minHeight).toBe("")
    unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it("shows loading immediately and reveals only the current finished script", async () => {
    const pending = new Map<string, (text: string) => void>()
    vi.spyOn(scriptFormatter, "formatCodeModeScript").mockImplementation(
      (source) => new Promise((resolve) => pending.set(source, resolve))
    )
    const [source, setSource] = createSignal("return 1;")
    render(() => <CodeModeScript source={source()} />)
    expect(screen.getByRole("status")).toHaveTextContent("Preparing script")
    expect(screen.getByTestId("code-mode-body")).toHaveAttribute(
      "aria-busy",
      "true"
    )
    expect(screen.queryByTestId("code-mode-source")).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Copy original script" })
    )
    expect(copyTextToClipboard).toHaveBeenCalledWith("return 1;")
    await waitFor(() => expect(pending.has("return 1;")).toBe(true))
    pending.get("return 1;")!("return 1;")
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source")).toHaveTextContent(
        "return 1;"
      )
    )
    expect(
      screen
        .getByTestId("code-mode-source")
        .querySelector('span[class*="--cm-keyword"]')
    ).not.toBeNull()
    expect(screen.getByTestId("code-mode-body")).toHaveAttribute(
      "aria-busy",
      "false"
    )
    expect(screen.queryByRole("status")).toBeNull()

    setSource("return 2;")
    expect(screen.getByRole("status")).toHaveTextContent("Preparing script")
    expect(screen.queryByTestId("code-mode-source")).toBeNull()
    await waitFor(() => expect(pending.has("return 2;")).toBe(true))
    setSource("return 3;")
    await waitFor(() => expect(pending.has("return 3;")).toBe(true))
    pending.get("return 2;")!("return 2;")
    await Promise.resolve()
    expect(screen.queryByTestId("code-mode-source")).toBeNull()
    pending.get("return 3;")!("return 3;")
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source")).toHaveTextContent(
        "return 3;"
      )
    )
    expect(
      screen
        .getByTestId("code-mode-source")
        .querySelector('span[class*="--cm-keyword"]')
    ).not.toBeNull()
  })

  it("does not highlight an in-flight result after the script is closed", async () => {
    let finish: ((text: string) => void) | undefined
    vi.spyOn(scriptFormatter, "formatCodeModeScript").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const highlight = vi.spyOn(scriptHighlighter, "highlightCodeModeScript")
    const [open, setOpen] = createSignal(true)
    render(() => (
      <Show when={open()}>
        <CodeModeScript source="return 42;" />
      </Show>
    ))
    await waitFor(() => expect(finish).toBeDefined())
    setOpen(false)
    finish!("return 42;")
    await Promise.resolve()
    expect(highlight).not.toHaveBeenCalled()
    expect(screen.queryByTestId("code-mode-script")).toBeNull()
  })

  it("coalesces streaming source changes and cancels queued work on collapse", async () => {
    vi.useFakeTimers()
    const format = vi
      .spyOn(scriptFormatter, "formatCodeModeScript")
      .mockResolvedValue("return 3;")
    const [source, setSource] = createSignal("return 1;")
    const [open, setOpen] = createSignal(true)
    render(() => (
      <Show when={open()}>
        <CodeModeScript source={source()} />
      </Show>
    ))
    setSource("return 2;")
    await vi.advanceTimersByTimeAsync(50)
    setSource("return 3;")
    await vi.advanceTimersByTimeAsync(99)
    expect(format).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(format).toHaveBeenCalledExactlyOnceWith("return 3;")
    setSource("return 4;")
    setOpen(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(format).toHaveBeenCalledTimes(1)
  })

  it("formats for reading but copies the exact original source", async () => {
    const source =
      'const r=mcp.search({queries:["long memory query", "another long query"],limit:30});return r;'
    render(() => <CodeModeScript source={source} />)
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source").textContent).toContain(
        "\nreturn r;"
      )
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Copy original script" })
    )
    expect(copyTextToClipboard).toHaveBeenCalledWith(source)
  })

  it("retains invalid snippets and renders code containing fences as text", async () => {
    const source = 'return "```\\n<img src=x onerror=alert(1)>";'
    const [code, setCode] = createSignal(source)
    const { container } = render(() => <CodeModeScript source={code()} />)
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source").textContent).toContain(
        "<img src=x"
      )
    )
    await waitFor(() =>
      expect(
        container.querySelector('span[class*="--cm-string"]')
      ).not.toBeNull()
    )
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("script")).toBeNull()
    setCode("const r = mcp.search({")
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source").textContent).toBe(
        "const r = mcp.search({"
      )
    )
  })
})
