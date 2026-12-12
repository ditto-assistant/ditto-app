import { useQuery, useQueryClient } from "@tanstack/solid-query"
import DOMPurify from "dompurify"
import { Link2 } from "lucide-solid"
import { createEffect, createMemo, Show } from "solid-js"
import { z } from "zod"
import { fetchAgentArtifactContent } from "@/api/agentArtifacts"
import type { ToolApproval } from "@/api/chatToolApprovals"
import { DittoHandleForm } from "@/components/DittoHandleForm"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"

const pageSchema = z.object({
  artifact_id: z.string().uuid(),
  agent_id: z.string().min(1),
  title: z.string(),
  visibility: z.literal("unlisted"),
  revision: z.number().int().positive(),
  sha256: z.string().regex(/^[\da-f]{64}$/),
  recipient: z.string().optional(),
  channel: z.string().optional(),
  message: z.string().optional(),
})

// The iframe never gets the application's origin, script execution, or
// network access. Leave the exact source available for reviewing interactive
// behavior that can't run in the static preview.
export function pageLinkPreview(source: string) {
  const html = DOMPurify.sanitize(source, {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ["meta", "base", "form", "link", "iframe", "object", "embed"],
    FORBID_ATTR: [
      "href",
      "xlink:href",
      "action",
      "formaction",
      "ping",
      "srcset",
    ],
  })
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">${html}`
}

async function readPage(page: z.infer<typeof pageSchema>, signal: AbortSignal) {
  const response = await fetchAgentArtifactContent(
    page.agent_id,
    page.artifact_id,
    { kg: "", signal }
  )
  const body = await response.arrayBuffer()
  const hash = await crypto.subtle.digest("SHA-256", body)
  const digest = Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("")
  if (
    response.headers.get("X-Artifact-Revision") !== String(page.revision) ||
    digest !== page.sha256
  ) {
    throw new Error("Page revision mismatch")
  }
  const source = new TextDecoder().decode(body)
  return { source, preview: pageLinkPreview(source), digest }
}

export function PageLinkApproval(props: {
  approval: ToolApproval
  userId?: string
  state: string
  error: string
  onApprove: () => void
  onReject: () => void
  setStatusRef: (el: HTMLElement) => void
}) {
  const t = useT()
  const client = useQueryClient()
  const { user } = useAuth()
  const profile = useUser()
  const owner = () =>
    props.userId && user()?.uid === props.userId && !profile.isError
      ? queryData(profile)
      : undefined
  const hasHandle = () =>
    !!(owner()?.handle?.trim() || owner()?.username?.trim())
  const page = createMemo(
    () => pageSchema.safeParse(props.approval.arguments).data
  )
  const pending = () => props.state === "pending"
  const query = useQuery(() => {
    const ref = page()
    return {
      queryKey: [
        "page-link-preview",
        props.userId,
        props.approval.id,
        ref?.artifact_id,
        ref?.revision,
        ref?.sha256,
      ],
      enabled: pending() && !!props.userId && !!ref,
      queryFn: ({ signal }) => readPage(ref!, signal),
      retry: false,
      gcTime: 0,
    }
  })
  const reviewed = () => {
    const content = queryData(query)
    return !query.isError && content?.digest === page()?.sha256
      ? content
      : undefined
  }
  createEffect(
    () =>
      [
        props.state,
        page()?.agent_id,
        page()?.artifact_id,
        props.userId,
      ] as const,
    ([state, agent, id, user]) => {
      if (state === "applied" && user && agent && id) {
        void client.invalidateQueries({
          queryKey: ["agent-artifact-share", agent, id, user],
        })
      }
    }
  )
  return (
    <section
      class="not-prose my-2 min-w-0 space-y-3 rounded-lg border border-border bg-card p-4 text-sm [overflow-wrap:anywhere]"
      data-tool-approval={props.approval.id}
    >
      <header class="flex items-center gap-2 font-medium">
        <Link2 size={16} class="shrink-0" aria-hidden="true" />
        <span role="status" tabindex="-1" ref={props.setStatusRef}>
          <Show
            when={props.state === "applied"}
            fallback={<T>Create an unlisted page link?</T>}
          >
            <T>Unlisted link created</T>
          </Show>
        </span>
      </header>
      <Show when={page()?.title}>
        {(title) => <p class="font-medium">{title()}</p>}
      </Show>
      <p>
        <T>
          Anyone with the link can view this copy without signing in. It stays
          off your profile. Later edits stay private.
        </T>
      </p>
      <Show
        when={props.state !== "applied"}
        fallback={
          <p class="text-muted-foreground">
            <T>
              To turn off the link, open this page in Files, choose Share, then
              Private.
            </T>
          </p>
        }
      >
        <Show
          when={reviewed()}
          fallback={
            <p class="text-muted-foreground" role="status">
              <Show
                when={page() && !query.isError}
                fallback={
                  <T>Couldn’t verify this version. Request a fresh preview.</T>
                }
              >
                <T>Checking the saved page…</T>
              </Show>
            </p>
          }
        >
          {(content) => (
            <div class="space-y-1">
              <iframe
                class="h-64 w-full rounded-md border border-border bg-white"
                title={t(msg("Page preview"))}
                sandbox=""
                referrerpolicy="no-referrer"
                srcdoc={content().preview}
              />
              <p class="text-xs text-muted-foreground">
                <T>
                  Preview only. Scripts and external resources are paused here.
                </T>
              </p>
              <details class="text-xs">
                <summary class="cursor-pointer font-medium">
                  <T>Review full HTML</T>
                </summary>
                <pre class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">
                  {content().source}
                </pre>
              </details>
            </div>
          )}
        </Show>
        <Show when={page()?.recipient}>
          <div class="space-y-1 rounded-md bg-muted/50 p-3">
            <p class="text-xs text-muted-foreground">
              <T>Intended recipient and channel</T>
            </p>
            <p class="font-medium">
              <bdi>{page()?.recipient}</bdi> · <bdi>{page()?.channel}</bdi>
            </p>
            <p class="whitespace-pre-wrap">{page()?.message}</p>
            <p class="text-xs text-muted-foreground">
              <T>
                The link will follow this text. Sending needs separate approval.
              </T>
            </p>
          </div>
        </Show>
        <p class="text-xs text-muted-foreground">
          <T>
            Ditto stores a readable copy until you turn off sharing in Files.
            Creating this link sends no message.
          </T>
        </p>
        <Show when={pending() && reviewed() && !hasHandle()}>
          <Show
            when={owner()}
            fallback={
              <Show
                when={profile.isError}
                fallback={
                  <p role="status">
                    <T>Checking your Ditto handle…</T>
                  </p>
                }
              >
                <p role="alert">
                  <T>Couldn't check your Ditto handle.</T>
                </p>
                <Button
                  variant="outline"
                  onClick={() => void profile.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </Show>
            }
          >
            <p>
              <T>
                Choose a public Ditto handle before sharing. Claiming it keeps
                this page private. You can change your handle after 30 days.
              </T>
            </p>
            <DittoHandleForm submitLabel={t(msg("Claim handle"))} />
          </Show>
        </Show>
        <Show when={props.error}>
          <p class="text-destructive" role="alert">
            {props.error}
          </p>
        </Show>
        <div class="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            disabled={!pending()}
            onClick={props.onReject}
          >
            <T>Cancel</T>
          </Button>
          <Button
            disabled={!pending() || !reviewed() || !hasHandle()}
            onClick={props.onApprove}
          >
            <T>Create link</T>
          </Button>
        </div>
      </Show>
    </section>
  )
}
