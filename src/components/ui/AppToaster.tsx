import {
  createEffect,
  createSignal,
  type JSX,
  onCleanup,
  onMount,
} from "solid-js"
import { Toaster } from "sonner-solid"
import { msg, useT } from "@/i18n"

export const TOAST_CLOSE_BUTTON_CLASS = "ditto-toast-close-button"
// Every toast carries this class so global.css can lay it out for phones: below
// 480px its buttons stack under the text instead of squeezing it into a column.
export const TOAST_CLASS = "ditto-toast"

const CLOSE_BUTTON_SELECTOR = "button[data-close-button]"
const DITTO_LABEL_ATTRIBUTE = "data-ditto-close-label"

type AppToasterProps = {
  offset?: number | string
  style?: JSX.CSSProperties
}

export function labelToastCloseButtons(root: ParentNode, label: string): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>(
    CLOSE_BUTTON_SELECTOR
  )) {
    const currentLabel = button.getAttribute("aria-label")?.trim()
    const usesDittoLabel = button.hasAttribute(DITTO_LABEL_ATTRIBUTE)

    if (currentLabel && !usesDittoLabel) continue

    button.setAttribute("aria-label", label)
    button.setAttribute(DITTO_LABEL_ATTRIBUTE, "")
  }
}

/**
 * Shared Sonner configuration for the production app and simulator.
 *
 * sonner-solid 1.2.1 renders its close button without forwarding an accessible
 * label from ToasterProps. Keep the workaround scoped to this host so it can be
 * removed when the dependency exposes that prop.
 */
export function AppToaster(props: AppToasterProps) {
  const t = useT()
  const [host, setHost] = createSignal<HTMLDivElement>()
  let closeButtonLabel = "Dismiss"

  const labelCloseButtons = () => {
    const root = host()
    if (!root) return
    labelToastCloseButtons(root, closeButtonLabel)
  }

  createEffect(() => {
    closeButtonLabel = t(msg("Dismiss"))
    labelCloseButtons()
  })

  onMount(() => {
    const root = host()
    if (!root) return

    const observer = new MutationObserver(labelCloseButtons)
    observer.observe(root, { childList: true, subtree: true })
    onCleanup(() => observer.disconnect())
  })

  return (
    <div ref={setHost} class="contents">
      <Toaster
        position="top-center"
        closeButton
        richColors
        offset={props.offset}
        style={props.style}
        toastOptions={{
          classNames: {
            toast: TOAST_CLASS,
            closeButton: TOAST_CLOSE_BUTTON_CLASS,
          },
        }}
      />
    </div>
  )
}
