import { createMutation } from "@tanstack/solid-query";
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { endpointUpdatePatch, type InferenceEndpoint, inferenceAPI } from "@heyditto/api-client";
import { formatDateTime } from "@heyditto/console-core";
import { errorMessage, Field, Pill, Textarea, TextLink, toast } from "@heyditto/console-ui";
import { createEndpointDraft } from "./createEndpointDraft";
import {
  clearPendingDraft,
  pendingDraftKey,
  readPendingDraft,
  writePendingDraft,
} from "./pendingDrafts";

/** How long typing pauses before the pending text is written to IndexedDB. */
const PERSIST_DELAY_MS = 300;

/**
 * The endpoint's own system prompt: the one it carries on every request,
 * whichever harness is calling.
 *
 * It lives here rather than on the settings form because the settings form is
 * not where someone looks for a prompt. Two boxes in two tabs, both called
 * "prompt", were two different fields — this one is the `systemPrompt` column
 * and applies to everything, while the editor below it overrides a specific
 * coding harness's own prompt. Naming them apart, next to each other, is the
 * only way that distinction survives contact with anyone.
 *
 * An unsaved prompt survives a reload, a closed tab and a trip to another
 * section: it is kept in IndexedDB (`pendingDrafts`) until it is saved or
 * discarded, and restored with a note saying so.
 */
export function EndpointSystemPrompt(props: {
  endpoint: InferenceEndpoint;
  canManage: boolean;
  onSaved: () => void;
  /** Whose pending draft to restore; without one nothing is stored. */
  viewerId?: string;
}) {
  const draft = createEndpointDraft(
    () => ({ prompt: props.endpoint.systemPrompt }),
    () => props.endpoint.id,
  );
  const [prompt, setPrompt] = draft.bind("prompt");
  const storageKey = () =>
    props.viewerId && props.canManage
      ? pendingDraftKey(props.viewerId, props.endpoint.id, "systemPrompt")
      : "";
  // The saved value the pending text was typed over, and when it was restored.
  const [base, setBase] = createSignal<string | null>(null);
  const [restoredAt, setRestoredAt] = createSignal<string | null>(null);
  let touched = false;
  // Only a change from one endpoint or viewer to another clears `touched`:
  // when the key first arrives (the viewer resolving after the page), text
  // typed before it is still the newest and must not be restored over.
  let previousKey = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The write a pause in typing is waiting on. Leaving the section or the page
  // inside that pause flushes it rather than dropping the last keystrokes.
  let queued: (() => void) | undefined;
  const flush = () => {
    clearTimeout(timer);
    const write = queued;
    queued = undefined;
    write?.();
  };
  onCleanup(flush);
  if (typeof window !== "undefined") {
    // A backgrounded mobile tab can be killed without pagehide or the timer
    // ever running; hidden is the last moment the write reliably gets.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
    });
  }

  // Restore a pending draft for this endpoint, unless someone has already
  // started typing: a read that lands after the first keystroke must not
  // replace it.
  createEffect(
    on(storageKey, (key) => {
      if (previousKey) touched = false;
      previousKey = key;
      setBase(null);
      setRestoredAt(null);
      if (!key) return;
      void readPendingDraft(key).then((row) => {
        if (!row || touched || key !== storageKey()) return;
        // Exact: a draft that only adds or drops outer whitespace is still
        // the editor's text. Saving it is a no-op (save trims), and clears it.
        if (row.value === props.endpoint.systemPrompt) {
          void clearPendingDraft(key);
          return;
        }
        setPrompt(row.value);
        setBase(row.base);
        setRestoredAt(row.updatedAt);
      });
    }),
  );

  const persist = (value: string) => {
    const key = storageKey();
    if (!key) return;
    const over = base() ?? props.endpoint.systemPrompt;
    if (base() === null) setBase(over);
    clearTimeout(timer);
    queued = () => void writePendingDraft(key, value, over);
    timer = setTimeout(flush, PERSIST_DELAY_MS);
  };

  const forget = () => {
    touched = true;
    clearTimeout(timer);
    queued = undefined;
    setBase(null);
    setRestoredAt(null);
    const key = storageKey();
    if (key) void clearPendingDraft(key);
  };

  const save = createMutation(() => ({
    mutationFn: async () => {
      const submitted = prompt();
      const patch = endpointUpdatePatch(props.endpoint, { systemPrompt: submitted.trim() });
      if (Object.keys(patch).length === 0) return { result: null, submitted };
      const result = await inferenceAPI.update(props.endpoint.id, patch, { surface: "console" });
      return { result, submitted };
    },
    onSuccess: ({ result, submitted }) => {
      // Typing goes on while the save is in flight; text newer than what was
      // sent stays pending, now over the value that just saved.
      if (prompt() === submitted) {
        forget();
        // Nothing to save means the text was the saved prompt up to outer
        // whitespace; show the saved value, so the editor is not left dirty.
        if (!result) setPrompt(props.endpoint.systemPrompt);
      } else {
        setBase(submitted.trim());
        persist(prompt());
      }
      toast.success(result ? "System prompt saved" : "No changes to save");
      if (result) props.onSaved();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  // Saved underneath the draft: by another tab, another person, or an API call.
  const savedChanged = () => base() !== null && base() !== props.endpoint.systemPrompt;

  return (
    <section class="panel" id="endpoint-system-prompt">
      <header class="panel-head">
        <div class="stack-sm">
          <h3>Always-on system prompt</h3>
          <p class="tiny muted">
            Sent with every request to this endpoint, whichever harness is calling. The harness
            prompts below replace or extend what Codex and Claude Code ship with.
          </p>
        </div>
      </header>
      <div class="panel-body">
        <Show when={restoredAt() !== null && draft.dirty()}>
          <p class="small" style={{ margin: "0 0 10px" }} data-testid="system-prompt-restored">
            Restored your unsaved changes
            {restoredAt() ? ` from ${formatDateTime(restoredAt())}` : ""}.
            <Show when={savedChanged()}>
              {" "}
              <strong>The saved prompt has changed since</strong> — check it before saving over it.
            </Show>{" "}
            <TextLink
              onClick={() => {
                forget();
                setPrompt(props.endpoint.systemPrompt);
              }}
            >
              Discard changes
            </TextLink>
          </p>
        </Show>
        <Field
          label="System prompt"
          hint="Encode the skill or persona this endpoint always carries."
        >
          <Textarea
            rows={5}
            value={prompt()}
            disabled={!props.canManage}
            onInput={(event) => {
              touched = true;
              const value = event.currentTarget.value;
              setPrompt(value);
              persist(value);
            }}
          />
        </Field>
      </div>
      <Show when={props.canManage}>
        <footer class="panel-foot">
          <span class="tiny muted">
            {draft.dirty()
              ? storageKey()
                ? "Unsaved changes · kept in this browser until you save"
                : "Unsaved changes · save before leaving"
              : "Saved"}
          </span>
          <Pill
            tone={draft.dirty() ? "coral" : "ghost"}
            busy={save.isPending}
            onClick={() => save.mutate()}
          >
            Save system prompt
          </Pill>
        </footer>
      </Show>
    </section>
  );
}
