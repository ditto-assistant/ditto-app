import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PreferencesTabContent from "./PreferencesTabContent"

vi.mock("./InstructionExtensionsSection", () => ({
  default: () => <div data-testid="instruction-settings-placeholder" />,
}))

const mocks = vi.hoisted(() => ({
  locale: "en",
  reducedMotion: false,
  enterKeyPending: false,
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  onTabChange: vi.fn(),
  setAppearance: vi.fn(),
  resetAppearance: vi.fn(),
  resetAppearanceState: undefined as undefined | (() => void),
  setAppearanceState: undefined as
    | undefined
    | ((patch: Record<string, unknown>) => void),
  setEnterKeyBehavior: vi.fn(),
  setLocale: vi.fn(),
  showConfirmationDialog: vi.fn(),
}))

vi.mock("@/components/appearance-provider", async () => {
  const { createSignal } = await import("solid-js")
  const { DEFAULT_APPEARANCE } = await import("@/lib/appearance")
  const [appearance, setAppearanceSignal] = createSignal(DEFAULT_APPEARANCE)

  mocks.resetAppearanceState = () => setAppearanceSignal(DEFAULT_APPEARANCE)
  mocks.setAppearanceState = (patch) =>
    setAppearanceSignal((current) => ({ ...current, ...patch }))

  return {
    useAppearance: () => ({
      appearance,
      setAppearance: (patch: Partial<typeof DEFAULT_APPEARANCE>) => {
        mocks.setAppearance(patch)
        setAppearanceSignal((current) => ({
          ...current,
          ...patch,
          userChat: patch.userChat
            ? { ...current.userChat, ...patch.userChat }
            : current.userChat,
          agentChat: patch.agentChat
            ? { ...current.agentChat, ...patch.agentChat }
            : current.agentChat,
        }))
      },
      resetAppearance: () => {
        mocks.resetAppearance()
        setAppearanceSignal(DEFAULT_APPEARANCE)
      },
    }),
  }
})

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useEnterKeyBehavior", () => ({
  useEnterKeyBehavior: () => ({
    enterKeyBehavior: () => "send",
    setEnterKeyBehavior: mocks.setEnterKeyBehavior,
    get isPending() {
      return mocks.enterKeyPending
    },
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => false,
  useReducedMotion: () => () => mocks.reducedMotion,
}))

vi.mock("@/i18n", async () => {
  const actual = await vi.importActual<typeof import("@/i18n")>("@/i18n")
  return {
    ...actual,
    useAppLocale: () => ({
      t: (value: string) => value,
      locale: () => mocks.locale,
      setLocale: mocks.setLocale,
      sourceLocale: "en",
      availableLocales: () => ["en", "es", "fr"],
    }),
  }
})

