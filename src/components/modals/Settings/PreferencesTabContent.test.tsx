import { createSignal, flush } from "solid-js"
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
  enterKeyPending: (): boolean => false,
  remoteControlPending: (): boolean => false,
  promptAutocompleteAvailable: false,
  promptAutocompleteEnabled: true,
  promptAutocompleteReady: true,
  promptAutocompleteTeeOnly: false,
  promptAutocompletePending: false,
  setPromptAutocomplete: vi.fn(),
  setInline: vi.fn(),
  remoteControlMode: "queue" as "queue" | "steer",
  remoteControlReady: true,
  setRemoteControlMode: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  onTabChange: vi.fn(),
  setAppearance: vi.fn(),
  resetAppearance: vi.fn(),
  resetAppearanceState: undefined as undefined | (() => void),
  setAppearanceState: undefined as
    | undefined
    | ((patch: Record<string, unknown>) => void),
  savePreferences: vi.fn(),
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
        flush()
      },
      setCustomPaletteColor: (key: string, value: string) => {
        mocks.setAppearance({
          customPalette: {
            ...(appearance().customPalette ?? {}),
            [key]: value,
          },
        })
        setAppearanceSignal((current) => ({
          ...current,
          customPalette: { ...(current.customPalette ?? {}), [key]: value },
        }))
        flush()
      },
      resetAppearance: () => {
        mocks.resetAppearance()
        setAppearanceSignal(DEFAULT_APPEARANCE)
        flush()
      },
    }),
  }
})

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isPending: false,
    isSuccess: true,
    data: { preferences: { enterKeyBehavior: "send" } },
  }),
  useUserPreferences: () => ({
    mutate: mocks.savePreferences,
    get isPending() {
      return mocks.enterKeyPending()
    },
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.promptAutocompleteAvailable,
}))

vi.mock("@/hooks/usePromptAutocompletePreference", () => ({
  useInlineCompletion: () => ({
    enabled: () => true,
    setEnabled: mocks.setInline,
  }),
  usePromptAutocompletePreference: () => ({
    enabled: () => mocks.promptAutocompleteEnabled,
    ready: () => mocks.promptAutocompleteReady,
    teeOnly: () => mocks.promptAutocompleteTeeOnly,
    isPending: () => mocks.promptAutocompletePending,
    setEnabled: mocks.setPromptAutocomplete,
  }),
}))

