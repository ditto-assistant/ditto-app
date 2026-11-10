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

import { For, Match, Show, Switch } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { BrandIcon } from "@/components/shell/Brand"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { msg, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import {
  type ComposerAttachSource,
  composerAttachSources,
  composerGalleryAccept,
} from "./composerAttachSources"
import type { JSX } from "@solidjs/web"

/** The same feedback every composer control gives on press. */
const vibrateLight = () => triggerHaptic(HapticPattern.Light)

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

  // Reset the value so picking the same file twice in a row still fires, and
  // so a cancelled dialog cannot re-submit the previous pick.
  const takeFiles = (
    input: HTMLInputElement,
    source: ComposerAttachSource
  ): void => {
    const picked = [...(input.files ?? [])]
    input.value = ""
    if (picked.length > 0) props.onFiles(picked, source)
  }

  const open = (source: ComposerAttachSource): void => {
    if (props.disabled || blocked(source)) return
    switch (source) {
      case "camera":
        if (props.onCamera) props.onCamera()
        else captureInput?.click()
        return
      case "gallery":
        galleryInput?.click()
        return
      default:
        filesInput?.click()
    }
  }

  return (
    <>
      <DropdownMenu>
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
          onPointerDown={vibrateLight}
        >
          <Switch fallback={<BrandIcon name="chat-plus" />}>
            <Match when={props.trigger === "plain-plus"}>
              <BrandIcon name="plus" />
            </Match>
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
          onCloseAutoFocus={props.onCloseAutoFocus}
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
        />
      </Show>
    </>
  )
}

export default ComposerAttachMenu
