import { createSignal } from "solid-js"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import type { ConnectorAttachment } from "@/api/connectors"
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))
import GroupMeMessageText from "./GroupMeMessageText"
import { copyButtonPayload } from "@/components/MarkdownRenderer"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const emoji = (sourceId = "groupme:emoji:1:52"): ConnectorAttachment => ({
  type: "emoji",
  sourceId,
  name: "GroupMe emoji",
  url: "",
})
const spans = (container: HTMLElement) =>
  container.querySelectorAll<HTMLElement>("[data-groupme-inline-emoji]")

it("renders ordered inline sprites while preserving link, mention, emphasis and code copy semantics", async () => {
  const source =
    "@Maya **first\uFFFD** [second\uFFFD](https://example.com/path) `raw\uFFFD`"
  const { container } = render(() => (
    <GroupMeMessageText
      identity="account-a/chat-a/row-a"
      text={source}
      attachments={[emoji(), emoji("groupme:emoji:1:53"), emoji()]}
    />
  ))
  await waitFor(() => expect(spans(container)).toHaveLength(3))
  expect(spans(container)[0].closest("strong")).not.toBeNull()
  expect(spans(container)[0].style.backgroundPosition).toBe("0px -832px")
  expect(spans(container)[1].closest("a")?.getAttribute("href")).toBe(
    "https://example.com/path"
  )
  expect(spans(container)[1].style.backgroundPosition).toBe("0px -848px")
  expect(spans(container)[2].closest("code")?.textContent).toBe("raw\uFFFD")
  expect(
    copyButtonPayload(container.querySelector(".inline-copy-button")!)
  ).toBe("raw\uFFFD")
  expect(container.querySelector(".markdown-content")?.textContent).toContain(
    "@Maya"
  )
  expect(screen.queryByText("GroupMe emoji (groupme:emoji:1:52)")).toBeNull()
})

it("keeps unknown slots aligned and preserves unmatched or invalid references as readable fallback", async () => {
  const { container } = render(() => (
    <GroupMeMessageText
      identity="row"
      text={"unknown\uFFFD known\uFFFD invalid\uFFFD"}
      attachments={[
        emoji("groupme:emoji:99:52"),
        emoji(),
        emoji("https://example.com/evil"),
      ]}
    />
  ))
  await waitFor(() => expect(spans(container)).toHaveLength(1))
  expect(container.querySelector(".markdown-content")?.textContent).toBe(
    "unknown\uFFFD known\uFFFD invalid\uFFFD\n"
  )
  expect(spans(container)[0].previousSibling?.textContent).toContain(" known")
  expect(
    screen.getAllByText("GroupMe emoji · Preview unavailable")
  ).toHaveLength(2)
  expect(container.textContent).not.toContain("groupme:emoji:")
  expect(container.textContent).not.toContain("https://example.com/evil")
  expect(container.querySelector("img")).toBeNull()
})

it("does not guess a mapping when metadata and raw or rendered placeholders disagree", async () => {
  const { container } = render(() => (
    <GroupMeMessageText
      identity="mismatch"
      text={"literal\uFFFD plus\uFFFD"}
      attachments={[emoji()]}
    />
  ))
  await waitFor(() =>
    expect(
      screen.getByText("GroupMe emoji · Preview unavailable")
    ).toBeVisible()
  )
  expect(spans(container)).toHaveLength(0)
  expect(container.querySelector(".markdown-content")?.textContent).toContain(
    "literal\uFFFD plus\uFFFD"
  )
})

it("does not consume a reference whose placeholder occurs only in a link destination", async () => {
  const { container } = render(() => (
    <GroupMeMessageText
      identity="hidden"
      text={"[Link](https://example.com/\uFFFD)"}
      attachments={[emoji()]}
    />
  ))
  await waitFor(() =>
    expect(
      screen.getByText("GroupMe emoji · Preview unavailable")
    ).toBeVisible()
  )
  expect(spans(container)).toHaveLength(0)
  expect(
    screen.getByRole("link", { name: "Link" }).getAttribute("href")
  ).toContain("example.com")
})

it("does not duplicate spans or self-loop when the markdown subtree is replaced later", async () => {
  const observe = vi.spyOn(MutationObserver.prototype, "observe")
  const { container } = render(() => (
    <GroupMeMessageText
      identity="row"
      text={"A\uFFFD B\uFFFD"}
      attachments={[emoji(), emoji()]}
    />
  ))
  await waitFor(() => expect(spans(container)).toHaveLength(2))
  const markdown = container.querySelector(".markdown-content")!
  for (let pass = 0; pass < 3; pass++) {
    const p = document.createElement("p")
    p.textContent = "A\uFFFD B\uFFFD"
    markdown.replaceChildren(p)
    await waitFor(() => expect(spans(container)).toHaveLength(2))
  }
  const ownCalls = () =>
    observe.mock.calls.filter(([target]) => target === markdown.parentElement)
      .length
  const calls = ownCalls()
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(ownCalls()).toBe(calls)
  expect(calls).toBe(4)
})

it("cancels queued decoration across identity changes and disposal, and never observes ordinary text", async () => {
  const observe = vi.spyOn(MutationObserver.prototype, "observe")
  const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect")
  const [identity, setIdentity] = createSignal("account-a/chat-a")
  const [attachments, setAttachments] = createSignal([emoji()])
  const { container, unmount } = render(() => (
    <GroupMeMessageText
      identity={identity()}
      text={"One\uFFFD"}
      attachments={attachments()}
    />
  ))
  setIdentity("account-b/chat-a")
  setAttachments([emoji("groupme:emoji:1:53")])
  await waitFor(() => expect(spans(container)).toHaveLength(1))
  expect(spans(container)[0].dataset.groupmeInlineEmoji).toBe(
    "groupme:emoji:1:53"
  )
  expect(spans(container)[0].style.backgroundPosition).toBe("0px -848px")
  const markdown = container.querySelector(".markdown-content")!
  markdown.replaceChildren(document.createTextNode("One\uFFFD"))
  unmount()
  const prior = observe.mock.calls.length
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(observe.mock.calls).toHaveLength(prior)
  expect(disconnect).toHaveBeenCalled()
  observe.mockClear()
  render(() => (
    <GroupMeMessageText
      identity="ordinary"
      text="Ordinary message"
      attachments={[]}
    />
  ))
  await Promise.resolve()
  expect(observe).not.toHaveBeenCalled()
})

it("preserves a literal replacement character without native emoji metadata", async () => {
  const { container } = render(() => (
    <GroupMeMessageText
      identity="literal-wire-text"
      text={"Literal\uFFFD text"}
      attachments={[]}
    />
  ))
  await waitFor(() =>
    expect(container.querySelector(".markdown-content")?.textContent).toContain(
      "Literal\uFFFD text"
    )
  )
  expect(spans(container)).toHaveLength(0)
  expect(container.querySelector('[role="img"]')).toBeNull()
})

it.each([
  ["groupme:emoji:1:52", "brown bottle"],
  ["groupme:emoji:20:44", "toilet paper"],
  ["groupme:emoji:1:0", ""],
])(
  "names inline %s with its human attachment label instead of a hardcoded glyph or ID",
  async (key, name) => {
    render(() => (
      <GroupMeMessageText
        identity="named-inline"
        text={"\uFFFD"}
        attachments={[{ ...emoji(key), name }]}
      />
    ))
    const glyph = await screen.findByRole("img", {
      name: name || "GroupMe emoji",
    })
    expect(glyph).toBeVisible()
    expect(glyph.getAttribute("aria-label")).not.toContain("groupme:emoji:")
  }
)
