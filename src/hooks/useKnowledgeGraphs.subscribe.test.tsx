import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { subscribeKnowledgeGraph, toastError, notifyError } = vi.hoisted(() => ({
  subscribeKnowledgeGraph: vi.fn(),
  toastError: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/api/knowledgeGraphs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/knowledgeGraphs")>()),
  subscribeKnowledgeGraph,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: toastError },
}))
vi.mock("@/lib/errors/notifyError", () => ({ notifyError }))

const fetchShares = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetchShares }))
import {
  useKnowledgeGraphSharesToMe,
  useSubscribeKnowledgeGraph,
} from "@/hooks/useKnowledgeGraphs"

const failWith = (status: number) =>
  Object.assign(new Error("subscribable workspace not found"), {
    cause: { status },
  })

const subscribeWith = async (options?: { inlineNotFound?: boolean }) => {
  let mutation!: ReturnType<typeof useSubscribeKnowledgeGraph>
  const Probe = () => {
    mutation = useSubscribeKnowledgeGraph(options)
    return null
  }
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>
  ))
  await expect(mutation.mutate("nobody")).rejects.toThrow()
}

describe("useSubscribeKnowledgeGraph errors", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it("toasts a missing Space without the backend's text", async () => {
    subscribeKnowledgeGraph.mockRejectedValue(failWith(404))
    await subscribeWith()
    expect(toastError).toHaveBeenCalledExactlyOnceWith(
      "This Space is unavailable"
    )
    expect(notifyError).not.toHaveBeenCalled()
  })

  it("leaves a missing Space to a caller that shows it inline", async () => {
    subscribeKnowledgeGraph.mockRejectedValue(failWith(404))
    await subscribeWith({ inlineNotFound: true })
    expect(toastError).not.toHaveBeenCalled()
    expect(notifyError).not.toHaveBeenCalled()
  })

  it("still reports other failures when missing Spaces are inline", async () => {
    const error = failWith(500)
    subscribeKnowledgeGraph.mockRejectedValue(error)
    await subscribeWith({ inlineNotFound: true })
    expect(notifyError.mock.calls[0]?.[0]).toBe(error)
    expect(toastError).not.toHaveBeenCalled()
  })
})

it.each([204, 500])(
  "handles a %i invitation lookup without masking failures",
  async (status) => {
    fetchShares.mockReset()
    if (status === 204) fetchShares.mockResolvedValue(undefined)
    else fetchShares.mockRejectedValue(failWith(500))
    const client = new QueryClient()
    const Probe = () => {
      const query = useKnowledgeGraphSharesToMe()
      return (
        <p>
          {query.isError
            ? "Failed"
            : query.isSuccess && query.data.length === 0
              ? "Empty"
              : "Loading"}
        </p>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))
    await screen.findByText(status === 500 ? "Failed" : "Empty")
    expect(fetchShares).toHaveBeenCalledOnce()
    client.clear()
  }
)
