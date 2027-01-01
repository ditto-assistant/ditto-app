import { describe, expect, it, vi } from "vitest"
import { fireEvent, render } from "@solidjs/testing-library"
import { formatMessageReplyPreview } from "@/lib/messageReply"
import MessageReplyQuote from "./MessageReplyQuote"

describe("MessageReplyQuote", () => {
  it("renders a clickable quote button when the target is available", () => {
    const onJump = vi.fn()
    const { getByTestId, queryByTestId } = render(() => (
      <MessageReplyQuote
        reply={{
          pairID: "pair-1",
          role: "assistant",
          available: true,
          preview:
            "Connected as **reader@example.org** — [details](https://example.org) and `code`.",
        }}
        speakerLabel="Ditto"
        onJump={onJump}
      />
    ))

    const button = getByTestId("message-reply-quote")
    expect(button.tagName).toBe("BUTTON")
    expect(button.textContent).toContain("Ditto")
    expect(button.textContent).toContain(
      "Connected as reader@example.org — details and code."
    )
    expect(button.querySelector("strong")?.textContent).toBe(
      "reader@example.org"
    )
    expect(button.querySelector("code")?.textContent).toBe("code")
    expect(button.querySelector("a, button, img")).toBeNull()
    expect(queryByTestId("message-reply-quote-unavailable")).toBeNull()

    fireEvent.click(button)
    expect(onJump).toHaveBeenCalledWith({ pairID: "pair-1", role: "assistant" })
  })

  it("shows HTML codes and tags a person typed", () => {
    const typed = "What does &nbsp; or &lt;br&gt; or <br> mean? AT&T"
    const { container } = render(() => (
      <MessageReplyQuote
        reply={{
          pairID: "pair-1",
          role: "user",
          available: true,
          preview: formatMessageReplyPreview(typed),
        }}
      />
    ))
    expect(container.textContent).toContain(typed)
  })

  it("renders a non-interactive unavailable notice without source text", () => {
    const onJump = vi.fn()
    const { getByTestId, queryByTestId } = render(() => (
      <MessageReplyQuote
        reply={{
          pairID: "pair-deleted",
          role: "user",
          available: false,
        }}
        onJump={onJump}
      />
    ))

    const notice = getByTestId("message-reply-quote-unavailable")
    expect(notice.tagName).toBe("DIV")
    expect(notice.textContent).toContain("Original message unavailable")
    expect(queryByTestId("message-reply-quote")).toBeNull()

    fireEvent.click(notice)
    expect(onJump).not.toHaveBeenCalled()
  })
})
