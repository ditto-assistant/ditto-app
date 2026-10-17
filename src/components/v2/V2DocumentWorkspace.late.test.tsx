import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import V2DocumentWorkspace from "./V2DocumentWorkspace"
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
}))
afterEach(cleanup)

it("lets a nested overlay consume Escape before the open narrow Outline", async () => {
  let closes = 0
  render(() => (
    <V2DocumentWorkspace>
      <div class="v2-document-page">
        <h1>Memo</h1>
        <button
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              closes++
            }
          }}
        >
          Nested overlay
        </button>
      </div>
    </V2DocumentWorkspace>
  ))
  await fireEvent.click(
    screen.getByRole("button", { name: "Show document outline" })
  )
  const nested = screen.getByRole("button", { name: "Nested overlay" })
  nested.focus()
  await fireEvent.keyDown(nested, { key: "Escape" })
  expect(closes).toBe(1)
  expect(
    screen.getByRole("button", { name: "Hide document outline" })
  ).toHaveAttribute("aria-expanded", "true")
  expect(document.activeElement).toBe(nested)
  await fireEvent.keyDown(screen.getByRole("heading", { name: "Memo" }), {
    key: "Escape",
  })
  expect(screen.getByRole("button", { name: "Show document outline" })).toBe(
    document.activeElement
  )
})
