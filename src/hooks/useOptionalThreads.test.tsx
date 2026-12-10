import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { useOptionalThreads, useThreads } from "./useThreads"

describe("useOptionalThreads", () => {
  afterEach(() => cleanup())

  // Chat cards (the agent handoff thread) render in places without the app's
  // ThreadProvider; Solid 2 throws on a missing provider unless the context
  // has a default, so an "optional" read must not take the card down.
  it("reads as undefined outside a ThreadProvider", () => {
    let seen: unknown = "unread"
    render(() => {
      seen = useOptionalThreads()
      return null
    })
    expect(seen).toBeUndefined()
  })

  it("still refuses a required read outside a ThreadProvider", () => {
    expect(() =>
      render(() => {
        useThreads()
        return null
      })
    ).toThrow("useThreads must be used within ThreadProvider")
  })
})
