import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { hippiusStorageQueryKey } from "@/hooks/useHippiusStorage"
import StorageTabContent from "./StorageTabContent"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve } satisfies Deferred<T>
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  error: undefined as unknown,
}))
const [uid, setUID] = createSignal<string | undefined>("storage-user")

const bucket = (name = "first-test-bucket") => ({
  id: "bucket-1",
  name,
  enabled: true,
  default: true,
  keyHint: "hip_1234",
  bucket: name,
  endpoint: "https://s3.hippius.com",
  region: "decentralized",
  tokenKind: "sub-token",
  updatedAt: "2026-06-29T18:00:00Z",
})
const status = (buckets = [bucket()]) => ({
  configured: buckets.length > 0,
  enabled: buckets.some((item) => item.default && item.enabled),
  defaultBucketID: buckets.find((item) => item.default)?.id ?? "",
  buckets,
  updatedAt: "2026-06-29T18:00:00Z",
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (uid() ? { uid: uid() } : null) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () => {
    if (state.error !== undefined) return Promise.reject(state.error)
    return state.pending?.promise ?? Promise.resolve(status())
  },
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))

beforeEach(() => {
  state.pending = undefined
  state.error = undefined
  setUID("storage-user")
  flush()
})
afterEach(() => cleanup())

describe("StorageTabContent query resets", () => {
  it("retains a focused bucket draft through fetching and reconciles fresh and empty data", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="parent-fallback">Loading</p>}>
          <StorageTabContent />
        </Loading>
      </QueryClientProvider>
    ))

    const edit = await screen.findByRole("button", { name: "Edit" })
    const row = edit.closest("div.rounded-md.border")!
    fireEvent.click(edit)
    flush()
    const bucketInput = screen.getByLabelText("Bucket")
    await Promise.resolve()
    fireEvent.input(bucketInput, { target: { value: "QA unsaved bucket" } })
    flush()
    bucketInput.focus()

    const pending = deferred<unknown>()
    state.pending = pending
    const reset = client.resetQueries({
      queryKey: hippiusStorageQueryKey("storage-user"),
      exact: true,
    })
    await waitFor(() =>
      expect(
        client.getQueryState(hippiusStorageQueryKey("storage-user"))
      ).toMatchObject({
        status: "pending",
        fetchStatus: "fetching",
      })
    )
    expect(
      screen
        .getByRole("button", { name: "Edit" })
        .closest("div.rounded-md.border")
    ).toBe(row)
    expect(screen.getByLabelText("Bucket")).toBe(bucketInput)
    expect(bucketInput).toHaveValue("QA unsaved bucket")
    expect(document.activeElement).toBe(bucketInput)
    expect(screen.queryByTestId("parent-fallback")).toBeNull()

    pending.resolve(status([bucket("renamed-test-bucket")]))
    await reset
    await screen.findByText("renamed-test-bucket")
    expect(
      screen.getByText("renamed-test-bucket").closest("div.rounded-md.border")
    ).toBe(row)
    expect(screen.getByLabelText("Bucket")).toBe(bucketInput)
    expect(bucketInput).toHaveValue("QA unsaved bucket")
    expect(document.activeElement).toBe(bucketInput)

    state.pending = undefined
    client.setQueryData(hippiusStorageQueryKey("storage-user"), status([]))
    await screen.findByText("No Hippius buckets connected.")
    expect(screen.queryByDisplayValue("QA unsaved bucket")).toBeNull()
  })

  it("clears account-local editing state and adopts the next UID's warm cache", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(
      hippiusStorageQueryKey("other-user"),
      status([bucket("second-user-bucket")])
    )
    render(() => (
      <QueryClientProvider client={client}>
        <StorageTabContent />
      </QueryClientProvider>
    ))

    await screen.findByText("first-test-bucket")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    flush()
    const draft = screen.getByLabelText("Bucket")
    await Promise.resolve()
    fireEvent.input(draft, { target: { value: "private account draft" } })
    flush()

    setUID("other-user")
    flush()
    await screen.findByText("second-user-bucket")
    expect(screen.queryByText("first-test-bucket")).toBeNull()
    expect(screen.queryByDisplayValue("private account draft")).toBeNull()

    setUID(undefined)
    flush()
    await waitFor(() =>
      expect(screen.queryByText("second-user-bucket")).toBeNull()
    )
  })

  it("clears resolved buckets and their draft after an authorization failure", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="parent-fallback">Loading</p>}>
          <StorageTabContent />
        </Loading>
      </QueryClientProvider>
    ))

    await screen.findByText("first-test-bucket")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    flush()
    const draft = screen.getByLabelText("Bucket")
    await Promise.resolve()
    fireEvent.input(draft, { target: { value: "must clear" } })
    flush()

    const query = client.getQueryCache().find({
      queryKey: hippiusStorageQueryKey("storage-user"),
      exact: true,
    })!
    query.setState({
      ...query.state,
      error: new Error("403 Forbidden"),
      status: "error",
      fetchStatus: "idle",
    })
    await waitFor(() =>
      expect(screen.queryByText("first-test-bucket")).toBeNull()
    )
    expect(screen.queryByDisplayValue("must clear")).toBeNull()
    expect(screen.queryByTestId("parent-fallback")).toBeNull()
  })
})
