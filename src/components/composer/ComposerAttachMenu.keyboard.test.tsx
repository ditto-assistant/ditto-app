import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu"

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

afterEach(() => {
  document.body.classList.remove("kb-open", "ios-keyboard-open")
  vi.restoreAllMocks()
})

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

  const afterPaint = () =>
    new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )

  it.each(["kb-open", "ios-keyboard-open"])(
    "keeps composer textarea focus open across touch tap, toggle, and close while %s is active",
    async (keyboardClass) => {
      document.body.classList.add(keyboardClass)
      const [recall, setRecall] = createSignal(true)
      const onCloseAutoFocus = vi.fn()
      render(() => (
        <>
          <textarea data-testid="composer-field" aria-label="Message Ditto" />
          <ComposerAttachMenu
            onFiles={vi.fn()}
            onCloseAutoFocus={onCloseAutoFocus}
          >
            <DropdownMenuCheckboxItem
              checked={recall()}
              onChange={setRecall}
              data-testid="composer-recall-toggle"
            >
              Automatic recall
            </DropdownMenuCheckboxItem>
          </ComposerAttachMenu>
        </>
      ))

      const textarea = screen.getByTestId("composer-field")
      const trigger = screen.getByTestId("composer-attach")
      const onBlur = vi.fn()
      textarea.addEventListener("blur", onBlur)
      textarea.focus()
      expect(textarea).toHaveFocus()

      // Open via touch tap (preventDefault keeps browser from moving focus
      // to the trigger button on compatibility mousedown).
      const pointerDown = new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: "touch",
      })
      trigger.dispatchEvent(pointerDown)
      expect(pointerDown.defaultPrevented).toBe(true)

      const mouseDown = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
      })
      trigger.dispatchEvent(mouseDown)
      expect(mouseDown.defaultPrevented).toBe(true)

      fireEvent.pointerUp(trigger, { button: 0, pointerType: "touch" })
      fireEvent.click(trigger)

      const toggle = await screen.findByTestId("composer-recall-toggle")
      // Let Kobalte's deferred tryAutoFocus (setTimeout 0) and afterPaint run.
      await afterPaint()
      expect(textarea).toHaveFocus()
      expect(onBlur).not.toHaveBeenCalled()

      // Tapping a stay-open checkbox item inside the menu must also avoid
      // stealing focus from the composer textarea.
      fireEvent.pointerDown(toggle, { button: 0, pointerType: "touch" })
      const itemMouseDown = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
      })
      toggle.dispatchEvent(itemMouseDown)
      expect(itemMouseDown.defaultPrevented).toBe(true)
      fireEvent.pointerUp(toggle, { button: 0, pointerType: "touch" })
      fireEvent.click(toggle)
      flush()
      expect(recall()).toBe(false)
      expect(textarea).toHaveFocus()

      // Tapping the + trigger again closes the menu without pulling focus onto
      // the trigger button.
      fireEvent.pointerDown(trigger, { button: 0, pointerType: "touch" })
      fireEvent.pointerUp(trigger, { button: 0, pointerType: "touch" })
      fireEvent.click(trigger)
      await waitFor(() =>
        expect(screen.queryByTestId("composer-attach-files")).toBeNull()
      )
      await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledOnce(), {
        timeout: 500,
      })
      await afterPaint()
      expect(textarea).toHaveFocus()
      expect(onBlur).not.toHaveBeenCalled()
    }
  )

  it("drops leftover composer focus on touch tap when the soft keyboard is closed", async () => {
    render(() => (
      <>
        <textarea data-testid="composer-field" aria-label="Message Ditto" />
        <ComposerAttachMenu onFiles={vi.fn()} />
      </>
    ))

    const textarea = screen.getByTestId("composer-field")
    const trigger = screen.getByTestId("composer-attach")
    // Android Chrome keeps DOM focus in the composer after Gboard is dismissed
    // (no kb-open / ios-keyboard-open class on body).
    textarea.focus()
    expect(textarea).toHaveFocus()

    const pointerDown = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerType: "touch",
    })
    trigger.dispatchEvent(pointerDown)
    expect(pointerDown.defaultPrevented).toBe(false)
    expect(textarea).not.toHaveFocus()

    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    })
    trigger.dispatchEvent(mouseDown)
    expect(mouseDown.defaultPrevented).toBe(false)

    fireEvent.pointerUp(trigger, { button: 0, pointerType: "touch" })
    fireEvent.click(trigger)

    const menu = await screen.findByRole("menu")
    await afterPaint()
    expect(textarea).not.toHaveFocus()
    await waitFor(() => expect(menu).toHaveFocus(), { timeout: 500 })
  })

  it("drops leftover composer focus if the soft keyboard is dismissed while the menu is open", async () => {
    document.body.classList.add("kb-open")
    const [recall, setRecall] = createSignal(true)
    render(() => (
      <>
        <textarea data-testid="composer-field" aria-label="Message Ditto" />
        <ComposerAttachMenu onFiles={vi.fn()}>
          <DropdownMenuCheckboxItem
            checked={recall()}
            onChange={setRecall}
            data-testid="composer-recall-toggle"
          >
            Automatic recall
          </DropdownMenuCheckboxItem>
        </ComposerAttachMenu>
      </>
    ))

    const textarea = screen.getByTestId("composer-field")
    const trigger = screen.getByTestId("composer-attach")
    textarea.focus()

    // Open menu while the keyboard is open.
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "touch" })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: "touch" })
    fireEvent.click(trigger)
    const toggle = await screen.findByTestId("composer-recall-toggle")
    await afterPaint()
    expect(textarea).toHaveFocus()

    // User dismisses the soft keyboard while the menu stays open; DOM focus
    // remains in the textarea on Android Chrome.
    document.body.classList.remove("kb-open")

    // Tapping an item inside the menu drops that leftover focus instead of
    // keeping it (which would re-show the keyboard).
    fireEvent.pointerDown(toggle, { button: 0, pointerType: "touch" })
    expect(textarea).not.toHaveFocus()
    const itemMouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    })
    toggle.dispatchEvent(itemMouseDown)
    expect(itemMouseDown.defaultPrevented).toBe(false)
    fireEvent.pointerUp(toggle, { button: 0, pointerType: "touch" })
    fireEvent.click(toggle)
    flush()
    expect(recall()).toBe(false)
    expect(textarea).not.toHaveFocus()

    // Re-focus to also cover closing via the + trigger directly after keyboard
    // dismissal without an intermediate item tap.
    textarea.focus()
    const closePointerDown = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerType: "touch",
    })
    trigger.dispatchEvent(closePointerDown)
    expect(closePointerDown.defaultPrevented).toBe(false)
    expect(textarea).not.toHaveFocus()
    fireEvent.pointerUp(trigger, { button: 0, pointerType: "touch" })
    fireEvent.click(trigger)
    await waitFor(() =>
      expect(screen.queryByTestId("composer-attach-files")).toBeNull()
    )
    await afterPaint()
    expect(textarea).not.toHaveFocus()
  })

  it("does not blur the composer when the attach trigger is disabled", () => {
    render(() => (
      <>
        <textarea data-testid="composer-field" aria-label="Message Ditto" />
        <ComposerAttachMenu onFiles={vi.fn()} disabled />
      </>
    ))

    const textarea = screen.getByTestId("composer-field")
    const trigger = screen.getByTestId("composer-attach")
    textarea.focus()
    expect(textarea).toHaveFocus()

    fireEvent.pointerDown(trigger, { button: 0, pointerType: "touch" })
    expect(textarea).toHaveFocus()
  })

  it("moves focus into the menu on desktop mouse click so arrow keys navigate items", async () => {
    render(() => (
      <>
        <textarea data-testid="composer-field" aria-label="Message Ditto" />
        <ComposerAttachMenu onFiles={vi.fn()} />
      </>
    ))

    const textarea = screen.getByTestId("composer-field")
    const trigger = screen.getByTestId("composer-attach")
    textarea.focus()
    expect(textarea).toHaveFocus()

    const pointerDown = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerType: "mouse",
    })
    trigger.dispatchEvent(pointerDown)
    expect(pointerDown.defaultPrevented).toBe(false)

    const menu = await screen.findByRole("menu")
    await waitFor(() => expect(menu).toHaveFocus(), { timeout: 500 })

    fireEvent.keyDown(menu, { key: "ArrowDown" })
    const camera = screen.getByTestId("composer-attach-camera")
    await waitFor(() => expect(camera).toHaveFocus(), { timeout: 500 })
  })

  it("still focuses the menu and restores trigger focus when opened from the keyboard", async () => {
    render(() => (
      <>
        <textarea data-testid="composer-field" aria-label="Message Ditto" />
        <ComposerAttachMenu onFiles={vi.fn()} />
      </>
    ))

    const trigger = screen.getByTestId("composer-attach")
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    fireEvent.keyUp(trigger, { key: "ArrowDown" })

    const camera = await screen.findByTestId("composer-attach-camera")
    await waitFor(() => expect(camera).toHaveFocus(), { timeout: 500 })

    fireEvent.keyDown(camera, { key: "Escape" })
    await waitFor(() => expect(trigger).toHaveFocus(), { timeout: 500 })
  })
})
