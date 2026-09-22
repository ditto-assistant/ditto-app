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
})

describe("CodeModeScript", () => {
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
