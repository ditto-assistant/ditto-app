import { JSX } from "solid-js"

import ActionButton from "@/components/ActionButton"
import { WorkspaceIdeShell } from "@/components/WorkspaceIdeShell"

interface DesktopLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element
}

/**
 * Desktop workbench layout for screens >= 1024px.
 */
export default function DesktopLayout(props: DesktopLayoutProps) {
  return (
    <>
      <WorkspaceIdeShell topBar={props.topBar} chatFeed={props.chatFeed} />
      <ActionButton desktop />
    </>
  )
}
