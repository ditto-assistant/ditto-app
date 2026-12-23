import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { DiscordBYOBPanel } from "./DiscordBYOBPanel"

// Shape of a bot token, not a real one.
const TOKEN =
  "MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.abcdefghijklmnopqrstuvwxyz0123456789AB"

const APP = "123456789012345678"
const INVITE = `https://discord.com/oauth2/authorize?client_id=${APP}&scope=bot+applications.commands`

const state = vi.hoisted(() => ({
  vault: true,
  /** When set, the keyring answer follows this signal, like a refetch. */
  vaultLive: undefined as undefined | (() => boolean),
  bots: [] as unknown[],
  installs: [] as unknown[],
}))
const api = vi.hoisted(() => ({
  guilds: vi.fn(),
  connect: vi.fn(),
  rename: vi.fn(),
}))
const put = vi.hoisted(() => vi.fn())

const ok = <T,>(data: T) => ({
  data,
  isSuccess: true,
  isPending: false,
  isError: false,
  isRefetchError: false,
})

const owner = vi.hoisted(() => ({ uid: "u1" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => owner }),
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))
vi.mock("@/hooks/useSecrets", () => ({
  useSecretsKeyring: () => ({
    ...ok(null),
    refetch: () => Promise.resolve(),
    get data() {
      const configured = state.vaultLive ? state.vaultLive() : state.vault
      return { configured, unattendedAvailable: true }
    },
  }),
  useSecretsList: () => ok({ secrets: state.bots }),
  usePutSecret: () => ({ mutate: put, isPending: false }),
}))
vi.mock("@/hooks/useDiscord", () => ({
  useDiscordStatus: () =>
    ok({ connected: state.installs.length > 0, installs: state.installs }),
}))
vi.mock("@/api/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/discord")>()),
  getDiscordBYOBGuilds: api.guilds,
  connectDiscordBYOB: api.connect,
  updateDiscordBYOBCommand: api.rename,
}))
// Secrets setup is its own tested component; here it is enough to see it is
// drawn in place instead of sending the person to another page.
vi.mock("./secrets/VaultSetupCard", () => ({
  default: (p: {
    onSetupStarted?: () => void
    onCreatedWithPassphrase?: (pass: string) => void
    onCreated: () => void
  }) => (
    <div data-testid="vault-setup">
      <button type="button" onClick={() => p.onSetupStarted?.()}>
        mock start setup
      </button>
      <button
        type="button"
        onClick={() => {
          p.onCreatedWithPassphrase?.("vault-pass")
          p.onCreated()
        }}
      >
        mock continue
      </button>
    </div>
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

const mount = (
  disabled = false,
  author?: { agentId: string; agentUserId: string; name: string }
) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <DiscordBYOBPanel disabled={disabled} author={author} />
    </QueryClientProvider>
  ))
  flush()
  return client
}

const stateOf = (n: number) =>
  screen
    .getAllByRole("listitem")
    .filter((li) => li.hasAttribute("data-step-state"))[n - 1].dataset.stepState

beforeEach(() => {
  vi.clearAllMocks()
  state.vault = true
  state.vaultLive = undefined
  state.bots = []
  state.installs = []
  localStorage.clear()
  api.guilds.mockResolvedValue({
    ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [] },
  })
})
afterEach(cleanup)

