import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import type { DesktopLocalEngine } from "@/types/desktopCapabilities"
import {
  createExcerptConsent,
  LocalChatDataNotice,
} from "./LocalChatDataNotice"

const engine = (over: Partial<DesktopLocalEngine>): DesktopLocalEngine => ({
  id: "cli:claude",
  kind: "cli",
  provider: "claude",
  label: "Claude Code",
  badge: "Claude Code",
  detail: "",
  ...over,
})
const openai = engine({
  id: "env:OPENAI_API_KEY",
  kind: "env-key",
  label: "OpenAI",
})
const anthropic = engine({
  id: "env:ANTHROPIC_API_KEY",
  kind: "env-key",
  label: "Anthropic",
})

function mount(first: DesktopLocalEngine) {
  const [current, setCurrent] = createSignal(first)
  let consent!: ReturnType<typeof createExcerptConsent>
  render(() => {
    consent = createExcerptConsent()
    return (
      <AppTranslationProvider>
        <LocalChatDataNotice engine={current()} consent={consent} />
      </AppTranslationProvider>
    )
  })
  return { consent, setCurrent }
}

describe("LocalChatDataNotice", () => {
  beforeEach(() => localStorage.clear())

  const notice = async () =>
    (await screen.findByTestId("local-chat-data-notice")).textContent
  const toggle = async () =>
    fireEvent.click(
      await screen.findByRole("switch", { name: "Include excerpts" })
    )

  it("starts with excerpts off and names the engine", async () => {
    const { consent } = mount(openai)
    expect(await notice()).toContain(
      "Your message and recent chat go to OpenAI. Files on this computer, and earlier replies that used them, are not included."
    )
    expect(consent.allowed(openai.id)).toBe(false)
  })

  it("says what is added when turned on, for that engine only", async () => {
    const { consent, setCurrent } = mount(openai)
    await toggle()
    expect(consent.allowed(openai.id)).toBe(true)
    expect(await notice()).toContain("up to 4 named excerpts")

    setCurrent(anthropic)
    await screen.findByText(/go to Anthropic\. .* are not included\./)
    expect(consent.allowed(anthropic.id)).toBe(false)
  })

  it("never says files stay out of a coding CLI, which can open them", async () => {
    mount(engine({}))
    expect(await notice()).toContain(
      "open files on this computer by itself"
    )
    expect(await notice()).not.toContain("not included")
    await toggle()
    expect(await notice()).toContain(
      "open files on this computer by itself"
    )
  })

  it("follows a choice made in another window and does not undo it", async () => {
    const { consent } = mount(openai)
    await toggle()
    localStorage.setItem("ditto:local-chat-excerpt-engines", "[]")
    // Before the storage event arrives, a change must not restore the old one.
    consent.set(anthropic.id, true)
    await waitFor(() => expect(consent.allowed(openai.id)).toBe(false))
    localStorage.setItem("ditto:local-chat-excerpt-engines", "[]")
    window.dispatchEvent(
      new StorageEvent("storage", { key: "ditto:local-chat-excerpt-engines" })
    )
    await waitFor(() => expect(consent.allowed(anthropic.id)).toBe(false))
  })

  it("treats unreadable saved choices as off", () => {
    localStorage.setItem("ditto:local-chat-excerpt-engines", "{not json")
    expect(mount(openai).consent.allowed(openai.id)).toBe(false)
  })

  it("shows nothing for a model on this computer", () => {
    mount(engine({ id: "ollama:llama3", kind: "ollama", onDevice: true }))
    expect(screen.queryByTestId("local-chat-data-notice")).toBeNull()
  })

  it("offers no excerpts to the Router paid by a hotkey", async () => {
    mount(engine({ id: "gamma", kind: "gamma", label: "Ditto Router" }))
    await screen.findByTestId("local-chat-data-notice")
    expect(screen.queryByRole("switch")).toBeNull()
  })
})
