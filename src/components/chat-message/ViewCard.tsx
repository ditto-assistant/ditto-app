import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import { A2UISurface, createSurface, DITTO_CATALOG_ID } from "@/a2ui"
import {
  VIEW_FILL_COMPOSER,
  VIEW_SURFACE_CLASS,
  viewFollowUps,
  viewToA2UI,
} from "@/a2ui/bridge/viewBridge"
import { useComposeContext } from "@/contexts/ComposeContext"
import { ResponseActionIcon } from "@/components/shell/ResponseActions"
import { Button } from "@/components/ui/button"
import { useDesktopExternalURL } from "@/hooks/useDesktopExternalLink"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { registerVisibleFollowUps } from "@/lib/suggestionText"
import { toast } from "@/lib/toast"
import { viewToMarkdownTable } from "./viewMarkdown"
import type { ViewValue } from "./viewProtocol"

/**
 * A view the chat model laid out (`show_<kind>`), drawn through the A2UI
 * catalog. The bridge decides the component tree. This component hosts
 * the surface and connects its actions to the chat.
 *
 * A follow-up button fills the composer and focuses it. It never sends: the
 * person reads the words and decides, so a card cannot act on their behalf.
 */
export const ViewCard: Component<{ view: ViewValue }> = (props) => {
  const compose = useComposeContext()
  const t = useT()
  const openDesktopURL = useDesktopExternalURL()
  const markdown = createMemo(() => viewToMarkdownTable(props.view))
  const [copied, setCopied] = createSignal(false)
  let copiedTimer: ReturnType<typeof setTimeout> | undefined

  // copyTextToClipboard falls back to the native plugin or execCommand where
  // navigator.clipboard is missing (mobile WebViews, #1552).
  const copyMarkdown = async () => {
    const text = markdown()
    if (!text) return
    triggerHaptic(HapticPattern.Light)
    track("view_copy_markdown", { context: props.view.type })
    if (!(await copyTextToClipboard(text))) {
      toast.error(t(msg("Failed to copy to clipboard")))
      return
    }
    setCopied(true)
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => setCopied(false), 2000)
  }
  // While this card's follow-up buttons are on screen the composer does not
  // offer the same text as its own follow-up ghost (#3759).
  createEffect(
    () => viewFollowUps(props.view),
    (next) => registerVisibleFollowUps(next)
  )

  const surface = createMemo(() => {
    const { components, data } = viewToA2UI(props.view)
    const s = createSurface({
      openURL: openDesktopURL,
      functions: {
        [VIEW_FILL_COMPOSER]: (args) => {
          const text = typeof args.text === "string" ? args.text : ""
          if (!text) return
          track("view_next", { context: props.view.type })
          compose.setMessage(text)
          compose.focusMainInput()
        },
      },
    })
    s.apply({
      version: "v0.9",
      createSurface: { surfaceId: "view", catalogId: DITTO_CATALOG_ID },
    })
    for (const [key, value] of Object.entries(data)) {
      s.apply({
        version: "v0.9",
        updateDataModel: { surfaceId: "view", path: `/${key}`, value },
      })
    }
    s.apply({
      version: "v0.9",
      updateComponents: { surfaceId: "view", components },
    })
    return s
  })

  return (
    <div data-testid="view-card" data-view-type={props.view.type}>
      <A2UISurface
        surface={surface()}
        conversation
        inShell
        class={VIEW_SURFACE_CLASS}
      />
      <Show when={markdown()}>
        <div class="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            data-testid="view-copy-markdown"
            class="h-11 gap-1.5 text-foreground/70 hover:bg-background/20 md:h-8"
            onClick={() => void copyMarkdown()}
            aria-label={
              copied() ? t(msg("Copied!")) : t(msg("Copy table as Markdown"))
            }
          >
            <ResponseActionIcon
              name={copied() ? "check" : "copy"}
              class="h-4 w-4"
            />
            <span>
              <Show when={copied()} fallback={<T>Copy as Markdown</T>}>
                <T>Copied!</T>
              </Show>
            </span>
          </Button>
        </div>
      </Show>
    </div>
  )
}
