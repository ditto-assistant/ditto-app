import { JSX, Show } from "solid-js"
import DesktopLayout from "@/components/DesktopLayout"
import MobileLayout from "@/components/MobileLayout"
import { useMediaQuery } from "@/hooks/useMediaQuery"

interface LayoutSelectorProps {
  topBar: JSX.Element
  chatFeed: JSX.Element
  sendMessage: JSX.Element
}

/**
 * Thin layout selector that renders either MobileLayout or DesktopLayout
 * based on screen width. This ensures desktop-only hooks (like useSubjectGraph)
 * are only called when the desktop layout is actually rendered.
 */
export default function LayoutSelector(props: LayoutSelectorProps) {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  return (
    <Show
      when={isWidescreen()}
      fallback={
        <MobileLayout
          topBar={props.topBar}
          chatFeed={props.chatFeed}
          sendMessage={props.sendMessage}
        />
      }
    >
      <DesktopLayout
        topBar={props.topBar}
        chatFeed={props.chatFeed}
        sendMessage={props.sendMessage}
      />
    </Show>
  )
}
