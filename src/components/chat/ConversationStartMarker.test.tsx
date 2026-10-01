import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ConversationStartMarker } from "./ConversationStartMarker"

afterEach(cleanup)

describe("ConversationStartMarker", () => {
  it("is a labelled divider that says when the conversation began", () => {
    const at = new Date("2026-09-30T15:14:00Z")
    render(() => <ConversationStartMarker at={at} />)

    const marker = screen.getByRole("group")
    expect(marker).toHaveTextContent("New conversation")
    expect(marker.getAttribute("aria-label")).toMatch(/^New conversation, .+/)
    const time = marker.querySelector("time")
    expect(time?.getAttribute("datetime")).toBe("2026-09-30T15:14:00.000Z")
    expect(time?.textContent).not.toBe("")
  })

  it("is not a scroll anchor row", () => {
    render(() => <ConversationStartMarker at={new Date()} />)

    // The scroll machinery and the simulator probe anchor on `message-pair`.
    expect(screen.getByTestId("conversation-start-marker")).not.toHaveClass(
      "message-pair"
    )
  })

  it("still labels the divider when the date is unusable", () => {
    render(() => <ConversationStartMarker at={new Date("not a date")} />)

    const marker = screen.getByRole("group")
    expect(marker.getAttribute("aria-label")).toBe("New conversation")
    expect(marker.querySelector("time")).toBeNull()
  })

  it("offers no action where the conversation cannot be moved", () => {
    render(() => <ConversationStartMarker at={new Date()} />)

    expect(screen.queryByRole("button")).toBeNull()
  })

  it("moves the conversation from its one action", () => {
    const onMove = vi.fn()
    render(() => <ConversationStartMarker at={new Date()} onMove={onMove} />)

    const action = screen.getByRole("button", { name: "Move to new chat" })
    fireEvent.click(action)

    expect(onMove).toHaveBeenCalledOnce()
  })

  it("holds the action while a move is in flight", () => {
    const onMove = vi.fn()
    render(() => (
      <ConversationStartMarker at={new Date()} onMove={onMove} moving />
    ))

    const action = screen.getByRole("button", { name: "Moving" })
    expect(action).toBeDisabled()
    fireEvent.click(action)
    expect(onMove).not.toHaveBeenCalled()
  })
})
