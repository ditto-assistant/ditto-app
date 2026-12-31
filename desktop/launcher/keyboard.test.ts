import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { watchKeyboard } from "./keyboard"

const bar = { visible: true, focused: true, held: false }
let escape: (() => void) | null = null
let stop: () => void
const close = vi.fn(() => {
  bar.visible = false
})
const wait = () => vi.advanceTimersByTime(200)

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(bar, { visible: true, focused: true, held: false })
  escape = null
  close.mockClear()
  stop = watchKeyboard({
    visible: () => bar.visible,
    focused: () => bar.focused,
    held: () => bar.held,
    takeEscape: (pressed) => {
      escape = pressed
      return () => (escape = null)
    },
    close,
  })
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

it("closes once when the person clicks away", () => {
  wait()
  expect(close).not.toHaveBeenCalled()
  bar.focused = false
  wait()
  expect(close).toHaveBeenCalledTimes(1)
  expect(escape).toBeNull()
})

it("stays open when the keyboard is gone for one look", () => {
  wait()
  bar.focused = false
  vi.advanceTimersByTime(50)
  bar.focused = true
  wait()
  expect(close).not.toHaveBeenCalled()
})

it("leaves Esc to the bar while the bar has the keyboard", () => {
  wait()
  expect(escape).toBeNull()
})

it("closes on Esc when it never had the keyboard", () => {
  bar.focused = false
  wait()
  expect(close).not.toHaveBeenCalled()
  escape?.()
  expect(close).toHaveBeenCalledTimes(1)
  wait()
  expect(escape).toBeNull()
})

it("keeps dictated words after a click away, until Esc", () => {
  wait()
  bar.held = true
  bar.focused = false
  wait()
  bar.held = false
  wait()
  expect(close).not.toHaveBeenCalled()
  expect(escape).not.toBeNull()
})

it("gives Esc back when the person returns or the bar is hidden", () => {
  bar.focused = false
  wait()
  expect(escape).not.toBeNull()
  bar.focused = true
  wait()
  expect(escape).toBeNull()
  bar.focused = false
  bar.visible = false
  wait()
  expect(escape).toBeNull()
})
