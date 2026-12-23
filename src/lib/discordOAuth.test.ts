import { describe, expect, it } from "vitest"
import {
  DISCORD_APPLICATION_ID,
  DISCORD_BOT_PERMISSIONS,
  discordBotInviteURL,
  isDiscordWebhookPermissionError,
} from "./discordOAuth"

describe("discordBotInviteURL", () => {
  it("builds a guild bot invite that does not depend on a redirect URI", () => {
    const url = new URL(discordBotInviteURL())

    expect(url.origin + url.pathname).toBe(
      "https://discord.com/oauth2/authorize"
    )
    expect(url.searchParams.get("client_id")).toBe(DISCORD_APPLICATION_ID)
    expect(url.searchParams.get("integration_type")).toBe("0")
    expect(url.searchParams.get("permissions")).toBe(DISCORD_BOT_PERMISSIONS)
    expect(url.searchParams.get("scope")).toBe("bot applications.commands")
    expect(url.searchParams.has("redirect_uri")).toBe(false)
  })
})

describe("isDiscordWebhookPermissionError", () => {
  it("recognizes the actionable webhook permission failure", () => {
    expect(
      isDiscordWebhookPermissionError(
        new Error(
          "discord: the Ditto bot can't manage webhooks in this channel"
        )
      )
    ).toBe(true)
    expect(isDiscordWebhookPermissionError(new Error("network failed"))).toBe(
      false
    )
  })
})
