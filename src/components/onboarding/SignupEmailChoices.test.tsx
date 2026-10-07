/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, expect, it } from "vitest"
import SignupEmailChoices, {
  initialSignupEmailChoices,
} from "./SignupEmailChoices"

afterEach(cleanup)

it("starts with no optional permissions and changes only the chosen topic", () => {
  const [value, setValue] = createSignal(initialSignupEmailChoices())
  render(() => <SignupEmailChoices value={value()} onChange={setValue} />)
  const controls = screen.getAllByRole("checkbox") as HTMLInputElement[]
  expect(controls.map((control) => control.checked)).toEqual([
    false,
    false,
    false,
  ])
  fireEvent.click(screen.getByLabelText("Email me the Ditto newsletter."))
  expect(value()).toEqual({
    noticeVersion: "signup-email-2026-10-06-v1",
    onboarding: false,
    newsletter: true,
    productUpdates: false,
  })
  expect(controls.map((control) => control.checked)).toEqual([
    false,
    true,
    false,
  ])
  fireEvent.click(screen.getByLabelText("Email me the Ditto newsletter."))
  expect(controls.map((control) => control.checked)).toEqual([
    false,
    false,
    false,
  ])
})
