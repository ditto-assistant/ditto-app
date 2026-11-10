import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useCameraAvailability", () => ({
  useCameraAvailability: () => ({ info: () => ({ hasCamera: true }) }),
}))
vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({ isMobile: true, isTablet: false }),
  isNativePlatform: () => false,
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))
vi.mock("@/components/shell/Brand", () => ({ BrandIcon: () => <svg /> }))

// Keep the real Kobalte primitives: a native-button stub synthesizes clicks on
// keyboard activation, whereas a menu item invokes its selection callback.
import { ComposerAttachMenu } from "./ComposerAttachMenu"

afterEach(() => vi.restoreAllMocks())

const inputs = {
  camera: 'input[capture="environment"]',
  gallery: 'input[accept="image/*"]:not([capture])',
  files: 'input[type="file"]:not([accept])',
} as const

const openMenu = async () => {
  fireEvent.pointerDown(screen.getByTestId("composer-attach"), {
    button: 0,
    pointerType: "mouse",
  })
  await screen.findByTestId("composer-attach-files")
}

describe("ComposerAttachMenu with real menu primitives", () => {
  for (const source of ["camera", "gallery", "files"] as const) {
    for (const activation of ["Enter", " ", "pointer"] as const) {
      it(`opens ${source} once with ${activation}`, async () => {
        render(() => <ComposerAttachMenu onFiles={vi.fn()} />)
        const input = document.querySelector<HTMLInputElement>(inputs[source])!
        const openPicker = vi.spyOn(input, "click").mockImplementation(() => {})
        await openMenu()
        const item = screen.getByTestId(`composer-attach-${source}`)
        if (activation === "pointer") {
          fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
          fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
          fireEvent.click(item)
        } else {
          item.focus()
          fireEvent.keyDown(item, { key: activation })
          fireEvent.keyUp(item, { key: activation })
        }
        expect(openPicker).toHaveBeenCalledOnce()
      })
    }
  }

  it.each(["Enter", " ", "pointer"])(
    "keeps a disabled files source blocked with %s",
    async (activation) => {
      render(() => (
        <ComposerAttachMenu
          onFiles={vi.fn()}
          sourceDisabledReason={(source) =>
            source === "files" ? "Files are unavailable" : undefined
          }
        />
      ))
      const input = document.querySelector<HTMLInputElement>(inputs.files)!
      const openPicker = vi.spyOn(input, "click").mockImplementation(() => {})
      await openMenu()
      const item = screen.getByTestId("composer-attach-files")
      if (activation === "pointer") {
        fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
        fireEvent.click(item)
      } else fireEvent.keyDown(item, { key: activation })
      expect(openPicker).not.toHaveBeenCalled()
    }
  )
})
