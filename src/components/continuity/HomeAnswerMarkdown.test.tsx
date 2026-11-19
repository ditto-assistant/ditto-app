import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { HomeAnswerMarkdown } from "./HomeAnswerMarkdown"

const links = vi.hoisted(() => ({
  open: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  copy: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: links.error, success: links.success },
}))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: links.copy }))
beforeEach(() => {
  vi.clearAllMocks()
  links.open.mockResolvedValue({ ok: false })
  links.copy.mockResolvedValue(true)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each([{}, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }])(
  "recovers a blocked desktop card link with %j",
  async (modifiers) => {
    const url = "https://example.com/?from=home#guide"
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: links.open,
    })
    render(() => <HomeAnswerMarkdown text={`[**Guide**](${url})`} />)
    expect(fireEvent.click(screen.getByText("Guide"), modifiers)).toBe(false)
    expect(links.open).toHaveBeenCalledExactlyOnceWith(url)
    await waitFor(() =>
      expect(links.error).toHaveBeenCalledWith(
        "Couldn't open this link.",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Copy link" }),
        })
      )
    )
    await links.error.mock.calls[0][1].action.onClick()
    expect(links.copy).toHaveBeenCalledExactlyOnceWith(url)
    expect(links.success).toHaveBeenCalledWith("Link copied")
  }
)

it("recovers a blocked desktop middle-click with the complete URL", async () => {
  const url = "https://example.com/?from=home#guide"
  vi.stubGlobal("dittoDesktop", {
    platform: "electron",
    openExternal: links.open,
  })
  render(() => <HomeAnswerMarkdown text={`[**Guide**](${url})`} />)
  expect(
    fireEvent(
      screen.getByText("Guide"),
      new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })
    )
  ).toBe(false)
  expect(links.open).toHaveBeenCalledExactlyOnceWith(url)
  await waitFor(() => expect(links.error).toHaveBeenCalled())
  await links.error.mock.calls[0][1].action.onClick()
  expect(links.copy).toHaveBeenCalledExactlyOnceWith(url)
  expect(links.success).toHaveBeenCalledWith("Link copied")
})

it.each(["click", "auxclick"])(
  "keeps approved card links on the desktop browser handoff (%s)",
  async (type) => {
    const url = "https://github.com/ditto-assistant/ditto-app?from=home#readme"
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: links.open,
    })
    links.open.mockResolvedValue({ ok: true })
    render(() => <HomeAnswerMarkdown text={`[Repository](${url})`} />)
    expect(
      fireEvent(
        screen.getByRole("link"),
        new MouseEvent(type, {
          button: type === "auxclick" ? 1 : 0,
          bubbles: true,
          cancelable: true,
        })
      )
    ).toBe(false)
    expect(links.open).toHaveBeenCalledExactlyOnceWith(url)
    await Promise.resolve()
    expect(links.error).not.toHaveBeenCalled()
  }
)

it("keeps web middle-clicks native", () => {
  render(() => <HomeAnswerMarkdown text="[Guide](https://example.com/)" />)
  expect(
    fireEvent(
      screen.getByRole("link"),
      new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })
    )
  ).toBe(true)
  expect(links.open).not.toHaveBeenCalled()
})

it.each([{}, { metaKey: true }])(
  "keeps web card clicks native with %j",
  (modifiers) => {
    render(() => <HomeAnswerMarkdown text="[Guide](https://example.com/)" />)
    expect(fireEvent.click(screen.getByRole("link"), modifiers)).toBe(true)
    expect(links.open).not.toHaveBeenCalled()
  }
)

it("renders headings, emphasis, lists, tables and fenced code as card content", () => {
  const { container } = render(() => (
    <HomeAnswerMarkdown
      text={
        "## Priorities\n\n- **Ship** the fix\n- Review results\n\n| Task | Status |\n| --- | --- |\n| QA | Ready |\n\n```js\nconst x = 1\n```\n\n[Source](https://example.test/source)"
      }
    />
  ))
  expect(
    screen.getByRole("heading", { name: "Priorities" })
  ).toBeInTheDocument()
  expect(screen.getAllByRole("listitem")).toHaveLength(2)
  expect(container.querySelector("strong")).toHaveTextContent("Ship")
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "target",
    "_blank"
  )
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "rel",
    "noopener noreferrer"
  )
  expect(screen.getByRole("table")).toHaveTextContent("QA")
  expect(container.querySelector("pre code")).toHaveTextContent("const x = 1")
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "href",
    "https://example.test/source"
  )
})

it("does not execute generated markup, load remote images or keep unsafe links", () => {
  const { container } = render(() => (
    <HomeAnswerMarkdown
      text={
        '![tracking](https://example.test/pixel)\n<script>alert(1)</script><img src=x onerror=alert(1)><iframe src="https://example.test"></iframe><input autofocus>\n[bad](javascript:alert%281%29) <a href="data:text/html,x" onclick="alert(1)">data</a>'
      }
    />
  ))
  expect(
    container.querySelector("img,script,iframe,input,[onclick],[onerror]")
  ).toBeNull()
  expect(container.querySelectorAll("a[href]")).toHaveLength(0)
})
