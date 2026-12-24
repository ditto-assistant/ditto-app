import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { getErrorCode } from "@/types/errors"
import { SlackInstallSchema, SlackStatusSchema } from "@/api/slack"
import {
  DiscordBYOBGuildsSchema,
  DiscordInstallSchema,
  DiscordStatusSchema,
} from "@/api/discord"
import { GoogleStatusSchema } from "@/api/apps"
import { ComposioAppsResponseSchema } from "@/api/composio"
import {
  MCPServerListResponseSchema,
  MCPServerSchema,
  MCPServerToolsResponseSchema,
} from "@/api/mcpServers"
import { OnboardingJourneySchema } from "@/api/onboarding"
import {
  PassportJobSchema,
  PassportVerificationKeySchema,
} from "@/api/passport"
import {
  BrowserLoginSchema,
  GrantSchema,
  KeyringSchema,
  RecoverPassphraseResponseSchema,
  RotatePassphraseResponseSchema,
  SecretMetadataSchema,
  SecretsVocabularySchema,
  SetupKeyringResponseSchema,
} from "@/api/secrets"
import { checkDiscordCommandName } from "@/lib/discordCommandName"
import { GITHUB_CALLBACK_CHANNEL_NAME } from "@/lib/githubOAuth"
import { SLACK_OAUTH_CALLBACK_MESSAGE_TYPE } from "@/lib/slackOAuth"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import { fetchWithDittoHeaders } from "../mockFetch"
import { getSimulatorGoogleStatus } from "../mockGoogleState"
import { getSimulatorGitHubStatus } from "../simulatorGitHub"
import { resetSimulatorDiscord } from "./connectionsApps"
import { resetSimulatorMcpServers } from "./connectionsMcp"
import { resetSimulatorPassportJobs } from "./connectionsPassport"
import { resetSimulatorVault } from "./connectionsSecrets"

const USER = "sim-user-001"
const StatusSchema = z.object({ status: z.string() })
const SuccessSchema = z.object({ success: z.boolean(), message: z.string() })

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))

beforeEach(() => {
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})

