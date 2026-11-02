import { describe, expect, it } from "vitest"
import { GenUICardSchema } from "@/components/chat-message/genUIProtocol"
import { matchSetting, settingsCard } from "./settings"

describe("settings intent matching", () => {
  it("understands a value without the setting being named", () => {
    // The phrasing that failed in the real app: it produced a prose answer and
    // a 20K-token bill instead of the control.
    expect(matchSetting("can you set it to light mode")).toBe("theme")
    expect(matchSetting("switch to dark mode")).toBe("theme")
    expect(matchSetting("make it sepia")).toBe("theme")
    expect(matchSetting("use high-contrast")).toBe("theme")
  })

  it("understands the setting by name", () => {
    expect(matchSetting("change my theme")).toBe("theme")
    expect(matchSetting("change the font size")).toBe("font_size")
    expect(matchSetting("set text spacing")).toBe("text_spacing")
    expect(matchSetting("switch the enter key")).toBe("enter_key_behavior")
  })

  it("prefers the named setting over a value hint", () => {
    // "make the font size bigger" names a setting AND hints a value; the name
    // is unambiguous and must win.
    expect(matchSetting("make the font size bigger")).toBe("font_size")
  })

  it("needs an intent to change, not just a mention", () => {
    // Talking about a theme is not asking to change one.
    expect(matchSetting("the dark mode screenshot looks wrong")).toBeNull()
    expect(matchSetting("what is light mode")).toBeNull()
    expect(matchSetting("write a poem about corners")).toBeNull()
  })

  it("leaves ordinary messages alone", () => {
    for (const message of [
      "usage footer race",
      "what is the weather",
      "summarise this document",
      "hello",
    ]) {
      expect(matchSetting(message), message).toBeNull()
    }
  })
})

describe("settingsCard", () => {
  it("builds a valid card for every setting in the registry", async () => {
    const { SETTINGS } = await import("@/a2ui/settings/registry")
    for (const setting of SETTINGS) {
      const card = settingsCard(setting.key)!
      expect(card, setting.key).toBeTruthy()
      expect(GenUICardSchema.safeParse(card).success, setting.key).toBe(true)
      expect(card.settingControl?.key).toBe(setting.key)
      expect(card.settingControl?.options).toEqual(setting.options)
    }
  })

  it("never bakes in a current value", () => {
    // The live value is read at render; a snapshot here would go stale.
    expect(settingsCard("theme")!.settingControl?.current).toBe("")
  })

  it("refuses a key that is not a real setting", () => {
    expect(settingsCard("api_key")).toBeNull()
    expect(settingsCard("delete_account")).toBeNull()
  })
})
