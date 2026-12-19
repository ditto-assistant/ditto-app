import { createMutation } from "@tanstack/solid-query";
import { History, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-solid";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  effectivePrompt,
  type HarnessPromptBaseline,
  harnessPromptsAPI,
  type InferenceEndpoint,
  inferenceAPI,
  PROMPT_HARNESSES,
  type PromptHarness,
  type PromptMode,
  type PromptRevision,
  PROMPT_REVISION_PAGE,
  promptRevisionsAPI,
  queryKeys,
  readPromptPolicy,
  writePromptPolicy,
  readSpeculativeOverride,
  writeSpeculativeOverride,
  type SpeculativeOverride,
  speculativeCompactionLabel,
} from "@heyditto/api-client";
import { createQuery, formatDateTime, formatRelative } from "@heyditto/console-core";
import {
  Chip,
  confirm,
  EmptyState,
  errorMessage,
  Field,
  LoadingRows,
  Notice,
  Pill,
  Select,
  Tabs,
  Textarea,
  toast,
} from "@heyditto/console-ui";
import { ClaudeLaunchDefaults } from "./ClaudeLaunchDefaults";
import { PromptDiff } from "./PromptDiff";

/** Same UTF-8 byte heuristic as the gateway's savings ledger, not a tokenizer. */
export function promptTokenEstimate(text: string) {
  return Math.floor(new TextEncoder().encode(text).length / 2.8);
}

function PromptTokenComparison(props: { stock: string; effective: string }) {
  const stock = () => promptTokenEstimate(props.stock);
  const yours = () => promptTokenEstimate(props.effective);
  const delta = () => yours() - stock();
  return (
    <div class="stack-sm" data-testid="prompt-token-comparison">
      <p class="small">
        Stock: <strong>{stock().toLocaleString()}</strong> tokens · Your prompt:{" "}
        <strong>{yours().toLocaleString()}</strong> tokens · Difference:{" "}
        <strong>
          {delta() > 0 ? "+" : ""}
          {delta().toLocaleString()}
        </strong>{" "}
        tokens
      </p>
      <p class="tiny muted">
        Estimates at 2.8 UTF-8 bytes per token. Your prompt includes additions in append mode.
        Savings are recorded only when a shorter replacement is used in a completed request.
      </p>
    </div>
  );
}

/**
 * Editing, diffing and auditing the system prompt an endpoint gives Codex or
 * Claude Code.
 *
 * This is the one endpoint setting that changes how every session behaves while
 * being invisible in the agent's own output, so the panel is built around three
 * questions a team actually asks: what does this differ from (the diff against
 * the vendored baseline), who changed it and when (the history), and how do we
 * get back (revert, in either direction).
 *
 * Reset and clear are deliberately separate. Reset drops the endpoint's text so
 * it tracks the vendored baseline again; clear stores an empty prompt, which
 * means the agent runs with none at all. Collapsing them would make one of the
 * two unreachable — including in the enabled/disabled logic below, which is
 * where the distinction is easiest to lose.
 */

const MODE_OPTIONS: Array<{ value: PromptMode; label: string }> = [
  { value: "replace", label: "Replace the harness prompt" },
  { value: "append", label: "Append to the harness prompt" },
];

/** A per-harness draft, so switching tabs cannot throw typed work away. */
type Drafts = Partial<Record<PromptHarness, { text?: string; mode?: PromptMode }>>;

