import { describe, expect, it, vi } from "vitest"
import {
  type ConsentQuestion,
  createLocalChatConsent,
} from "./localChatConsent"

const label = (id: unknown) => (id === "env:OPENAI_API_KEY" ? "OpenAI" : null)
const openai = "env:OPENAI_API_KEY"

function setup(answer: boolean | Promise<boolean>) {
  const ask = vi.fn(async (_question: ConsentQuestion) => answer)
  const call = vi.fn(
    async (_method: string, ..._args: unknown[]): Promise<unknown> => [openai]
  )
  return { ask, call, consent: createLocalChatConsent(ask) }
}

describe("local chat consent", () => {
  it("changes nothing when the person says no", async () => {
    const { ask, call, consent } = setup(false)
    expect(await consent.addCodingChats(call)).toBe(false)
    expect(
      await consent.setExcerpts(
        call,
        { engineId: openai, allowed: true },
        label
      )
    ).toBeNull()
    expect(ask).toHaveBeenCalledTimes(2)
    expect(call).not.toHaveBeenCalled()
  })

  it("names the engine and applies a yes", async () => {
    const { ask, call, consent } = setup(true)
    await consent.setExcerpts(call, { engineId: openai, allowed: true }, label)
    expect(ask.mock.calls[0]![0].message).toContain("to OpenAI?")
    expect(call).toHaveBeenCalledWith("localChat.set-excerpts", {
      engineId: openai,
      allowed: true,
    })
    expect(await consent.addCodingChats(call)).toBe(true)
    expect(call).toHaveBeenLastCalledWith("memory.add-coding-chats")
  })

  it("turns off without asking", async () => {
    const { ask, call, consent } = setup(false)
    await consent.setExcerpts(call, { engineId: openai, allowed: false }, label)
    expect(ask).not.toHaveBeenCalled()
    expect(call).toHaveBeenCalledWith("localChat.set-excerpts", {
      engineId: openai,
      allowed: false,
    })
  })

  it("refuses unknown engines and odd requests before asking", async () => {
    const { ask, call, consent } = setup(true)
    for (const request of [null, {}, { engineId: "gamma", allowed: true }])
      await expect(consent.setExcerpts(call, request, label)).rejects.toThrow()
    await consent.setExcerpts(
      call,
      { engineId: openai, allowed: "true" },
      label
    )
    expect(ask).not.toHaveBeenCalled()
    expect(call).toHaveBeenCalledWith("localChat.set-excerpts", {
      engineId: openai,
      allowed: false,
    })
  })

  it("shows one dialog at a time", async () => {
    let answer!: (yes: boolean) => void
    const { ask, call, consent } = setup(
      new Promise<boolean>((resolve) => (answer = resolve))
    )
    const first = consent.addCodingChats(call)
    expect(await consent.addCodingChats(call)).toBe(false)
    answer(true)
    expect(await first).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
