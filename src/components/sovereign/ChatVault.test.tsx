import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import ChatVault from "./ChatVault"
const mocks = vi.hoisted(() => ({ open: vi.fn(), request: vi.fn() }))
vi.mock("@/lib/sovereign/secrets", () => ({ openSecretSession: mocks.open }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.request }))
vi.mock("@heyditto/sovereign-memory/opfsStore", () => ({
  createBrowserDeviceStore: () => ({}),
}))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
const key = JSON.stringify(["a", "thread"])
async function mount(
  allowed = true,
  interrupted = false,
  delay = false,
  changed = false
) {
  let lastID = ""
  let first = true
  let raw = JSON.stringify({
    fields: [
      { label: "City", value: "Portland" },
      { label: "ZIP", value: "01000" },
    ],
    agents: allowed ? [key] : [],
  })
  const save = vi.fn(async (_name: string, value: string) => {
    raw = value
    return "item"
  })
  const close = vi.fn()
  const posted: string[] = []
  mocks.open.mockResolvedValue({
    save,
    close,
    list: async () => [
      { id: "item", name: "Home", source: "profile:v1:Address:test" },
    ],
    reveal: async () => raw,
  })
  mocks.request.mockImplementation(async (url, _schema, opts) => {
    if (url.includes("/chat-agents?"))
      return {
        agents: [
          {
            id: "a",
            mainThreadId: "thread",
            name: "Helper",
            kind: "chat",
            status: "active",
            kgId: "",
          },
        ],
      }
    if (url.endsWith("/shares"))
      return { shares: changed && posted.length ? [{}] : [], invites: [] }
    if (opts.method === "POST") {
      lastID = opts.body.clientMessageID
      posted.push(opts.body.content)
      return { messageID: "m" }
    }
    if (url.includes("/chat/messages?"))
      return { items: [{ clientMessageID: lastID, status: "completed" }] }
    if (url.includes("/conversations?") && delay && first) {
      first = false
      throw Error("offline")
    }
    if (url.includes("/conversations?"))
      return {
        items: [
          {
            agentSaved: false,
            authorUID: "u",
            sessionID: "thread",
            input: [{ type: "text", content: posted[0] }],
            output: [
              {
                type: "text",
                content: JSON.stringify([{ label: "City", value: "Paris" }]),
              },
            ],
          },
        ],
      }
    throw Error("unexpected request")
  })
  render(() => (
    <ChatVault uid="u" current={() => true} thread="thread" close={() => {}} />
  ))
  const input = await screen.findByLabelText(
    /Vault passphrase or recovery code/
  )
  fireEvent.input(input, { target: { value: "synthetic password" } })
  flush()
  fireEvent.submit(input.closest("form")!)
  if (!interrupted) await screen.findByText("Update")
  return { posted, save, close }
}
async function choose(mode: string) {
  fireEvent.click(screen.getByText(mode))
  flush()
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "item" } })
}
function message() {
  fireEvent.input(screen.getByLabelText("Message to agent"), {
    target: { value: "Do this task" },
  })
  flush()
}
it("uses a selected value in the task and locks after delivery", async () => {
  const { posted, close } = await mount()
  await choose("Use")
  fireEvent.click(await screen.findByRole("checkbox", { name: /Portland/ }))
  message()
  fireEvent.click(screen.getByText("Send selected fields"))
  await screen.findByText("Sent the selected fields to this chat.")
  expect(posted[0]).toContain("Do this task")
  expect(posted[0]).toContain("Portland")
  expect(posted[0]).not.toContain("01000")
  expect(close).toHaveBeenCalledOnce()
})
it("applies an update from the matching turn without sending old values", async () => {
  const { posted, save } = await mount()
  await choose("Update")
  fireEvent.click(await screen.findByRole("checkbox", { name: "City" }))
  message()
  fireEvent.click(screen.getByText("Allow update"))
  await waitFor(() => expect(save).toHaveBeenCalledOnce(), { timeout: 4000 })
  expect(posted[0]).not.toContain("Portland")
  expect(posted[0]).not.toContain("01000")
  expect(
    JSON.parse(save.mock.calls[0][1]).fields.map(
      (f: { value: string }) => f.value
    )
  ).toEqual(["Paris", "01000"])
})
it("does not allow a previously revoked agent to use or change an item", async () => {
  const { posted, save } = await mount(false)
  await choose("Update")
  await screen.findByText(/This item is private/)
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(posted).toHaveLength(0)
  expect(save).not.toHaveBeenCalled()
})
it("cancels an outstanding write when leaving the chat", async () => {
  const { posted, save, close } = await mount()
  fireEvent.input(screen.getByLabelText("Item name"), {
    target: { value: "Home" },
  })
  message()
  fireEvent.click(screen.getByText("Allow save"))
  await waitFor(() => expect(posted).toHaveLength(1))
  cleanup()
  expect(close).toHaveBeenCalledOnce()
  expect(save).not.toHaveBeenCalled()
  const reopened = await mount(true, true)
  await screen.findByText(/Delivery is unconfirmed/)
  expect(screen.queryByText("Allow save")).toBeNull()
  fireEvent.click(screen.getByText("Dismiss and start a new task"))
  await screen.findByText("Update")
  expect(reopened.posted).toHaveLength(0)
})
it("blocks duplicate labels before sending custom fields", async () => {
  const { posted } = await mount()
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "Custom fields" },
  })
  flush()
  fireEvent.input(screen.getByLabelText("Item name"), {
    target: { value: "Details" },
  })
  fireEvent.input(screen.getByLabelText(/Field names separated/), {
    target: { value: "City, CITY" },
  })
  message()
  expect(
    (screen.getByText("Allow save").closest("button") as HTMLButtonElement)
      .disabled
  ).toBe(true)
  expect(posted).toHaveLength(0)
})

it("checks the original reply after a network interruption without posting twice", async () => {
  const { posted, save } = await mount(true, false, true)
  await choose("Update")
  fireEvent.click(await screen.findByRole("checkbox", { name: "City" }))
  message()
  fireEvent.click(screen.getByText("Allow update"))
  fireEvent.click(
    await screen.findByText("Check for reply", {}, { timeout: 4500 })
  )
  await waitFor(() => expect(save).toHaveBeenCalledOnce(), { timeout: 4500 })
  expect(posted).toHaveLength(1)
})

it("shows the save failure separately when delivery completed but sharing changed", async () => {
  const { save } = await mount(true, false, false, true)
  await choose("Update")
  fireEvent.click(await screen.findByRole("checkbox", { name: "City" }))
  message()
  fireEvent.click(screen.getByText("Allow update"))
  await screen.findByText(/Agent access changed/, {}, { timeout: 4000 })
  expect(screen.getByText(/agent completed the previous message/)).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("Dismiss and start a new task"))
  flush()
})
