import { expect, it, vi } from "vitest"
import { track } from "@/lib/analytics"
import {
  ANALYTICS_PROP_KEYS,
  sanitizeFirstPartyEvent,
} from "@/lib/analyticsPrivacy"
import { discordHealth, observeDiscordHealth } from "./discord-health"

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

it("counts terminal QR outcomes once and keeps private details out of the payload", () => {
  const failed = {
    service: "discord" as const,
    event: "login.failed",
    data: { message: 'HTTP 403 {"code":40333,"message":"PRIVATE"}' },
  }
  observeDiscordHealth(failed)
  discordHealth("qr", "started")
  observeDiscordHealth({ ...failed, reportHealth: true })
  observeDiscordHealth(failed)
  discordHealth("qr", "started")
  observeDiscordHealth({
    service: "discord",
    event: "login.completed",
    reportHealth: true,
  })
  observeDiscordHealth({
    service: "discord",
    event: "connection.restore_result",
    data: { reason: "PRIVATE" },
  })
  const calls = vi.mocked(track).mock.calls
  expect(calls.map(([, p]) => p?.verdict)).toEqual([
    "started",
    "failed",
    "started",
    "success",
    "failed",
  ])
  expect(calls[1]?.[1]?.error_code).toBe("discord_blocked_40333")
  expect(calls[4]?.[1]?.error_code).toBe("other")
  expect(JSON.stringify(calls)).not.toContain("PRIVATE")
  const url = "ditto-desktop://app/chat/PRIVATE?code=PRIVATE"
  const event = sanitizeFirstPartyEvent(
    "discord_connection",
    url,
    calls[1]?.[1],
    "https://private.test"
  )
  expect(event?.url).toBe("ditto-desktop://app/discord")
  expect(event?.props?.error_code).toBe("discord_blocked_40333")
  expect(event?.referrer).toBeUndefined()
  expect(sanitizeFirstPartyEvent("pageview", url)).toBeNull()
  expect(
    sanitizeFirstPartyEvent("discord_connection", "ditto-desktop://app.evil/")
  ).toBeNull()
})

it("applies the shared property limit to packaged events", () => {
  const props = Object.fromEntries(
    ANALYTICS_PROP_KEYS.map((key) => [key, "safe"])
  )
  const event = sanitizeFirstPartyEvent(
    "discord_connection",
    "ditto-desktop://app/",
    props
  )
  expect(Object.keys(event?.props ?? {})).toHaveLength(20)
})
