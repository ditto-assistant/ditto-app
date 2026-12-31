import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import type { DesktopLocalEngine } from "@/types/desktopCapabilities"
import { LocalChatDataNotice } from "./LocalChatDataNotice"

const engine = (over: Partial<DesktopLocalEngine>): DesktopLocalEngine => ({
  id: "env:OPENAI_API_KEY",
  kind: "env-key",
  provider: "openai",
  label: "OpenAI",
  badge: "OpenAI",
  detail: "",
  ...over,
})
const claude = engine({ id: "cli:claude", kind: "cli", label: "Claude Code" })

function mount(shown: DesktopLocalEngine, allowed = false) {
  render(() => (
    <AppTranslationProvider>
      <LocalChatDataNotice engine={shown} allowed={allowed} />
    </AppTranslationProvider>
  ))
}
const notice = async () =>
  (await screen.findByTestId("local-chat-data-notice")).textContent

describe("LocalChatDataNotice", () => {
  it("names the engine and says what is left out", async () => {
    mount(engine({}))
    expect(await notice()).toContain(
      "Your message and recent chat go to OpenAI. Files on this computer, and earlier replies that used them, are not included."
    )
  })

  it("says what is added once allowed", async () => {
    mount(engine({}), true)
    expect(await notice()).toContain(
      "up to 4 excerpts from files, chats and saved memories"
    )
  })

  it.each([false, true])(
    "says a coding CLI can open and edit files itself (allowed: %s)",
    async (allowed) => {
      mount(claude, allowed)
      expect(await notice()).toContain("Claude Code can")
      expect(await notice()).toContain("open and edit files")
      expect(await notice()).not.toContain("not included")
    }
  )

  it("says only the turns without excerpts go to a coding CLI once they are off", async () => {
    mount(claude)
    expect(await notice()).toContain("sent without excerpts")
    expect(await notice()).toContain("No excerpts are added")
  })

  it("shows nothing for a model on this computer", () => {
    mount(engine({ id: "ollama:llama3", kind: "ollama", onDevice: true }))
    expect(screen.queryByTestId("local-chat-data-notice")).toBeNull()
  })

  it("says the Router paid by a hotkey keeps its own memory", async () => {
    mount(engine({ id: "gamma", kind: "gamma", label: "Ditto Router" }))
    expect(await notice()).toContain("keeps its own memory of this chat")
  })
})
