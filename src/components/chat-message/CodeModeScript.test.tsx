import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CodeModeScript } from "./CodeModeScript"
import { copyTextToClipboard } from "@/lib/clipboard"

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(async () => true),
}))
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
afterEach(cleanup)

describe("CodeModeScript", () => {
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
    expect(container.querySelector("img")).toBeNull()
    setCode("const r = mcp.search({")
    await waitFor(() =>
      expect(screen.getByTestId("code-mode-source").textContent).toBe(
        "const r = mcp.search({"
      )
    )
  })
})