describe("PreferencesTabContent", () => {
  beforeEach(() => {
    mocks.locale = "en"
    mocks.reducedMotion = false
    mocks.enterKeyPending = false
    mocks.requestSettings.mockClear()
    mocks.setSettingsSurfaceTab.mockClear()
    mocks.onTabChange.mockClear()
    mocks.setAppearance.mockClear()
    mocks.resetAppearance.mockClear()
    mocks.setEnterKeyBehavior.mockClear()
    mocks.setLocale.mockClear()
    mocks.showConfirmationDialog.mockClear()
    mocks.resetAppearanceState?.()
  })

  afterEach(() => {
    cleanup()
  })

  it("keeps System, Light, and Dark as the primary visual theme choices", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    const themes = within(screen.getByRole("radiogroup", { name: "Theme" }))
    expect(themes.getByRole("radio", { name: /System/ })).toHaveAttribute(
      "tabindex",
      "0"
    )
    expect(themes.getByRole("radio", { name: "Light" })).toBeInTheDocument()
    expect(themes.getByRole("radio", { name: "Dark" })).toBeInTheDocument()
    expect(themes.queryByRole("radio", { name: "Sepia" })).toBeNull()

    await fireEvent.click(themes.getByRole("radio", { name: "Dark" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ theme: "dark" })
  })

  it("keeps advanced themes and the custom palette behind More themes", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    const moreThemes = screen.getByText("More themes").closest("details")
    expect(moreThemes).not.toHaveAttribute("open")

    await fireEvent.click(screen.getByText("More themes").closest("summary")!)
    expect(moreThemes).toHaveAttribute("open")

    const advanced = within(
      screen.getByRole("radiogroup", { name: "Advanced themes" })
    )
    await fireEvent.click(advanced.getByRole("radio", { name: "Sepia" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ theme: "sepia" })

    await fireEvent.click(advanced.getByRole("radio", { name: "Custom" }))
    expect(screen.getByRole("group", { name: "Custom palette" })).toBeVisible()
    const accent = screen.getByLabelText("Accent")
    expect(accent).toHaveAttribute("type", "color")
    await fireEvent.input(accent, { target: { value: "#123456" } })
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({
      customPalette: { "--accent": "#123456" },
    })
  })

  it("moves and selects theme radios with arrows, Home, and End", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    const themes = within(screen.getByRole("radiogroup", { name: "Theme" }))
    const system = themes.getByRole("radio", { name: /System/ })
    system.focus()

    await fireEvent.keyDown(system, { key: "ArrowRight" })
    expect(themes.getByRole("radio", { name: /Light/ })).toHaveFocus()
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ theme: "light" })

    await fireEvent.keyDown(themes.getByRole("radio", { name: /Light/ }), {
      key: "End",
    })
    expect(themes.getByRole("radio", { name: /Dark/ })).toHaveFocus()
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ theme: "dark" })

    await fireEvent.keyDown(themes.getByRole("radio", { name: /Dark/ }), {
      key: "Home",
    })
    expect(themes.getByRole("radio", { name: /System/ })).toHaveFocus()
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ theme: "system" })
  })

  it("keeps both theme groups tabbable when selection is in the other group", async () => {
    mocks.setAppearanceState?.({ theme: "custom" })
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    const primary = within(screen.getByRole("radiogroup", { name: "Theme" }))
    const advanced = within(
      screen.getByRole("radiogroup", { name: "Advanced themes" })
    )

    expect(primary.getByRole("radio", { name: /System/ })).toHaveAttribute(
      "tabindex",
      "0"
    )
    expect(advanced.getByRole("radio", { name: "Custom" })).toHaveAttribute(
      "tabindex",
      "0"
    )

    await fireEvent.click(primary.getByRole("radio", { name: /System/ }))

    expect(primary.getByRole("radio", { name: /System/ })).toHaveAttribute(
      "tabindex",
      "0"
    )
    expect(
      advanced.getByRole("radio", { name: "Carbon light" })
    ).toHaveAttribute("tabindex", "0")
  })

  it("keeps the realistic appearance preview visible at a mobile width", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    const { container } = render(() => (
      <PreferencesTabContent onTabChange={mocks.onTabChange} />
    ))

    expect(screen.getByText("Appearance preview")).toBeVisible()
    const preview = container.querySelector(".v2-personalization-preview-stage")
    expect(preview).toBeVisible()
    expect(preview).toHaveAttribute("aria-hidden", "true")
    expect(preview?.closest("details")).toBeNull()
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull()
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Make Ditto feel like yours",
      })
    ).toBeVisible()
  })

  it("keeps language and Enter behavior as working controls", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    await fireEvent.change(screen.getByLabelText("App language"), {
      target: { value: "es" },
    })
    expect(mocks.setLocale).toHaveBeenCalledWith("es")

    const enter = within(
      screen.getByRole("radiogroup", { name: "Enter key behavior" })
    )
    await fireEvent.click(
      enter.getByRole("radio", { name: "Enter starts a line" })
    )
    expect(mocks.setEnterKeyBehavior).toHaveBeenCalledWith("newline")
    expect(screen.getByRole("status")).toHaveTextContent(
      "Enter key behavior changed on this device"
    )
    expect(screen.getByRole("status")).not.toHaveTextContent(/saved|updated/i)
  })

  it("keeps density, radius, font size, and text spacing persisted", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    await fireEvent.click(screen.getByRole("radio", { name: "Compact" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ density: "compact" })

    await fireEvent.click(screen.getByRole("radio", { name: "Rounded" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ radius: "rounded" })

    await fireEvent.click(screen.getByRole("radio", { name: "Large" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({
      fontSize: "large",
      textScale: 1.15,
    })

    await fireEvent.click(screen.getByRole("radio", { name: "Relaxed" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({
      textSpacing: "relaxed",
    })
  })

  it("switches Voice and Models inside Settings without leaving the surface", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Read-aloud voice" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "AI models" }))

    expect(mocks.onTabChange).toHaveBeenNthCalledWith(1, "voice")
    expect(mocks.onTabChange).toHaveBeenNthCalledWith(2, "models")
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
    expect(mocks.requestSettings).not.toHaveBeenCalled()
    expect(screen.queryByText(/response length/i)).toBeNull()
    expect(screen.queryByText(/^tone$/i)).toBeNull()
  })

  it("reports reduced motion as device-controlled read-only truth", () => {
    mocks.reducedMotion = true
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    expect(screen.getByText("Reduced")).toBeVisible()
    expect(screen.getByText("Controlled by your device")).toBeVisible()
    expect(screen.queryByRole("switch")).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(screen.queryByText(/^Haptics$/i)).toBeNull()
    expect(screen.queryByText(/^Sounds$/i)).toBeNull()
  })

  it("routes the Accessibility shortcut to the one High contrast radio", async () => {
    render(() => (
      <>
        <button
          type="button"
          class="v2-personalization-advanced-theme"
          data-value="high-contrast"
        >
          Decoy outside advanced appearance
        </button>
        <PreferencesTabContent onTabChange={mocks.onTabChange} />
      </>
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Review High contrast" })
    )

    const highContrast = screen.getByRole("radio", { name: "High contrast" })
    await waitFor(() => expect(highContrast).toHaveFocus())
    expect(
      screen.getByRole("button", { name: "Decoy outside advanced appearance" })
    ).not.toHaveFocus()
    expect(highContrast.closest("details")).toHaveAttribute("open")
    expect(
      screen.getAllByRole("radio", { name: "High contrast" })
    ).toHaveLength(1)
  })

  it("confirms before resetting and announces the completed reset", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Reset appearance and layout" })
    )
    expect(mocks.resetAppearance).not.toHaveBeenCalled()
    expect(mocks.showConfirmationDialog).toHaveBeenCalledTimes(1)

    const config = mocks.showConfirmationDialog.mock.calls[0][0]
    expect(config.title).toBe("Reset appearance and layout?")
    config.onConfirm()

    expect(mocks.resetAppearance).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Appearance and layout reset to defaults"
      )
    )
  })
})
