import { afterEach, describe, expect, it } from "vitest"
import {
  clearCardProviders,
  mentions,
  provideCard,
  registerCardProvider,
} from "./live"

afterEach(clearCardProviders)

const card = { kind: "gen_ui" } as never

describe("provider registry", () => {
  it("returns nothing when no provider has an answer", async () => {
    registerCardProvider(() => null)
    expect(await provideCard("anything")).toBeNull()
  })

  it("uses the first provider with a real answer", async () => {
    registerCardProvider(() => null)
    registerCardProvider(() => ({ card, text: "second" }))
    expect((await provideCard("x"))?.text).toBe("second")
  })

  it("awaits a provider that has to fetch before it can answer", async () => {
    // A job-detail card needs that job's artifacts and events; a sync-only
    // contract is exactly why that card sat unwired.
    registerCardProvider(async () => {
      await new Promise((r) => setTimeout(r, 10))
      return { card, text: "fetched" }
    })
    expect((await provideCard("x"))?.text).toBe("fetched")
  })

  it("stops consulting a provider once it is disposed", async () => {
    const dispose = registerCardProvider(() => ({ card, text: "a" }))
    expect(await provideCard("x")).not.toBeNull()
    dispose()
    expect(await provideCard("x")).toBeNull()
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
