import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, expect, it } from "vitest"
import { HomeAnswerText } from "./HomeAnswerText"

afterEach(cleanup)
it("formats emphasis and code without enabling HTML, images or links", () => {
  const view = render(() => (
    <HomeAnswerText
      text={
        '**Plan** then *review* and `x + y`.\n<img src="https://example.test/private"> [open](https://example.test)'
      }
    />
  ))
  expect(view.container.querySelector("strong")?.textContent).toBe("Plan")
  expect(view.container.querySelector("em")?.textContent).toBe("review")
  expect(view.container.querySelector("code")?.textContent).toBe("x + y")
  expect(view.container.querySelector("img, a, script")).toBeNull()
  expect(view.container.textContent).toContain(
    '<img src="https://example.test/private">'
  )
})

it("preserves unmatched punctuation as literal text", () => {
  const view = render(() => <HomeAnswerText text="****" />)
  expect(view.container.textContent).toBe("****")
})
