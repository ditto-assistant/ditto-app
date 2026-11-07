import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { DiscordOwnBotSetup } from "./DiscordOwnBotSetup"

const APP = "123456789012345678"
const INVITE = `https://discord.com/oauth2/authorize?client_id=${APP}&scope=bot+applications.commands`

const state = vi.hoisted(() => ({
  vault: true,
  bots: [] as unknown[],
  installs: [] as unknown[],
}))
const api = vi.hoisted(() => ({
  guilds: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
}))
const nav = vi.hoisted(() => ({ tab: vi.fn(), open: vi.fn() }))

const ok = <T,>(data: T) => ({
  data,
  isSuccess: true,
  isPending: false,
  isError: false,
  isRefetchError: false,
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: nav.open,
  setSettingsSurfaceTab: nav.tab,
}))
vi.mock("@/hooks/useSecrets", () => ({
  useSecretsKeyring: () =>
    ok({ configured: state.vault, unattendedAvailable: true }),
  useSecretsList: () => ok({ secrets: state.bots }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: (o: { onConfirm: () => void }) => o.onConfirm(),
  }),
}))
vi.mock("@/hooks/useDiscord", () => ({
  useDiscordOAuth: () => ({ disconnect: api.disconnect }),
  useDiscordStatus: () =>
    ok({ connected: state.installs.length > 0, installs: state.installs }),
}))
vi.mock("@/api/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/discord")>()),
  listDiscordBYOBGuilds: api.guilds,
  createDiscordBYOBInstall: api.connect,
}))
// The token is pasted into the real add-secret dialog; here it is enough to
// see that the setup opens it as a Discord bot token.
vi.mock("./secrets/SecretFormDialog", () => ({
  default: (props: { open: boolean; initialProvider?: string }) => (
    <Show when={props.open}>
      <div data-testid="paste-dialog">{props.initialProvider}</div>
    </Show>
  ),
}))

const bot = {
  scope: "",
  name: "MY_BOT",
  tier: "standard",
  kind: "api_key",
  accessMode: "always",
  allowedHosts: ["discord.com"],
  allowedSurfaces: ["chat_platform"],
  createdAt: "2026-11-05T00:00:00Z",
  updatedAt: "2026-11-05T00:00:00Z",
  provider: "discord",
  providerAccount: { id: APP, label: "Northstar Bot" },
}
const guild = { id: "999999999999999999", name: "Northstar Builders" }

const mount = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <DiscordOwnBotSetup />
    </QueryClientProvider>
  ))
  flush()
}

const stateOf = (n: number) =>
  screen
    .getAllByRole("listitem")
    .filter((li) => li.hasAttribute("data-step-state"))[n - 1].dataset.stepState

beforeEach(() => {
  vi.clearAllMocks()
  state.vault = true
  state.bots = []
  state.installs = []
  localStorage.clear()
  api.guilds.mockResolvedValue({
    ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [] },
  })
})
afterEach(cleanup)

