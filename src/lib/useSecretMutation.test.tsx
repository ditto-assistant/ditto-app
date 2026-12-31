import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useSecretMutation } from "./useSecretMutation"

const held = vi.hoisted(() => ({ hooks: [] as { variables: unknown }[] }))

vi.mock("@tanstack/solid-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-query")>()
  return {
    ...actual,
    useMutation: (...args: Parameters<typeof actual.useMutation>) => {
      const mutation = actual.useMutation(...args)
      held.hooks.push(mutation)
      return mutation
    },
  }
})

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  held.hooks = []
  vi.useRealTimers()
})

function setup(mutationFn: (passphrase: string) => Promise<string>) {
  const client = new QueryClient()
  let mutation!: ReturnType<typeof useSecretMutation<string, Error, string>>
  function Harness() {
    mutation = useSecretMutation<string, Error, string>(() => ({ mutationFn }))
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  flush()
  return { client, mutation }
}

describe("useSecretMutation", () => {
  it.each([
    ["succeeds", async () => "new recovery code"],
    ["fails", () => Promise.reject(new Error("wrong passphrase"))],
  ])("forgets the passphrase when the request %s", async (outcome, fn) => {
    const { client, mutation } = setup(fn)

    const request = mutation.mutate("my passphrase")
    flush()
    expect(mutation.isPending).toBe(true)
    if (outcome === "succeeds")
      await expect(request).resolves.toBe("new recovery code")
    else await expect(request).rejects.toThrow("wrong passphrase")

    await vi.advanceTimersByTimeAsync(2500)
    flush()
    expect(mutation.isPending).toBe(false)
    expect(client.getMutationCache().getAll()).toEqual([])
    expect(held.hooks).toHaveLength(1)
    expect(held.hooks[0]).toMatchObject({
      status: "idle",
      variables: undefined,
      data: undefined,
      error: null,
    })
  })
})
