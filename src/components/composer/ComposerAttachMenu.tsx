/**
 * The attachment control every Ditto composer uses.
 *
 * One menu, one policy (composerAttachSources), one set of hidden inputs —
 * mounted by the main thread composer, by a connector thread (Telegram, Slack,
 * Discord) and by the private "ask Ditto" rail. Hosts differ only in what they
 * DO with the files: this component picks them and hands them over.
 *
 * Camera is a callback rather than an input on purpose: the app has a real
 * in-app camera surface, and using it keeps capture consistent with Live mode.
 * A host without one (or a handheld browser where the OS camera app is the
 * better answer) falls back to a `capture` input, so the item never appears
 * as a dead end.
 */

import { For, Match, onCleanup, Show, Switch } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { BrandIcon } from "@/components/shell/Brand"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { msg, useT } from "@/i18n"
import { softKeyboardOpen } from "@/lib/chat/jumpLatestPress"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { guardStrayInput } from "@/lib/strayInputGuard"
import {
  type ComposerAttachSource,
  composerAttachSources,
  composerGalleryAccept,
} from "./composerAttachSources"
import type { JSX } from "@solidjs/web"

/** The same feedback every composer control gives on press. */
const vibrateLight = () => triggerHaptic(HapticPattern.Light)

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
])

/**
 * Focused editable element (typically the composer textarea), or null when
 * focus is elsewhere. Touch interactions with the attach menu keep focus there
 * only while the mobile soft keyboard is actually open; when the keyboard was
 * dismissed while the field kept DOM focus (Android Chrome / interactive iOS
 * dismissal), touch taps drop that leftover focus instead so the browser does
 * not pop the keyboard back open. Keyboard-driven opens (Tab -> Enter /
 * ArrowDown) and desktop mouse clicks leave focus management to the menu.
 */
const getFocusedEditable = (): HTMLElement | null => {
  if (typeof document === "undefined") return null
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return null
  if (active instanceof HTMLTextAreaElement) {
    return !active.readOnly && !active.disabled ? active : null
  }
  if (active instanceof HTMLInputElement) {
    return !active.readOnly &&
      !active.disabled &&
      !NON_TEXT_INPUT_TYPES.has(active.type)
      ? active
      : null
  }
  return active.isContentEditable ||
    active.matches("[contenteditable]:not([contenteditable='false'])")
    ? active
    : null
}

/**
 * Upper bound on waiting for the menu to unmount before the camera opens
 * anyway. The close animation is ~150ms; this only covers a close that never
 * reports (no focus scope, an interrupted animation).
 */
export const CAMERA_AFTER_CLOSE_FALLBACK_MS = 500

export interface ComposerAttachMenuProps {
  /** Picked files, and which door they came through. */
  onFiles: (files: File[], source: ComposerAttachSource) => void
  /** Opens the host's in-app camera. Omit to fall back to a capture input. */
  onCamera?: () => void
  /** Blocks every source and explains why (shown as the trigger's title). */
  disabled?: boolean
  disabledReason?: string
  /** Per-source gate, for a host that takes photos but not arbitrary files. */
  sourceDisabledReason?: (source: ComposerAttachSource) => string | undefined
  /** `accept` for the files lane. Unset means "anything". */
  filesAccept?: string
  /** Offer video alongside photos in the gallery lane. */
  galleryVideo?: boolean
  /** Extra items (Live mode, audio message, tasks…) below the media sources. */
  children?: JSX.Element
  /** Trigger presentation: the connector composer uses a paperclip, the main
   *  composer a labelled plus. */
  trigger?: "paperclip" | "plus" | "plain-plus"
  triggerClass?: string
  /** Visible text beside a "plus" trigger. */
  triggerLabel?: string
  /** Accessible name for the trigger. A host that appends its own items (a
   *  task, Live mode) names the whole menu, not just attaching. */
  triggerAriaLabel?: string
  onCloseAutoFocus?: (event: Event) => void
  contentClass?: string
  itemClass?: string
  testId?: string
}

const SOURCE_ICON = {
  camera: "camera",
  gallery: "image",
  files: "folder",
} as const

