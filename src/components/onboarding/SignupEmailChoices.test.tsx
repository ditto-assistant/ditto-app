/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it } from "vitest"
import SignupEmailChoices, {
  initialSignupEmailChoices,
} from "./SignupEmailChoices"

afterEach(cleanup)

it("includes welcome emails and leaves only marketing topics optional", () => {
  const [value, setValue] = createSignal(initialSignupEmailChoices())
  render(() => <SignupEmailChoices value={value()} onChange={setValue} />)
  const controls = screen.getAllByRole("checkbox") as HTMLInputElement[]
  expect(controls.map((control) => control.checked)).toEqual([false, false])
  expect(screen.queryByLabelText(/welcome and getting-started/)).toBeNull()
  expect(
    screen.getByText(/We'll email you a welcome and setup sequence/)
  ).toBeTruthy()
  fireEvent.click(screen.getByLabelText("Email me the Ditto newsletter."))
  flush()
  expect(value()).toEqual({
    noticeVersion: "signup-email-2026-10-14-v2",
    onboarding: true,
    newsletter: true,
    productUpdates: false,
  })
  expect(controls.map((control) => control.checked)).toEqual([true, false])
  fireEvent.click(screen.getByLabelText("Email me the Ditto newsletter."))
  flush()
  expect(controls.map((control) => control.checked)).toEqual([false, false])
  expect(value().onboarding).toBe(true)
})
