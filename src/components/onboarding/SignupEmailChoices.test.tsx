/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it } from "vitest"
import SignupEmailChoices, {
  initialSignupEmailChoices,
} from "./SignupEmailChoices"

afterEach(cleanup)

const OPT_IN = /Email me product updates and tips for getting more out of Ditto/

// DITTO-1761: one optional, unticked opt-in replaces the separate newsletter
// and product-updates boxes, and it sets both backend topics together.
it("offers one unticked email opt-in that sets both marketing topics", () => {
  const [value, setValue] = createSignal(initialSignupEmailChoices())
  render(() => <SignupEmailChoices value={value()} onChange={setValue} />)
  const controls = screen.getAllByRole("checkbox") as HTMLInputElement[]
  expect(controls).toHaveLength(1)
  const optIn = screen.getByLabelText(OPT_IN) as HTMLInputElement
  expect(optIn.checked).toBe(false)
  expect(screen.getByText(/Unsubscribe anytime\./)).toBeTruthy()
  expect(screen.queryByLabelText(/newsletter/i)).toBeNull()
  expect(
    screen.getByText(/We'll email you a welcome and setup sequence/)
  ).toBeTruthy()

  fireEvent.click(optIn)
  flush()
  expect(value()).toEqual({
    noticeVersion: "signup-email-2026-11-04-v3",
    onboarding: true,
    newsletter: true,
    productUpdates: true,
  })
  expect(optIn.checked).toBe(true)

  fireEvent.click(optIn)
  flush()
  expect(value()).toEqual({
    noticeVersion: "signup-email-2026-11-04-v3",
    onboarding: true,
    newsletter: false,
    productUpdates: false,
  })
  expect(optIn.checked).toBe(false)
})

// Account emails never depend on the opt-in.
it("keeps the welcome sequence whether or not the opt-in is ticked", () => {
  const [value, setValue] = createSignal(initialSignupEmailChoices())
  render(() => <SignupEmailChoices value={value()} onChange={setValue} />)
  expect(value().onboarding).toBe(true)
  fireEvent.click(screen.getByLabelText(OPT_IN))
  flush()
  expect(value().onboarding).toBe(true)
})
