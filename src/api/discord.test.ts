import { describe, expect, it } from "vitest"
import {
  applicationIdFromInviteURL,
  discordInteractionsEndpoint,
  discordPortalPage,
} from "./discord"

const APP = "123456789012345678"

describe("Discord own-bot links", () => {
  it("reads the application id from the bot's invite link", () => {
    expect(
      applicationIdFromInviteURL(
        `https://discord.com/oauth2/authorize?client_id=${APP}&scope=bot+applications.commands&permissions=1`
      )
    ).toBe(APP)
  })

  it("never treats something else as an application id", () => {
    expect(applicationIdFromInviteURL("")).toBe("")
    expect(applicationIdFromInviteURL("not a url")).toBe("")
    expect(
      applicationIdFromInviteURL(
        "https://discord.com/oauth2/authorize?client_id=../../evil"
      )
    ).toBe("")
  })

  it("opens that application's exact portal pages", () => {
    expect(discordPortalPage(APP, "bot")).toBe(
      `https://discord.com/developers/applications/${APP}/bot`
    )
    expect(discordPortalPage(APP, "information")).toBe(
      `https://discord.com/developers/applications/${APP}/information`
    )
  })

  it("builds the per-application interactions endpoint the server verifies", () => {
    expect(discordInteractionsEndpoint("https://api.heyditto.ai/", APP)).toBe(
      `https://api.heyditto.ai/v1/discord/interactions/${APP}`
    )
  })
})