export function PromptStudio(props: {
  endpoint: InferenceEndpoint;
  canManage: boolean;
  /** Refetches the endpoint this panel renders. See EndpointDetail.refresh. */
  onSaved: () => void;
}) {
  const [harness, setHarness] = createSignal<PromptHarness>("codex");
  const [view, setView] = createSignal<"edit" | "diff" | "history">("edit");
  /**
   * Drafts are undefined until the operator types, which keeps the panel
   * showing the stored policy while it reloads after a save or a revert rather
   * than pinning whatever was on screen when the request went out. They are
   * kept per harness: switching to Claude Code and back must not silently
   * discard an edit in progress on Codex.
   */
  const [drafts, setDrafts] = createSignal<Drafts>({});
  const draft = () => drafts()[harness()]?.text;
  const draftMode = () => drafts()[harness()]?.mode;
  const editDraft = (patch: { text?: string; mode?: PromptMode }) =>
    setDrafts((current) => ({
      ...current,
      [harness()]: { ...current[harness()], ...patch },
    }));
  const clearDraft = () => setDrafts((current) => ({ ...current, [harness()]: undefined }));

  const baselines = createQuery(() => ({
    queryKey: ["harness-prompt-baselines"],
    queryFn: () => harnessPromptsAPI.list(),
    staleTime: Infinity,
  }));
  const history = createQuery(() => ({
    queryKey: [...queryKeys.endpointKeys(props.endpoint.id), "prompt-revisions", harness()],
    queryFn: () => promptRevisionsAPI.list(props.endpoint.id, harness()),
  }));

  const baseline = createMemo<HarnessPromptBaseline | undefined>(() =>
    baselines.data?.find((b) => b.harness === harness()),
  );
  const stored = createMemo(() => readPromptPolicy(props.endpoint.providerOptions, harness()));
  const mode = createMemo<PromptMode>(() => draftMode() ?? stored().mode);
  /** Tracking the baseline is the state a reset returns to; an edit leaves it. */
  const tracksBaseline = createMemo(() => stored().prompt === null && draft() === undefined);
  /**
   * What is in the editor. An endpoint with no prompt of its own is seeded with
   * the stock prompt so there is something to edit — but only in replace mode.
   * In append mode the box holds ONLY the operator's additions, and seeding it
   * with the baseline would make saving append the whole stock prompt to itself.
   */
  const text = createMemo(() => {
    const typed = draft();
    if (typed !== undefined) return typed;
    const own = stored().prompt;
    if (own !== null) return own;
    return mode() === "append" ? "" : (baseline()?.prompt ?? "");
  });
  /**
   * Dirty compares against the STORED policy, where "no prompt of its own" is
   * null rather than "". Folding those together with `?? ""` silently disables
   * Save for the one edit that turns a baseline-tracking endpoint into one that
   * runs with no system prompt at all — the clear this panel exists to offer.
   */
  const dirty = createMemo(() => {
    const own = stored().prompt;
    // What the box holds if the operator has not typed: the stored text, or
    // the seed this panel put there for them.
    const seeded = own ?? (mode() === "append" ? "" : (baseline()?.prompt ?? ""));
    const typed = draft();
    const current = typed ?? seeded;
    if (own === null) {
      // Still tracking the baseline. Saving is a change only if the box now
      // differs from the seed — otherwise Save would pin the endpoint to a
      // frozen copy of today's stock prompt, which is the harm this panel
      // warns about elsewhere. Mode alone is not a change either: without a
      // prompt of its own the gateway never applies it.
      return current !== seeded;
    }
    return current !== own || mode() !== stored().mode;
  });

  /**
   * Writes the policy back into providerOptions.
   *
   * The bag is rebuilt from a FRESH read of the endpoint rather than the cached
   * copy this panel rendered from: a PATCH replaces providerOptions wholesale,
   * so writing a stale bag would silently revert a setting someone else changed
   * in the meantime — and, worse, the audit log would faithfully record that
   * reversion under this operator's name. Refetching first narrows the window
   * to the request itself; it does not close it, which needs an If-Match on the
   * endpoint (ditto-assistant/backend#2652).
   */
  let writingOptions = false;
  const writeOptions = async <T,>(write: () => Promise<T>) => {
    if (writingOptions)
      throw new Error("Another prompt setting is saving. Try again when it finishes.");
    writingOptions = true;
    try {
      return await write();
    } finally {
      writingOptions = false;
    }
  };
  const writePolicy = async (
    forHarness: PromptHarness,
    prompt: string | null,
    nextMode: PromptMode,
  ) =>
    writeOptions(async () => {
      const fresh = await inferenceAPI.list(props.endpoint.companyId ?? undefined);
      const current = fresh.endpoints.find((e) => e.id === props.endpoint.id);
      // Falling back to the cached endpoint would quietly restore the lost-update
      // this refetch exists to narrow, and write a bag read minutes ago. An
      // endpoint that has vanished from its own scope — moved to another
      // organization, or access narrowed — is a reason to stop, not to guess.
      if (!current)
        throw new Error(
          "This endpoint is no longer visible in its workspace, so its current settings could not be read. Reload before saving.",
        );
      return inferenceAPI.update(
        props.endpoint.id,
        {
          providerOptions: writePromptPolicy(current.providerOptions, {
            ...readPromptPolicy(current.providerOptions, forHarness),
            harness: forHarness,
            prompt,
            mode: nextMode,
          }),
        },
        // Without this the audit log records a person editing in the console as
        // `source: "api"`, which is exactly the distinction it exists to draw.
        { surface: "console" },
      );
    });

  /**
   * Clears the draft for the harness the write STARTED on.
   *
   * A mutation runs asynchronously, so by the time it lands the operator may
   * have switched tabs; clearing "the current harness" would discard an edit in
   * progress on a harness this write never touched.
   */
  const afterWrite = (job: { harness: PromptHarness; draft: Drafts[PromptHarness] }) => {
    setDrafts((current) =>
      current[job.harness] === job.draft ? { ...current, [job.harness]: undefined } : current,
    );
    void history.refetch();
    props.onSaved();
  };

  /**
   * Everything a write needs, captured synchronously at click time.
   *
   * Reading harness()/text()/mode() inside mutationFn reads them again AFTER
   * the refetch it awaits — so switching tabs mid-save wrote the newly selected
   * harness's key with the old harness's text: the edit was lost and the other
   * harness was silently pinned to a frozen copy of its stock prompt, under a
   * green "saved" toast.
   */
  const pending = () => ({
    harness: harness(),
    text: text(),
    mode: mode(),
    draft: drafts()[harness()],
  });

  const save = createMutation(() => ({
    mutationFn: (job: ReturnType<typeof pending>) => writePolicy(job.harness, job.text, job.mode),
    onSuccess: (_result, job) => {
      toast.success("Prompt saved and recorded");
      afterWrite(job);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  const reset = createMutation(() => ({
    mutationFn: (job: ReturnType<typeof pending>) => writePolicy(job.harness, null, job.mode),
    onSuccess: (_result, job) => {
      toast.success("Reset to the harness prompt");
      afterWrite(job);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  // The harness's speculative-compaction override lives in the same
  // providerOptions bag as its prompt; "inherit" removes it so the endpoint's
  // own setting applies. Written with the same read-modify-write refetch as the
  // prompt so a concurrent change to another key is not clobbered.
  const storedOverride = () => readSpeculativeOverride(props.endpoint.providerOptions, harness());
  // A local draft so the Select reflects intent immediately but never lingers
  // on an unsaved value: it re-seeds from the stored value whenever that
  // changes (harness switch, or a save refetch), and the mutation reverts it on
  // failure. Mirrors how the prompt mode is drafted.
  const [overrideDraft, setOverrideDraft] = createSignal<SpeculativeOverride>(storedOverride());
  createEffect(() => setOverrideDraft(storedOverride()));
  const setSpeculative = createMutation(() => ({
    mutationFn: async (job: { harness: PromptHarness; override: SpeculativeOverride }) =>
      writeOptions(async () => {
        const fresh = await inferenceAPI.list(props.endpoint.companyId ?? undefined);
        const current = fresh.endpoints.find((e) => e.id === props.endpoint.id);
        if (!current)
          throw new Error(
            "This endpoint is no longer visible in its workspace. Reload before saving.",
          );
        return inferenceAPI.update(
          props.endpoint.id,
          {
            providerOptions: writeSpeculativeOverride(
              current.providerOptions,
              job.harness,
              job.override,
            ),
          },
          { surface: "console" },
        );
      }),
    onSuccess: (_result, job) => {
      toast.success(
        job.override === "inherit"
          ? "Override cleared — this harness follows the endpoint setting"
          : "Speculative compaction override saved",
      );
      props.onSaved();
    },
    onError: (cause) => {
      setOverrideDraft(storedOverride()); // failed save: show the still-stored value, not the pick
      toast.error(errorMessage(cause));
    },
  }));

  const [restoring, setRestoring] = createSignal<number | undefined>();
  const revert = createMutation(() => ({
    // Same capture-at-click-time rule as save: the harness is read here, not
    // after the request, so switching tabs cannot retarget a restore.
    mutationFn: (job: ReturnType<typeof pending> & { seq: number }) => {
      setRestoring(job.seq);
      return promptRevisionsAPI.revert(props.endpoint.id, job.harness, job.seq);
    },
    onSuccess: (_result, job) => {
      toast.success("Restored — the change is itself recorded");
      afterWrite(job);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
    onSettled: () => setRestoring(undefined),
  }));

  /**
   * Switching mode has to reconsider what is in the box.
   *
   * Replace mode seeds the editor with the stock prompt so there is something
   * to edit; append mode's box holds only the additions. Seeding is keyed off
   * "no draft yet", so an operator who edits first and switches mode second was
   * left with the whole stock prompt under a "Your additions" label — saving
   * that appended the stock prompt to itself, the same doubling as before, one
   * click later. Text the operator actually wrote is never discarded; only a
   * draft still identical to the seed is.
   */
  const changeMode = (next: PromptMode) => {
    const stock = baseline()?.prompt ?? "";
    const typed = draft();
    // Untouched means the box still holds whatever this panel seeded, which on
    // a baseline-tracking endpoint is the stock prompt in replace mode and
    // nothing in append mode. Both count, or switching append → replace would
    // leave the empty append box behind and Save would write an endpoint with
    // no system prompt at all.
    const untouched =
      stored().prompt === null && (typed === undefined || typed === "" || typed === stock);
    editDraft({
      mode: next,
      ...(untouched ? { text: next === "append" ? "" : stock } : {}),
    });
  };

  /** The right-hand side of the diff: what the agent would actually run on. */
  const effective = createMemo(() =>
    effectivePrompt(
      { ...stored(), harness: harness(), prompt: tracksBaseline() ? null : text(), mode: mode() },
      baseline()?.prompt ?? "",
    ),
  );

  /** Switching harness keeps drafts, so this only warns when one exists. */
  const switchHarness = (next: PromptHarness) => setHarness(next);

  return (
    <div class="stack">
      <ClaudeLaunchDefaults
        endpoint={props.endpoint}
        canManage={props.canManage}
        onSaved={props.onSaved}
      />

      <Tabs
        label="Harness"
        value={harness()}
        onChange={switchHarness}
        options={PROMPT_HARNESSES.map((h) => ({
          value: h,
          label: h === "codex" ? "Codex" : "Claude Code",
        }))}
      />

      <Show when={baseline()}>
        {(b) => (
          <p class="tiny muted">
            Stock prompt: {b().version} · {b().chars.toLocaleString()} characters · {b().source}
          </p>
        )}
      </Show>

      <Field
        label="Speculative compaction"
        hint="Per-harness override for this endpoint's idle-compaction setting. Inherit follows the endpoint's own choice; the others force it for this harness. Only Claude Code acts on this today, so it is disabled for Codex."
      >
        <Select
          aria-label="Speculative compaction override"
          value={overrideDraft()}
          // Codex's idle compaction is not wired yet, so an override there
          // would silently no-op; don't let one be stored.
          disabled={
            !props.canManage ||
            harness() === "codex" ||
            save.isPending ||
            reset.isPending ||
            setSpeculative.isPending
          }
          options={[
            { value: "inherit", label: "Inherit the endpoint setting" },
            { value: "off", label: speculativeCompactionLabel("off") },
            { value: "snapshot", label: speculativeCompactionLabel("snapshot") },
            { value: "auto", label: speculativeCompactionLabel("auto") },
          ]}
          onChange={(event) => {
            const override = event.currentTarget.value as SpeculativeOverride;
            setOverrideDraft(override); // optimistic; reverted on error above
            setSpeculative.mutate({ harness: harness(), override });
          }}
        />
      </Field>

      <Show when={history.data && !history.data.verified}>
        <Notice
          tone="coral"
          icon={<ShieldAlert aria-hidden="true" />}
          title="History does not verify"
        >
          <p>
            Replaying this endpoint's prompt history failed at revision {history.data?.brokenAt}:{" "}
            {history.data?.brokenReason} Treat the entries below as unproven and tell Ditto support.
          </p>
        </Notice>
      </Show>

      <Tabs
        label="Prompt view"
        value={view()}
        onChange={setView}
        options={[
          { value: "edit", label: "Rewrite" },
          { value: "diff", label: "Diff vs stock" },
          { value: "history", label: "History", count: history.data?.revisions.length },
        ]}
      />

      <Show when={view() === "edit"}>
        {/*
          The editor waits for the baselines. Rendering it early shows an empty
          box under copy that says the endpoint runs on the stock prompt shown
          below — and anything typed into it wins over the baseline that arrives
          later, so Save would write the fragment as the whole prompt.
        */}
        <Show when={!baselines.isPending} fallback={<LoadingRows rows={4} />}>
          <Show
            when={!baselines.isError || stored().prompt !== null}
            fallback={
              <Notice tone="coral" title="Could not load the stock prompts">
                <p>
                  {errorMessage(baselines.error)} Editing is disabled until they load, because this
                  endpoint runs on the stock prompt and there is nothing to edit from.
                </p>
                <Pill onClick={() => void baselines.refetch()}>Try again</Pill>
              </Notice>
            }
          >
            <div class="stack-sm">
              <Show when={tracksBaseline()}>
                <p class="tiny muted">
                  This endpoint has no prompt of its own and runs on the stock {harness()} prompt.
                  Editing here starts a version of your own.
                </p>
              </Show>
              <Field
                label="Mode"
                hint="Replace runs the agent on your text alone. Append keeps the harness's own prompt and adds yours after it."
              >
                <Select
                  aria-label="Mode"
                  value={mode()}
                  disabled={!props.canManage}
                  options={MODE_OPTIONS}
                  onChange={(event) => changeMode(event.currentTarget.value as PromptMode)}
                />
              </Field>
              <Field
                label={mode() === "append" ? "Your additions" : "System prompt"}
                hint={`${text().length.toLocaleString()} characters${
                  text() === "" && !tracksBaseline()
                    ? " — saving this runs the agent with no system prompt"
                    : ""
                }`}
              >
                <Textarea
                  mono
                  rows={18}
                  value={text()}
                  disabled={!props.canManage}
                  spellcheck={false}
                  onInput={(event) => editDraft({ text: event.currentTarget.value })}
                />
              </Field>
              <Show when={props.canManage}>
                <div class="row-sm">
                  <Pill
                    tone="dark"
                    busy={save.isPending}
                    disabled={!dirty() || setSpeculative.isPending || reset.isPending}
                    title={dirty() ? undefined : "Nothing to save — this matches the stored prompt"}
                    onClick={() => save.mutate(pending())}
                  >
                    Save prompt
                  </Pill>
                  <Pill
                    busy={reset.isPending}
                    disabled={tracksBaseline() || setSpeculative.isPending || save.isPending}
                    onClick={() =>
                      confirm({
                        title: `Reset ${harness()} to the stock prompt?`,
                        confirmLabel: "Reset to default",
                        body: (
                          <p>
                            The endpoint goes back to tracking the vendored prompt. Your text stays
                            in the history and can be restored.
                          </p>
                        ),
                        onConfirm: () => reset.mutateAsync(pending()),
                      })
                    }
                  >
                    <RotateCcw aria-hidden="true" /> Reset to default
                  </Pill>
                  <Show when={draft() !== undefined || draftMode() !== undefined}>
                    <Pill onClick={clearDraft}>Discard changes</Pill>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>
        </Show>
      </Show>

      <Show when={view() === "diff"}>
        <Show
          when={baseline()}
          fallback={
            <p class="tiny muted">
              {baselines.isPending
                ? "Loading the stock prompt…"
                : baselines.isError
                  ? "The stock prompts could not be loaded, so there is nothing to diff against."
                  : "No stock prompt is vendored for this harness."}
            </p>
          }
        >
          {(b) => (
            <>
              <PromptTokenComparison stock={b().prompt} effective={effective()} />
              <Show
                when={effective() !== b().prompt}
                fallback={
                  <p class="tiny muted">
                    Identical to the stock {harness()} prompt — nothing to show.
                  </p>
                }
              >
                <PromptDiff
                  baseline={b().prompt}
                  edited={effective()}
                  name={`${harness()}-system-prompt.md`}
                />
              </Show>
            </>
          )}
        </Show>
      </Show>

      <Show when={view() === "history"}>
        <Show when={!history.isPending} fallback={<LoadingRows rows={3} />}>
          {/*
            An audit view must never render a failed load as "no changes". That
            reads as proof the prompt was never touched, which is the opposite
            of what a failed request tells you.
          */}
          <Show
            when={!history.isError}
            fallback={
              <Notice tone="coral" title="Could not load the history">
                <p>
                  {errorMessage(history.error)} This does not mean the endpoint has no recorded
                  changes — it means we could not read them.
                </p>
                <Pill onClick={() => void history.refetch()}>Try again</Pill>
              </Notice>
            }
          >
            <Show
              when={history.data?.revisions.length}
              fallback={
                <EmptyState
                  icon={<History aria-hidden="true" />}
                  title="No recorded changes"
                  description={`Every edit to this endpoint's ${harness()} prompt from now on is recorded here with who made it.`}
                />
              }
            >
              <Show when={history.data?.verified}>
                <p class="tiny muted">
                  <ShieldCheck aria-hidden="true" />{" "}
                  <Show
                    when={!history.data?.partial}
                    fallback={
                      <>
                        The revisions shown replay cleanly (from #{history.data?.verifiedFrom}
                        onwards). This endpoint's history is too long to re-check in full, so this
                        does not cover the whole chain back to its first revision.
                      </>
                    }
                  >
                    The whole chain replays cleanly — no revision was edited or removed after the
                    fact.
                  </Show>
                  <Show when={(history.data?.revisions.length ?? 0) >= PROMPT_REVISION_PAGE}>
                    {" "}
                    Showing the {PROMPT_REVISION_PAGE} most recent.
                  </Show>
                </p>
              </Show>
              <div class="rows">
                <For each={history.data?.revisions}>
                  {(rev, index) => (
                    <RevisionRow
                      revision={rev}
                      isCurrent={index() === 0}
                      canManage={props.canManage}
                      busy={restoring() === rev.seq}
                      disabled={revert.isPending}
                      onRestore={() => revert.mutate({ ...pending(), seq: rev.seq })}
                    />
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  );
}

/**
 * One entry in the audit log. It leads with what the revision did rather than
 * its number, because "reset to the stock prompt" and "replaced it with 4,000
 * characters" are what someone scanning for a bad change is looking for.
 */
function RevisionRow(props: {
  revision: PromptRevision;
  isCurrent: boolean;
  canManage: boolean;
  busy: boolean;
  disabled: boolean;
  onRestore: () => void;
}) {
  const summary = () => {
    const rev = props.revision;
    if (rev.prompt === null) return "Reset to the stock prompt";
    if (rev.prompt === "") return "Cleared the prompt — the agent runs with none";
    const verb = rev.mode === "append" ? "Appended" : "Replaced with";
    return `${verb} ${rev.prompt.length.toLocaleString()} characters`;
  };
  const hash = () => props.revision.entryHash ?? "";
  return (
    <div class="row">
      <span class="lead">
        <strong class="cluster">
          {summary()}
          <Show when={props.isCurrent}>
            <Chip tone="green">current</Chip>
          </Show>
          <Show when={props.revision.revertedFromSeq !== undefined}>
            <Chip title={`Restored revision ${props.revision.revertedFromSeq}`}>
              restore of #{props.revision.revertedFromSeq}
            </Chip>
          </Show>
        </strong>
        <small>
          #{props.revision.seq} · {props.revision.actorUid} · via {props.revision.source} ·{" "}
          <span title={formatDateTime(props.revision.recordedAt)}>
            {formatRelative(props.revision.recordedAt)}
          </span>{" "}
          · stock {props.revision.baselineVersion}
          <Show when={hash()}>
            {" · "}
            <code class="tiny faint" title={`entry hash ${hash()}`}>
              {hash().slice(0, 12)}
            </code>
          </Show>
        </small>
      </span>
      <span class="trail cluster">
        <Show when={props.canManage && !props.isCurrent}>
          <Pill
            size="sm"
            busy={props.busy}
            disabled={props.disabled && !props.busy}
            onClick={props.onRestore}
          >
            Restore
          </Pill>
        </Show>
      </span>
    </div>
  );
}
