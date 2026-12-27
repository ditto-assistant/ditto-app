import { fireEvent, render, screen } from "@solidjs/testing-library"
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
const codex = engine({ id: "cli:codex", label: "Codex" })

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

  it("starts with excerpts off and names the engine", async () => {
    const { consent } = mount(engine({}))
    const notice = await screen.findByTestId("local-chat-data-notice")
    expect(notice.textContent).toContain(
      "Your message and recent chat go to Claude Code. Files and coding chats on this computer are not included."
    )
    expect(consent.allowed("cli:claude")).toBe(false)
  })

  it("says what is added when turned on, for that engine only", async () => {
    const { consent, setCurrent } = mount(engine({}))
    await fireEvent.click(
      await screen.findByRole("switch", { name: "Include excerpts" })
    )
    expect(consent.allowed("cli:claude")).toBe(true)
    expect(
      (await screen.findByTestId("local-chat-data-notice")).textContent
    ).toContain("up to 4 excerpts")

    setCurrent(codex)
    await screen.findByText(/go to Codex\. .* are not included\./)
    expect(consent.allowed("cli:codex")).toBe(false)
    // Kept for the next window, still for that engine alone.
    const next = createExcerptConsent()
    expect(next.allowed("cli:claude")).toBe(true)
    expect(next.allowed("cli:codex")).toBe(false)
  })

  it("treats unreadable saved choices as off", () => {
    localStorage.setItem("ditto:local-chat-excerpt-engines", "{not json")
    expect(createExcerptConsent().allowed("cli:claude")).toBe(false)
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
