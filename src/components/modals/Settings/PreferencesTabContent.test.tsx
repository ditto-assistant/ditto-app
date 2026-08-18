import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PreferencesTabContent from "./PreferencesTabContent"

const mocks = vi.hoisted(() => ({
  isDesktop: true,
  setAppearance: vi.fn(),
  resetAppearance: vi.fn(),
  setEnterKeyBehavior: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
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
    mocks.isDesktop = true
    mocks.setAppearance.mockClear()
    mocks.resetAppearance.mockClear()
    mocks.setEnterKeyBehavior.mockClear()
  })

  afterEach(() => {
    cleanup()
  })

  it("offers neutral themes without retired color or type controls", async () => {
    render(() => <PreferencesTabContent />)

    const themes = within(screen.getByRole("radiogroup", { name: "Theme" }))
    expect(themes.getByRole("radio", { name: "System" })).toBeInTheDocument()
    expect(themes.getByRole("radio", { name: "Light" })).toBeInTheDocument()
    expect(themes.getByRole("radio", { name: "Dark" })).toBeInTheDocument()
    expect(
      screen.queryByRole("radiogroup", { name: "Accent color" })
    ).toBeNull()
    expect(
      screen.queryByRole("radiogroup", { name: "Interface font" })
    ).toBeNull()

    await fireEvent.click(themes.getByRole("radio", { name: "Dark" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ theme: "dark" })
  })

  it("offers sepia and selects it", async () => {
    render(() => <PreferencesTabContent />)

    const themes = within(screen.getByRole("radiogroup", { name: "Theme" }))
    await fireEvent.click(themes.getByRole("radio", { name: "Sepia" }))
    expect(mocks.setAppearance).toHaveBeenLastCalledWith({ theme: "sepia" })
  })

  it("collapses the live preview behind one control on mobile", () => {
    mocks.isDesktop = false
    const { container } = render(() => <PreferencesTabContent />)

    expect(screen.getByText("Preview changes")).toBeVisible()
    expect(
      container.querySelector(".v2-interface-preview-details")
    ).not.toHaveAttribute("open")
  })
})
