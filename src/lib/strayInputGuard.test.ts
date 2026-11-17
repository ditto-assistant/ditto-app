import { afterEach, describe, expect, it, vi } from "vitest"
import {
  guardStrayInput,
  resetStrayInputGuard,
  STRAY_INPUT_GUARD_MS,
} from "./strayInputGuard"

afterEach(() => {
  resetStrayInputGuard()
  vi.useRealTimers()
  document.body.innerHTML = ""
})

const button = () => {
  const element = document.createElement("button")
  const onClick = vi.fn()
  element.addEventListener("click", onClick)
  document.body.append(element)
  return { element, onClick }
}

describe("guardStrayInput", () => {
  it("drops taps inside the window and lets them through after", () => {
    vi.useFakeTimers()
    const { element, onClick } = button()

    guardStrayInput()
    element.click()
    expect(onClick).not.toHaveBeenCalled()

    vi.advanceTimersByTime(STRAY_INPUT_GUARD_MS)
    element.click()
    expect(onClick).toHaveBeenCalledOnce()
  })

  it("extends an active window instead of cutting it short", () => {
    vi.useFakeTimers()
    const { element, onClick } = button()

    guardStrayInput(400)
    vi.advanceTimersByTime(300)
    guardStrayInput(400)
    vi.advanceTimersByTime(300)
    element.click()
    expect(onClick).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)
    element.click()
    expect(onClick).toHaveBeenCalledOnce()
  })
})
