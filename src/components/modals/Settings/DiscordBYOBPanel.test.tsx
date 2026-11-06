import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { JSX } from "@solidjs/web"
import { DiscordBYOBPanel } from "./DiscordBYOBPanel"

const state = vi.hoisted(() => ({
  user: () => ({ uid: "owner" }),
  secrets: [] as Array<{
    name: string
    scope: string
    provider: string
    providerAccount?: { label: string }
  }>,
  check: vi.fn(),
  bind: vi.fn(),
  invalidate: vi.fn(),
  notify: vi.fn(),
  success: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => state.user() }),
}))
vi.mock("@/hooks/useSecrets", () => ({
  useSecretsList: () => ({
    isSuccess: true,
    isRefetchError: false,
    isPending: false,
    isError: false,
    data: { secrets: state.secrets },
  }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: state.invalidate }),
}))
vi.mock("@/api/discord", () => ({
  getDiscordBYOBGuilds: (...args: unknown[]) => state.check(...args),
  connectDiscordBYOB: (...args: unknown[]) => state.bind(...args),
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => state.notify(...args),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: (...args: unknown[]) => state.success(...args) },
}))
vi.mock("@/i18n", () => ({
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  msg: (key: string) => key,
  useT: () => (key: string) => key,
}))

const bot = {
  name: "CUSTOMER_BOT",
  scope: "project-a",
  provider: "discord",
  providerAccount: { label: "Customer Bot" },
}
const guilds = {
  bot: "Customer Bot",
  inviteUrl:
    "https://discord.com/oauth2/authorize?client_id=123456789012345678",
  guilds: [{ id: "guild-1", name: "Customer Server" }],
}
async function checkBot() {
  fireEvent.change(screen.getByLabelText("Saved bot"), {
    target: { value: JSON.stringify([bot.scope, bot.name]) },
  })
  flush()
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Check bot and servers" })
    ).not.toBeDisabled()
  )
  fireEvent.click(screen.getByRole("button", { name: "Check bot and servers" }))
  await screen.findByLabelText("Server")
}
beforeEach(() => {
  vi.clearAllMocks()
  state.user = () => ({ uid: "owner" })
  state.secrets = [bot, { name: "OTHER_KEY", scope: "", provider: "other" }]
  state.check.mockResolvedValue({ ok: guilds })
  state.bind.mockResolvedValue({
    ok: {
      id: "install-1",
      provider: "discord",
      teamId: "guild-1",
      status: "active",
      botIdentity: "byob",
    },
  })
})
afterEach(cleanup)

