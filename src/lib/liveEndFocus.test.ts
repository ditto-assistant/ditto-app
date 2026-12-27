import { waitFor } from "@solidjs/testing-library"
import { afterEach, expect, it } from "vitest"
import { returnFocusAfterLiveEnd } from "./liveEndFocus"

const LAUNCHER = '<button data-testid="live-mode-launcher">Start</button>'
const COMPOSER = '<textarea data-testid="chat-composer-textarea"></textarea>'

/** Presses End, which removes itself and leaves `after` on the page. */
function endCall(after: string, detail: number) {
  document.body.innerHTML = "<button id='end'>End</button>"
  const end = document.querySelector<HTMLButtonElement>("#end")!
  end.focus()
  end.addEventListener("click", (event) => {
    returnFocusAfterLiveEnd(event)
    document.body.innerHTML = after
  })
  end.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }))
}

const nextFrames = () =>
  new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  )

afterEach(() => {
  // A new key ends the wait for focus.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
  document.body.innerHTML = ""
})

it("moves keyboard focus to the visible button that starts a call", async () => {
  endCall(
    `<div style="display:none">${LAUNCHER}</div>${COMPOSER}${LAUNCHER}`,
    0
  )
  await waitFor(() =>
    expect(document.activeElement).toBe(
      document.querySelectorAll("[data-testid='live-mode-launcher']")[1]
    )
  )
})

it("moves keyboard focus to the message box when a draft hides that button", async () => {
  endCall(COMPOSER, 0)
  await waitFor(() =>
    expect(document.activeElement).toBe(document.querySelector("textarea"))
  )
})

it("does not let a held Enter press the button that receives focus", async () => {
  endCall(LAUNCHER, 0)
  const repeat = new KeyboardEvent("keydown", {
    key: "Enter",
    repeat: true,
    bubbles: true,
    cancelable: true,
  })
  document.body.dispatchEvent(repeat)
  expect(repeat.defaultPrevented).toBe(true)
  await waitFor(() =>
    expect(document.activeElement).toBe(document.querySelector("button"))
  )
})

it("leaves focus alone after a tap", async () => {
  endCall(LAUNCHER + COMPOSER, 1)
  await nextFrames()
  expect(document.activeElement).toBe(document.body)
})
