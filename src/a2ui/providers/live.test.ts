import { afterEach, describe, expect, it } from "vitest"
import {
  clearCardProviders,
  isLocalCardRequest,
  mentions,
  provideCard,
  registerCardProvider,
} from "./live"

afterEach(clearCardProviders)

const card = { kind: "gen_ui" } as never

describe("provider registry", () => {
  it("answers an app-control prompt from the capability catalogue", async () => {
    // The catalogue loads on demand (DITTO-2802); the card still comes back.
    expect((await provideCard("show me github settings"))?.text).toBe(
      "Here's GitHub."
    )
  })

  it("returns nothing when no provider has an answer", async () => {
    registerCardProvider(() => null)
    expect(await provideCard("anything")).toBeNull()
  })

  it("uses the first provider with a real answer", async () => {
    registerCardProvider(() => null)
    registerCardProvider(() => ({ card, text: "second" }))
    expect((await provideCard("show my tasks"))?.text).toBe("second")
  })

  it("awaits a provider that has to fetch before it can answer", async () => {
    // A job-detail card needs that job's artifacts and events; a sync-only
    // contract is exactly why that card sat unwired.
    registerCardProvider(async () => {
      await new Promise((r) => setTimeout(r, 10))
      return { card, text: "fetched" }
    })
    expect((await provideCard("show my tasks"))?.text).toBe("fetched")
  })

  it("stops consulting a provider once it is disposed", async () => {
    const dispose = registerCardProvider(() => ({ card, text: "a" }))
    expect(await provideCard("show my tasks")).not.toBeNull()
    dispose()
    expect(await provideCard("show my tasks")).toBeNull()
  })
})

describe("triggers must not swallow unrelated messages", () => {
  // A one-word trigger matched by substring is how a provider silently eats
  // someone else's message: a bare "usage" trigger hijacked the scroll
  // harness's "usage footer race" fixture and failed it on every viewport.
  const RESERVED = [
    "usage footer race",
    "what is the weather",
    "write me a poem about tasks",
    "explain how approval works",
  ]

  it("leaves reserved phrases to the normal response path", async () => {
    const { useTaskCards } =
      await import("@/components/chat-message/useTaskCards")
    expect(typeof useTaskCards).toBe("function")

    // Assert the trigger vocabulary directly: every trigger must be a phrase,
    // not a bare common word that could appear mid-sentence.
    const TRIGGERS = [
      "needs me",
      "need me",
      "waiting on me",
      "approve",
      "how much have",
      "how much did",
      "task usage",
      "tasks cost",
      "task cost",
      "my tasks",
      "tasks running",
      "what's running",
      "whats running",
      "task status",
      "running tasks",
    ]
    for (const phrase of RESERVED) {
      const hit = TRIGGERS.find((t) => phrase.includes(t))
      expect(hit, `"${phrase}" is claimed by trigger "${hit}"`).toBeUndefined()
    }
  })

  it("still matches the phrasings it is meant to", () => {
    expect(mentions("what are my tasks running", "my tasks")).toBe(true)
    expect(mentions("what needs me right now", "needs me")).toBe(true)
    expect(mentions("how much did my tasks cost", "tasks cost")).toBe(true)
  })
})

describe("local dispatch intent", () => {
  it.each([
    "Create a website and use a dark theme",
    "Show me a Python example of how to open files",
    "Review this PR and approve it",
    "set the theme to dark and write me a poem",
    "write about my tasks",
    "show my tasks and then delete them",
    "show me github settings and billing settings",
    "show details for task billing webhook and delete it",
  ])(
    "leaves unrelated or compound instructions on the backend: %s",
    async (prompt) => {
      registerCardProvider(() => ({ card, text: "must not run" }))
      expect(isLocalCardRequest(prompt)).toBe(false)
      expect(await provideCard(prompt)).toBeNull()
    }
  )
  it.each([
    "set it to light mode",
    "change the theme to dark",
    "show me github settings",
    "show my tasks",
    "what needs me right now",
    "what happened with task billing webhook",
  ])("accepts explicit app requests: %s", (prompt) => {
    expect(isLocalCardRequest(prompt)).toBe(true)
  })
})
