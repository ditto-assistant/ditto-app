/**
 * The shared attach control: which doors it offers on which device, and that
 * every door hands its files to one callback.
 */

import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resetStrayInputGuard } from "@/lib/strayInputGuard"

const mocks = vi.hoisted(() => ({
  hasCamera: undefined as unknown as ReturnType<typeof createSignal<boolean>>,
  native: false,
  platform: { isMobile: false, isTablet: false },
}))

vi.mock("@/hooks/useCameraAvailability", () => ({
  useCameraAvailability: () => ({
    info: () => ({ hasCamera: mocks.hasCamera[0]() }),
    refresh: () => Promise.resolve(),
  }),
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => mocks.platform,
  isNativePlatform: () => mocks.native,
}))

// The Kobalte dropdown needs real pointer events to open; the menu's own
// contract (which items, which files, which callback) is what this file is
// about, so the primitives are stubbed the same way SendMessage's suite does.
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: (props: {
    children: JSX.Element
    onOpenChange?: (open: boolean) => void
  }) => (
    <div>
      <button
        data-testid="reopen-menu"
        onClick={() => props.onOpenChange?.(true)}
      />
      {props.children}
    </div>
  ),
  // "close-menu" stands in for Kobalte unmounting the content, which is when
  // it reports onCloseAutoFocus.
  DropdownMenuContent: (props: {
    children: JSX.Element
    onCloseAutoFocus?: (event: Event) => void
  }) => (
    <div>
      {props.children}
      <button
        data-testid="close-menu"
        onClick={() =>
          props.onCloseAutoFocus?.(new Event("focus", { cancelable: true }))
        }
      />
    </div>
  ),
  DropdownMenuItem: (props: {
    children: JSX.Element
    onSelect?: () => void
    disabled?: boolean
    title?: string
    class?: string
    "data-testid"?: string
  }) => (
    <button
      data-testid={props["data-testid"]}
      disabled={props.disabled}
      title={props.title}
      onClick={() => props.onSelect?.()}
    >
      {props.children}
    </button>
  ),
  DropdownMenuTrigger: (props: {
    children: JSX.Element
    disabled?: boolean
    title?: string
    class?: string
    "aria-label"?: string
    "data-testid"?: string
  }) => (
    <button
      data-testid={props["data-testid"]}
      disabled={props.disabled}
      title={props.title}
      aria-label={props["aria-label"]}
    >
      {props.children}
    </button>
  ),
}))

