import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { useAppearance } from "@heyditto/console-core";

/**
 * The stock-vs-edited view of a system prompt, rendered with diffs.com's
 * viewer (`@pierre/diffs`, Apache-2.0).
 *
 * Two things make it worth a third-party dependency here rather than a hand
 * rolled line list. The prompts are 20 KB of prose, so a reader needs collapsed
 * context and expandable hunks to find the three lines that changed; and the
 * viewer renders into a shadow root with its own styles, so a 20 KB diff cannot
 * inherit — or leak into — the console's CSS.
 *
 * It is loaded on demand. The library carries Shiki and a worker pool, which is
 * far too much to put in the bundle every console page pays for when only this
 * panel, opened deliberately, ever shows a diff.
 *
 * Cost to know about: Shiki statically imports its whole grammar map, so the
 * build emits a lazy chunk per language (~320 files, ~11 MB of assets that are
 * never fetched unless a diff is opened). Nothing here can tree-shake that —
 * it is the price of the viewer, not of how it is used.
 */

type DiffModule = {
  FileDiff: new (options?: Record<string, unknown>) => {
    render: (props: Record<string, unknown>) => boolean;
    cleanUp: (recycle?: boolean) => void;
  };
  parsePatchFiles: (data: string) => Array<{ files: unknown[] }>;
};

let modulePromise: Promise<DiffModule | null> | undefined;

/**
 * Loads the viewer once per session. A failure resolves to null rather than
 * rejecting: a diff that will not load is a reason to fall back to plain text,
 * never a reason to lose the editor the operator is in the middle of using.
 */
async function loadDiffModule(): Promise<DiffModule | null> {
  modulePromise ??= (async () => {
    try {
      const [diffs, jsdiff] = await Promise.all([import("@pierre/diffs"), import("diff")]);
      createPatchText = jsdiff.createTwoFilesPatch;
      return diffs as unknown as DiffModule;
    } catch {
      // Do not cache the failure: a chunk fetch that failed once — routine
      // right after a deploy invalidates hashed asset URLs — would otherwise
      // leave this panel permanently unable to diff, with no retry.
      modulePromise = undefined;
      return null;
    }
  })();
  return modulePromise;
}

let createPatchText:
  | ((
      oldName: string,
      newName: string,
      oldText: string,
      newText: string,
      oldHeader?: string,
      newHeader?: string,
      options?: { context?: number },
    ) => string)
  | undefined;

export function PromptDiff(props: {
  /** The stock prompt: what the endpoint is diverging from. */
  baseline: string;
  /** What the agent would actually run on if this were saved. */
  edited: string;
  /** Display name for both sides; identical names render as a modification. */
  name: string;
  /** Unified is easier to read for prose; split is better for wide edits. */
  split?: boolean;
}) {
  const appearance = useAppearance();
  const [host, setHost] = createSignal<HTMLDivElement>();
  const [failed, setFailed] = createSignal(false);
  const [ready, setReady] = createSignal(false);

  /**
   * The live viewer, kept outside the effect so cleanup can reach it.
   *
   * onCleanup cannot be registered after an `await`: Solid restores the owner
   * synchronously when the effect body first yields, so a cleanup registered in
   * the continuation is discarded and every render leaks a FileDiff — each one
   * holding a worker pool, a resize observer and interaction listeners. The
   * effect therefore disposes the PREVIOUS viewer itself, and a single
   * synchronous onCleanup disposes the last one on unmount.
   */
  let view: { cleanUp: (recycle?: boolean) => void } | undefined;
  let generation = 0;
  let unmounted = false;
  const dispose = () => {
    view?.cleanUp();
    view = undefined;
  };
  // The generation counter guards render-against-render. Unmount is a separate
  // race: onCleanup runs while an import is still in flight, and the
  // continuation would then build a viewer into a detached node with nothing
  // left to dispose it.
  onCleanup(() => {
    unmounted = true;
    dispose();
  });

  createEffect(
    on(
      () =>
        [props.baseline, props.edited, props.name, props.split, host(), appearance.mode()] as const,
      async ([baseline, edited, name, split, container, mode]) => {
        if (!container) return;
        // A render that started before this one must not install its viewer
        // over ours when its import finally resolves.
        const mine = ++generation;
        const mod = await loadDiffModule();
        if (unmounted || mine !== generation) return;
        if (!mod || !createPatchText) {
          dispose();
          container.replaceChildren();
          setReady(false);
          setFailed(true);
          return;
        }
        // Same filename on both sides so the viewer reports a modification
        // rather than a rename, which is what an edited prompt actually is.
        const patch = createPatchText(name, name, baseline, edited, "", "", { context: 6 });
        const parsed = mod.parsePatchFiles(patch);
        const fileDiff = parsed[0]?.files[0];
        if (!fileDiff) {
          dispose();
          container.replaceChildren();
          setReady(false);
          setFailed(true);
          return;
        }
        setFailed(false);
        setReady(false);
        dispose();
        // The container must be <diffs-container>, the custom element importing
        // FileDiff defines. Its shadow root carries the viewer's whole
        // stylesheet, so rendering into a plain div produces the right diff
        // content with none of the gutters, colours or grid.
        const element = document.createElement("diffs-container");
        container.replaceChildren(element);
        const instance = new mod.FileDiff({
          diffStyle: split ? "split" : "unified",
          overflow: "wrap",
          disableFileHeader: true,
          // The viewer paints its own ground inside a shadow root, so without
          // this it renders its light theme inside a dark console.
          themeType: mode,
          theme: { dark: "github-dark", light: "github-light" },
        });
        instance.render({
          fileDiff,
          fileContainer: element,
          oldFile: { name, contents: baseline },
          newFile: { name, contents: edited },
        });
        view = instance;
        setReady(true);
      },
    ),
  );

  return (
    <div class="stack-sm">
      <Show
        when={!failed()}
        fallback={
          <p class="tiny muted">
            The diff viewer could not load, so this comparison is unavailable. Your prompt is
            untouched — the Rewrite tab still has it.
          </p>
        }
      >
        <Show when={!ready()}>
          <p class="tiny muted">Rendering diff…</p>
        </Show>
      </Show>
      {/* tabindex makes a 20 KB scrolling diff reachable without a mouse. */}
      <div
        ref={setHost}
        tabindex="0"
        role="region"
        aria-label={`Diff of the ${props.name} prompt against the stock prompt`}
        style={{ "max-height": "60vh", overflow: "auto" }}
      />
    </div>
  );
}
