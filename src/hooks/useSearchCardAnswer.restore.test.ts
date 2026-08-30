import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  cancelPrompt: vi.fn(async () => true),
  prompt: vi.fn(async (opts: Record<string, unknown>) => {
    mocks.calls.push(opts)
    return ""
  }),
}))

vi.mock("@/api/LLM", () => ({
  prompt: mocks.prompt,
  cancelPrompt: mocks.cancelPrompt,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

const { useSearchCardAnswer } = await import("./useSearchCardAnswer")

afterEach(() => {
  mocks.calls.length = 0
  vi.clearAllMocks()
})

const STORED_CARD = JSON.stringify({
  kind: "gen_ui",
  version: 1,
  uiId: "call_stored",
  title: "Standup format",
})

describe("useSearchCardAnswer.restore", () => {
  // The whole point of storing the card: reopening a search must cost nothing.
  // If this ever fires a turn, history becomes as expensive as searching again.
  it("puts back the query and card without firing a turn", () => {
    createRoot((dispose) => {
      const answer = useSearchCardAnswer()
      answer.restore("standup format", STORED_CARD)
      expect(answer.askedQuery()).toBe("standup format")
      expect(answer.card()).toBe(STORED_CARD)
      expect(answer.status()).toBe("ready")
      expect(mocks.prompt).not.toHaveBeenCalled()
      dispose()
    })
  })

  // A restore during a running turn must orphan that turn, or the in-flight
  // answer lands afterwards and overwrites the entry the user just opened.
  it("orphans an in-flight turn so it cannot overwrite the restored card", async () => {
    let resolvePrompt: (() => void) | undefined
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        await new Promise<void>((resolve) => {
          resolvePrompt = resolve
        })
        return ""
      }
    )

    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      const running = answer.ask("something else")
      answer.restore("standup format", STORED_CARD)
      resolvePrompt?.()
      await running

      expect(answer.card()).toBe(STORED_CARD)
      expect(answer.askedQuery()).toBe("standup format")
      expect(answer.status()).toBe("ready")
      dispose()
    })
  })

  // Restoring abandons the open turn deliberately; leaving it running holds the
  // backend's single-prompt lock against the user's next search.
  it("stops the abandoned turn server-side", async () => {
    mocks.prompt.mockImplementationOnce(
      async (opts: Record<string, unknown>) => {
        mocks.calls.push(opts)
        await new Promise((resolve) => setTimeout(resolve, 0))
        return ""
      }
    )
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      const running = answer.ask("something else")
      answer.restore("standup format", STORED_CARD)
      expect(mocks.cancelPrompt).toHaveBeenCalled()
      await running
      dispose()
    })
  })
})
