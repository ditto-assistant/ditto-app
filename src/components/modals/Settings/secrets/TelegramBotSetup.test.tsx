import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import type { SecretMetadata } from "@/api/secrets"
import TelegramBotSetup from "./TelegramBotSetup"

const api = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: api }))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    data: {
      agents: [
        {
          id: "one",
          kind: "chat",
          name: "Guide",
          kgId: "space",
          mainThreadId: "thread",
          status: "active",
        },
        {
          id: "two",
          kind: "mcp",
          name: "External",
          kgId: "space",
          mainThreadId: "thread2",
          status: "active",
        },
      ],
    },
  }),
}))
afterEach(cleanup)
it("connects the selected agent, confirms a private code and tests only after pairing", async () => {
  const route = {
    agent: "one",
    kg: "space",
    name: "ExampleBot",
    groups: false,
    paired: false,
  }
  api
    .mockResolvedValueOnce({ ...route, state: "disconnected", name: "" })
    .mockResolvedValueOnce({ ...route, state: "waiting" })
    .mockResolvedValueOnce({ ...route, state: "ready", paired: true })
    .mockResolvedValueOnce({ ...route, state: "sent", paired: true })
  render(() => (
    <TelegramBotSetup
      secret={{ scope: "demo", name: "BOT_ONE" } as SecretMetadata}
    />
  ))
  flush()
  const click = async (name: string) => {
    await waitFor(() => {
      flush()
      expect(screen.getByRole("button", { name })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole("button", { name }))
    flush()
  }
  await click("Manage bot")
  await waitFor(() => {
    flush()
    expect(screen.getByText("Guide")).toBeInTheDocument()
  })
  expect(screen.queryByText("External")).toBeNull()
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "one" } })
  await click("Connect bot")
  expect(api.mock.calls[1]?.[2].body).toEqual({
    action: "connect",
    agent: "one",
    kg: "space",
    groups: false,
    secret: "BOT_ONE",
    scope: "demo",
  })
  await waitFor(() => {
    flush()
    expect(screen.getByLabelText("Private pairing code")).toBeInTheDocument()
  })
  expect(screen.queryByText("Send test")).toBeNull()
  fireEvent.input(screen.getByLabelText("Private pairing code"), {
    target: { value: "sample" },
  })
  await click("Confirm pairing")
  await click("Send test")
  expect(api.mock.calls[3]?.[2].body).toEqual({
    action: "test",
    secret: "BOT_ONE",
    scope: "demo",
  })
})

it.each([
  [402, "paid chat plan"],
  [503, "unavailable"],
] as const)(
  "explains HTTP %i without displaying server text",
  async (status, message) => {
    api.mockRejectedValueOnce(new Error("private input", { cause: { status } }))
    render(() => (
      <TelegramBotSetup
        secret={{ scope: "demo", name: "BOT_ONE" } as SecretMetadata}
      />
    ))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Manage bot" }))
    await waitFor(() => {
      flush()
      expect(screen.getByRole("status")).toHaveTextContent(message)
    })
    expect(screen.queryByText(/private input/)).toBeNull()
  }
)
