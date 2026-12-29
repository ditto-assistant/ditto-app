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
const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { uid: "u1" } as { uid: string } | null,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user }),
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
let loadKeys: () => Promise<{ keys: object[] }>
let save: (input: { acknowledgementKey: string }) => Promise<unknown>
let client: QueryClient
const picked = vi.fn()
const unhandled = vi.fn()

beforeEach(() => {
  mocks.user = { uid: "u1" }
  picked.mockReset()
  unhandled.mockReset()
  load = async () => ({ acknowledgements: [] })
  loadKeys = async () => ({ keys: [] })
  save = async (input) => input
  mocks.fetch.mockReset()
  mocks.fetch.mockImplementation(
    (url: string, _schema: unknown, options: any) =>
      url.includes("key-storage")
        ? loadKeys()
        : options?.method === "PUT"
          ? save(options.body)
          : load()
  )
  client = new QueryClient()
  process.on("unhandledRejection", unhandled)
})
afterEach(() => {
  cleanup()
  client.clear()
  process.off("unhandledRejection", unhandled)
})

type Options = { inUse?: string; models?: LLMModel[]; dittoKeyOnly?: boolean }
function Picker(props: Options) {
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  return (
    <>
      {(props.models ?? [model("vendor/a"), model("vendor/b")]).map((row) => (
        <button
          onClick={() =>
            maybeWarnBeforeModelSelect(row, () => picked(row.displayName), {
              inUse: row.name === props.inUse,
              dittoKeyOnly: props.dittoKeyOnly,
            })
          }
        >
          {row.displayName}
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

async function open(options: Options = {}) {
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Picker {...options} />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
  await waitFor(() => expect(loads()).toBeGreaterThan(0))
  await waitFor(() => expect(client.isFetching()).toBe(0))
}
// The dialog hides the rest of the page from roles while it is open.
const pick = (id: string) => fireEvent.click(screen.getByText(id))
const question = (id: string) =>
  screen.findByRole("dialog", { name: `Allow ${id}?` })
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
    fireEvent.click(button(/^Allow/))
    await closed()
    await waitFor(() => expect(picked.mock.calls).toEqual([["vendor/a"]]))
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
    fireEvent.click(button(/^Allow/))
    await closed()
    await waitFor(() => expect(saves()).toHaveLength(1))
    finishLoad({ acknowledgements: [] })
    await settled()
    pick("vendor/a")
    expect(picked).toHaveBeenCalledTimes(2)
    await notAsked()
  })

  it("is one plain sentence with Allow and Cancel", async () => {
    await open()
    pick("vendor/a")
    const dialog = await question("vendor/a")
    expect(dialog).toHaveAccessibleDescription(
      "The company that runs this model may keep your prompts under its own terms."
    )
    expect(button(/^Allow/)).toBeEnabled()
    // Enter must not allow by accident.
    await waitFor(() => expect(button(/^Cancel/)).toHaveFocus())
  })

  it("isn't asked again when saving fails, and the save is tried again", async () => {
    await open()
    save = () => Promise.reject(new Error("offline"))
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Allow/))
    await closed()
    await waitFor(() => expect(picked).toHaveBeenCalledOnce())
    await waitFor(() => expect(saves()).toHaveLength(1))
    await settled()
    expect(unhandled).not.toHaveBeenCalled()

    save = async (input) => input
    pick("vendor/a")
    expect(picked).toHaveBeenCalledTimes(2)
    await notAsked()
    expect(saves()).toHaveLength(2)
    // Saved now: nothing more to send.
    pick("vendor/a")
    await notAsked()
    expect(saves()).toHaveLength(2)
  })

  it("keeps every other answer when a save fails", async () => {
    load = async () => ({ acknowledgements: [answer("vendor/b")] })
    await open()
    save = () => Promise.reject(new Error("offline"))
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Allow/))
    await closed()
    await waitFor(() => expect(saves()).toHaveLength(1))
    await settled()
    expect(client.getQueryData(["userAcknowledgements", "u1"])).toEqual({
      acknowledgements: [answer("vendor/b")],
    })
    pick("vendor/b")
    await notAsked()
  })

  it("keeps the loaded answers when the reply to a save is empty", async () => {
    load = async () => ({ acknowledgements: [answer("vendor/b")] })
    await open()
    save = async () => undefined
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Allow/))
    await closed()
    await waitFor(() => expect(saves()).toHaveLength(1))
    await settled()
    expect(client.getQueryData(["userAcknowledgements", "u1"])).toEqual({
      acknowledgements: [answer("vendor/b")],
    })
    // Remembered as saved: neither asked nor sent again.
    pick("vendor/a")
    pick("vendor/b")
    expect(picked.mock.calls).toEqual([
      ["vendor/a"],
      ["vendor/a"],
      ["vendor/b"],
    ])
    await notAsked()
    expect(saves()).toHaveLength(1)
  })

  it("saves with the account that clicked, also when another one signs in", async () => {
    await open()
    const clicked = mocks.user
    let finishSave!: () => void
    save = (input) =>
      new Promise((resolve) => (finishSave = () => resolve(input)))
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Allow/))
    await waitFor(() => expect(saves()).toHaveLength(1))
    mocks.user = { uid: "u2" }
    const put = mocks.fetch.mock.calls.find((call) => call[2]?.method === "PUT")
    expect(put![2].user).toBe(clicked)
    finishSave()
    await settled()
    expect(client.getQueryData(["userAcknowledgements", "u1"])).toEqual({
      acknowledgements: [expect.objectContaining(answer("vendor/a"))],
    })
    expect(client.getQueryData(["userAcknowledgements", "u2"])).toBeUndefined()
  })

  it("does nothing when another account answers", async () => {
    await open()
    pick("vendor/a")
    await question("vendor/a")
    mocks.user = { uid: "u2" }
    fireEvent.click(button(/^Allow/))
    await closed()
    await settled()
    expect(picked).not.toHaveBeenCalled()
    expect(saves()).toEqual([])
  })

  it("isn't asked for the model already in use", async () => {
    await open({ inUse: "vendor/a" })
    pick("vendor/a")
    expect(picked).toHaveBeenCalledOnce()
    await notAsked()
    expect(saves()).toEqual([])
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

const key = (provider: string, fields: object = {}) => ({
  provider,
  label: "",
  configured: true,
  enabled: true,
  ...fields,
})

describe("whose key answers", () => {
  it.each([
    ["deepseek/x", "openrouter"],
    ["openai/gpt-x", "openai"],
    ["openai/gpt-x", "openrouter"],
    ["anthropic/claude-x", "claude"],
    ["anthropic/claude-x", "openrouter"],
    ["gm/x", "gm"],
  ])("doesn't ask for %s on the person's own %s key", async (id, provider) => {
    loadKeys = async () => ({ keys: [key(provider)] })
    await open({ models: [model(id)] })
    pick(id)
    expect(picked).toHaveBeenCalledOnce()
    await notAsked()
    expect(saves()).toEqual([])
  })

  it.each([
    ["no key", "deepseek/x", []],
    ["a key chat doesn't use", "mistral/x", [key("mistral")]],
    ["a labelled key", "deepseek/x", [key("openrouter", { label: "work" })]],
    ["a disabled key", "openai/gpt-x", [key("openai", { enabled: false })]],
    // Picked by prefix, it never goes through OpenRouter.
    ["another provider's key", "gm/x", [key("openrouter")]],
  ])("asks with %s", async (_name, id, keys) => {
    loadKeys = async () => ({ keys })
    await open({ models: [model(id)] })
    pick(id)
    await question(id)
  })

  // Workflow steps, automations and Ditto Code.
  it("asks where only Ditto's key is used", async () => {
    loadKeys = async () => ({ keys: [key("openrouter")] })
    await open({ dittoKeyOnly: true })
    pick("vendor/a")
    await question("vendor/a")
  })

  it("asks when the keys couldn't be loaded again", async () => {
    client.setDefaultOptions({ queries: { retry: false } })
    loadKeys = async () => ({ keys: [key("openrouter")] })
    await open()
    loadKeys = () => Promise.reject(new DittoHTTPError(403, "no"))
    await client.refetchQueries({ queryKey: ["keyStorage"] })
    pick("vendor/a")
    await question("vendor/a")
  })

  it("follows a key that was just added", async () => {
    await open()
    let finish!: (value: { keys: object[] }) => void
    loadKeys = () => new Promise((resolve) => (finish = resolve))
    void client.invalidateQueries({ queryKey: ["keyStorage"] })
    await waitFor(() => expect(client.isFetching()).toBe(1))
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Cancel/))
    await closed()
    finish({ keys: [key("openrouter")] })
    await waitFor(() => expect(client.isFetching()).toBe(0))
    pick("vendor/a")
    expect(picked).toHaveBeenCalledOnce()
    await notAsked()
  })
})

describe("a waiting question", () => {
  it("doesn't open when the answer came while it waited", async () => {
    await open()
    // The closed dialog keeps its place for a moment, so the next one waits.
    pick("vendor/a")
    await question("vendor/a")
    fireEvent.click(button(/^Cancel/))
    await closed()
    pick("vendor/a")
    client.setQueryData(["userAcknowledgements", "u1"], {
      acknowledgements: [answer("vendor/a")],
    })
    await waitFor(() => expect(picked).toHaveBeenCalledOnce())
    await notAsked()
    expect(saves()).toEqual([])
  })
})