describe("Discord own-bot setup", () => {
  it("starts at the token step with the token field in place, not a dialog", () => {
    mount()
    expect(screen.getByTestId("discord-own-bot-progress")).toHaveTextContent(
      "Step 1 of 4"
    )
    expect(stateOf(1)).toBe("current")
    expect(stateOf(2)).toBe("upcoming")
    expect(
      screen.getByRole("link", { name: /Open Developer Portal/ })
    ).toHaveAttribute("href", "https://discord.com/developers/applications")
    expect(screen.getByTestId("discord-token-field")).toBeInTheDocument()
    expect(screen.getByLabelText("Bot token")).toHaveAttribute(
      "type",
      "password"
    )
    expect(api.guilds).not.toHaveBeenCalled()
  })

  it("saves the token straight to Secrets as a Discord bot, never anywhere else", async () => {
    put.mockResolvedValue({})
    mount()
    const token = TOKEN
    fireEvent.input(screen.getByLabelText("Bot token"), {
      target: { value: token },
    })
    fireEvent.input(screen.getByLabelText("Secrets passphrase"), {
      target: { value: "pass" },
    })
    flush()
    fireEvent.submit(screen.getByTestId("discord-token-field"))
    flush()
    await vi.waitFor(() =>
      expect(put).toHaveBeenCalledWith({
        name: "DISCORD_BOT",
        value: token,
        passphrase: "pass",
        provider: "discord",
      })
    )
    await vi.waitFor(() =>
      expect(screen.getByLabelText("Bot token")).toHaveValue("")
    )
  })

  it("opens the Bot page directly once the Application ID is pasted", () => {
    mount()
    fireEvent.input(
      screen.getByLabelText(/Paste your Discord Application ID/),
      {
        target: { value: APP },
      }
    )
    flush()
    expect(
      screen.getByRole("link", { name: /Open your Bot page/ })
    ).toHaveAttribute(
      "href",
      `https://discord.com/developers/applications/${APP}/bot`
    )
  })

  it("sets up Secrets in place when it has no passphrase yet", async () => {
    state.vault = false
    mount()
    expect(await screen.findByTestId("vault-setup")).toBeInTheDocument()
    expect(screen.queryByTestId("discord-token-field")).toBeNull()
  })

  // The server reports the vault configured as soon as setup is submitted,
  // before the person has saved the recovery code; swapping the setup card
  // for the token field then would throw away the only copy of that code.
  it("keeps vault setup on screen until Continue, then uses its passphrase once", async () => {
    const [configured, setConfigured] = createSignal(false)
    state.vault = false
    state.vaultLive = configured
    mount()
    fireEvent.click(await screen.findByText("mock start setup"))
    setConfigured(true)
    flush()
    expect(screen.getByTestId("vault-setup")).toBeInTheDocument()
    expect(screen.queryByTestId("discord-token-field")).toBeNull()

    fireEvent.click(screen.getByText("mock continue"))
    flush()
    expect(await screen.findByTestId("discord-token-field")).toBeInTheDocument()
    // The passphrase from setup is reused, so it is not asked again...
    expect(screen.queryByLabelText("Secrets passphrase")).toBeNull()
    put.mockResolvedValue(undefined)
    fireEvent.input(screen.getByLabelText(/Bot token/), {
      target: { value: TOKEN },
    })
    flush()
    fireEvent.submit(screen.getByTestId("discord-token-field"))
    flush()
    await vi.waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        expect.objectContaining({ passphrase: "vault-pass" })
      )
    )
    // ...but only for that save: afterwards it is gone from the panel.
    await vi.waitFor(() =>
      expect(screen.getByLabelText("Secrets passphrase")).toBeInTheDocument()
    )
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
      expect(api.connect).toHaveBeenCalledWith(owner, "MY_BOT", "", guild.id)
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
    expect(endpoint).toHaveTextContent(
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

  describe("when the backend reports Discord's saved endpoint", () => {
    const install = {
      id: "i1",
      provider: "discord",
      teamId: guild.id,
      teamName: guild.name,
      status: "active",
      createdAt: "",
      botIdentity: "byob",
      botApplicationId: APP,
    }
    const guildsWith = (interactionsEndpoint: string) => ({
      ok: {
        bot: "Northstar Bot",
        inviteUrl: INVITE,
        guilds: [guild],
        interactionsEndpoint,
      },
    })

    // The regression: a URL saved in Discord long ago, opened on a device
    // that never pressed "I saved it", showed step 4 again.
    it("is ready on a device that never confirmed it, without asking", async () => {
      state.bots = [bot]
      state.installs = [install]
      api.guilds.mockResolvedValue(guildsWith("ok"))
      mount()
      expect(
        await screen.findByTestId("discord-own-bot-ready")
      ).toHaveTextContent("Northstar Bot is ready")
      expect(screen.queryByTestId("discord-own-bot-endpoint")).toBeNull()
      expect(
        screen.queryByRole("button", { name: /Show step 4 again/ })
      ).toBeNull()
    })

    it("treats a state it does not know like an older backend", async () => {
      state.bots = [bot]
      state.installs = [install]
      api.guilds.mockResolvedValue(guildsWith("pending_review"))
      mount()
      await screen.findByTestId("discord-own-bot-endpoint")
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      expect(
        await screen.findByTestId("discord-own-bot-ready")
      ).toBeInTheDocument()
    })

    it("keeps a check's answer to the bot it was asked about", async () => {
      const OTHER = "333333333333333333"
      const other = {
        ...bot,
        scope: "team",
        name: "TEAM_BOT",
        updatedAt: "2026-11-01T00:00:00Z",
        providerAccount: { id: OTHER, label: "Team Bot" },
      }
      state.bots = [bot, other]
      state.installs = [
        install,
        { ...install, id: "i2", botApplicationId: OTHER },
      ]
      api.guilds.mockImplementation(async (_u: unknown, name: string) =>
        name === "TEAM_BOT"
          ? {
              ok: {
                ...guildsWith("unset").ok,
                bot: "Team Bot",
                inviteUrl: INVITE.replace(APP, OTHER),
              },
            }
          : guildsWith("unset")
      )
      mount()
      await screen.findByTestId("discord-own-bot-endpoint")
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      await screen.findByTestId("discord-own-bot-endpoint-not-saved")

      fireEvent.change(screen.getByLabelText("Bot"), {
        target: { value: JSON.stringify(["team", "TEAM_BOT"]) },
      })
      flush()
      await vi.waitFor(() =>
        expect(
          screen.getByTestId("discord-own-bot-endpoint")
        ).toHaveTextContent(OTHER)
      )
      expect(
        screen.queryByTestId("discord-own-bot-endpoint-not-saved")
      ).toBeNull()
    })

    it("does not let a late check for one bot hide another bot's answer", async () => {
      const OTHER = "333333333333333333"
      const other = {
        ...bot,
        scope: "team",
        name: "TEAM_BOT",
        updatedAt: "2026-11-01T00:00:00Z",
        providerAccount: { id: OTHER, label: "Team Bot" },
      }
      state.bots = [bot, other]
      state.installs = [
        install,
        { ...install, id: "i2", botApplicationId: OTHER },
      ]
      const team = {
        ok: {
          ...guildsWith("unset").ok,
          bot: "Team Bot",
          inviteUrl: INVITE.replace(APP, OTHER),
        },
      }
      let holdFirst = false
      let releaseFirst: (v: unknown) => void = () => {}
      api.guilds.mockImplementation((_u: unknown, name: string) => {
        if (name === "TEAM_BOT") return Promise.resolve(team)
        if (!holdFirst) return Promise.resolve(guildsWith("unset"))
        return new Promise((r) => (releaseFirst = r))
      })
      const client = mount()
      await screen.findByTestId("discord-own-bot-endpoint")
      // Bot A's check stays in flight while the person moves to bot B.
      holdFirst = true
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      fireEvent.change(screen.getByLabelText("Bot"), {
        target: { value: JSON.stringify(["team", "TEAM_BOT"]) },
      })
      flush()
      await vi.waitFor(() =>
        expect(
          screen.getByTestId("discord-own-bot-endpoint")
        ).toHaveTextContent(OTHER)
      )
      await vi.waitFor(() =>
        expect(
          screen.getByRole("button", { name: /I saved it/ })
        ).toHaveAttribute("aria-disabled", "false")
      )
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      await screen.findByTestId("discord-own-bot-endpoint-not-saved")
      // A's check ends last; B's answer stays.
      releaseFirst(guildsWith("unset"))
      const first = ["discord-byob-guilds", owner.uid, "", "MY_BOT"]
      await vi.waitFor(() =>
        expect(client.getQueryState(first)?.fetchStatus).toBe("idle")
      )
      // Let the settled refetch's own continuation run.
      for (let i = 0; i < 5; i++) await Promise.resolve()
      flush()
      expect(
        screen.getByTestId("discord-own-bot-endpoint-not-saved")
      ).toBeInTheDocument()
    })

    it("asks Discord again on I saved it, and says why when it is not saved", async () => {
      state.bots = [bot]
      state.installs = [install]
      // A stale self-attestation does not outrank Discord's answer.
      localStorage.setItem(`ditto.discordOwnBot.endpointSaved.${APP}`, "1")
      api.guilds.mockResolvedValue(guildsWith("unset"))
      mount()
      await screen.findByTestId("discord-own-bot-endpoint")
      expect(screen.getByTestId("discord-own-bot-progress")).toHaveTextContent(
        "Step 4 of 4"
      )
      const calls = api.guilds.mock.calls.length
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      await vi.waitFor(() =>
        expect(api.guilds.mock.calls.length).toBe(calls + 1)
      )
      expect(
        await screen.findByTestId("discord-own-bot-endpoint-not-saved")
      ).toHaveTextContent("doesn't have this URL saved yet")

      api.guilds.mockResolvedValue(guildsWith("other"))
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      await vi.waitFor(() =>
        expect(
          screen.getByTestId("discord-own-bot-endpoint-not-saved")
        ).toHaveTextContent("different Interactions Endpoint URL")
      )

      // A failed check says so; it does not repeat the last answer.
      api.guilds.mockResolvedValue({
        err: parseDittoErrorResponse(
          new Response(null, { status: 502 }),
          JSON.stringify({ code: "discord_byob_failed", ref: "r1" })
        ),
      })
      const checks = api.guilds.mock.calls.length
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      await vi.waitFor(() => {
        expect(api.guilds.mock.calls.length).toBe(checks + 1)
        expect(
          screen.getByRole("button", { name: /I saved it/ })
        ).toHaveAttribute("aria-disabled", "false")
      })
      expect(
        screen.queryByTestId("discord-own-bot-endpoint-not-saved")
      ).toBeNull()

      api.guilds.mockResolvedValue(guildsWith("ok"))
      fireEvent.click(screen.getByRole("button", { name: /I saved it/ }))
      flush()
      expect(
        await screen.findByTestId("discord-own-bot-ready")
      ).toHaveTextContent("Northstar Bot is ready")
    })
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
  it("renders no invite link for an invite URL that is not Discord's", async () => {
    state.bots = [bot]
    api.guilds.mockResolvedValue({
      ok: {
        bot: "Northstar Bot",
        inviteUrl: "https://evil.example/oauth2/authorize?client_id=" + APP,
        guilds: [],
      },
    })
    mount()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/Couldn't build an invite link/)
    expect(
      screen.queryByRole("link", { name: /Invite to a server/ })
    ).toBeNull()
  })
  it("binds with the chosen bot's exact scope when there are several", async () => {
    const other = {
      ...bot,
      scope: "team",
      name: "TEAM_BOT",
      updatedAt: "2026-11-01T00:00:00Z",
      providerAccount: { id: "333333333333333333", label: "Team Bot" },
    }
    state.bots = [bot, other]
    api.guilds.mockResolvedValue({
      ok: { bot: "Team Bot", inviteUrl: INVITE, guilds: [guild] },
    })
    mount()
    const select = await screen.findByLabelText("Bot")
    fireEvent.change(select, {
      target: { value: JSON.stringify(["team", "TEAM_BOT"]) },
    })
    await vi.waitFor(() =>
      expect(api.guilds).toHaveBeenLastCalledWith(owner, "TEAM_BOT", "team")
    )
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
    const servers = await screen.findByTestId("discord-own-bot-more-servers")
    expect(servers).toHaveTextContent("Second Server")
    expect(
      screen.getByRole("link", { name: /Invite to another server/ })
    ).toHaveAttribute("href", INVITE)
    api.connect.mockResolvedValue({ ok: {} })
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Second Server" })
    )
    await vi.waitFor(() =>
      expect(api.connect).toHaveBeenCalledWith(owner, "MY_BOT", "", second.id)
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
  it("adds a different bot as a new secret, not a rotation of the saved one", async () => {
    state.bots = [bot]
    const body = JSON.stringify({
      message:
        "The saved token now belongs to a different bot than the one stored.",
      code: "discord_bot_mismatch",
      action: "update_settings",
    })
    api.guilds.mockResolvedValue({
      err: parseDittoErrorResponse(
        new Response(body, {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
        body
      ),
    })
    mount()
    const alert = await screen.findByRole("alert")
    const button = Array.from(alert.querySelectorAll("button")).find((b) =>
      /Paste a new token/.test(b.textContent ?? "")
    )
    if (!button) throw new Error("no recovery button in the alert")
    fireEvent.click(button)
    flush()
    // A new secret under a free name, not a rotation of MY_BOT.
    expect(screen.getByLabelText("Bot token")).toBeInTheDocument()
    expect(screen.queryByLabelText("New bot token")).toBeNull()
  })
  describe("slash command (DITTO-3532)", () => {
    const ownInstall = (commandName?: string) => ({
      id: "i1",
      provider: "discord",
      teamId: guild.id,
      teamName: guild.name,
      status: "active",
      createdAt: "",
      botIdentity: "byob",
      botApplicationId: APP,
      ...(commandName ? { commandName } : {}),
    })
    // A backend with DITTO-3532 always reports the bot's command.
    const current = {
      bot: "Northstar Bot",
      inviteUrl: INVITE,
      commandName: "ditto",
    }
    const apiError = (status: number, code: string, action: string) => {
      const body = JSON.stringify({ message: "x", code, action })
      return parseDittoErrorResponse(
        new Response(body, {
          status,
          headers: { "content-type": "application/json" },
        }),
        body
      )
    }

    it("keeps /ditto unless chosen, offering the bot's name as a suggestion", async () => {
      state.bots = [bot]
      api.guilds.mockResolvedValue({
        ok: {
          bot: "Northstar Bot",
          inviteUrl: INVITE,
          guilds: [guild],
          commandName: "ditto",
          suggestedCommandName: "northstar-bot",
        },
      })
      api.connect.mockResolvedValue({ ok: ownInstall() })
      mount()
      const field = await screen.findByLabelText("Slash command")
      expect(field).toHaveValue("ditto")
      expect(
        screen.getByRole("button", { name: "Use /northstar-bot" })
      ).toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Northstar Builders" })
      )
      // Untouched: no name is sent, so the backend keeps the default.
      await vi.waitFor(() =>
        expect(api.connect).toHaveBeenCalledWith(owner, "MY_BOT", "", guild.id)
      )
    })

    it("sends the chosen name, normalized, when connecting", async () => {
      state.bots = [bot]
      api.guilds.mockResolvedValue({
        ok: { ...current, guilds: [guild] },
      })
      api.connect.mockResolvedValue({ ok: ownInstall("northstar-bot") })
      mount()
      // No suggestion from the server; one is derived locally.
      fireEvent.click(
        await screen.findByRole("button", { name: "Use /northstar-bot" })
      )
      flush()
      expect(screen.getByLabelText("Slash command")).toHaveValue(
        "northstar-bot"
      )
      fireEvent.input(screen.getByLabelText("Slash command"), {
        target: { value: " Ask-Northstar " },
      })
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Northstar Builders" })
      )
      await vi.waitFor(() =>
        expect(api.connect).toHaveBeenCalledWith(
          owner,
          "MY_BOT",
          "",
          guild.id,
          "ask-northstar"
        )
      )
    })

    it("explains an invalid name and does not connect", async () => {
      state.bots = [bot]
      api.guilds.mockResolvedValue({
        ok: { ...current, guilds: [guild] },
      })
      mount()
      const field = await screen.findByLabelText("Slash command")
      fireEvent.input(field, { target: { value: "ask ditto" } })
      flush()
      expect(field).toHaveAttribute("aria-invalid", "true")
      expect(
        screen.getByText(/Command names can't contain spaces/)
      ).toBeInTheDocument()
      const connect = screen.getByRole("button", {
        name: "Connect Northstar Builders",
      })
      expect(connect).toHaveAttribute("aria-disabled", "true")
      fireEvent.click(connect)
      expect(api.connect).not.toHaveBeenCalled()
    })

    it("shows the connected bot's command in the ready state and step 4", async () => {
      state.bots = [bot]
      state.installs = [ownInstall("helper")]
      localStorage.setItem(`ditto.discordOwnBot.endpointSaved.${APP}`, "1")
      api.guilds.mockResolvedValue({
        ok: {
          bot: "Northstar Bot",
          inviteUrl: INVITE,
          guilds: [guild],
          commandName: "helper",
        },
      })
      mount()
      expect(
        await screen.findByTestId("discord-own-bot-ready")
      ).toHaveTextContent("Type /helper in your server")
      expect(
        screen.getByTestId("discord-own-bot-active-command")
      ).toHaveTextContent("/helper")
      expect(screen.getByText(/Turn on \/helper/)).toBeInTheDocument()
    })

    it("renames a connected bot's command", async () => {
      state.bots = [bot]
      state.installs = [ownInstall("ditto")]
      api.guilds.mockResolvedValue({
        ok: { ...current, guilds: [guild] },
      })
      api.rename.mockResolvedValue({ ok: ownInstall("helper") })
      mount()
      expect(
        await screen.findByTestId("discord-own-bot-active-command")
      ).toHaveTextContent("/ditto")
      fireEvent.click(
        screen.getByRole("button", { name: "Change slash command" })
      )
      flush()
      const field = screen.getByLabelText("Slash command")
      expect(field).toHaveValue("ditto")
      fireEvent.input(field, { target: { value: "Helper" } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Save command/ }))
      await vi.waitFor(() =>
        expect(api.rename).toHaveBeenCalledWith(owner, "i1", "helper")
      )
      // Closed again once saved; the shown name comes from the server.
      await vi.waitFor(() =>
        expect(
          screen.queryByRole("button", { name: /Save command/ })
        ).toBeNull()
      )
    })

    it("keeps the editor open with the server's reason when Discord refuses", async () => {
      state.bots = [bot]
      state.installs = [ownInstall("ditto")]
      api.guilds.mockResolvedValue({
        ok: { ...current, guilds: [guild] },
      })
      api.rename.mockResolvedValue({
        err: apiError(409, "discord_command_name_taken", "fix_input"),
      })
      mount()
      fireEvent.click(
        await screen.findByRole("button", { name: "Change slash command" })
      )
      flush()
      fireEvent.input(screen.getByLabelText("Slash command"), {
        target: { value: "roll" },
      })
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Save command/ }))
      expect(await screen.findByRole("alert")).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: /Save command/ })
      ).toBeInTheDocument()
    })

    it("offers no command choice against a backend that predates it", async () => {
      state.bots = [bot]
      // No commandName on the server list, none on the install.
      api.guilds.mockResolvedValue({
        ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
      })
      api.connect.mockResolvedValue({ ok: ownInstall() })
      mount()
      const connect = await screen.findByRole("button", {
        name: "Connect Northstar Builders",
      })
      expect(screen.queryByTestId("discord-own-bot-command")).toBeNull()
      expect(screen.queryByRole("button", { name: /Use \// })).toBeNull()
      fireEvent.click(connect)
      // Default setup still works, with exactly the old request.
      await vi.waitFor(() =>
        expect(api.connect).toHaveBeenCalledWith(owner, "MY_BOT", "", guild.id)
      )
      expect(api.connect.mock.calls[0]).toHaveLength(4)
      expect(
        screen.queryByTestId("discord-own-bot-command-not-saved")
      ).toBeNull()
    })

    it("hides the command editor for an install an older backend returned", async () => {
      state.bots = [bot]
      state.installs = [ownInstall()]
      localStorage.setItem(`ditto.discordOwnBot.endpointSaved.${APP}`, "1")
      api.guilds.mockResolvedValue({
        ok: { bot: "Northstar Bot", inviteUrl: INVITE, guilds: [guild] },
      })
      mount()
      expect(
        await screen.findByTestId("discord-own-bot-ready")
      ).toHaveTextContent("Type /ditto in your server")
      expect(
        screen.queryByTestId("discord-own-bot-command-settings")
      ).toBeNull()
    })

    it("never claims a chosen name the server did not save", async () => {
      state.bots = [bot]
      api.guilds.mockResolvedValue({ ok: { ...current, guilds: [guild] } })
      // The answer carries no command: the name was ignored.
      api.connect.mockResolvedValue({ ok: ownInstall() })
      mount()
      fireEvent.input(await screen.findByLabelText("Slash command"), {
        target: { value: "helper" },
      })
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Northstar Builders" })
      )
      expect(
        await screen.findByTestId("discord-own-bot-command-not-saved")
      ).toHaveTextContent(
        "didn't save the command name you chose. Your bot uses /ditto."
      )
    })

    it("keeps the editor open when a rename comes back without the new name", async () => {
      state.bots = [bot]
      state.installs = [ownInstall("ditto")]
      api.guilds.mockResolvedValue({ ok: { ...current, guilds: [guild] } })
      api.rename.mockResolvedValue({ ok: ownInstall("ditto") })
      mount()
      fireEvent.click(
        await screen.findByRole("button", { name: "Change slash command" })
      )
      flush()
      fireEvent.input(screen.getByLabelText("Slash command"), {
        target: { value: "helper" },
      })
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Save command/ }))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Ditto didn't save the new name. Your bot still uses /ditto."
      )
      expect(
        screen.getByRole("button", { name: /Save command/ })
      ).toBeInTheDocument()
    })

    it("drops a draft and a late result when the bot changes mid-request", async () => {
      const other = {
        ...bot,
        scope: "team",
        name: "TEAM_BOT",
        updatedAt: "2026-11-01T00:00:00Z",
        providerAccount: { id: "333333333333333333", label: "Team Bot" },
      }
      state.bots = [bot, other]
      api.guilds.mockResolvedValue({ ok: { ...current, guilds: [guild] } })
      let finish: (v: unknown) => void = () => {}
      api.connect.mockReturnValue(new Promise((r) => (finish = r)))
      mount()
      fireEvent.input(await screen.findByLabelText("Slash command"), {
        target: { value: "helper" },
      })
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Northstar Builders" })
      )
      await vi.waitFor(() =>
        expect(api.connect).toHaveBeenCalledWith(
          owner,
          "MY_BOT",
          "",
          guild.id,
          "helper"
        )
      )
      fireEvent.change(screen.getByLabelText("Bot"), {
        target: { value: JSON.stringify(["team", "TEAM_BOT"]) },
      })
      flush()
      await vi.waitFor(() =>
        expect(api.guilds).toHaveBeenLastCalledWith(owner, "TEAM_BOT", "team")
      )
      // The other bot starts from its own command, not the draft.
      expect(await screen.findByLabelText("Slash command")).toHaveValue("ditto")
      // The first bot's request ends, ignoring the name: nothing about it
      // is said on the other bot's screen.
      finish({ ok: ownInstall() })
      await vi.waitFor(() =>
        expect(
          screen
            .getByRole("button", { name: "Connect Northstar Builders" })
            .getAttribute("aria-disabled")
        ).toBe("false")
      )
      expect(
        screen.queryByTestId("discord-own-bot-command-not-saved")
      ).toBeNull()
      expect(screen.getByLabelText("Slash command")).toHaveValue("ditto")
    })

    it("hides a failed request's error after switching bots", async () => {
      const other = {
        ...bot,
        scope: "team",
        name: "TEAM_BOT",
        updatedAt: "2026-11-01T00:00:00Z",
        providerAccount: { id: "333333333333333333", label: "Team Bot" },
      }
      state.bots = [bot, other]
      api.guilds.mockResolvedValue({ ok: { ...current, guilds: [guild] } })
      let finish: (v: unknown) => void = () => {}
      api.connect.mockReturnValue(new Promise((r) => (finish = r)))
      mount()
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Connect Northstar Builders",
        })
      )
      await vi.waitFor(() => expect(api.connect).toHaveBeenCalledTimes(1))
      fireEvent.change(screen.getByLabelText("Bot"), {
        target: { value: JSON.stringify(["team", "TEAM_BOT"]) },
      })
      flush()
      finish({ err: apiError(409, "discord_command_name_taken", "fix_input") })
      await vi.waitFor(() =>
        expect(
          screen
            .getByRole("button", { name: "Connect Northstar Builders" })
            .getAttribute("aria-disabled")
        ).toBe("false")
      )
      expect(screen.queryByRole("alert")).toBeNull()
    })

    it("requires an explicit change for an existing server and sends the card author", async () => {
      const author = {
        agentId: "bf",
        agentUserId: "u1",
        name: "Beyond Finance",
      }
      state.bots = [bot]
      state.installs = [ownInstall("ditto")]
      api.guilds.mockResolvedValue({
        ok: { ...current, guilds: [guild], interactionsEndpoint: "ok" },
      })
      api.connect.mockResolvedValue({ ok: ownInstall("ditto") })
      mount(false, author)
      const change = await screen.findByRole("button", {
        name: "Change author for Northstar Builders to Beyond Finance",
      })
      expect(api.connect).not.toHaveBeenCalled()
      expect(screen.queryByTestId("discord-own-bot-ready")).toBeNull()
      fireEvent.click(change)
      await vi.waitFor(() =>
        expect(api.connect).toHaveBeenCalledWith(
          owner,
          "MY_BOT",
          "",
          guild.id,
          undefined,
          author
        )
      )
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "author wasn’t saved"
      )
    })

    it("is the same in the chat's inline setup card", async () => {
      const author = {
        agentId: "bf",
        agentUserId: "u1",
        name: "Beyond Finance",
      }
      const { DiscordBotSetupCard } =
        await import("@/components/chat-message/DiscordBotSetupCard")
      const show = () => {
        const client = new QueryClient({
          defaultOptions: { queries: { retry: false } },
        })
        render(() => (
          <QueryClientProvider client={client}>
            <DiscordBotSetupCard author={author} />
          </QueryClientProvider>
        ))
        flush()
      }
      state.bots = [bot]
      api.guilds.mockResolvedValue({
        ok: { ...current, guilds: [guild], suggestedCommandName: "northstar" },
      })
      api.connect.mockResolvedValue({ ok: ownInstall("northstar") })
      show()
      await screen.findByText("Author · Beyond Finance")
      // The command field, the suggestion and a chosen name on connect.
      fireEvent.click(
        await screen.findByRole("button", { name: "Use /northstar" })
      )
      flush()
      expect(screen.getByLabelText("Slash command")).toHaveValue("northstar")
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Northstar Builders" })
      )
      await vi.waitFor(() =>
        expect(api.connect).toHaveBeenCalledWith(
          owner,
          "MY_BOT",
          "",
          guild.id,
          "northstar",
          author
        )
      )
      // The confirmation names the active command there too.
      cleanup()
      state.installs = [
        { ...ownInstall("northstar"), settings: { discordAuthor: author } },
      ]
      localStorage.setItem(`ditto.discordOwnBot.endpointSaved.${APP}`, "1")
      api.guilds.mockResolvedValue({
        ok: { ...current, commandName: "northstar", guilds: [guild] },
      })
      show()
      expect(
        await screen.findByTestId("discord-own-bot-ready")
      ).toHaveTextContent("Type /northstar in your server")
      expect(
        screen.getByTestId("discord-own-bot-active-command")
      ).toHaveTextContent("/northstar")
      expect(screen.getByTestId("discord-bot-setup-card")).toContainElement(
        screen.getByTestId("discord-own-bot-command-settings")
      )
    })

    it("does not send an invalid rename", async () => {
      state.bots = [bot]
      state.installs = [ownInstall("ditto")]
      api.guilds.mockResolvedValue({
        ok: { ...current, guilds: [guild] },
      })
      mount()
      fireEvent.click(
        await screen.findByRole("button", { name: "Change slash command" })
      )
      flush()
      fireEvent.input(screen.getByLabelText("Slash command"), {
        target: { value: "a".repeat(33) },
      })
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Save command/ }))
      expect(screen.getByText(/at most 32 characters/)).toBeInTheDocument()
      expect(api.rename).not.toHaveBeenCalled()
    })
  })

  it("explains the paid plan instead of an empty step when disabled", () => {
    state.bots = [bot]
    mount(true)
    expect(api.guilds).not.toHaveBeenCalled()
    expect(
      screen.getByText(/Connecting your own bot needs a paid plan/)
    ).toBeInTheDocument()
  })
})
