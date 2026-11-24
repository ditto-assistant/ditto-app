/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const flags = vi.hoisted(() => ({ on: new Set<string>() }))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => flags.on.has(key),
}))

const { BittensorInferenceIndicator } =
  await import("./BittensorInferenceIndicator")

const EXPLANATION =
  "Bittensor inference providers serve your replies: Chutes, GM, Engy and Instant."
const chip = () => screen.queryByRole("button", { name: "Bittensor inference" })

describe("BittensorInferenceIndicator", () => {
  beforeEach(() => flags.on.clear())
  afterEach(() => cleanup())

  it("renders nothing while bittensor_inference is off", () => {
    const { container } = render(() => <BittensorInferenceIndicator />)
    flush()
    expect(chip()).toBeNull()
    expect(container.textContent ?? "").not.toMatch(/bittensor/i)
  })

  it("names Bittensor, and explains itself on hover", () => {
    flags.on.add("bittensor_inference")
    render(() => <BittensorInferenceIndicator tabindex={0} />)
    flush()
    expect(chip()).toHaveTextContent("Bittensor")
    expect(chip()).toHaveAttribute("title", EXPLANATION)
    expect(chip()).toHaveClass(
      "composer-context-chip",
      "composer-bittensor-chip"
    )
  })

  it("opens the explanation from the keyboard", async () => {
    flags.on.add("bittensor_inference")
    render(() => <BittensorInferenceIndicator />)
    flush()
    // A keyboard press is a click with detail 0.
    fireEvent.click(chip()!)
    flush()
    expect(
      await screen.findByTestId("composer-bittensor-explanation")
    ).toHaveTextContent(EXPLANATION)
  })

  it("opens on a tap, keeps the composer's focus helper in the loop, and ignores a drag", async () => {
    flags.on.add("bittensor_inference")
    const onPress = vi.fn()
    const isTap = vi.fn((event: PointerEvent) => event.clientX < 10)
    render(() => (
      <BittensorInferenceIndicator onPress={onPress} isTap={isTap} />
    ))
    flush()

    // A drag: no popover.
    fireEvent.pointerDown(chip()!, { button: 0, pointerId: 1 })
    fireEvent.pointerUp(chip()!, { pointerId: 1, clientX: 40 })
    flush()
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("composer-bittensor-explanation")).toBeNull()

    // A tap.
    fireEvent.pointerDown(chip()!, { button: 0, pointerId: 2 })
    fireEvent.pointerUp(chip()!, { pointerId: 2, clientX: 2 })
    flush()
    expect(
      await screen.findByTestId("composer-bittensor-explanation")
    ).toHaveTextContent(EXPLANATION)
    expect(isTap).toHaveBeenCalledTimes(2)
  })

  it("stays shut while disabled, as during an upload, and runs no press side effects", () => {
    flags.on.add("bittensor_inference")
    const onPress = vi.fn()
    const isTap = vi.fn(() => true)
    render(() => (
      <BittensorInferenceIndicator disabled onPress={onPress} isTap={isTap} />
    ))
    flush()
    expect(chip()).toBeDisabled()
    // fireEvent returns false when a listener called preventDefault.
    const downAllowed = fireEvent.pointerDown(chip()!, {
      button: 0,
      pointerId: 4,
    })
    fireEvent.pointerUp(chip()!, { pointerId: 4, clientX: 2 })
    flush()
    // No haptic or tap tracking from the composer's helper, but the
    // textarea keeps focus: the press is swallowed, not passed on.
    expect(onPress).not.toHaveBeenCalled()
    expect(isTap).not.toHaveBeenCalled()
    expect(downAllowed).toBe(false)
    expect(chip()).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId("composer-bittensor-explanation")).toBeNull()
  })

  it("keeps its pointer events from the composer shelf", () => {
    flags.on.add("bittensor_inference")
    const shelf = vi.fn()
    render(() => (
      <div onPointerDown={shelf}>
        <BittensorInferenceIndicator />
      </div>
    ))
    flush()
    fireEvent.pointerDown(chip()!, { button: 0, pointerId: 3 })
    expect(shelf).not.toHaveBeenCalled()
  })
})
