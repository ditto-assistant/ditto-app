import { queryData } from "@/lib/queryData"
import { For, Show, untrack } from "solid-js"
import { artifactMentionId } from "@/lib/contextMentions"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryShare } from "@/hooks/useMemoryShare"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

import AppIcon from "@/components/apps/AppIcon"
import { SiGithub } from "@/lib/brand-icons"
import {
  type ContextMentionDisplay,
  type ContextMentionKind,
  resolveContextMentionDisplay,
  serializedContextMentionPattern,
} from "@/lib/contextMentionPresentation"
import type { JSX } from "@solidjs/web"

interface ContextMentionTextProps {
  text: string
  class?: string
}

type Segment = { text: string; mention?: ContextMentionDisplay }

export const splitSerializedContextMentions = (text: string): Segment[] => {
  const segments: Segment[] = []
  let cursor = 0
  for (const match of text.matchAll(serializedContextMentionPattern)) {
    const memoryShareId = match[6]
    // A memory match includes the whitespace before it (see
    // memoryMentionPattern); that belongs to the text, not the chip.
    const lead = memoryShareId && /^\s/.test(match[0]) ? 1 : 0
    const index = (match.index ?? 0) + lead
    const token = match[0].slice(lead)
    if (index > cursor) segments.push({ text: text.slice(cursor, index) })
    const repo = match[1]
    const entityKind = match[4]
    const entitySlug = match[5]
    const kind: ContextMentionKind = memoryShareId
      ? "memory"
      : repo
        ? "github_repo"
        : entityKind === "agent"
          ? "agent"
          : entityKind === "user"
            ? "user"
            : entityKind === "space"
              ? "space"
              : match[2] === "file"
                ? "artifact"
                : match[2] === "app"
                  ? "app"
                  : match[2] === "workflow"
                    ? "workflow"
                    : "mcp_server"
    const id = memoryShareId || repo || entitySlug || match[3] || ""
    segments.push({
      text: token,
      mention: resolveContextMentionDisplay(kind, id),
    })
    cursor = index + token.length
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor) })
  return segments.length > 0 ? segments : [{ text }]
}

function ArtifactMentionLink(props: {
  id: string
  label: string
  children: JSX.Element
}) {
  const { viewArtifact } = useArtifactViewer()
  return (
    <button
      type="button"
      class="context-mention context-mention-solid rounded-sm bg-primary/15 text-primary underline underline-offset-2"
      aria-label={`Open attachment: ${props.label}`}
      onClick={() => viewArtifact(props.id)}
    >
      {props.children}
    </button>
  )
}

/**
 * A memory reference. Its label is the linked turn's title as the signed-in
 * user can see it; a link they cannot open (unknown, revoked, not shared with
 * them) says so rather than pretending to be a reference the model will read.
 */
function MemoryMentionChip(props: { shareId: string }) {
  const t = useT()
  const share = useMemoryShare(() => props.shareId)
  // The composer is always-mounted chrome: read .data untracked (tracking only
  // plain store props) so a refetch can never suspend the boundary above it.
  const data = () => {
    if (!share.isSuccess) return undefined
    void share.dataUpdatedAt
    return untrack(() => queryData(share))
  }
  const unavailable = () => share.isError || data() === null
  // Only a share the viewer can read gets a destination: none while it is
  // being read, and none once it turns out to be unavailable.
  const resolved = () => share.isSuccess || share.isError
  const label = () =>
    unavailable()
      ? t(msg("Unavailable memory"))
      : data()?.title || t(msg("Memory"))
  const display = () =>
    resolveContextMentionDisplay("memory", props.shareId, label())
  return (
    <a
      href={resolved() && !unavailable() ? display().href : undefined}
      target="_blank"
      rel="noopener noreferrer"
      data-memory-share-id={props.shareId}
      data-memory-unavailable={unavailable() ? "" : undefined}
      aria-busy={resolved() ? undefined : "true"}
      class={cn(
        "context-mention context-mention-solid memory-mention inline-flex max-w-full items-center gap-0.5 overflow-hidden rounded-sm align-bottom",
        unavailable()
          ? "bg-muted text-muted-foreground line-through"
          : "bg-primary/15 text-primary"
      )}
      title={display().accessibleLabel}
      aria-label={display().accessibleLabel}
    >
      <span
        class="h-3 w-3 shrink-0 [&>img]:h-full [&>img]:w-full [&>img]:object-contain [&>svg]:h-full [&>svg]:w-full"
        aria-hidden="true"
        innerHTML={display().iconMarkup}
      />
      <span class="truncate">{label()}</span>
    </a>
  )
}

/** A mention's 12px icon: the picked item's own image, else its kind's glyph. */
export function ContextMentionIcon(props: {
  kind: ContextMentionKind
  id: string
  iconUrl?: string
}) {
  return (
    <Show
      when={props.iconUrl}
      fallback={
        <span
          class="h-3 w-3 [&>img]:h-full [&>img]:w-full [&>img]:object-contain [&>svg]:h-full [&>svg]:w-full"
          innerHTML={
            resolveContextMentionDisplay(props.kind, props.id).iconMarkup
          }
        />
      }
    >
      {(url) => (
        <Show
          when={props.kind === "github_repo"}
          fallback={
            <AppIcon url={url()} alt="" class="h-3 w-3 rounded-[3px]" />
          }
        >
          <span class="relative h-3 w-3">
            <AppIcon url={url()} alt="" class="h-3 w-3 rounded-[3px]" />
            <SiGithub
              class="absolute -bottom-px -right-px h-1.5 w-1.5 rounded-full bg-background"
              aria-hidden="true"
            />
          </span>
        </Show>
      )}
    </Show>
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
  const contents = () => (
    <>
      <span class="relative inline-block" aria-hidden="true">
        <span class="invisible">@</span>
        <span class="absolute inset-0 flex items-center justify-center">
          <ContextMentionIcon
            kind={props.kind}
            id={props.id}
            iconUrl={props.iconUrl}
          />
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
      when={props.kind !== "memory"}
      fallback={<MemoryMentionChip shareId={props.id} />}
    >
      <Show
        when={props.kind === "artifact" && artifactMentionId(props.id)}
        fallback={badge()}
      >
        {(id) => (
          <ArtifactMentionLink id={id()} label={display().label}>
            {contents()}
          </ArtifactMentionLink>
        )}
      </Show>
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
