import { Component, For, Match, Show, Switch } from "solid-js"
import { AlertCircle, Loader2, MessagesSquare, Sparkles } from "lucide-solid"

import { useArtifactSubjects } from "@/hooks/useArtifactSubjects"
import type { ArtifactSubject } from "@/api/agentArtifacts"
import { cn } from "@/lib/utils"
import { displaySubjectDescription } from "@/lib/subjectDescription"

/**
 * Knowledge-graph subjects extracted from a file, shown inside the artifact
 * details dialog.
 *
 * Every branch below reads `query.data` only inside an `isSuccess` guard. This
 * component renders inside a Dialog whose nearest Suspense boundary is the
 * app-wide one, so an unguarded read on a cold cache would blank the entire
 * shell rather than just this section.
 */
export const ArtifactSubjectsSection: Component<{
  agentId: string
  artifactId: string
}> = (props) => {
  const query = useArtifactSubjects(
    () => props.agentId,
    () => props.artifactId,
    () => true
  )

  const subjects = (): ArtifactSubject[] =>
    query.isSuccess ? (query.data?.subjects ?? []) : []
  const status = () => (query.isSuccess ? query.data?.status : undefined)

  return (
    <section
      class="mt-4 border-t border-border pt-4"
      aria-labelledby="artifact-subjects-heading"
    >
      <div class="mb-2 flex items-center justify-between gap-2">
        <h3
          id="artifact-subjects-heading"
          class="text-xs font-medium uppercase tracking-wide text-muted-foreground"
        >
          Subjects
        </h3>
        <Show when={query.isSuccess && subjects().length > 0}>
          <span class="text-xs text-muted-foreground">{subjects().length}</span>
        </Show>
      </div>

      <Switch>
        <Match when={query.isPending}>
          <p class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Loading subjects…
          </p>
        </Match>

        <Match when={query.isError}>
          <p class="flex items-start gap-2 text-sm text-muted-foreground">
            <AlertCircle
              class="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
              aria-hidden="true"
            />
            Couldn't load subjects for this file.
          </p>
        </Match>

        {/* Status drives the copy, because an empty list means four different
            things and showing the same "none" text for all of them reads as a
            bug when the real answer is "not scanned yet". */}
        <Match when={status() === "pending"}>
          <p class="text-sm text-muted-foreground">
            Not scanned yet. Subjects appear after the next memory sync.
          </p>
        </Match>

        <Match when={status() === "failed"}>
          <p class="flex items-start gap-2 text-sm text-muted-foreground">
            <AlertCircle
              class="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <span>
              Couldn't extract subjects from this file.
              <Show when={query.isSuccess && (query.data?.attempts ?? 0) > 1}>
                {" "}
                Retried {query.isSuccess ? query.data?.attempts : 0} times.
              </Show>
            </span>
          </p>
        </Match>

        <Match when={subjects().length === 0}>
          {/* An extraction can legitimately land on zero subjects — a file with
              nothing durable in it. When the model still returned a summary,
              that summary is the explanation for the empty list, so show it
              rather than dropping it and leaving only the bare "none" line. */}
          <Show when={query.isSuccess && query.data?.summary}>
            <p class="mb-2 text-sm text-foreground">
              {query.isSuccess ? query.data?.summary : ""}
            </p>
          </Show>
          <p class="text-sm text-muted-foreground">
            No durable subjects were found in this file.
          </p>
        </Match>

        <Match when={subjects().length > 0}>
          <Show when={status() === "stale"}>
            <p class="mb-2 text-xs text-muted-foreground">
              This file changed since these were extracted. They'll refresh on
              the next sync.
            </p>
          </Show>

          <Show when={query.isSuccess && query.data?.summary}>
            <p class="mb-3 text-sm text-foreground">
              {query.isSuccess ? query.data?.summary : ""}
            </p>
          </Show>

          <ul class="flex flex-col gap-2">
            <For each={subjects()}>
              {(subject) => (
                <li class="flex items-start gap-2">
                  <Show when={subject.isKeySubject}>
                    <Sparkles
                      class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                      aria-label="Key subject"
                    />
                  </Show>
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span
                        class={cn(
                          "text-sm text-foreground",
                          subject.isKeySubject && "font-medium"
                        )}
                      >
                        {subject.subjectText}
                      </span>
                      <Show when={subject.subjectType}>
                        <span class="rounded-full bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                          {subject.subjectType}
                        </span>
                      </Show>
                      {/* The convergence signal: this subject was reached from a
                          conversation too, not just from this file. It is the
                          most interesting thing on the panel, so it gets an
                          icon rather than another grey chip. */}
                      <Show when={subject.originKind === "mixed"}>
                        <span
                          class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                          title="This subject also came up in your conversations"
                        >
                          <MessagesSquare
                            class="h-2.5 w-2.5"
                            aria-hidden="true"
                          />
                          Also in chat
                        </span>
                      </Show>
                    </div>
                    <Show when={displaySubjectDescription(subject.description)}>
                      <p class="mt-0.5 text-xs text-muted-foreground">
                        {displaySubjectDescription(subject.description)}
                      </p>
                    </Show>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </Switch>
    </section>
  )
}
