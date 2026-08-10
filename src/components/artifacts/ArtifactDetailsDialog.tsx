import { Component, For, Show } from "solid-js"

import { ArtifactSubjectsSection } from "@/components/artifacts/ArtifactSubjectsSection"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export type ArtifactDetailField = {
  label: string
  value: string
  /** Render the value in a monospace, wrap-anywhere block (paths, URLs). */
  mono?: boolean
  /** When set, render the value as an external link. */
  href?: string
}

export type ArtifactDetailsData = {
  kind: "file" | "folder" | "project"
  title: string
  subtitle?: string
  fields: ArtifactDetailField[]
  /**
   * Set for files so the dialog can show which knowledge-graph subjects this
   * file produced. Folders and projects have no artifact row to extract from,
   * so they leave these unset and the section is omitted entirely.
   */
  agentId?: string
  artifactId?: string
}

/**
 * Presentational, controlled details dialog for a file / folder / project. The
 * caller resolves the fields (it owns agent-name lookups, counts, timestamps)
 * and passes a flat descriptor, keeping this component decoupled from the
 * artifacts modal's internals.
 */
export const ArtifactDetailsDialog: Component<{
  data: ArtifactDetailsData | null
  onClose: () => void
}> = (props) => {
  return (
    <Dialog
      open={props.data !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent class="max-w-sm">
        <DialogHeader class="min-w-0">
          {/* Artifact titles run long (agent-generated memories especially).
              `truncate` needs a bounded width to do anything, so it overflowed
              and ran under the close button. Wrap to two lines instead, with
              padding that clears the close affordance. */}
          <DialogTitle class="min-w-0 break-words pr-8 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
            {props.data?.title}
          </DialogTitle>
          <Show when={props.data?.subtitle}>
            <DialogDescription>{props.data?.subtitle}</DialogDescription>
          </Show>
        </DialogHeader>
        <dl class="space-y-3 text-sm">
          <For each={props.data?.fields ?? []}>
            {(field) => (
              <div class="grid grid-cols-[5.5rem_1fr] items-start gap-2">
                <dt class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {field.label}
                </dt>
                <dd
                  class={
                    field.mono
                      ? "break-all font-mono text-xs text-foreground"
                      : "text-foreground"
                  }
                >
                  <Show when={field.href} fallback={field.value}>
                    <a
                      href={field.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="break-all text-primary underline-offset-2 hover:underline"
                    >
                      {field.value}
                    </a>
                  </Show>
                </dd>
              </div>
            )}
          </For>
        </dl>
        <Show
          when={
            props.data?.kind === "file" &&
            props.data?.agentId &&
            props.data?.artifactId
          }
        >
          <ArtifactSubjectsSection
            agentId={props.data!.agentId!}
            artifactId={props.data!.artifactId!}
          />
        </Show>
      </DialogContent>
    </Dialog>
  )
}