vi.mock("@/hooks/useRemoteControlDeliveryPreference", () => ({
  useRemoteControlDeliveryPreference: () => ({
    mode: () => mocks.remoteControlMode,
    ready: () => mocks.remoteControlReady,
    isPending: () => mocks.remoteControlPending(),
    setMode: mocks.setRemoteControlMode,
  }),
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
    setInterfaceMotionEnabled(true)
    flush()
    mocks.locale = "en"
    mocks.reducedMotion = false
    mocks.enterKeyPending = () => false
    mocks.remoteControlPending = () => false
    mocks.promptAutocompleteAvailable = false
    mocks.promptAutocompleteTeeOnly = false
    mocks.promptAutocompleteEnabled = true
    mocks.promptAutocompleteReady = true
    mocks.promptAutocompletePending = false
    mocks.setPromptAutocomplete.mockReset()
    mocks.setPromptAutocomplete.mockResolvedValue(undefined)
    mocks.remoteControlMode = "queue"
    mocks.remoteControlReady = true
    mocks.setRemoteControlMode.mockReset()
    mocks.setRemoteControlMode.mockResolvedValue(undefined)
    mocks.requestSettings.mockClear()
    mocks.setSettingsSurfaceTab.mockClear()
    mocks.onTabChange.mockClear()
    mocks.setAppearance.mockClear()
    mocks.resetAppearance.mockClear()
    mocks.savePreferences
      .mockReset()
      .mockResolvedValue({ preferences: { enterKeyBehavior: "newline" } })
    mocks.setLocale.mockClear()
    mocks.showConfirmationDialog.mockClear()
    mocks.resetAppearanceState?.()
  })

  afterEach(() => {
    cleanup()
    localStorage.removeItem("ditto-enter-key-behavior")
  })

  it("hides prompt autocomplete before rollout access is granted", () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    expect(
      screen.queryByRole("switch", { name: "Suggest my next message" })
    ).toBeNull()
  })

  it("explains credit use and persists an autocomplete opt-out", async () => {
    mocks.promptAutocompleteAvailable = true
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    const toggle = screen.getByRole("switch", {
      name: "Suggest my next message",
    })
    expect(toggle).toHaveAttribute("aria-checked", "true")
    expect(
      screen.getByText(/Suggestions use credits. Saved to your account/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /What you type is sent to AI providers while you type, before you press Send.* Saved on this device/
      )
    ).toBeInTheDocument()
    const inline = screen.getByRole("switch", {
      name: "Finish my sentence",
    })
    expect(inline).toHaveAttribute("aria-checked", "true")
    fireEvent.click(inline)
    expect(mocks.setInline).toHaveBeenCalledWith(false)
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(mocks.setPromptAutocomplete).toHaveBeenCalledExactlyOnceWith(false)
    )
  })

  it("shows suggestions as off in TEE-only mode", () => {
    mocks.promptAutocompleteAvailable = true
    mocks.promptAutocompleteTeeOnly = true
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    const toggle = screen.getByRole("switch", {
      name: "Suggest my next message",
    })
    expect(toggle).toBeDisabled()
    expect(toggle).toHaveAttribute("aria-checked", "false")
    expect(screen.getByText(/Off while TEE-only mode is on/)).toBeVisible()
    expect(
      screen.queryByRole("switch", { name: "Finish my sentence" })
    ).toBeNull()
  })

  it("disables autocomplete changes until the account preference is loaded", () => {
    mocks.promptAutocompleteAvailable = true
    mocks.promptAutocompleteReady = false
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    expect(
      screen.getByRole("switch", { name: "Suggest my next message" })
    ).toBeDisabled()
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

  it("says which picks aren't used because text would disappear", async () => {
    mocks.setAppearanceState?.({
      theme: "custom",
      customPalette: { "--background": "#ffffff" },
    })
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    expect(screen.queryByText(/isn't using them as picked/)).toBeNull()

    await fireEvent.input(screen.getByLabelText("Text"), {
      target: { value: "#fefefe" },
    })
    expect(screen.getByText(/isn't using them as picked: Text$/)).toBeVisible()
    // The pick itself stays in the picker, ready for a background to suit it.
    expect(screen.getByLabelText("Text")).toHaveValue("#fefefe")
  })

  it("edits one palette colour at a time and shows defaults for invalid values", async () => {
    mocks.setAppearanceState?.({
      theme: "custom",
      customPalette: { "--background": "not-a-color", "--border": "#607080" },
    })
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    await fireEvent.click(screen.getByText("More themes").closest("summary")!)

    expect(screen.getByLabelText("Background")).toHaveValue("#f7f7f8")
    expect(screen.getByLabelText("Border")).toHaveValue("#607080")

    await fireEvent.input(screen.getByLabelText("Muted"), {
      target: { value: "#445566" },
    })
    await fireEvent.input(screen.getByLabelText("Accent"), {
      target: { value: "#667788" },
    })
    expect(screen.getByLabelText("Muted")).toHaveValue("#445566")
    expect(screen.getByLabelText("Accent")).toHaveValue("#667788")
    expect(screen.getByLabelText("Border")).toHaveValue("#607080")
    expect(screen.getByLabelText("Text")).toHaveValue("#2a2a2c")
  })

  it("moves and selects theme radios with arrows, Home, and End", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)

    const themes = within(screen.getByRole("radiogroup", { name: "Theme" }))
    const system = themes.getByRole("radio", { name: /System/ })
    system.focus()

    expect(
      await fireEvent.keyDown(system, { key: "ArrowRight", altKey: true })
    ).toBe(true)
    expect(mocks.setAppearance).not.toHaveBeenCalled()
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

    const preview = container.querySelector(".personalization-preview-stage")
    const disclosure = preview?.closest("details")
    expect(preview).toBeInTheDocument()
    expect(preview).not.toBeVisible()
    expect(preview).toHaveAttribute("aria-hidden", "true")
    expect(disclosure).not.toHaveAttribute("open")
    disclosure!.open = true
    expect(preview).toBeVisible()
    disclosure!.open = false
    expect(container.querySelector(".personalization-preview-stage")).toBe(
      preview
    )
    expect(
      screen.queryByRole("heading", { name: "Make Ditto feel like yours" })
    ).toBeNull()
    expect(
      screen.getByText("Appearance changes apply immediately.")
    ).toBeVisible()
  })

  it("does not announce a completed Enter change during a save", () => {
    mocks.enterKeyPending = () => true
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    expect(screen.getByRole("status")).not.toHaveTextContent(/changed/i)
  })

  it.each([
    [
      "Enter sends",
      "Enter starts a line",
      "enterKeyPending",
      "savePreferences",
    ],
    [
      "Send normally",
      "Send now",
      "remoteControlPending",
      "setRemoteControlMode",
    ],
  ] as const)(
    "keeps focus on %s group choices and blocks repeated saves while pending",
    async (first, second, pendingKey, saveKey) => {
      const [pending, setPending] = createSignal(false)
      mocks[pendingKey] = pending
      const save = Promise.withResolvers<void>()
      mocks[saveKey].mockImplementation(() => {
        setPending(true)
        return save.promise
      })
      render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
      const initial = screen.getByRole("radio", { name: first })
      const target = screen.getByRole("radio", { name: second })
      initial.focus()
      await fireEvent.keyDown(initial, { key: "ArrowRight" })
      flush()
      const status = screen.getByRole("status")
      expect(status).toHaveAttribute("aria-live", "polite")
      expect(status).toHaveTextContent("Saving…")
      // Native disabled would blur the radio in a browser.
      expect.soft(target).toBeEnabled()
      expect.soft(target).toHaveAttribute("aria-disabled", "true")
      expect.soft(target).toHaveFocus()
      await fireEvent.keyDown(target, { key: "ArrowLeft" })
      await fireEvent.click(initial)
      expect.soft(mocks[saveKey]).toHaveBeenCalledOnce()
      expect.soft(target).toHaveFocus()

      // A user can Tab away before the response arrives.
      const elsewhere = screen.getByLabelText("App language")
      elsewhere.focus()
      save.resolve()
      await save.promise
      setPending(false)
      flush()
      expect(status).not.toHaveTextContent("Saving…")
      expect(elsewhere).toHaveFocus()
      expect(target).not.toHaveAttribute("aria-disabled", "true")
      await fireEvent.click(target)
      expect(mocks[saveKey]).toHaveBeenCalledTimes(2)
    }
  )

  it("keeps the confirmed Enter behavior after a rejected save", async () => {
    const save = Promise.withResolvers<never>()
    mocks.savePreferences.mockReturnValueOnce(save.promise)
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    const group = within(
      screen.getByRole("radiogroup", { name: "Enter key behavior" })
    )
    await fireEvent.click(
      group.getByRole("radio", { name: "Enter starts a line" })
    )
    expect(mocks.savePreferences).toHaveBeenCalledOnce()
    save.reject(new Error("offline"))
    await expect(save.promise).rejects.toThrow("offline")
    flush()
    expect
      .soft(screen.getByRole("status"))
      .not.toHaveTextContent(/Enter key behavior changed/i)
    expect.soft(localStorage.getItem("ditto-enter-key-behavior")).toBe("send")
    expect(group.getByRole("radio", { name: "Enter sends" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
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
    expect(mocks.savePreferences).toHaveBeenCalledWith({
      enterKeyBehavior: "newline",
    })
    expect(localStorage.getItem("ditto-enter-key-behavior")).toBe("newline")
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Enter key behavior changed on this device"
      )
    )
    expect(screen.getByRole("status")).not.toHaveTextContent(/saved|updated/i)
  })

  it("saves the Remote Control default to the account, normal send first", async () => {
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    const group = within(
      screen.getByRole("radiogroup", { name: "Remote Control default" })
    )
    expect(group.getByRole("radio", { name: "Send normally" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    await fireEvent.click(group.getByRole("radio", { name: "Send now" }))
    expect(mocks.setRemoteControlMode).toHaveBeenCalledExactlyOnceWith("steer")
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Remote Control default updated"
      )
    )
  })

  it("shows no Remote Control default until the account preference loads", () => {
    mocks.remoteControlReady = false
    render(() => <PreferencesTabContent onTabChange={mocks.onTabChange} />)
    const group = within(
      screen.getByRole("radiogroup", { name: "Remote Control default" })
    )
    for (const radio of group.getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-checked", "false")
      expect(radio).toBeDisabled()
    }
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
          class="personalization-advanced-theme"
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

    // The click handler has no reactive owner; content built there with <T>
    // throws NoOwnerError in production Solid and only warns in dev.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await fireEvent.click(
      screen.getByRole("button", { name: "Reset appearance and layout" })
    )
    const ownerless = warn.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("NO_OWNER"))
    )
    warn.mockRestore()
    expect(ownerless).toEqual([])
    expect(mocks.resetAppearance).not.toHaveBeenCalled()
    expect(mocks.showConfirmationDialog).toHaveBeenCalledTimes(1)

    const config = mocks.showConfirmationDialog.mock.calls[0][0]
    expect(config.title).toBe("Reset appearance and layout?")
    expect(config.content).toBeTypeOf("function")
    config.onConfirm()

    expect(mocks.resetAppearance).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Appearance and layout reset to defaults"
      )
    )
  })
})
