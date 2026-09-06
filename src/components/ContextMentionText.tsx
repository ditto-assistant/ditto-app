import { For, Show } from "solid-js"
import { artifactMentionId } from "@/lib/contextMentions"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useArtifactMention } from "@/hooks/useArtifactMention"
import AppIcon from "@/components/apps/AppIcon"
import { SiGithub } from "@/lib/brand-icons"
import {
  type ContextMentionDisplay,
  type ContextMentionKind,
  resolveContextMentionDisplay,
  serializedContextMentionPattern,
} from "@/lib/contextMentionPresentation"

interface ContextMentionTextProps {
  text: string
  class?: string
}

type Segment = { text: string; mention?: ContextMentionDisplay }

export const splitSerializedContextMentions = (text: string): Segment[] => {
  const segments: Segment[] = []
  let cursor = 0
  for (const match of text.matchAll(serializedContextMentionPattern)) {
    const index = match.index ?? 0
    if (index > cursor) segments.push({ text: text.slice(cursor, index) })
    const repo = match[1]
    const kind = repo
      ? "github_repo"
      : match[2] === "file"
        ? "artifact"
        : match[2] === "app"
          ? "app"
          : "mcp_server"
    const id = repo || match[3] || ""
    segments.push({
      text: match[0],
      mention: resolveContextMentionDisplay(kind, id),
    })
    cursor = index + match[0].length
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor) })
  return segments.length > 0 ? segments : [{ text }]
}

function ArtifactMentionLink(props: { id: string; iconMarkup: string }) {
  const { viewArtifact } = useArtifactViewer()
  const { title, agentId } = useArtifactMention(() => props.id)
  return (
    <button
      type="button"
      class="context-mention context-mention-solid rounded-sm bg-primary/15 text-primary underline underline-offset-2"
      aria-label={`Open attachment: ${title()}`}
      title={title()}
      onClick={() => viewArtifact(props.id, agentId())}
    >
      <span
        class="h-3 w-3 [&>svg]:h-full [&>svg]:w-full"
        aria-hidden="true"
        innerHTML={props.iconMarkup}
      />
      <span>{title()}</span>
    </button>
  )
}

export function ContextMentionBadge(props: {
  kind: ContextMentionKind
  id: string
  label?: string
  iconUrl?: string
}) {
  const display = () =>
    resolveContextMentionDisplay(props.kind, props.id, props.label)
  const icon = () => {
    if (props.iconUrl && props.kind === "github_repo") {
      return (
        <span class="relative h-3 w-3">
          <AppIcon url={props.iconUrl} alt="" class="h-3 w-3 rounded-[3px]" />
          <SiGithub
            class="absolute -bottom-px -right-px h-1.5 w-1.5 rounded-full bg-background"
            aria-hidden="true"
          />
        </span>
      )
    }
    if (props.iconUrl) {
      return (
        <AppIcon url={props.iconUrl} alt="" class="h-3 w-3 rounded-[3px]" />
      )
    }
    return (
      <span
        class="h-3 w-3 [&>svg]:h-full [&>svg]:w-full"
        innerHTML={display().iconMarkup}
      />
    )
  }
  const contents = () => (
    <>
      <span class="relative inline-block" aria-hidden="true">
        <span class="invisible">@</span>
        <span class="absolute inset-0 flex items-center justify-center">
          {icon()}
        </span>
      </span>
      <span>{display().label}</span>
    </>
  )

  const badge = () => (
    <Show
      when={display().href}
      fallback={
        <span
          class={`context-mention context-mention-solid rounded-sm bg-primary/15 text-primary box-decoration-clone integration-mention integration-mention-${props.kind === "mcp_server" ? "mcp" : props.kind}`}
          title={display().accessibleLabel}
          aria-label={display().accessibleLabel}
        >
          {contents()}
        </span>
      }
    >
      {(href) => (
        <a
          href={href()}
          target="_blank"
          rel="noopener noreferrer"
          class="context-mention context-mention-solid rounded-sm bg-primary/15 text-primary box-decoration-clone repo-mention"
          title={display().accessibleLabel}
          aria-label={display().accessibleLabel}
        >
          {contents()}
        </a>
      )}
    </Show>
  )
  return (
    <Show
      when={props.kind === "artifact" && artifactMentionId(props.id)}
      fallback={badge()}
    >
      {(id) => (
        <ArtifactMentionLink id={id()} iconMarkup={display().iconMarkup} />
      )}
    </Show>
  )
}

export function ContextMentionText(props: ContextMentionTextProps) {
  return (
    <span class={props.class}>
      <For each={splitSerializedContextMentions(props.text)}>
        {(segment) => (
          <Show when={segment.mention} fallback={segment.text}>
            {(mention) => (
              <ContextMentionBadge
                kind={mention().kind}
                id={mention().id}
                label={mention().label}
              />
            )}
          </Show>
        )}
      </For>
    </span>
  )
}
