import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NoticeCard } from "./NoticeCard"

afterEach(cleanup)

const mount = (onSwipeDismiss?: () => void, onPress = vi.fn()) => {
  render(() => (
    <NoticeCard
      testId="notice"
      icon="🔄"
      message="Added to Lisbon trip"
      onSwipeDismiss={onSwipeDismiss}
    >
      <button onClick={onPress}>Move to new chat</button>
    </NoticeCard>
  ))
  return { card: screen.getByTestId("notice"), onPress }
}

const swipe = (card: HTMLElement, dx: number, dy = 0) => {
  fireEvent.pointerDown(card, {
    pointerId: 1,
    button: 0,
    clientX: 100,
    clientY: 100,
  })
  fireEvent.pointerMove(card, {
    pointerId: 1,
    clientX: 100 + dx / 2,
    clientY: 100 + dy / 2,
  })
  fireEvent.pointerMove(card, {
    pointerId: 1,
    clientX: 100 + dx,
    clientY: 100 + dy,
  })
  fireEvent.pointerUp(card, {
    pointerId: 1,
    clientX: 100 + dx,
    clientY: 100 + dy,
  })
}

describe("NoticeCard", () => {
  it("is dismissed by a swipe to the side", () => {
    const dismiss = vi.fn()
    const { card } = mount(dismiss)
    swipe(card, 120)
    expect(dismiss).toHaveBeenCalledOnce()
  })

  it("springs back from a short drag, and leaves a vertical one to Sonner", () => {
    const dismiss = vi.fn()
    const { card } = mount(dismiss)
    let time = 0
    vi.spyOn(performance, "now").mockImplementation(() => (time += 1000))
    swipe(card, 30)
    swipe(card, 5, 120)
    expect(dismiss).not.toHaveBeenCalled()
    expect(card.style.transform).toBe("")
  })

  it("still lets its buttons be pressed", () => {
    const { card, onPress } = mount(vi.fn())
    fireEvent.click(screen.getByRole("button", { name: "Move to new chat" }))
    expect(onPress).toHaveBeenCalledOnce()
    expect(card).toHaveAttribute("role", "status")
  })

  it("does not move when it cannot be swiped away", () => {
    const { card } = mount(undefined)
    swipe(card, 120)
    expect(card.style.transform).toBe("")
  })

  it("closes from its × with the label it is given", () => {
    const close = vi.fn()
    render(() => (
      <NoticeCard
        icon="🔄"
        message="Update ready"
        onClose={close}
        closeLabel="Later"
      >
        <button>Update</button>
      </NoticeCard>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Later" }))
    expect(close).toHaveBeenCalledOnce()
  })
})