export function ComposerAttachMenu(props: ComposerAttachMenuProps) {
  const t = useT()
  const { info: cameraInfo } = useCameraAvailability()
  const platform = getPlatformInfo()
  const native = isNativePlatform()
  let galleryInput: HTMLInputElement | undefined
  let filesInput: HTMLInputElement | undefined
  let captureInput: HTMLInputElement | undefined

  const sources = () =>
    composerAttachSources({
      // A native app always has a camera; on the web we only claim one when a
      // video input actually enumerated.
      hasCamera: native || cameraInfo().hasCamera,
      isHandheld: native || platform.isMobile || platform.isTablet,
    })

  const sourceLabel = (source: ComposerAttachSource): string => {
    switch (source) {
      case "camera":
        return t(msg("Camera"))
      case "gallery":
        return t(msg("Photo library"))
      default:
        return t(msg("Files"))
    }
  }

  const blocked = (source: ComposerAttachSource): string | undefined =>
    props.disabledReason || props.sourceDisabledReason?.(source)

  // In the native app the OS picker pauses the WebView; when it hands the
  // screen back, its dismissing tap must not reach the page. A browser's file
  // dialog does not replay input, so the web keeps every tap.
  const guardNativeReturn = (): void => {
    if (native) guardStrayInput()
  }

  // Android System WebViews before Chromium 113 fire neither `change` nor
  // `cancel` when a picker is dismissed empty-handed. The window regaining
  // focus or visibility is the return signal every WebView does send, so a
  // native picker arms a one-shot listener for it as well.
  let disarmPickerReturn: (() => void) | undefined
  const armPickerReturn = (): void => {
    if (!native || typeof window === "undefined") return
    disarmPickerReturn?.()
    const onReturn = (): void => {
      if (document.visibilityState === "hidden") return
      disarmPickerReturn?.()
      guardStrayInput()
    }
    window.addEventListener("focus", onReturn)
    document.addEventListener("visibilitychange", onReturn)
    disarmPickerReturn = () => {
      window.removeEventListener("focus", onReturn)
      document.removeEventListener("visibilitychange", onReturn)
      disarmPickerReturn = undefined
    }
  }
  const openPicker = (input: HTMLInputElement | undefined): void => {
    if (!input) return
    armPickerReturn()
    input.click()
  }
  const pickerReturned = (): void => {
    disarmPickerReturn?.()
    guardNativeReturn()
  }

  // Reset the value so picking the same file twice in a row still fires, and
  // so a cancelled dialog cannot re-submit the previous pick.
  const takeFiles = (
    input: HTMLInputElement,
    source: ComposerAttachSource
  ): void => {
    pickerReturned()
    const picked = [...(input.files ?? [])]
    input.value = ""
    if (picked.length > 0) props.onFiles(picked, source)
  }

  // The host camera opens only once the menu has left the DOM. Launched from
  // inside the item's select, a native camera activity pauses the WebView
  // mid close-animation: the menu is still mounted when the app resumes, and
  // the next taps land on whatever item sits under the finger (Meeting mode,
  // Add connected source, a recall toggle…).
  let afterClose: (() => void) | undefined
  let afterCloseTimer: ReturnType<typeof setTimeout> | undefined
  // Set while this menu session sent the user to the camera, even after the
  // fallback timer already opened it, so a late close still keeps focus off
  // the trigger behind the camera surface.
  let cameraThisSession = false
  const clearPending = (): void => {
    if (afterCloseTimer !== undefined) clearTimeout(afterCloseTimer)
    afterCloseTimer = undefined
    afterClose = undefined
  }
  const runAfterClose = (): boolean => {
    if (afterCloseTimer !== undefined) clearTimeout(afterCloseTimer)
    afterCloseTimer = undefined
    const action = afterClose
    afterClose = undefined
    action?.()
    return !!action
  }
  const deferUntilClosed = (action: () => void): void => {
    cameraThisSession = true
    afterClose = action
    if (afterCloseTimer !== undefined) clearTimeout(afterCloseTimer)
    afterCloseTimer = setTimeout(runAfterClose, CAMERA_AFTER_CLOSE_FALLBACK_MS)
  }
  onCleanup(() => {
    clearPending()
    disarmPickerReturn?.()
  })

  // Set while this menu session was opened via non-mouse pointer (touch/pen)
  // with an editable field focused and the soft keyboard open, so the mobile
  // soft keyboard stays open without breaking desktop mouse -> ArrowDown menu
  // navigation or summoning a dismissed keyboard back open on Android Chrome.
  let preserveTouchEditableFocus = false
  const shouldPreserveTouchEditableFocus = (): boolean =>
    preserveTouchEditableFocus &&
    getFocusedEditable() !== null &&
    softKeyboardOpen()
  const keepTouchEditableFocus = (event: Event): void => {
    if (shouldPreserveTouchEditableFocus()) {
      event.preventDefault()
    }
  }
  const dropDismissedKeyboardFocus = (event: PointerEvent): void => {
    if (event.pointerType === "mouse") return
    const activeEditable = getFocusedEditable()
    if (!activeEditable || softKeyboardOpen()) return
    preserveTouchEditableFocus = false
    activeEditable.blur()
  }

  // A new menu session starts clean: a camera request from a close that never
  // reported must not fire on this session's close.
  const handleOpenChange = (isOpen: boolean): void => {
    if (!isOpen) return
    clearPending()
    cameraThisSession = false
  }

  const handleCloseAutoFocus = (event: Event): void => {
    const keepEditable = shouldPreserveTouchEditableFocus()
    preserveTouchEditableFocus = false
    props.onCloseAutoFocus?.(event)
    // Focus would go back to the trigger, behind the camera surface or
    // pulling focus out of the composer textarea (collapsing mobile keyboard).
    const ranCamera = runAfterClose()
    if (ranCamera || cameraThisSession || keepEditable) {
      event.preventDefault()
    }
    cameraThisSession = false
  }

  const open = (source: ComposerAttachSource): void => {
    if (props.disabled || blocked(source)) return
    switch (source) {
      case "camera": {
        const onCamera = props.onCamera
        // A file input must be clicked inside the user's gesture, so the
        // capture fallback cannot wait for the close; its return is covered
        // by the picker-return guard instead.
        if (onCamera) deferUntilClosed(onCamera)
        else openPicker(captureInput)
        return
      }
      case "gallery":
        openPicker(galleryInput)
        return
      default:
        openPicker(filesInput)
    }
  }

  return (
    <>
      <DropdownMenu
        modal={false}
        placement="top-start"
        gutter={14}
        onOpenChange={handleOpenChange}
      >
        <DropdownMenuTrigger
          disabled={props.disabled}
          aria-label={
            props.triggerAriaLabel ??
            props.triggerLabel ??
            t(msg("Attach a file"))
          }
          title={props.disabledReason || undefined}
          class={props.triggerClass}
          data-testid={props.testId ?? "composer-attach"}
          onPointerDown={(event) => {
            if (props.disabled) return
            const activeEditable = getFocusedEditable()
            const isNonMouse = event.pointerType !== "mouse"
            const preserve =
              isNonMouse && activeEditable !== null && softKeyboardOpen()
            preserveTouchEditableFocus = preserve
            if (preserve) {
              event.preventDefault()
            } else {
              dropDismissedKeyboardFocus(event)
            }
            vibrateLight()
          }}
          onMouseDown={keepTouchEditableFocus}
          onKeyDown={() => {
            preserveTouchEditableFocus = false
          }}
        >
          <Switch fallback={<BrandIcon name="plus" />}>
            <Match when={props.trigger === "paperclip"}>
              <BrandIcon name="paperclip" size={18} />
            </Match>
          </Switch>
          <Show when={props.trigger !== "paperclip"}>
            <span class="composer-plus-label">
              {props.triggerLabel ?? t(msg("Add"))}
            </span>
          </Show>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          onOpenAutoFocus={keepTouchEditableFocus}
          onCloseAutoFocus={handleCloseAutoFocus}
          onPointerDown={dropDismissedKeyboardFocus}
          onMouseDown={keepTouchEditableFocus}
          align="start"
          class={
            props.contentClass ??
            "composer-action-menu floating-menu portal-scope"
          }
        >
          <For each={sources()}>
            {(source) => (
              <DropdownMenuItem
                onSelect={() => open(source)}
                disabled={!!blocked(source)}
                // The label stays the label; the reason it cannot be used
                // belongs in the tooltip, not in place of the name.
                title={blocked(source) || undefined}
                onPointerDown={vibrateLight}
                class={props.itemClass ?? "composer-menu-item"}
                data-testid={`composer-attach-${source}`}
              >
                <BrandIcon name={SOURCE_ICON[source]} />
                <span>{sourceLabel(source)}</span>
              </DropdownMenuItem>
            )}
          </For>
          {props.children}
        </DropdownMenuContent>
      </DropdownMenu>

      <input
        ref={(element) => {
          galleryInput = element
        }}
        class="sr-only"
        type="file"
        multiple
        tabindex="-1"
        aria-hidden="true"
        accept={composerGalleryAccept(!!props.galleryVideo)}
        onChange={(event) => takeFiles(event.currentTarget, "gallery")}
        onCancel={pickerReturned}
      />
      <input
        ref={(element) => {
          filesInput = element
        }}
        class="sr-only"
        type="file"
        multiple
        tabindex="-1"
        aria-hidden="true"
        accept={props.filesAccept}
        onChange={(event) => takeFiles(event.currentTarget, "files")}
        onCancel={pickerReturned}
      />
      {/* Only reached when the host has no in-app camera surface. */}
      <Show when={!props.onCamera}>
        <input
          ref={(element) => {
            captureInput = element
          }}
          class="sr-only"
          type="file"
          tabindex="-1"
          aria-hidden="true"
          accept="image/*"
          capture="environment"
          onChange={(event) => takeFiles(event.currentTarget, "camera")}
          onCancel={pickerReturned}
        />
      </Show>
    </>
  )
}

export default ComposerAttachMenu
