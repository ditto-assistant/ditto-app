import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockMutate = vi.fn()
const mockRefetch = vi.fn()

type ThreadRow = {
  threadId: string
  label: string
  canRead: boolean
  canWrite: boolean
}

// Non-reactive on purpose (same pattern as ThreadSidebarContent.test.tsx):
// handlers read the query object at click time, so flipping `status` after a
// render exercises the defense-in-depth guards against a stale DOM.
const queryState = {
  status: "pending" as "pending" | "error" | "success",
  threads: [] as ThreadRow[],
}

vi.mock("@/hooks/useAppStore", () => ({
  useGraphKeyThreads: () => ({
    get isPending() {
      return queryState.status === "pending"
    },
    get isError() {
      return queryState.status === "error"
    },
    get isSuccess() {
      return queryState.status === "success"
    },
    get data() {
      return queryState.status === "success"
        ? { threads: queryState.threads }
        : undefined
    },
    refetch: mockRefetch,
  }),
  useSetGraphKeyThreads: () => ({
    mutate: mockMutate,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  }),
}))

import GraphKeyThreadEditor from "@/components/modals/Settings/GraphKeyThreadEditor"

// The real placeholders contain a double space, which testing-library's
// default normalizer collapses — match on the distinctive prefix instead.
const READ_PLACEHOLDER = /^feedback-triage, notes/
const WRITE_PLACEHOLDER = /^issue-worker/

const renderEditor = () =>
  render(() => <GraphKeyThreadEditor appId="app-1" keyId={7} />)

describe("GraphKeyThreadEditor", () => {
  beforeEach(() => {
    queryState.status = "pending"
    queryState.threads = []
    mockMutate.mockReset().mockResolvedValue(undefined)
    mockRefetch.mockClear()
  })

  it("disables inputs and Save while the grants query is pending", () => {
    renderEditor()

    expect(screen.getByPlaceholderText(READ_PLACEHOLDER)).toBeDisabled()
    expect(screen.getByPlaceholderText(WRITE_PLACEHOLDER)).toBeDisabled()
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(screen.getByText("Loading thread grants…")).toBeInTheDocument()
  })

  it("never mutates when Save is clicked before the grants have seeded", () => {
    renderEditor()

    // Fires the click regardless of the disabled attribute — the handler's
    // own seeded() guard must also refuse to build the replace-all payload,
    // because an unseeded submit sends read: []/write: [] (= unrestricted).
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    flush()

    expect(mockMutate).not.toHaveBeenCalled()
  })

  it("shows a retryable error state instead of the editor on load failure", () => {
    queryState.status = "error"

    renderEditor()

    expect(
      screen.getByText("Couldn't load this key's thread grants.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(screen.queryByPlaceholderText(READ_PLACEHOLDER)).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    expect(mockMutate).not.toHaveBeenCalled()
  })

  it("seeds the inputs from the saved grants and saves the parsed lists", () => {
    queryState.status = "success"
    queryState.threads = [
      {
        threadId: "t-1",
        label: "feedback-triage",
        canRead: true,
        canWrite: false,
      },
      {
        threadId: "t-2",
        label: "issue-worker",
        canRead: false,
        canWrite: true,
      },
    ]

    renderEditor()

    const readInput =
      screen.getByPlaceholderText<HTMLInputElement>(READ_PLACEHOLDER)
    const writeInput =
      screen.getByPlaceholderText<HTMLInputElement>(WRITE_PLACEHOLDER)
    expect(readInput.value).toBe("feedback-triage")
    expect(writeInput.value).toBe("issue-worker")
    expect(readInput).toBeEnabled()
    expect(writeInput).toBeEnabled()

    fireEvent.input(readInput, {
      target: { value: "feedback-triage, notes" },
    })
    flush()
    const saveButton = screen.getByRole("button", { name: "Save" })
    expect(saveButton).toBeEnabled()
    fireEvent.click(saveButton)
    flush()

    expect(mockMutate).toHaveBeenCalledTimes(1)
    expect(mockMutate.mock.calls[0][0]).toEqual({
      appId: "app-1",
      keyId: 7,
      read: ["feedback-triage", "notes"],
      write: ["issue-worker"],
    })
  })
})