vi.mock("@/components/shell/Brand", () => ({
  BrandIcon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

import {
  CAMERA_AFTER_CLOSE_FALLBACK_MS,
  ComposerAttachMenu,
} from "./ComposerAttachMenu"
import type { JSX } from "@solidjs/web"

const png = (name = "shot.png") =>
  new File(["bytes"], name, { type: "image/png" })

/** Fires a pick on one of the component's hidden inputs. */
const pick = (accept: string | null, files: File[]) => {
  const input = [
    ...document.querySelectorAll<HTMLInputElement>('input[type="file"]'),
  ].find((element) => element.getAttribute("accept") === accept)
  if (!input) throw new Error(`no file input with accept=${accept}`)
  Object.defineProperty(input, "files", { value: files, configurable: true })
  fireEvent.change(input)
  return input
}

afterEach(() => {
  vi.useRealTimers()
  resetStrayInputGuard()
})

beforeEach(() => {
  mocks.hasCamera = createSignal(true)
  mocks.native = false
  mocks.platform = { isMobile: false, isTablet: false }
})

describe("ComposerAttachMenu", () => {
  it("offers camera, photo library and files on a phone", () => {
    mocks.platform = { isMobile: true, isTablet: false }
    render(() => <ComposerAttachMenu onFiles={vi.fn()} />)
    fireEvent.click(screen.getByTestId("composer-attach"))

    expect(screen.getByTestId("composer-attach-camera")).toBeInTheDocument()
    expect(screen.getByTestId("composer-attach-gallery")).toBeInTheDocument()
    expect(screen.getByTestId("composer-attach-files")).toBeInTheDocument()
  })

  it("leaves the photo library off a laptop", () => {
    render(() => <ComposerAttachMenu onFiles={vi.fn()} />)
    fireEvent.click(screen.getByTestId("composer-attach"))

    expect(screen.getByTestId("composer-attach-camera")).toBeInTheDocument()
    expect(screen.queryByTestId("composer-attach-gallery")).toBeNull()
    expect(screen.getByTestId("composer-attach-files")).toBeInTheDocument()
  })

  it("hands picked files to one callback, tagged with the source", () => {
    const onFiles = vi.fn()
    mocks.platform = { isMobile: true, isTablet: false }
    render(() => <ComposerAttachMenu onFiles={onFiles} />)

    pick("image/*", [png("from-library.png")])
    expect(onFiles).toHaveBeenLastCalledWith(
      [expect.objectContaining({ name: "from-library.png" })],
      "gallery"
    )

    pick(null, [png("from-files.png")])
    expect(onFiles).toHaveBeenLastCalledWith(
      [expect.objectContaining({ name: "from-files.png" })],
      "files"
    )
  })

  it("clears the input so the same file can be picked twice", () => {
    const onFiles = vi.fn()
    render(() => <ComposerAttachMenu onFiles={onFiles} />)
    const input = pick(null, [png()])
    expect(input.value).toBe("")
  })

  it("ignores a cancelled dialog", () => {
    const onFiles = vi.fn()
    render(() => <ComposerAttachMenu onFiles={onFiles} />)
    pick(null, [])
    expect(onFiles).not.toHaveBeenCalled()
  })

  it("opens the host camera surface once the menu has closed", () => {
    const onCamera = vi.fn()
    render(() => <ComposerAttachMenu onFiles={vi.fn()} onCamera={onCamera} />)
    fireEvent.click(screen.getByTestId("composer-attach"))
    fireEvent.click(screen.getByTestId("composer-attach-camera"))

    // A native camera launched while the menu is still mounted leaves it
    // there on resume, under the user's next tap.
    expect(onCamera).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId("close-menu"))
    expect(onCamera).toHaveBeenCalledOnce()

    // A later close (the menu opened again for something else) is not a
    // second camera request.
    fireEvent.click(screen.getByTestId("close-menu"))
    expect(onCamera).toHaveBeenCalledOnce()
    // With a host surface there is no capture input to leave lying around.
    expect(document.querySelector("input[capture]")).toBeNull()
  })

  it("opens the host camera anyway if the close never reports", () => {
    vi.useFakeTimers()
    const onCamera = vi.fn()
    render(() => <ComposerAttachMenu onFiles={vi.fn()} onCamera={onCamera} />)
    fireEvent.click(screen.getByTestId("composer-attach-camera"))

    vi.advanceTimersByTime(CAMERA_AFTER_CLOSE_FALLBACK_MS - 1)
    expect(onCamera).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onCamera).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByTestId("close-menu"))
    expect(onCamera).toHaveBeenCalledOnce()
  })

  it("drops a camera request when the menu reopens before its close reports", () => {
    vi.useFakeTimers()
    const onCamera = vi.fn()
    render(() => <ComposerAttachMenu onFiles={vi.fn()} onCamera={onCamera} />)
    fireEvent.click(screen.getByTestId("composer-attach-camera"))

    fireEvent.click(screen.getByTestId("reopen-menu"))
    fireEvent.click(screen.getByTestId("close-menu"))
    vi.advanceTimersByTime(CAMERA_AFTER_CLOSE_FALLBACK_MS)
    expect(onCamera).not.toHaveBeenCalled()
  })

  it("keeps focus off the trigger when the close reports after the fallback", () => {
    vi.useFakeTimers()
    const onCloseAutoFocus = vi.fn()
    render(() => (
      <ComposerAttachMenu
        onFiles={vi.fn()}
        onCamera={vi.fn()}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    ))
    fireEvent.click(screen.getByTestId("composer-attach-camera"))
    vi.advanceTimersByTime(CAMERA_AFTER_CLOSE_FALLBACK_MS)

    fireEvent.click(screen.getByTestId("close-menu"))
    expect((onCloseAutoFocus.mock.calls[0][0] as Event).defaultPrevented).toBe(
      true
    )

    // The next, unrelated session restores focus normally.
    fireEvent.click(screen.getByTestId("reopen-menu"))
    fireEvent.click(screen.getByTestId("close-menu"))
    expect((onCloseAutoFocus.mock.calls[1][0] as Event).defaultPrevented).toBe(
      false
    )
  })

  it("guards a native picker dismissed without change or cancel", () => {
    mocks.native = true
    const strayClick = vi.fn()
    render(() => (
      <>
        <ComposerAttachMenu onFiles={vi.fn()} />
        <button data-testid="under-finger" onClick={strayClick} />
      </>
    ))
    const input = document.querySelector<HTMLInputElement>(
      'input[type="file"]:not([accept])'
    )!
    vi.spyOn(input, "click").mockImplementation(() => {})
    fireEvent.click(screen.getByTestId("composer-attach-files"))

    // An old WebView only reports the return as the window regaining focus.
    window.dispatchEvent(new Event("focus"))
    fireEvent.click(screen.getByTestId("under-finger"))
    expect(strayClick).not.toHaveBeenCalled()
  })

  it("swallows the tap that dismisses the OS picker in the native app", () => {
    mocks.native = true
    const onFiles = vi.fn()
    const strayClick = vi.fn()
    render(() => (
      <>
        <ComposerAttachMenu onFiles={onFiles} />
        <button data-testid="under-finger" onClick={strayClick} />
      </>
    ))

    pick(null, [png()])
    fireEvent.click(screen.getByTestId("under-finger"))
    expect(onFiles).toHaveBeenCalledOnce()
    expect(strayClick).not.toHaveBeenCalled()
  })

  it("keeps the next tap after a browser file dialog", () => {
    const strayClick = vi.fn()
    render(() => (
      <>
        <ComposerAttachMenu onFiles={vi.fn()} />
        <button data-testid="under-finger" onClick={strayClick} />
      </>
    ))

    pick(null, [png()])
    fireEvent.click(screen.getByTestId("under-finger"))
    expect(strayClick).toHaveBeenCalledOnce()
  })

  it("falls back to a capture input when the host has no camera surface", () => {
    render(() => <ComposerAttachMenu onFiles={vi.fn()} />)
    expect(
      document.querySelector('input[capture="environment"]')
    ).toBeInTheDocument()
  })

  it("blocks every source, with the reason, when attaching is unavailable", () => {
    const onFiles = vi.fn()
    mocks.platform = { isMobile: true, isTablet: false }
    render(() => (
      <ComposerAttachMenu
        onFiles={onFiles}
        disabled
        disabledReason="Sending is read-only for this app"
      />
    ))
    const trigger = screen.getByTestId("composer-attach")
    expect(trigger).toBeDisabled()
    expect(trigger.getAttribute("title")).toBe(
      "Sending is read-only for this app"
    )
  })

  it("blocks one source without blocking the rest", () => {
    mocks.platform = { isMobile: true, isTablet: false }
    render(() => (
      <ComposerAttachMenu
        onFiles={vi.fn()}
        sourceDisabledReason={(source) =>
          source === "files" ? "Model takes no files" : undefined
        }
      />
    ))
    fireEvent.click(screen.getByTestId("composer-attach"))

    const files = screen.getByTestId("composer-attach-files")
    expect(files).toBeDisabled()
    expect(files.getAttribute("title")).toBe("Model takes no files")
    // The label still says what the item IS.
    expect(files.textContent).toContain("Files")
    expect(screen.getByTestId("composer-attach-gallery")).toBeEnabled()
  })

  it("accepts video from the gallery only where the surface carries it", () => {
    mocks.platform = { isMobile: true, isTablet: false }
    const view = render(() => (
      <ComposerAttachMenu onFiles={vi.fn()} galleryVideo />
    ))
    expect(
      document.querySelector('input[accept="image/*,video/*"]')
    ).toBeInTheDocument()
    view.unmount()

    render(() => <ComposerAttachMenu onFiles={vi.fn()} />)
    expect(
      document.querySelector('input[accept="image/*"]')
    ).toBeInTheDocument()
  })
})
