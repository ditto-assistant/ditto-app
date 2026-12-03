import { describe, expect, it } from "vitest"
import {
  checkDiscordCommandName,
  normalizeDiscordCommandName,
  suggestDiscordCommandName,
} from "./discordCommandName"

// Same table as the backend's TestValidateCommandNameFollowsDiscordNaming
// (pkg/services/discord/register_test.go), so the two checks stay in step.
describe("Discord slash command names", () => {
  it.each([
    ["ditto", "ditto"],
    ["  Ask-Northstar ", "ask-northstar"],
    ["ask_me", "ask_me"],
    ["bot2", "bot2"],
    ["x", "x"],
    ["a".repeat(32), "a".repeat(32)],
    ["नमस्ते", "नमस्ते"],
    ["สวัสดี", "สวัสดี"],
    ["donʼt", "donʼt"],
    ["élan", "élan"],
    ["ΔΙΤΤΟ", "διττο"],
    ["é".repeat(32), "é".repeat(32)],
    ["дитто", "дитто"],
  ])("accepts %j as %j", (raw, name) => {
    expect(checkDiscordCommandName(raw)).toEqual({ ok: true, name })
  })

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["ask ditto", "spaces"],
    ["tab\there", "spaces"],
    ["a".repeat(33), "too_long"],
    ["ditto!", "characters"],
    ["/ditto", "characters"],
    ["ask.me", "characters"],
    ["🤖", "characters"],
    ["don't", "characters"],
  ])("refuses %j (%s)", (raw, reason) => {
    expect(checkDiscordCommandName(raw)).toEqual({ ok: false, reason })
  })

  it.each([
    ["Northstar Helper", "northstar-helper"],
    ["  Ditto Bot!! v2 ", "ditto-bot-v2"],
    ["🤖", "ditto"],
    ["", "ditto"],
    ["my_bot", "my_bot"],
    ["Long".repeat(12), "long".repeat(8)],
  ])("suggests a valid name for %j", (display, want) => {
    const got = suggestDiscordCommandName(display)
    expect(got).toBe(want)
    expect(checkDiscordCommandName(got).ok).toBe(true)
  })

  // Go lowercases one rune at a time with the simple mapping (strings.ToLower),
  // and trims unicode.IsSpace (strings.TrimSpace).
  it.each([
    ["İditto", "iditto"], // U+0130 → i, not i + U+0307
    ["İ".repeat(32), "i".repeat(32)], // still 32 code points
    ["ΔΙΤΤΟΣ", "διττοσ"], // no contextual final sigma
    ["ΛΟΓΟΣ", "λογοσ"],
    ["\u0085ditto\u0085", "ditto"], // NEL is Go space
  ])("normalizes %j like the backend as %j", (raw, name) => {
    expect(normalizeDiscordCommandName(raw)).toBe(name)
    expect(checkDiscordCommandName(raw)).toEqual({ ok: true, name })
  })

  it("does not trim U+FEFF, which Go does not treat as space", () => {
    expect(normalizeDiscordCommandName("﻿ditto")).toBe("﻿ditto")
    expect(checkDiscordCommandName("﻿ditto").ok).toBe(false)
  })

  it.each([["İstanbul Bot", "istanbul-bot"]])(
    "suggests with Go casing for %j",
    (display, want) => {
      const got = suggestDiscordCommandName(display)
      expect(got).toBe(want)
      expect(checkDiscordCommandName(got).ok).toBe(true)
    }
  )
})
