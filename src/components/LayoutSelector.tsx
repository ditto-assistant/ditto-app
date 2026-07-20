import { JSX, Show } from "solid-js"
import DesktopLayout from "@/components/DesktopLayout"
import MobileLayout from "@/components/MobileLayout"
import V2Shell from "@/components/v2/V2Shell"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { resolveAppShellVariant } from "@/lib/v2Shell"

interface LayoutSelectorProps {
  topBar: JSX.Element
  chatFeed: JSX.Element // Now includes SendMessage inside
}

/**
 * Thin layout selector that renders either MobileLayout or DesktopLayout
 * based on screen width. This ensures desktop-only hooks (like useSubjectGraph)
 * are only called when the desktop layout is actually rendered.
 */
export default function LayoutSelector(props: LayoutSelectorProps) {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const shellVariant = resolveAppShellVariant(
    typeof window === "undefined" ? "http://localhost/" : window.location.href,
    import.meta.env.DEV || !!import.meta.env.VITE_SIMULATOR
  )

  return (
    <Show
      when={shellVariant === "v2"}
      fallback={
        <Show
          when={isWidescreen()}
          fallback={
            <MobileLayout topBar={props.topBar} chatFeed={props.chatFeed} />
          }
        >
          <DesktopLayout topBar={props.topBar} chatFeed={props.chatFeed} />
        </Show>
      }
    >
      <V2Shell chatFeed={props.chatFeed} />
    </Show>
  )
}
