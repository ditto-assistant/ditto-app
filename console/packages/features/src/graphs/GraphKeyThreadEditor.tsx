import { createMutation } from "@tanstack/solid-query";
import { createEffect, createSignal, For, Show } from "solid-js";
import { createQuery, createRetainedQuery } from "@heyditto/console-core";
import { graphAPI, queryKeys } from "@heyditto/api-client";
import { errorMessage, Field, LoadingRows, Pill, Textarea, toast } from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

/**
 * Per-key thread allow-lists: which threads a graph key may read and write.
 * Names are entered one per line; empty means every thread in that direction.
 */
export function GraphKeyThreadEditor(props: { appId: string; keyId: number; onDone?: () => void }) {
  const invalidate = useInvalidate();
  const threads = createQuery(() => ({
    queryKey: queryKeys.graphKeyThreads(props.appId, props.keyId),
    queryFn: () => graphAPI.keyThreads(props.appId, props.keyId),
  }));
  const scope = () => `${props.appId}:${props.keyId}`;
  const settledThreads = createRetainedQuery({ query: threads, scope });
  const [read, setRead] = createSignal("");
  const [write, setWrite] = createSignal("");
  let seededScope = "";
  createEffect(() => {
    if (scope() === seededScope || !settledThreads.data()) return;
    setRead(
      settledThreads
        .data()!
        .filter((t) => t.canRead)
        .map((t) => t.label || t.threadId)
        .join("\n"),
    );
    setWrite(
      settledThreads
        .data()!
        .filter((t) => t.canWrite)
        .map((t) => t.label || t.threadId)
        .join("\n"),
    );
    seededScope = scope();
  });
  const lines = (value: string) =>
    value
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  const save = createMutation(() => ({
    mutationFn: () =>
      graphAPI.setKeyThreads(props.appId, props.keyId, {
        read: lines(read()),
        write: lines(write()),
      }),
    onSuccess: () => {
      toast.success("Thread access saved");
      void invalidate(queryKeys.graphKeyThreads(props.appId, props.keyId));
      props.onDone?.();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <Show when={settledThreads.isReady()} fallback={<LoadingRows rows={2} />}>
      <div class="stack">
        <p class="muted small">
          Restrict this key to named threads. Leave a box empty to allow every thread in that
          direction.
        </p>
        <div class="grid-2">
          <Field label="Readable threads" hint="One thread name per line.">
            <Textarea
              mono
              rows={4}
              value={read()}
              onInput={(event) => setRead(event.currentTarget.value)}
            />
          </Field>
          <Field label="Writable threads" hint="One thread name per line.">
            <Textarea
              mono
              rows={4}
              value={write()}
              onInput={(event) => setWrite(event.currentTarget.value)}
            />
          </Field>
        </div>
        <Show when={(settledThreads.data()?.length ?? 0) > 0}>
          <div class="cluster tiny muted">
            Current grants:
            <For each={settledThreads.data()}>
              {(thread) => (
                <span class="chip">
                  {thread.label || thread.threadId} · {thread.canRead ? "r" : ""}
                  {thread.canWrite ? "w" : ""}
                </span>
              )}
            </For>
          </div>
        </Show>
        <div class="form-foot">
          <Pill tone="dark" size="sm" busy={save.isPending} onClick={() => save.mutate()}>
            Save thread access
          </Pill>
        </div>
      </div>
    </Show>
  );
}
