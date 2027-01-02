import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  INLINE_ACTION_CONFIRM_TIMEOUT_MS,
  useInlineActionConfirm,
} from "./useInlineActionConfirm"

describe("useInlineActionConfirm", () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it("arms on first click, confirms on second click, and disarms on Escape", () => {
    vi.useFakeTimers()
    const onConfirm = vi.fn()

    function Harness() {
      const confirm = useInlineActionConfirm("scope-a")
      return (
        <button
          type="button"
          data-confirming={confirm.isArmed("delete") ? "true" : undefined}
          {...confirm.props("delete", onConfirm)}
        >
          {confirm.isArmed("delete") ? "Confirm delete?" : "Delete"}
        </button>
      )
    }

    render(() => <Harness />)
    flush()

    const button = screen.getByRole("button", { name: "Delete" })
    fireEvent.click(button)
    flush()

    expect(button).toHaveTextContent("Confirm delete?")
    expect(button).toHaveAttribute("data-confirming", "true")
    expect(onConfirm).not.toHaveBeenCalled()

    const esc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(esc)
    flush()

    expect(esc.defaultPrevented).toBe(true)
    expect(button).toHaveTextContent("Delete")
    expect(button).not.toHaveAttribute("data-confirming")

    fireEvent.click(button)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")

    fireEvent.click(button)
    flush()
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(button).toHaveTextContent("Delete")
  })

  it("stays armed through the second click of a double-click", () => {
    const onConfirm = vi.fn()
    function Harness() {
      const confirm = useInlineActionConfirm("scope-a")
      return (
        <button type="button" {...confirm.props("delete", onConfirm)}>
          {confirm.isArmed("delete") ? "Confirm delete?" : "Delete"}
        </button>
      )
    }
    render(() => <Harness />)
    flush()
    const button = screen.getByRole("button", { name: "Delete" })
    fireEvent.click(button, { detail: 1 })
    flush()
    fireEvent.click(button, { detail: 2 })
    flush()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(button).toHaveTextContent("Confirm delete?")

    const later = createEvent.click(button, { detail: 1 })
    Object.defineProperty(later, "timeStamp", { value: later.timeStamp + 600 })
    fireEvent(button, later)
    flush()
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it("requires a fresh Enter press to confirm a destructive action", () => {
    const onConfirm = vi.fn()
    function Harness() {
      const confirm = useInlineActionConfirm("scope-a")
      return (
        <button type="button" {...confirm.props("delete", onConfirm)}>
          Delete
        </button>
      )
    }

    render(() => <Harness />)
    flush()
    const button = screen.getByRole("button", { name: "Delete" })
    // jsdom needs the native click simulated for uncanceled Enter keydowns.
    const enter = (repeat: boolean) => {
      if (fireEvent.keyDown(button, { key: "Enter", repeat })) {
        fireEvent.click(button)
      }
      flush()
    }

    enter(false)
    enter(true)
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.keyUp(button, { key: "Enter" })
    enter(false)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(fireEvent.keyDown(button, { key: " ", repeat: true })).toBe(true)
  })

  it("auto-disarms after the timeout window", () => {
    vi.useFakeTimers()
    const onConfirm = vi.fn()

    function Harness() {
      const confirm = useInlineActionConfirm("scope-a")
      return (
        <button type="button" {...confirm.props("delete", onConfirm)}>
          {confirm.isArmed("delete") ? "Confirm delete?" : "Delete"}
        </button>
      )
    }

    render(() => <Harness />)
    flush()

    const button = screen.getByRole("button", { name: "Delete" })
    fireEvent.click(button)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")

    vi.advanceTimersByTime(INLINE_ACTION_CONFIRM_TIMEOUT_MS - 1)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")

    vi.advanceTimersByTime(1)
    flush()
    expect(button).toHaveTextContent("Delete")

    // Next click re-arms rather than confirming.
    fireEvent.click(button)
    flush()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(button).toHaveTextContent("Confirm delete?")
  })

  it("disarms on outside pointerdown, window blur, and scope change", () => {
    vi.useFakeTimers()
    const onConfirm = vi.fn()
    const [scope, setScope] = createSignal("scope-a")

    function Harness() {
      const confirm = useInlineActionConfirm(scope)
      return (
        <div>
          <button type="button" {...confirm.props("delete", onConfirm)}>
            {confirm.isArmed("delete") ? "Confirm delete?" : "Delete"}
          </button>
          <button type="button">Outside</button>
        </div>
      )
    }

    render(() => <Harness />)
    flush()

    const button = screen.getByRole("button", { name: "Delete" })
    const outside = screen.getByRole("button", { name: "Outside" })

    // Outside pointerdown disarms.
    fireEvent.click(button)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")
    fireEvent.pointerDown(outside)
    flush()
    expect(button).toHaveTextContent("Delete")

    // Window blur disarms.
    fireEvent.click(button)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")
    window.dispatchEvent(new Event("blur"))
    flush()
    expect(button).toHaveTextContent("Delete")

    // Scope change disarms and stops swallowing Escape.
    fireEvent.click(button)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")
    setScope("scope-b")
    flush()
    expect(button).toHaveTextContent("Delete")

    const esc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(esc)
    expect(esc.defaultPrevented).toBe(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it("releases without swallowing Escape when detached or behind a focused dialog", () => {
    vi.useFakeTimers()
    const onConfirm = vi.fn()
    const [showBtn, setShowBtn] = createSignal(true)

    function Harness() {
      const confirm = useInlineActionConfirm("scope-a")
      return (
        <div>
          {showBtn() && (
            <button type="button" {...confirm.props("delete", onConfirm)}>
              {confirm.isArmed("delete") ? "Confirm delete?" : "Delete"}
            </button>
          )}
          <div role="dialog">
            <button type="button">Close modal</button>
          </div>
        </div>
      )
    }

    render(() => <Harness />)
    flush()

    // Armed trigger behind a focused dialog disarms without consuming Escape.
    const button = screen.getByRole("button", { name: "Delete" })
    const modalBtn = screen.getByRole("button", { name: "Close modal" })
    fireEvent.click(button)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")
    modalBtn.focus()
    const escInDialog = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(escInDialog)
    flush()
    expect(escInDialog.defaultPrevented).toBe(false)
    expect(button).toHaveTextContent("Delete")

    // Detached trigger disarms without consuming Escape, and a remounted
    // replacement is not falsely shown as armed.
    fireEvent.click(button)
    flush()
    expect(button).toHaveTextContent("Confirm delete?")
    setShowBtn(false)
    flush()
    setShowBtn(true)
    flush()
    expect(screen.getByRole("button", { name: "Delete" })).toHaveTextContent(
      "Delete"
    )
    const escAfterDetach = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(escAfterDetach)
    flush()
    expect(escAfterDetach.defaultPrevented).toBe(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
