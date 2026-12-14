// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"

import { PROBE_SESSION_EXPRESSION } from "./instagramCdpDriver"

function probe(body: string): {
  signedIn: boolean
  username: string
  displayName: string
} {
  document.body.innerHTML = body
  // oxlint-disable-next-line no-eval -- indirect eval runs the CDP page expression in global scope
  return (0, eval)(PROBE_SESSION_EXPRESSION) as {
    signedIn: boolean
    username: string
    displayName: string
  }
}

const NEW_POST = '<svg aria-label="New post"></svg>'
const STORY = `<main><a href="/someone.else/"><img alt="someone.else's profile picture"></a></main>`

describe("Instagram session probe", () => {
  afterEach(() => {
    document.body.innerHTML = ""
    window.history.replaceState(null, "", "/")
  })

  it("reads the handle from the wide sidebar", () => {
    const result = probe(
      `<nav><a href="/heyditto.ai/"><img alt="heyditto.ai's profile picture">Profile</a></nav>${NEW_POST}`
    )
    expect(result).toMatchObject({ signedIn: true, username: "heyditto.ai" })
  })

  it("reads the handle from the narrow layout's fixed bottom tab bar", () => {
    const result = probe(
      `${STORY}<div style="position: fixed; bottom: 0"><div>${NEW_POST}<a href="/heyditto.ai/"><img alt="heyditto.ai's profile picture"></a></div></div>`
    )
    expect(result).toMatchObject({ signedIn: true, username: "heyditto.ai" })
  })

  it("never takes a handle from scrolling feed or story avatars", () => {
    const result = probe(`${STORY}${NEW_POST}`)
    expect(result).toMatchObject({ signedIn: true, username: "" })
  })

  it("ignores a fixed link whose avatar alt names a different handle", () => {
    const result = probe(
      `<div style="position: fixed"><a href="/heyditto.ai/"><img alt="someone.else's profile picture"></a></div>${NEW_POST}`
    )
    expect(result.username).toBe("")
  })

  it("accepts Instagram's curly apostrophe in the avatar alt", () => {
    const result = probe(
      `<div style="position: fixed"><a href="/heyditto.ai/"><img alt="heyditto.ai\u2019s profile picture"></a></div>${NEW_POST}`
    )
    expect(result.username).toBe("heyditto.ai")
  })

  it("only trusts the fallback on the home page, never on DM or profile pages", () => {
    window.history.replaceState(null, "", "/direct/t/1234567890/")
    const result = probe(
      `<main><div style="position: sticky; top: 0"><a href="/someone.else/"><img alt="someone.else's profile picture"></a></div></main><div style="position: fixed; bottom: 0"><a href="/heyditto.ai/"><img alt="heyditto.ai's profile picture"></a></div>${NEW_POST}`
    )
    expect(result).toMatchObject({ signedIn: true, username: "" })
  })
})
