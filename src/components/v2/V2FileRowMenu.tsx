import { Show } from "solid-js"
import { toast } from "sonner-solid"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { copyTextToClipboard } from "@/lib/clipboard"
import { track } from "@/lib/analytics"

/**
 * Per-file overflow menu, matching the affordance production carries on its
 * file rows. Lives as a sibling of the row button rather than inside it, so
 * the row stays a single tab stop and the menu gets its own.
 *
 * Every action here is read-only or local. Destructive operations stay in the
 * file detail view, where they can confirm properly.
 */
export default function V2FileRowMenu(props: {
  artifact: AgentArtifact
  onOpen: () => void
}) {
  const downloadURL = (): string =>
    props.artifact.downloadURL || props.artifact.fileURL || ""

  const copyPath = async (): Promise<void> => {
    const path = props.artifact.path || props.artifact.title || ""
    if (!path) return
    const copied = await copyTextToClipboard(path)
    toast[copied ? "success" : "error"](
      copied ? "Path copied" : "Could not copy the path"
    )
    if (copied) track("files", { action: "copy_path" })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        class="v2-file-row-menu"
        aria-label={`File actions for ${props.artifact.title || props.artifact.path}`}
        onClick={(event: MouseEvent) => event.stopPropagation()}
      >
        <V2Icon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="v2-portal-scope">
        <DropdownMenuItem onSelect={props.onOpen}>
          <V2Icon name="doc" />
          <span>Open</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyPath()}>
          <V2Icon name="copy" />
          <span>Copy path</span>
        </DropdownMenuItem>
        <Show when={downloadURL()}>
          {(url) => (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  track("files", { action: "download" })
                  window.open(url(), "_blank", "noopener,noreferrer")
                }}
              >
                <V2Icon name="down" />
                <span>Download</span>
              </DropdownMenuItem>
            </>
          )}
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
