import { beforeEach, expect, it, vi } from "vitest"
import { createOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { useChatAgentAllThreads, useChatAgentThreads } from "./useChatAgents"

const useDittoQuery = vi.hoisted(() => vi.fn())
vi.mock("@/lib/useDittoQuery", () => ({ useDittoQuery }))

beforeEach(() => useDittoQuery.mockReset())

const enabledFor = (use: () => unknown): boolean => {
  use()
  const options = useDittoQuery.mock.calls.at(-1)![0] as {
    enabled: () => boolean
  }
  return options.enabled()
}

it("never asks the server for the threads of an agent still being created (DITTO-4103)", () => {
  const all = (id: string) =>
    enabledFor(() =>
      useChatAgentAllThreads(
        () => id,
        () => "",
        () => true
      )
    )
  const active = (id: string) => enabledFor(() => useChatAgentThreads(() => id))

  const optimistic = createOptimisticAgentId()
  expect(all(optimistic)).toBe(false)
  expect(active(optimistic)).toBe(false)
  expect(all("1796919596565")).toBe(true)
  expect(active("1796919596565")).toBe(true)
})