describe("customer-owned Discord bot setup", () => {
  it("shows the installed application endpoint even when its invite URL is rejected", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    state.user = user
    state.check.mockResolvedValue({
      ok: {
        ...guilds,
        inviteUrl: "https://example.com/oauth2/authorize?client_id=123",
      },
    })
    state.bind.mockResolvedValue({
      ok: {
        id: "install-1",
        provider: "discord",
        teamId: "guild-1",
        status: "active",
        botIdentity: "byob",
        botApplicationId: "987654321098765432",
      },
    })
    render(() => <DiscordBYOBPanel />)
    await checkBot()
    fireEvent.change(screen.getByLabelText("Server"), {
      target: { value: "guild-1" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Connect this bot" }))
    await screen.findByRole("button", { name: "Server linked" })
    expect(screen.getByLabelText("Interactions Endpoint URL")).toHaveValue(
      "https://api.example.test/v1/discord/interactions/987654321098765432"
    )
    expect(
      screen.queryByRole("link", { name: "Invite this bot to a server" })
    ).toBeNull()
    setUser({ uid: "another-owner" })
    flush()
    await waitFor(() =>
      expect(screen.queryByLabelText("Interactions Endpoint URL")).toBeNull()
    )
  })

  it("does not report a prior account's connection after its refresh completes", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    state.user = user
    let finish!: () => void
    state.invalidate.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    render(() => <DiscordBYOBPanel />)
    await checkBot()
    fireEvent.change(screen.getByLabelText("Server"), {
      target: { value: "guild-1" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Connect this bot" }))
    await waitFor(() => expect(state.invalidate).toHaveBeenCalledOnce())
    setUser({ uid: "other-owner" })
    flush()
    finish()
    await Promise.resolve()
    flush()
    expect(state.success).not.toHaveBeenCalled()
  })
  it("explains a rejected invite URL without rendering an unsafe link", async () => {
    state.check.mockResolvedValue({
      ok: {
        ...guilds,
        inviteUrl: "https://example.com/oauth2/authorize?client_id=123",
        guilds: [],
      },
    })
    render(() => <DiscordBYOBPanel />)
    fireEvent.change(screen.getByLabelText("Saved bot"), {
      target: { value: JSON.stringify([bot.scope, bot.name]) },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Check bot and servers" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't build an invite link"
    )
    expect(
      screen.queryByRole("link", { name: "Invite this bot to a server" })
    ).toBeNull()
  })
  it("links only a checked server using the selected secret's exact scope and immutable owner", async () => {
    render(() => <DiscordBYOBPanel />)
    expect(screen.queryByText(/OTHER_KEY/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Connect this bot" })
    ).toBeNull()
    await checkBot()
    expect(state.check).toHaveBeenCalledWith(
      { uid: "owner" },
      "CUSTOMER_BOT",
      "project-a"
    )
    expect(screen.queryByLabelText("Interactions Endpoint URL")).toBeNull()
    fireEvent.change(screen.getByLabelText("Server"), {
      target: { value: "guild-1" },
    })
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Connect this bot" })
      ).not.toBeDisabled()
    )
    fireEvent.click(screen.getByRole("button", { name: "Connect this bot" }))
    await screen.findByRole("button", { name: "Server linked" })
    expect(state.bind).toHaveBeenCalledWith(
      { uid: "owner" },
      "CUSTOMER_BOT",
      "project-a",
      "guild-1"
    )
    expect(state.invalidate).toHaveBeenCalledWith({
      queryKey: ["discord-status", "owner"],
    })
    expect(screen.getByLabelText("Interactions Endpoint URL")).toHaveValue(
      "https://api.example.test/v1/discord/interactions/123456789012345678"
    )
  })

  it("does not project a prior account's delayed check into the new account", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    state.user = user
    let finish!: (result: unknown) => void
    state.check.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(() => <DiscordBYOBPanel />)
    fireEvent.change(screen.getByLabelText("Saved bot"), {
      target: { value: JSON.stringify([bot.scope, bot.name]) },
    })
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Check bot and servers" })
      ).not.toBeDisabled()
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Check bot and servers" })
    )
    await waitFor(() => expect(state.check).toHaveBeenCalledTimes(1))
    setUser({ uid: "other-owner" })
    finish({ ok: guilds })
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Check bot and servers" })
      ).not.toBeDisabled()
    )
    expect(screen.queryByLabelText("Server")).toBeNull()
    expect(state.bind).not.toHaveBeenCalled()
  })

  it("keeps a refused binding unlinked and delegates safe error presentation", async () => {
    const error = new Error("private provider diagnostic")
    state.bind.mockResolvedValue({ err: error })
    render(() => <DiscordBYOBPanel />)
    await checkBot()
    fireEvent.change(screen.getByLabelText("Server"), {
      target: { value: "guild-1" },
    })
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Connect this bot" })
      ).not.toBeDisabled()
    )
    fireEvent.click(screen.getByRole("button", { name: "Connect this bot" }))
    await waitFor(() => expect(state.notify).toHaveBeenCalled())
    expect(screen.queryByText("private provider diagnostic")).toBeNull()
    expect(screen.queryByRole("button", { name: "Server linked" })).toBeNull()
    expect(state.success).not.toHaveBeenCalled()
  })

  it("offers Secrets when there are no saved bots", () => {
    state.secrets = []
    render(() => <DiscordBYOBPanel />)
    expect(screen.getByRole("link", { name: "Open Secrets" })).toHaveAttribute(
      "href",
      "/settings/secrets"
    )
    expect(screen.getByText("No saved Discord bots yet.")).toBeInTheDocument()
    expect(state.check).not.toHaveBeenCalled()
  })
})