afterEach(() => {
  expect(networkGuard).not.toHaveBeenCalled()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const raw = async (
  path: string,
  init: RequestInit & { headers?: Record<string, string> } = {}
) => {
  const response = await fetchWithDittoHeaders(path, init)
  const text = await response.text()
  return {
    status: response.status,
    contentType: response.headers.get("Content-Type"),
    json: text ? (JSON.parse(text) as unknown) : undefined,
  }
}

describe("simulator MCP servers", () => {
  beforeEach(() => resetSimulatorMcpServers())

  it("creates, reads, edits, lists tools for and deletes a server", async () => {
    const created = await fetchDittoAPI(
      "/api/v2/mcp/servers",
      MCPServerSchema,
      {
        method: "POST",
        body: {
          name: "Figma Dev Mode",
          transport: "sse",
          config: {
            url: "https://mcp.figma.example/sse",
            headers: { Authorization: "Bearer sk-demo-figma" },
          },
          enabled: true,
        },
      }
    )
    expect(created.err).toBeFalsy()
    const id = created.ok!.id

    const list = await fetchDittoAPI(
      "/api/v2/mcp/servers",
      MCPServerListResponseSchema
    )
    expect(list.ok?.servers.map((server) => server.id)).toEqual([id])

    const updated = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}`,
      MCPServerSchema,
      { method: "PATCH", body: { name: "Figma", enabled: false } }
    )
    expect(updated.ok?.name).toBe("Figma")

    const detail = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}`,
      MCPServerSchema
    )
    expect(detail.ok?.enabled).toBe(false)
    expect(detail.ok?.name).toBe("Figma")

    const tools = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}/tools`,
      MCPServerToolsResponseSchema
    )
    expect(tools.ok?.tools.map((tool) => tool.name)).toContain(
      "get_design_context"
    )

    const deleted = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}`,
      SuccessSchema,
      { method: "DELETE" }
    )
    expect(deleted.ok?.success).toBe(true)
    const after = await fetchDittoAPI(
      "/api/v2/mcp/servers",
      MCPServerListResponseSchema
    )
    expect(after.ok?.servers).toEqual([])
    const gone = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}`,
      MCPServerSchema
    )
    expect(gone.err?.message).toContain("MCP server not found")
  })

  it("keeps OAuth servers inside the demo", async () => {
    const created = await fetchDittoAPI(
      "/api/v2/mcp/servers",
      MCPServerSchema,
      {
        method: "POST",
        body: {
          name: "Linear",
          transport: "sse",
          config: { url: "https://mcp.linear.example/sse", auth_type: "oauth" },
        },
      }
    )
    const id = created.ok!.id
    expect(created.ok?.oauth_status).toBe("not_connected")

    const tools = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}/tools`,
      MCPServerToolsResponseSchema
    )
    expect(tools.err?.message).toContain("Sign in to this server")

    const start = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}/oauth/start`,
      z.object({ authorization_url: z.string() }),
      { method: "POST" }
    )
    expect(start.err?.message).toContain("turned off in this demo")

    const disconnected = await fetchDittoAPI(
      `/api/v2/mcp/servers/${id}/oauth`,
      SuccessSchema,
      { method: "DELETE" }
    )
    expect(disconnected.ok?.success).toBe(true)
  })
})

describe("simulator app connections", () => {
  it("completes the Slack install flow without leaving the page", async () => {
    vi.useFakeTimers()
    const messages: unknown[] = []
    const listener = (event: MessageEvent) => messages.push(event.data)
    window.addEventListener("message", listener)

    const auth = await raw(
      `/api/v2/users/${USER}/slack/auth-url?redirect_uri=x`
    )
    const { url, state } = z
      .object({ url: z.string(), state: z.string() })
      .parse(auth.json)
    expect(url).toBe("about:blank")
    await vi.advanceTimersByTimeAsync(1000)
    window.removeEventListener("message", listener)
    expect(messages).toContainEqual(
      expect.objectContaining({
        type: SLACK_OAUTH_CALLBACK_MESSAGE_TYPE,
        state,
      })
    )
    const code = (messages[0] as { code: string }).code

    const install = await raw(`/api/v2/users/${USER}/slack/callback`, {
      method: "POST",
      body: JSON.stringify({ code, state, redirectUri: "x" }),
    })
    expect(SlackInstallSchema.parse(install.json).teamName).toBe(
      "Northstar Labs"
    )
    const status = await raw(`/api/v2/users/${USER}/slack/status`)
    expect(
      SlackStatusSchema.parse(status.json).installs.map((i) => i.teamName)
    ).toContain("Northstar Labs")
  })

  it("adds a Discord server through the callback", async () => {
    const install = await raw(`/api/v2/users/${USER}/discord/callback`, {
      method: "POST",
      body: JSON.stringify({ code: "sim-code", state: "s", redirectUri: "x" }),
    })
    expect(DiscordInstallSchema.parse(install.json).provider).toBe("discord")
    const status = await raw(`/api/v2/users/${USER}/discord/status`)
    expect(DiscordStatusSchema.parse(status.json).connected).toBe(true)
  })

  it("reconnects and disconnects GitHub in memory", async () => {
    vi.useFakeTimers()
    const received: unknown[] = []
    const channel = new BroadcastChannel(GITHUB_CALLBACK_CHANNEL_NAME)
    channel.onmessage = (event) => received.push(event.data)

    const auth = await raw(`/api/v2/users/${USER}/github/auth-url`)
    const { state } = z.object({ state: z.string() }).parse(auth.json)
    await vi.advanceTimersByTimeAsync(1000)
    vi.useRealTimers()
    await vi.waitFor(() =>
      expect(received).toContainEqual(expect.objectContaining({ state }))
    )
    channel.close()

    const callback = await raw(`/api/v2/users/${USER}/github/callback`, {
      method: "POST",
      body: JSON.stringify({ code: "sim-code", state }),
    })
    expect(callback.status).toBe(200)
    expect(getSimulatorGitHubStatus()).toMatchObject({
      connected: true,
      reauthorizationRequired: false,
    })
    const installation = await raw(`/api/v2/users/${USER}/github/installation`)
    expect(installation.json).toMatchObject({
      installed: true,
      accountLogin: "ditto-assistant",
    })

    const removed = await raw(`/api/v2/users/${USER}/github`, {
      method: "DELETE",
    })
    expect(removed.status).toBe(204)
    expect(getSimulatorGitHubStatus().connected).toBe(false)
    expect(
      (await raw(`/api/v2/users/${USER}/github/installation`)).status
    ).toBe(409)
  })

  it("links, renames and removes a Google account", async () => {
    const auth = await raw(`/api/v4/users/${USER}/google/auth-url`)
    expect(z.object({ url: z.string() }).parse(auth.json).url).toBe(
      "about:blank"
    )
    const callback = await raw(`/api/v4/users/${USER}/google/callback`, {
      method: "POST",
      body: JSON.stringify({ code: "sim-code", redirectUri: "x", state: "s" }),
    })
    expect(callback.status).toBe(200)
    const linked = GoogleStatusSchema.parse(getSimulatorGoogleStatus())
    const account = linked.accounts.find(
      (candidate) => candidate.email === "maya@northstar.example"
    )
    expect(account).toBeDefined()

    const renamed = await raw(
      `/api/v4/users/${USER}/google/accounts/${account!.id}`,
      { method: "PATCH", body: JSON.stringify({ nickname: "Studio" }) }
    )
    expect((renamed.json as { nickname: string }).nickname).toBe("Studio")

    const removed = await raw(
      `/api/v4/users/${USER}/google/accounts/${account!.id}`,
      { method: "DELETE" }
    )
    expect(removed.status).toBe(200)
    expect(
      getSimulatorGoogleStatus().accounts.some(
        (candidate) => candidate.id === account!.id
      )
    ).toBe(false)
  })

  it("renames a Composio account and the catalog shows it", async () => {
    const renamed = await fetchDittoAPI(
      `/api/v2/users/${USER}/composio/apps/gmail/connections/sim-gmail`,
      z.object({ success: z.literal(true) }),
      { method: "PATCH", body: { alias: "Studio inbox" } }
    )
    expect(renamed.ok?.success).toBe(true)
    const catalog = await fetchDittoAPI(
      `/api/v2/users/${USER}/composio/apps`,
      ComposioAppsResponseSchema
    )
    const gmail = catalog.ok?.apps.find((app) => app.slug === "gmail")
    expect(gmail?.connections[0].alias).toBe("Studio inbox")
  })

  it("sets a Composio default only for a connection the app has", async () => {
    const catalog = await fetchDittoAPI(
      `/api/v2/users/${USER}/composio/apps`,
      ComposioAppsResponseSchema
    )
    const gmail = catalog.ok?.apps.find((app) => app.slug === "gmail")
    expect(gmail?.connections[0].isDefault).toBe(true)
    const success = z.object({ success: z.literal(true) })
    const accepted = await fetchDittoAPI(
      `/api/v2/users/${USER}/composio/apps/gmail/connections/sim-gmail/default`,
      success,
      { method: "PUT", body: {} }
    )
    expect(accepted.ok?.success).toBe(true)
    const rejected = await fetchDittoAPI(
      `/api/v2/users/${USER}/composio/apps/gmail/connections/sim-unknown/default`,
      success,
      { method: "PUT", body: {} }
    )
    expect(rejected.ok).toBeUndefined()
    expect(rejected.err).toBeDefined()
  })
})

describe("simulator secrets vault", () => {
  beforeEach(() => resetSimulatorVault())

  it("refuses a second create-only Telegram bot in the same slot", async () => {
    const create = () =>
      fetchDittoAPI("/api/v5/secrets", SecretMetadataSchema, {
        method: "PUT",
        body: {
          provider: "telegram_bot",
          scope: "example",
          name: "EXAMPLE_BOT",
          value: "fixture",
          passphrase: "fixture",
          createOnly: true,
        },
      })
    expect((await create()).ok?.providerAccount?.id).toBeTruthy()
    expect((await create()).err).toBeTruthy()
  })
  it("returns the real rename collision code and preserves the existing secrets", async () => {
    const collision = await fetchDittoAPI(
      "/api/v5/secrets/rename",
      SecretMetadataSchema,
      {
        method: "POST",
        body: {
          name: "FIGMA_API_TOKEN",
          newName: "LINEAR_API_KEY",
          passphrase: "synthetic-passphrase",
        },
      }
    )
    expect(getErrorCode(collision.err)).toBe("secret_name_taken")
    const renamed = await fetchDittoAPI(
      "/api/v5/secrets/rename",
      SecretMetadataSchema,
      {
        method: "POST",
        body: {
          name: "FIGMA_API_TOKEN",
          newName: "RENAMED_FIGMA",
          passphrase: "synthetic-passphrase",
        },
      }
    )
    expect(renamed.ok?.name).toBe("RENAMED_FIGMA")
    expect(renamed.ok?.allowedHosts).toEqual(["api.figma.com"])
  })

  it("serves Maya's vault and round-trips a secret", async () => {
    const vocabulary = await fetchDittoAPI(
      "/api/v5/secrets/vocabulary",
      SecretsVocabularySchema
    )
    expect(vocabulary.ok?.tiers).toEqual(["standard", "sealed"])
    const keyring = await fetchDittoAPI(
      "/api/v5/secrets/keyring",
      KeyringSchema
    )
    expect(keyring.ok?.configured).toBe(true)

    const SecretsList = z.object({ secrets: z.array(SecretMetadataSchema) })
    const put = await fetchDittoAPI("/api/v5/secrets", SecretMetadataSchema, {
      method: "PUT",
      body: {
        passphrase: "anything goes before a rotate",
        name: "SPLINE_API_KEY",
        value: "sk-demo-000000000000",
        tier: "standard",
        accessMode: "ask",
        allowedHosts: ["api.spline.design"],
        allowedSurfaces: ["chat"],
      },
    })
    expect(put.ok?.valueHint).toBe("sk-d…0000")

    const patched = await fetchDittoAPI(
      "/api/v5/secrets",
      SecretMetadataSchema,
      {
        method: "PATCH",
        body: { name: "SPLINE_API_KEY", scope: "", allowedSurfaces: [] },
      }
    )
    expect(patched.err?.message).toContain("widen")

    const list = await fetchDittoAPI("/api/v5/secrets", SecretsList)
    expect(list.ok?.secrets.map((secret) => secret.name)).toContain(
      "SPLINE_API_KEY"
    )

    const deleted = await fetchDittoAPI("/api/v5/secrets", StatusSchema, {
      method: "DELETE",
      body: { name: "SPLINE_API_KEY", scope: "", passphrase: "x" },
    })
    expect(deleted.ok?.status).toBe("deleted")
    const after = await fetchDittoAPI("/api/v5/secrets", SecretsList)
    expect(after.ok?.secrets.map((secret) => secret.name)).not.toContain(
      "SPLINE_API_KEY"
    )
  })

  it("enforces a rotated passphrase and logs the failed unlock", async () => {
    const rotated = await fetchDittoAPI(
      "/api/v5/secrets/keyring/rotate",
      RotatePassphraseResponseSchema,
      {
        method: "POST",
        body: {
          currentPassphrase: "seeded vault",
          newPassphrase: "northstar design crit",
        },
      }
    )
    expect(rotated.err).toBeFalsy()
    expect(rotated.ok).toEqual({ status: "rotated" })
    const grants = await fetchDittoAPI(
      "/api/v5/secrets/grants",
      z.object({ grants: z.array(GrantSchema) })
    )
    expect(grants.ok?.grants).toEqual([])

    const wrong = await fetchDittoAPI("/api/v5/secrets/unlock", GrantSchema, {
      method: "POST",
      body: {
        sessionKind: "chat_thread",
        sessionId: "t1",
        passphrase: "not it",
      },
    })
    expect(wrong.err?.message).toContain("incorrect secrets passphrase")
    const log = await fetchDittoAPI(
      "/api/v5/secrets/access-log?limit=5",
      z.object({
        entries: z.array(z.object({ outcome: z.string() }).passthrough()),
      })
    )
    expect(log.ok?.entries[0].outcome).toBe("failed_unlock")

    const unlocked = await fetchDittoAPI(
      "/api/v5/secrets/unlock",
      GrantSchema,
      {
        method: "POST",
        body: {
          sessionKind: "chat_thread",
          sessionId: "t1",
          passphrase: "northstar design crit",
        },
      }
    )
    expect(unlocked.ok?.names).toContain("FIGMA_API_TOKEN")
    const revoked = await fetchDittoAPI(
      "/api/v5/secrets/grants",
      StatusSchema,
      { method: "DELETE", body: { grantId: unlocked.ok!.id } }
    )
    expect(revoked.ok?.status).toBe("revoked")

    const bind = await fetchDittoAPI(
      "/api/v5/secrets/automations/bind",
      GrantSchema,
      {
        method: "POST",
        body: {
          automationId: "sim-automation-weekly",
          passphrase: "northstar design crit",
          names: ["DOVETAIL_API_TOKEN"],
        },
      }
    )
    expect(bind.ok?.sessionKind).toBe("automation")
  })

  it("saves a login and finds it for a page", async () => {
    const Logins = z.object({ logins: z.array(BrowserLoginSchema) })
    const saved = await fetchDittoAPI(
      "/api/v5/secrets/logins",
      BrowserLoginSchema,
      {
        method: "PUT",
        body: {
          passphrase: "x",
          name: "useberry",
          username: "maya@northstar.example",
          password: "demo-password",
          domains: ["app.useberry.com"],
        },
      }
    )
    expect(saved.ok?.usernameHint).toBe("ma***@northstar.example")
    const list = await fetchDittoAPI("/api/v5/secrets/logins", Logins)
    expect(list.ok?.logins.map((login) => login.name)).toContain("useberry")
    const forPage = await fetchDittoAPI(
      `/api/v5/secrets/logins/for-page?url=${encodeURIComponent("https://www.figma.com/files")}`,
      Logins
    )
    expect(forPage.ok?.logins.map((login) => login.name)).toEqual([
      "figma-workspace",
    ])
  })

  it("destroys the vault and sets up a fresh one", async () => {
    const destroyed = await fetchDittoAPI(
      "/api/v5/secrets/keyring",
      StatusSchema,
      { method: "DELETE", body: { passphrase: "x" } }
    )
    expect(destroyed.ok?.status).toBe("destroyed")
    const keyring = await fetchDittoAPI(
      "/api/v5/secrets/keyring",
      KeyringSchema
    )
    expect(keyring.ok?.configured).toBe(false)

    const setup = await fetchDittoAPI(
      "/api/v5/secrets/keyring",
      SetupKeyringResponseSchema,
      { method: "POST", body: { passphrase: "a long demo passphrase" } }
    )
    expect(setup.ok?.keyring.configured).toBe(true)
    const recovered = await fetchDittoAPI(
      "/api/v5/secrets/keyring/recover",
      RecoverPassphraseResponseSchema,
      {
        method: "POST",
        body: {
          recoveryCode: setup.ok!.recoveryCode,
          newPassphrase: "another long passphrase",
        },
      }
    )
    expect(recovered.err).toBeFalsy()
    expect(recovered.ok).toEqual({ status: "recovered" })
  })
})

describe("simulator passport", () => {
  beforeEach(() => resetSimulatorPassportJobs())

  it("walks an import from preview to done", async () => {
    const form = new FormData()
    form.append(
      "file",
      new File(["{}"], "conversations.zip"),
      "conversations.zip"
    )
    const uploaded = await raw("/api/v5/passport/import?vendor=chatgpt", {
      method: "POST",
      body: form,
    })
    const job = PassportJobSchema.parse(uploaded.json)
    expect(job.status).toBe("parsing")

    const preview = await fetchDittoAPI(
      `/api/v5/passport/jobs/${job.id}`,
      PassportJobSchema
    )
    expect(preview.ok?.status).toBe("preview_ready")
    expect(preview.ok?.sample.length).toBeGreaterThan(0)

    const committing = await fetchDittoAPI(
      `/api/v5/passport/jobs/${job.id}/commit`,
      PassportJobSchema,
      { method: "POST" }
    )
    expect(committing.ok?.status).toBe("committing")
    const done = await fetchDittoAPI(
      `/api/v5/passport/jobs/${job.id}`,
      PassportJobSchema
    )
    expect(done.ok?.status).toBe("done")
    expect(done.ok?.imported).toBeGreaterThan(0)
  })

  it("finishes an export and downloads it in the page", async () => {
    const started = await raw("/api/v5/passport/export", { method: "POST" })
    const job = PassportJobSchema.parse(started.json)
    expect(job.status).toBe("running")

    const early = await raw(`/api/v5/passport/export/${job.id}/download`)
    expect(early.status).toBe(409)

    const done = await fetchDittoAPI(
      `/api/v5/passport/jobs/${job.id}`,
      PassportJobSchema
    )
    expect(done.ok?.status).toBe("done")
    expect(done.ok?.output_bytes).toBeGreaterThan(0)

    const file = await raw(`/api/v5/passport/export/${job.id}/download`)
    expect(file.status).toBe(200)
    expect(file.contentType).toBe("application/json")
    expect(file.json).toMatchObject({ format: "ditto-passport" })

    const key = await raw(
      `/api/v5/passport/verification-key/${(file.json as { kid: string }).kid}`
    )
    expect(PassportVerificationKeySchema.parse(key.json).status).toBe("active")
  })
})

describe("simulator onboarding journeys and account", () => {
  it("answers any journey id locally", async () => {
    const unknown = await fetchDittoAPI(
      "/api/v5/onboarding/journeys/some-other-journey",
      OnboardingJourneySchema
    )
    expect(unknown.err?.message).toContain("Journey not found")

    const created = await fetchDittoAPI(
      "/api/v5/onboarding/journeys",
      OnboardingJourneySchema,
      { method: "POST", body: { templateId: "google-docs-notion" } }
    )
    const id = created.ok!.id
    const dismissed = await fetchDittoAPI(
      `/api/v5/onboarding/journeys/${id}`,
      OnboardingJourneySchema,
      { method: "PATCH", body: { revision: 1, dismissed: true } }
    )
    expect(dismissed.ok?.dismissed).toBe(true)
    const read = await fetchDittoAPI(
      `/api/v5/onboarding/journeys/${id}`,
      OnboardingJourneySchema
    )
    expect(read.ok?.revision).toBe(dismissed.ok?.revision)
  })

  it("refuses to delete the shared demo account", async () => {
    const result = await fetchDittoAPI(
      `/api/v2/users/${USER}/account`,
      z.object({ id: z.string() }),
      { method: "DELETE" }
    )
    expect(result.err?.message).toContain("turned off in the demo")
  })
})

describe("simulated Discord own bot", () => {
  beforeEach(() => {
    resetSimulatorVault()
    resetSimulatorDiscord()
  })
  afterEach(() => resetSimulatorDiscord())

  it("walks token → invite → connect with the token never on the wire again", async () => {
    const put = await fetchDittoAPI("/api/v5/secrets", SecretMetadataSchema, {
      method: "PUT",
      body: {
        passphrase: "any",
        name: "MY_DISCORD_BOT",
        value: "synthetic.discord.bot-token-for-simulator-only",
        provider: "discord",
      },
    })
    expect(put.ok?.provider).toBe("discord")

    const guilds = (path: string) => raw(path)
    const url = `/api/v2/users/${USER}/discord/byob/guilds?secret=MY_DISCORD_BOT`
    const first = DiscordBYOBGuildsSchema.parse((await guilds(url)).json)
    expect(first.guilds).toEqual([])
    expect(first.inviteUrl).toContain("client_id=")
    const again = DiscordBYOBGuildsSchema.parse((await guilds(url)).json)
    expect(again.guilds).toHaveLength(1)

    const missing = await raw(
      `/api/v2/users/${USER}/discord/byob/guilds?secret=NOPE`
    )
    expect(missing.status).toBe(404)

    const install = await raw(`/api/v2/users/${USER}/discord/byob/installs`, {
      method: "POST",
      body: JSON.stringify({
        secret: "MY_DISCORD_BOT",
        guildId: again.guilds[0].id,
      }),
    })
    expect(DiscordInstallSchema.parse(install.json).botIdentity).toBe("byob")
    expect(JSON.stringify(install.json)).not.toContain("bot-token")
  })

  // DITTO-3532: the same contract as the backend for choosing and changing
  // the bot's slash command.
  it("chooses, validates and renames the bot's slash command", async () => {
    await fetchDittoAPI("/api/v5/secrets", SecretMetadataSchema, {
      method: "PUT",
      body: {
        passphrase: "any",
        name: "MY_DISCORD_BOT",
        value: "synthetic.discord.bot-token-for-simulator-only",
        provider: "discord",
      },
    })
    const url = `/api/v2/users/${USER}/discord/byob/guilds?secret=MY_DISCORD_BOT`
    await raw(url)
    const listed = DiscordBYOBGuildsSchema.parse((await raw(url)).json)
    expect(listed.commandName).toBe("ditto")
    expect(checkDiscordCommandName(listed.suggestedCommandName ?? "").ok).toBe(
      true
    )
    const post = (body: Record<string, unknown>) =>
      raw(`/api/v2/users/${USER}/discord/byob/installs`, {
        method: "POST",
        body: JSON.stringify({
          secret: "MY_DISCORD_BOT",
          guildId: listed.guilds[0].id,
          ...body,
        }),
      })

    const invalid = await post({ commandName: "two words" })
    expect(invalid.status).toBe(400)
    expect(getErrorCode(invalid.json)).toBe("discord_command_name_invalid")

    const author = { agentId: "helper", agentUserId: USER }
    const chosen = DiscordInstallSchema.parse(
      (await post({ author, commandName: " Northstar-Helper " })).json
    )
    expect(chosen.commandName).toBe("northstar-helper")
    // Connecting again without a choice keeps the bot's command.
    const again = DiscordInstallSchema.parse((await post({})).json)
    expect(again.commandName).toBe("northstar-helper")
    expect(again.settings?.discordAuthor).toEqual(author)

    const rename = (commandName: string) =>
      raw(`/api/v2/users/${USER}/discord/installs/${chosen.id}/command`, {
        method: "PUT",
        body: JSON.stringify({ commandName }),
      })
    const taken = await rename("roll")
    expect(taken.status).toBe(409)
    expect(getErrorCode(taken.json)).toBe("discord_command_name_taken")
    expect((await rename("has space")).status).toBe(400)

    const renamed = DiscordInstallSchema.parse((await rename("Helper")).json)
    expect(renamed.commandName).toBe("helper")
    const status = DiscordStatusSchema.parse(
      (await raw(`/api/v2/users/${USER}/discord/status`)).json
    )
    expect(status.installs.find((i) => i.id === chosen.id)?.commandName).toBe(
      "helper"
    )
  })

  // As on the backend: an explicit "" is no choice, and deleting the bot's
  // last install leaves its command on Discord, so reconnecting keeps it.
  it("keeps the bot's command through an empty choice and a reconnect", async () => {
    await fetchDittoAPI("/api/v5/secrets", SecretMetadataSchema, {
      method: "PUT",
      body: {
        passphrase: "any",
        name: "MY_DISCORD_BOT",
        value: "synthetic.discord.bot-token-for-simulator-only",
        provider: "discord",
      },
    })
    const url = `/api/v2/users/${USER}/discord/byob/guilds?secret=MY_DISCORD_BOT`
    await raw(url)
    const listed = DiscordBYOBGuildsSchema.parse((await raw(url)).json)
    const post = (body: Record<string, unknown>) =>
      raw(`/api/v2/users/${USER}/discord/byob/installs`, {
        method: "POST",
        body: JSON.stringify({
          secret: "MY_DISCORD_BOT",
          guildId: listed.guilds[0].id,
          ...body,
        }),
      })

    const empty = await post({ commandName: "" })
    expect(empty.status).toBe(200)
    expect(DiscordInstallSchema.parse(empty.json).commandName).toBe("ditto")

    const chosen = DiscordInstallSchema.parse(
      (await post({ commandName: "northstar" })).json
    )
    expect(chosen.commandName).toBe("northstar")

    const removed = await raw(
      `/api/v2/users/${USER}/discord/installs/${chosen.id}`,
      { method: "DELETE" }
    )
    expect(removed.status).toBe(200)
    const after = DiscordStatusSchema.parse(
      (await raw(`/api/v2/users/${USER}/discord/status`)).json
    )
    expect(after.installs).toHaveLength(0)

    const hint = DiscordBYOBGuildsSchema.parse((await raw(url)).json)
    expect(hint.commandName).toBe("northstar")
    const reconnected = DiscordInstallSchema.parse(
      (await post({ commandName: "" })).json
    )
    expect(reconnected.commandName).toBe("northstar")
  })
})
