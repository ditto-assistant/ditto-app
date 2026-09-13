import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PreferencesTabContent from "./PreferencesTabContent"

vi.mock("./InstructionExtensionsSection", () => ({
  default: () => <div data-testid="instruction-settings-placeholder" />,
}))

const mocks = vi.hoisted(() => ({
  setAppearance: vi.fn(),
  resetAppearance: vi.fn(),
  setEnterKeyBehavior: vi.fn(),
}))

vi.mock("@/components/appearance-provider", async () => {
  const { createSignal } = await import("solid-js")
  const { DEFAULT_APPEARANCE } = await import("@/lib/appearance")
  const [appearance, setAppearanceSignal] = createSignal(DEFAULT_APPEARANCE)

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
      resetAppearance: mocks.resetAppearance,
    }),
  }
})

vi.mock("@/hooks/useEnterKeyBehavior", () => ({
  useEnterKeyBehavior: () => ({
    enterKeyBehavior: () => "send",
    setEnterKeyBehavior: mocks.setEnterKeyBehavior,
    isPending: false,
  }),
}))

describe("PreferencesTabContent", () => {
  beforeEach(() => {
    mocks.setAppearance.mockClear()
    mocks.resetAppearance.mockClear()
    mocks.setEnterKeyBehavior.mockClear()
  })

  afterEach(() => {
    cleanup()
  })

  it("keeps preset swatches fixed and clears swatch selection after slider input", () => {
    render(() => <PreferencesTabContent />)

    const accentChoices = within(
      screen.getByRole("radiogroup", { name: "Accent color" })
    )
    const defaultSwatch = accentChoices.getByRole("radio", {
      name: "Default",
    })
    expect(defaultSwatch).toHaveAttribute("aria-checked", "true")
    expect(defaultSwatch.getAttribute("style")).toContain("75")
    expect(accentChoices.queryByRole("radio", { name: "Custom" })).toBeNull()
    const amberSwatch = accentChoices.getByRole("radio", { name: "Amber" })

    fireEvent.input(screen.getByLabelText("Accent hue"), {
      target: { value: "60" },
    })

    expect(mocks.setAppearance).toHaveBeenLastCalledWith({
      accent: { hue: 60 },
    })
    expect(defaultSwatch).toHaveAttribute("aria-checked", "false")
    expect(defaultSwatch.getAttribute("style")).toContain("75")
    expect(amberSwatch).toHaveAttribute("aria-checked", "false")
    expect(accentChoices.queryByRole("radio", { name: "Custom" })).toBeNull()

    fireEvent.click(amberSwatch)
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({
      accent: { hue: 60 },
    })
    expect(amberSwatch).toHaveAttribute("aria-checked", "true")

    fireEvent.input(screen.getByLabelText("Accent hue"), {
      target: { value: "60" },
    })

    expect(amberSwatch).toHaveAttribute("aria-checked", "false")
  })
})
