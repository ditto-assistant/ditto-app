import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MovedFromMarker } from "./MovedFromMarker"

afterEach(cleanup)

describe("MovedFromMarker", () => {
  it("says which chat the conversation was moved from", () => {
    render(() => <MovedFromMarker from="Lisbon trip" />)

    const marker = screen.getByRole("group")
    expect(marker).toHaveTextContent("Moved from Lisbon trip")
    expect(marker.getAttribute("aria-label")).toBe("Moved from Lisbon trip")
  })

  it("still says it was moved when the chat it came from is not known", () => {
    render(() => <MovedFromMarker />)

    expect(screen.getByRole("group")).toHaveTextContent(
      "Moved from another chat"
    )
  })

  it("is not a scroll anchor row", () => {
    render(() => <MovedFromMarker from="Lisbon trip" />)

    // The scroll machinery and the simulator probe anchor on `message-pair`.
    expect(screen.getByTestId("moved-from-marker")).not.toHaveClass(
      "message-pair"
    )
  })

  it("offers no action where the conversation cannot be moved back", () => {
    render(() => <MovedFromMarker from="Lisbon trip" />)

    expect(screen.queryByRole("button")).toBeNull()
  })

  it("moves the conversation back from its one action", () => {
    const onMoveBack = vi.fn()
    render(() => <MovedFromMarker from="Lisbon trip" onMoveBack={onMoveBack} />)

    fireEvent.click(screen.getByRole("button", { name: "Move back" }))

    expect(onMoveBack).toHaveBeenCalledOnce()
  })

  it("holds the action while the move back is in flight", () => {
    const onMoveBack = vi.fn()
    render(() => (
      <MovedFromMarker from="Lisbon trip" onMoveBack={onMoveBack} moving />
    ))

    const action = screen.getByRole("button", { name: "Moving back" })
    expect(action).toBeDisabled()
    expect(action).toHaveAttribute("aria-busy", "true")
    fireEvent.click(action)
    expect(onMoveBack).not.toHaveBeenCalled()
  })
})
