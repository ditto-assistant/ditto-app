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
import { setInterfaceMotionEnabled } from "@/lib/interfaceMotion"

vi.mock("./InstructionExtensionsSection", () => ({
  default: () => <div data-testid="instruction-settings-placeholder" />,
}))

const mocks = vi.hoisted(() => ({
  locale: "en",
  reducedMotion: false,
  prefersDark: false,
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
  useMediaQuery: (query: string) => () =>
    query === "(prefers-color-scheme: dark)" && mocks.prefersDark,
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
    setInterfaceMotionEnabled(true)
    mocks.locale = "en"
    mocks.reducedMotion = false
    mocks.prefersDark = false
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

  it.each([
    ["light", false, "carbon", "light"],
    ["dark", false, "carbon", "dark"],
    ["system", false, "carbon", "light"],
    ["system", true, "carbon", "dark"],
    ["vermilion-dark", false, "vermilion", "dark"],
    ["tide-light", true, "tide", "light"],
    ["custom", false, "carbon", "light"],
    ["sepia", false, undefined, undefined],
    ["midnight", false, undefined, undefined],
    ["high-contrast", false, undefined, undefined],
  ] as const)(
    "uses the active %s palette in the current-theme chip",
    (theme, prefersDark, palette, mode) => {
      mocks.prefersDark = prefersDark
      mocks.setAppearanceState?.({ theme })
      const { container } = render(() => (
        <PreferencesTabContent onTabChange={mocks.onTabChange} />
      ))
      const chip = container.querySelector(
        ".v2-personalization-current-theme > span"
      )!
      expect(chip).toHaveAttribute("data-preview-tone", theme)
      if (palette) {
        expect(chip).toHaveAttribute("data-ditto-theme", palette)
        expect(chip).toHaveAttribute("data-ditto-mode", mode)
      } else {
        expect(chip).not.toHaveAttribute("data-ditto-theme")
        expect(chip).not.toHaveAttribute("data-ditto-mode")
      }
    }
  )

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

  it("keeps the appearance preview mounted in an optional mobile disclosure", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    const { container } = render(() => (
      <PreferencesTabContent onTabChange={mocks.onTabChange} />
    ))

    const preview = container.querySelector(".v2-personalization-preview-stage")
    const disclosure = preview?.closest("details")
    expect(preview).toBeInTheDocument()
    expect(preview).not.toBeVisible()
    expect(preview).toHaveAttribute("aria-hidden", "true")
    expect(disclosure).not.toHaveAttribute("open")
    disclosure!.open = true
    expect(preview).toBeVisible()
    disclosure!.open = false
    expect(container.querySelector(".v2-personalization-preview-stage")).toBe(
      preview
    )
    expect(
      screen.queryByRole("heading", { name: "Make Ditto feel like yours" })
    ).toBeNull()
    expect(
      screen.getByText("Appearance changes apply immediately.")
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

  it("persists the interface motion preference independently of theme", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    const control = screen.getByRole("switch", { name: "Interface motion" })
    await fireEvent.click(control)
    expect(control).toHaveAttribute("aria-checked", "false")
    expect(localStorage.getItem("ditto-interface-motion")).toBe("reduced")
    expect(document.documentElement.dataset.interfaceMotion).toBe("reduced")
    expect(mocks.setAppearance).not.toHaveBeenCalled()
    await fireEvent.click(control)
    expect(control).toHaveAttribute("aria-checked", "true")
  })

  it("never lets the app motion toggle override device reduced motion", () => {
    mocks.reducedMotion = true
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    const control = screen.getByRole("switch", { name: "Interface motion" })
    expect(control).toBeDisabled()
    expect(control).toHaveAttribute("aria-checked", "false")
    expect(screen.getByText(/device requests reduced motion/)).toBeVisible()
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
