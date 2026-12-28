/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { DittoHTTPError } from "@/types/errors"
import { ConfirmationDialogProvider } from "./useConfirmationDialog"
import { useModelDataPolicyWarning } from "./useModelDataPolicyWarning"

// The real query client, hooks and dialog. Only the requests are made up.
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))

const model = (id: string) =>
  ({
    name: id,
    openrouterName: id,
    displayName: id,
    provider: "vendor",
    characterClass: "openrouter",
    zeroDataRetentionSupported: false,
  }) as unknown as LLMModel
const answer = (id: string) => ({
  acknowledgementKey: `model-data-policy:${id}`,
})

type Answers = { acknowledgements: { acknowledgementKey: string }[] }
let load: () => Promise<Answers>
let save: (input: { acknowledgementKey: string }) => Promise<unknown>
let client: QueryClient
const picked = vi.fn()
const unhandled = vi.fn()

beforeEach(() => {
  picked.mockReset()
  unhandled.mockReset()
  load = async () => ({ acknowledgements: [] })
  save = async (input) => input
  mocks.fetch.mockReset()
  mocks.fetch.mockImplementation(
    (_url: string, _schema: unknown, options: any) =>
      options?.method === "PUT" ? save(options.body) : load()
  )
  client = new QueryClient()
  process.on("unhandledRejection", unhandled)
})
afterEach(() => {
  cleanup()
  client.clear()
  process.off("unhandledRejection", unhandled)
})

function Picker() {
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  return (
    <>
      {["vendor/a", "vendor/b"].map((id) => (
        <button
          onClick={() =>
            maybeWarnBeforeModelSelect(model(id), () => picked(id))
          }
        >
          {id}
        </button>
      ))}
    </>
  )
}

const loads = () =>
  mocks.fetch.mock.calls.filter((call) => call[2]?.method !== "PUT").length
const saves = () =>
  mocks.fetch.mock.calls
    .filter((call) => call[2]?.method === "PUT")
    .map((call) => call[2].body.acknowledgementKey)
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

async function open() {
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Picker />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
  await waitFor(() => expect(loads()).toBeGreaterThan(0))
  await waitFor(() => expect(client.isFetching()).toBe(0))
}
// The dialog hides the rest of the page from roles while it is open.
const pick = (id: string) => fireEvent.click(screen.getByText(id))
const question = (id: string) =>
  screen.findByText(`${id} is not marked Zero Data Retention.`)
const button = (name: RegExp) => screen.getByRole("button", { name })
const closed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
const notAsked = async () => {
  await settled()
  expect(screen.queryByRole("dialog")).toBeNull()
}

describe("the question about a model's data policy", () => {
  it("comes once per model, also while the answers load again", async () => {
    await open()
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Use Model/))
    await closed()
    expect(picked.mock.calls).toEqual([["vendor/a"]])
    await waitFor(() => expect(saves()).toEqual(["model-data-policy:vendor/a"]))

    // A load that doesn't end: reading the query's data in a click would throw.
    load = () => new Promise(() => {})
    void client.invalidateQueries({ queryKey: ["userAcknowledgements"] })
    await waitFor(() => expect(client.isFetching()).toBe(1))
    pick("vendor/a")
    expect(picked).toHaveBeenCalledTimes(2)
    await notAsked()
    pick("vendor/b")
    await question("vendor/b")
  })

  it("isn't repeated while the answer is still being saved", async () => {
    await open()
    // Neither an answer on its way nor an older load brings the question back.
    let finishLoad!: (answers: Answers) => void
    load = () => new Promise((resolve) => (finishLoad = resolve))
    save = () => new Promise(() => {})
    void client.invalidateQueries({ queryKey: ["userAcknowledgements"] })
    await waitFor(() => expect(client.isFetching()).toBe(1))
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Use Model/))
    await closed()
    await waitFor(() => expect(saves()).toHaveLength(1))
    finishLoad({ acknowledgements: [] })
    await settled()
    pick("vendor/a")
    expect(picked).toHaveBeenCalledTimes(2)
    await notAsked()
  })

  it("comes again after a failed save, which blocks nothing", async () => {
    await open()
    save = () => Promise.reject(new Error("offline"))
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Use Model/))
    await closed()
    expect(picked).toHaveBeenCalledOnce()
    await waitFor(() => expect(saves()).toHaveLength(1))
    await settled()
    expect(unhandled).not.toHaveBeenCalled()
    pick("vendor/a")
    await question("vendor/a")
  })

  it.each([
    ["Cancel", () => fireEvent.click(button(/^Cancel/))],
    [
      "Escape",
      () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
    ],
    ["the close button", () => fireEvent.click(button(/^Dismiss/))],
  ])("saves and picks nothing after %s", async (_name, dismiss) => {
    await open()
    pick("vendor/a")
    await question("vendor/a")
    dismiss()
    await closed()
    await settled()
    expect(picked).not.toHaveBeenCalled()
    expect(saves()).toEqual([])
    // The closed dialog keeps its place for a moment; the next one waits.
    pick("vendor/a")
    await question("vendor/a")
  })

  it("isn't asked while the answers are unknown", async () => {
    // One that isn't tried again.
    load = () => Promise.reject(new DittoHTTPError(403, "no"))
    await open()
    expect(client.getQueryState(["userAcknowledgements", "u1"])?.status).toBe(
      "error"
    )
    pick("vendor/a")
    expect(picked).toHaveBeenCalledOnce()
    await notAsked()
    expect(saves()).toEqual([])
  })

  it("isn't asked for a model answered before, also with the old tick box", async () => {
    load = async () => ({ acknowledgements: [answer("vendor/a")] })
    await open()
    pick("vendor/a")
    expect(picked).toHaveBeenCalledOnce()
    await notAsked()
  })
})
