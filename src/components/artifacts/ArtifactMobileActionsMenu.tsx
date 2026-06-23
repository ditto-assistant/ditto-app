import {
  Check,
  Copy,
  File,
  FileText,
  Globe,
  Link2,
  Lock,
  MoreHorizontal,
  Trash2,
  UserPlus,
  Users,
} from "lucide-solid"
import { createSignal, Show } from "solid-js"
import type {
  AgentArtifactShareState,
  ShareVisibility,
} from "@/api/artifactShares"
import { ShareAccessDialog } from "@/components/artifacts/ShareVisibilityControl"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export interface ArtifactMobileActionsMenuProps {
  /** Whether this artifact type can be published/shared at all. */
  canPublish: boolean
  busy: boolean
  published: boolean
  /** Share visibility; "" on a legacy published share means public. */
  visibility: string
  publicUrl: string
  shareId: string
  class?: string
  onPublish: (
    visibility: ShareVisibility
  ) => Promise<AgentArtifactShareState | null>
  onUnpublish: () => Promise<void> | void
  onCopyLink: (url: string) => void
  /** Copy the artifact's markdown source. */
  canCopyMarkdown: boolean
  onCopyMarkdown: () => void
  /** Download the artifact as Markdown / PDF. */
  canDownload: boolean
  downloadDisabled: boolean
  onDownloadMarkdown: () => void
  onDownloadPdf: () => void
  /** Delete the artifact file. */
  canDelete: boolean
  deleteDisabled?: boolean
  onDelete: () => void
}

const isPublicMode = (props: ArtifactMobileActionsMenuProps) =>
  props.published && (props.visibility === "" || props.visibility === "public")

/**
 * Mobile-only consolidated "⋯" menu for an artifact. Gathers everything that
 * lives as separate inline buttons on desktop — share visibility (Public / All
 * friends / Specific friends / Private), copy link, copy markdown, and the
 * Markdown/PDF downloads — into a single touch-friendly dropdown. Owns its own
 * access dialog so picking "Specific friends" can immediately open the
 * friend-picker, mirroring ShareVisibilityControl.
 */
export function ArtifactMobileActionsMenu(
  props: ArtifactMobileActionsMenuProps
) {
  const [accessDialogOpen, setAccessDialogOpen] = createSignal(false)
  const [dialogShareId, setDialogShareId] = createSignal("")

  const activeShareId = () => dialogShareId() || props.shareId

  const publishAs = async (visibility: ShareVisibility) => {
    const share = await props.onPublish(visibility)
    if (visibility === "shared" && share?.shareId) {
      setDialogShareId(share.shareId)
      setAccessDialogOpen(true)
    }
  }

  // The whole menu only makes sense when there's at least one action available.
  const hasAnyAction = () =>
    props.canPublish ||
    props.canCopyMarkdown ||
    props.canDownload ||
    props.canDelete

  return (
    <Show when={hasAnyAction()}>
      <DropdownMenu>
        <DropdownMenuTrigger
          as={Button}
          size="sm"
          variant="ghost"
          class={cn("h-8 w-8 shrink-0 px-0", props.class)}
          disabled={props.busy}
          aria-label="More actions"
        >
          <MoreHorizontal class="h-4 w-4 text-primary" />
        </DropdownMenuTrigger>
        <DropdownMenuContent class="w-56">
          <Show when={props.canPublish}>
            <DropdownMenuLabel>Share</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => void publishAs("public")}>
              <Globe class="h-4 w-4" />
              Public
              <Show when={isPublicMode(props)}>
                <Check class="ml-auto h-4 w-4" />
              </Show>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void publishAs("friends")}>
              <Users class="h-4 w-4" />
              All friends
              <Show when={props.published && props.visibility === "friends"}>
                <Check class="ml-auto h-4 w-4" />
              </Show>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void publishAs("shared")}>
              <UserPlus class="h-4 w-4" />
              Specific friends…
              <Show when={props.published && props.visibility === "shared"}>
                <Check class="ml-auto h-4 w-4" />
              </Show>
            </DropdownMenuItem>
            <DropdownMenuItem
              class="text-amber-600 focus:text-amber-600 dark:text-amber-500 dark:focus:text-amber-500"
              onSelect={() => {
                if (props.published) void props.onUnpublish()
              }}
            >
              <Lock class="h-4 w-4" />
              Private
              <Show when={!props.published}>
                <Check class="ml-auto h-4 w-4" />
              </Show>
            </DropdownMenuItem>
            <Show when={props.published && props.publicUrl}>
              <DropdownMenuItem
                onSelect={() => props.onCopyLink(props.publicUrl)}
              >
                <Link2 class="h-4 w-4" />
                Copy link
              </DropdownMenuItem>
            </Show>
          </Show>
          <Show when={props.canCopyMarkdown || props.canDownload}>
            <Show when={props.canPublish}>
              <DropdownMenuSeparator />
            </Show>
            <Show when={props.canCopyMarkdown}>
              <DropdownMenuItem onSelect={() => props.onCopyMarkdown()}>
                <Copy class="h-4 w-4" />
                Copy markdown
              </DropdownMenuItem>
            </Show>
            <Show when={props.canDownload}>
              <DropdownMenuItem
                disabled={props.downloadDisabled}
                onSelect={() => props.onDownloadMarkdown()}
              >
                <FileText class="h-4 w-4" />
                Download Markdown
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={props.downloadDisabled}
                onSelect={() => props.onDownloadPdf()}
              >
                <File class="h-4 w-4" />
                Download PDF
              </DropdownMenuItem>
            </Show>
          </Show>
          <Show when={props.canDelete}>
            <Show
              when={
                props.canPublish || props.canCopyMarkdown || props.canDownload
              }
            >
              <DropdownMenuSeparator />
            </Show>
            <DropdownMenuItem
              variant="destructive"
              disabled={props.deleteDisabled}
              onSelect={() => props.onDelete()}
            >
              <Trash2 class="h-4 w-4" />
              Delete
            </DropdownMenuItem>
          </Show>
        </DropdownMenuContent>
      </DropdownMenu>
      <ShareAccessDialog
        open={accessDialogOpen()}
        onOpenChange={setAccessDialogOpen}
        shareId={activeShareId()}
        publicUrl={props.publicUrl}
        onCopyLink={props.onCopyLink}
      />
    </Show>
  )
}

export default ArtifactMobileActionsMenu