describe("Discord own-bot setup", () => {
  it("starts at the token step and opens the existing paste dialog as a Discord token", () => {
    mount()
    expect(screen.getByTestId("discord-own-bot-progress")).toHaveTextContent(
      "Step 1 of 4"
    )
    expect(stateOf(1)).toBe("current")
    expect(stateOf(2)).toBe("upcoming")
    expect(
      screen.getByRole("link", { name: /Open Developer Portal/ })
    ).toHaveAttribute("href", "https://discord.com/developers/applications")
    fireEvent.click(screen.getByRole("button", { name: /Paste bot token/ }))
    flush()
    expect(screen.getByTestId("paste-dialog")).toHaveTextContent("discord")
    expect(api.guilds).not.toHaveBeenCalled()
  })

  it("sends a person without Secrets to set it up before pasting", () => {
    state.vault = false
    mount()
    expect(screen.queryByRole("button", { name: /Paste bot token/ })).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: /Set up Secrets first/ })
    )
    expect(nav.tab).toHaveBeenCalledWith("secrets")
  })

  it("invites the saved bot with its own invite link, then finds the server", async () => {
    state.bots = [bot]
    mount()
    const invite = await screen.findByRole("link", {
      name: /Invite to a server/,
    })
    expect(invite).toHaveAttribute("href", INVITE)
    expect(stateOf(1)).toBe("done")
    expect(
      screen.getByText("Saved Northstar Bot in Secrets")
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Open Bot page/ })).toHaveAttribute(
      "href",
      `https://discord.com/developers/applications/${APP}/bot`
    )

    api.guilds.mockResolvedValue({
      ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
    })
    fireEvent.click(screen.getByRole("button", { name: /Check again/ }))
    const connect = await screen.findByRole("button", {
      name: "Connect Northstar Builders",
    })
    api.connect.mockResolvedValue({
      ok: {
        id: "i1",
        provider: "discord",
        teamId: guild.id,
        teamName: guild.name,
        status: "active",
        createdAt: "",
        botIdentity: "byob",
        botApplicationId: APP,
      },
    })
    fireEvent.click(connect)
    await vi.waitFor(() =>
      expect(api.connect).toHaveBeenCalledWith("u1", {
        secret: "MY_BOT",
        scope: undefined,
        guildId: guild.id,
      })
    )
  })

  it("ends with the exact interactions URL, then a ready state", async () => {
    state.bots = [bot]
    state.installs = [
      {
        id: "i1",
        provider: "discord",
        teamId: guild.id,
        teamName: guild.name,
        status: "active",
        createdAt: "",
        botIdentity: "byob",
        botApplicationId: APP,
      },
    ]
    api.guilds.mockResolvedValue({
      ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
    })
    mount()
    const endpoint = await screen.findByTestId("discord-own-bot-endpoint")
    expect(endpoint).toHaveValue(
      `https://api.example.test/v1/discord/interactions/${APP}`
    )
    expect(
      screen.getByRole("link", { name: /Open General Information/ })
    ).toHaveAttribute(
      "href",
      `https://discord.com/developers/applications/${APP}/information`
    )
    expect(screen.getByTestId("discord-own-bot-progress")).toHaveTextContent(
      "Step 4 of 4"
    )
    fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
    flush()
    expect(screen.getByTestId("discord-own-bot-ready")).toHaveTextContent(
      "Northstar Bot is ready"
    )
    expect(screen.getByTestId("discord-own-bot-progress")).toHaveTextContent(
      "Ready"
    )
    // The button that finished the step is gone; focus goes to the ready card,
    // not <body>, where the dialog's focus trap would jump to the top.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByTestId("discord-own-bot-ready")
      )
    )
    // Self-attested, so it can be taken back.
    fireEvent.click(screen.getByRole("button", { name: /Show step 4 again/ }))
    flush()
    expect(screen.getByTestId("discord-own-bot-endpoint")).toBeInTheDocument()
  })

  it("does not count a server connected through the Ditto bot", async () => {
    state.bots = [bot]
    state.installs = [
      {
        id: "i0",
        provider: "discord",
        teamId: guild.id,
        teamName: guild.name,
        status: "active",
        createdAt: "",
      },
    ]
    api.guilds.mockResolvedValue({
      ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
    })
    mount()
    expect(
      await screen.findByRole("button", { name: "Connect Northstar Builders" })
    ).toBeInTheDocument()
  })

  it("explains a token Discord stopped accepting, with the fix and no token", async () => {
    state.bots = [bot]
    api.guilds.mockResolvedValue({
      err: (() => {
        const body = JSON.stringify({
          message:
            "Discord no longer accepts the saved bot token. Rotate it in Settings → Secrets, then try again.",
          code: "discord_token_rejected",
          action: "update_settings",
          ref: "req-123",
        })
        return parseDittoErrorResponse(
          new Response(body, {
            status: 422,
            headers: {
              "content-type": "application/json",
              "request-id": "req-123",
            },
          }),
          body
        )
      })(),
    })
    mount()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/Reference: req-123/)
    expect(
      screen.getAllByRole("button", { name: /Paste a new token/ }).length
    ).toBeGreaterThan(0)
  })
  it("lists servers using the bot and removes one by its install id", async () => {
    state.bots = [bot]
    state.installs = [
      {
        id: "i1",
        provider: "discord",
        teamId: guild.id,
        teamName: guild.name,
        status: "active",
        createdAt: "",
        botIdentity: "byob",
        botApplicationId: APP,
      },
    ]
    api.guilds.mockResolvedValue({
      ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
    })
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Northstar Builders" })
    )
    expect(api.disconnect).toHaveBeenCalledWith("i1")
  })
  it("keeps connecting servers after the first one", async () => {
    const second = { id: "888888888888888888", name: "Second Server" }
    state.bots = [bot]
    state.installs = [
      {
        id: "i1",
        provider: "discord",
        teamId: guild.id,
        teamName: guild.name,
        status: "active",
        createdAt: "",
        botIdentity: "byob",
        botApplicationId: APP,
      },
    ]
    api.guilds.mockResolvedValue({
      ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild, second] },
    })
    mount()
    const servers = await screen.findByTestId("discord-own-bot-servers")
    expect(servers).toHaveTextContent("Northstar Builders")
    expect(
      screen.getByRole("link", { name: /Invite to another server/ })
    ).toHaveAttribute("href", INVITE)
    api.connect.mockResolvedValue({ ok: {} })
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Second Server" })
    )
    await vi.waitFor(() =>
      expect(api.connect).toHaveBeenCalledWith("u1", {
        secret: "MY_BOT",
        scope: undefined,
        guildId: second.id,
      })
    )
  })
  it("does not count another bot's servers as this bot's", async () => {
    state.bots = [bot]
    state.installs = [
      {
        id: "i9",
        provider: "discord",
        teamId: guild.id,
        teamName: guild.name,
        status: "active",
        createdAt: "",
        botIdentity: "byob",
        botApplicationId: "222222222222222222",
      },
    ]
    api.guilds.mockResolvedValue({
      ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
    })
    mount()
    expect(
      await screen.findByRole("button", { name: "Connect Northstar Builders" })
    ).toBeInTheDocument()
    expect(screen.getByTestId("discord-own-bot-progress")).toHaveTextContent(
      "Step 3 of 4"
    )
  })
  it("offers a retry, not a new token, when Discord is unreachable", async () => {
    state.bots = [bot]
    const body = JSON.stringify({
      message:
        "Couldn't reach Discord to check your bot. Nothing changed; try again shortly.",
      code: "discord_unavailable",
      action: "retry",
    })
    api.guilds.mockResolvedValue({
      err: parseDittoErrorResponse(
        new Response(body, {
          status: 502,
          headers: { "content-type": "application/json" },
        }),
        body
      ),
    })
    mount()
    await screen.findByRole("alert")
    expect(
      screen.getByRole("button", { name: /Check again/ })
    ).toBeInTheDocument()
    expect(
      screen
        .queryAllByRole("button", { name: /Paste a new token/ })
        .filter((b) => b.closest('[role="alert"]'))
    ).toHaveLength(0)
  })
  it("keeps focus on Connect while the request is pending", async () => {
    state.bots = [bot]
    api.guilds.mockResolvedValue({
      ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
    })
    let finish: (v: unknown) => void = () => {}
    api.connect.mockReturnValue(new Promise((r) => (finish = r)))
    mount()
    const connect = await screen.findByRole("button", {
      name: "Connect Northstar Builders",
    })
    connect.focus()
    fireEvent.click(connect)
    await vi.waitFor(() =>
      expect(connect).toHaveAttribute("aria-disabled", "true")
    )
    // A disabled button would have dropped focus to <body>.
    expect(connect).not.toBeDisabled()
    expect(document.activeElement).toBe(connect)
    // A second click while pending does not send a second request.
    fireEvent.click(connect)
    expect(api.connect).toHaveBeenCalledTimes(1)
    finish({ ok: {} })
  })
})
