import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import DocumentWorkspace from "./DocumentWorkspace"
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it("lets a nested overlay consume Escape before the open narrow Outline", async () => {
  let closes = 0
  render(() => (
    <DocumentWorkspace>
      <div class="document-page">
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
    </DocumentWorkspace>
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

it("keeps a followed heading marked when it can't scroll to the top", async () => {
  // The last section is short: the view ends with its heading 300 px down.
  const maxScroll = 700
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1300)
  const offsets: Record<string, number> = { Memo: 0, Body: 200, End: 1000 }
  render(() => (
    <DocumentWorkspace>
      <div class="document-content-scroll" data-testid="scroll">
        <div class="document-page">
          <h1>Memo</h1>
          <h2>Body</h2>
          <h2>End</h2>
        </div>
      </div>
    </DocumentWorkspace>
  ))
  const scroll = screen.getByTestId("scroll")
  let scrollTop = 0
  Object.defineProperty(scroll, "scrollTop", {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = Math.min(maxScroll, Math.max(0, value))
    },
  })
  vi.spyOn(scroll, "getBoundingClientRect").mockReturnValue({
    top: 0,
  } as DOMRect)
  for (const heading of screen.getAllByRole("heading"))
    vi.spyOn(heading, "getBoundingClientRect").mockImplementation(
      () => ({ top: offsets[heading.textContent!] - scrollTop }) as DOMRect
    )
  const scrolled = async () => {
    await fireEvent.scroll(scroll)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await Promise.resolve()
  }
  const marked = () =>
    document.querySelector("[aria-current='location']")?.textContent

  await fireEvent.click(screen.getByRole("button", { name: "End" }))
  expect(scrollTop).toBe(maxScroll)
  await scrolled()
  expect(marked()).toBe("End")

  // Scrolling away hands the mark back to the section at the top.
  scrollTop = 400
  await scrolled()
  expect(marked()).toBe("Body")
  scrollTop = maxScroll
  await scrolled()
  expect(marked()).toBe("Body")
})

it("follows a link to a heading in this document, except while editing", async () => {
  render(() => (
    <DocumentWorkspace>
      <div class="document-content-scroll" data-testid="scroll">
        <div class="document-page" data-testid="page">
          <h1>Memo</h1>
          <a href="#second-part" target="_blank" rel="noreferrer">
            jump
          </a>
          <a href="#missing" target="_blank" rel="noreferrer">
            nowhere
          </a>
          <a
            href="https://example.com/#second-part"
            target="_blank"
            rel="noreferrer"
          >
            elsewhere
          </a>
          <h2>Second part</h2>
        </div>
      </div>
    </DocumentWorkspace>
  ))
  const scroll = screen.getByTestId("scroll")
  const heading = screen.getByRole("heading", { name: "Second part" })
  vi.spyOn(heading, "getBoundingClientRect").mockReturnValue({
    top: 900,
  } as DOMRect)
  const click = (name: string) => {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true })
    screen.getByText(name).dispatchEvent(event)
    return event.defaultPrevented
  }

  expect(click("nowhere")).toBe(true)
  expect(scroll.scrollTop).toBe(0)
  expect(click("elsewhere")).toBe(false)
  expect(scroll.scrollTop).toBe(0)
  expect(click("jump")).toBe(true)
  expect(scroll.scrollTop).toBe(868)
  expect(document.activeElement).toBe(heading)

  scroll.scrollTop = 0
  screen.getByTestId("page").setAttribute("contenteditable", "true")
  expect(click("jump")).toBe(false)
  expect(scroll.scrollTop).toBe(0)
})
