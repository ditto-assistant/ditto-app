import { Github, Terminal } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import { CodeBlock, Field, Input, Notice, Segmented } from "@heyditto/console-ui";
import {
  CATEGORIES,
  type DestinationCategory,
  destination,
  destinationsIn,
  initialValues,
  type QuickSetupTarget,
} from "./key-destinations";

export {
  quickSetupCommands,
  REPO_PLACEHOLDER,
  shq,
  type DestinationCategory,
  type QuickSetupTarget,
} from "./key-destinations";

/**
 * "Where do you want this key?" — shown after minting an endpoint key and as
 * the Connect tab. Coding agents come first because `npx @heyditto/cli
 * claude|codex` mints and revokes its own short-lived key, so most people
 * never need a long-lived one.
 *
 * Every other destination leads with the CLI-first command: `heyditto
 * endpoints keys create` hands the key to that platform's own CLI over stdin,
 * so it never reaches a terminal, shell history or this page. The manual
 * fallbacks keep the value on stdin too. When `key` is empty the commands use
 * a `$DITTO_INFERENCE_KEY` placeholder.
 */
export function KeyQuickSetup(props: {
  slug: string;
  baseUrl: string;
  /** The freshly minted plaintext, if the panel follows a mint; never persisted. */
  key?: string;
  /** Extra snippets for the raw API tab (cURL, Python). */
  api?: Array<{ title: string; code: string }>;
  initialTarget?: QuickSetupTarget;
  compact?: boolean;
  /**
   * Whether the viewer may mint keys on this endpoint. The CLI mints one for
   * the session, so without that right its commands would fail: say so
   * instead of offering them. Defaults to true.
   */
  canMint?: boolean;
}) {
  const initial = destination(props.initialTarget ?? "agents");
  const [category, setCategory] = createSignal<DestinationCategory>(initial.category);
  const [target, setTarget] = createSignal<QuickSetupTarget>(initial.id);
  const [values, setValues] = createSignal<Record<string, Record<string, string>>>({
    [initial.id]: initialValues(initial.id),
  });

  const current = createMemo(() => destination(target()));
  const siblings = createMemo(() => destinationsIn(category()));
  const fieldValues = createMemo(() => values()[target()] ?? initialValues(target()));
  const blocks = createMemo(() =>
    current().blocks(fieldValues(), { slug: props.slug, baseUrl: props.baseUrl, key: props.key }),
  );

  const secondary = createMemo(() => (current().cli ? blocks().slice(1) : blocks()));

  /** Picking a category selects its first destination, keeping one row of state. */
  const pickCategory = (next: DestinationCategory) => {
    setCategory(next);
    pickTarget(destinationsIn(next)[0].id);
  };
  const pickTarget = (next: QuickSetupTarget) => {
    setValues((all) => (all[next] ? all : { ...all, [next]: initialValues(next) }));
    setTarget(next);
  };
  const setField = (key: string, value: string) =>
    setValues((all) => ({ ...all, [target()]: { ...all[target()], [key]: value } }));

  return (
    <div class="stack" style={{ gap: "14px" }}>
      <div class="between" style={{ "flex-wrap": "wrap", gap: "10px" }}>
        <span class="kicker plain">Where do you want this key?</span>
        <Segmented
          label="Key destination"
          value={category()}
          options={CATEGORIES}
          onChange={pickCategory}
        />
      </div>

      <Show when={siblings().length > 1}>
        <div class="between" style={{ "flex-wrap": "wrap", gap: "10px" }}>
          <Segmented
            label={`${CATEGORIES.find((c) => c.value === category())?.label} destination`}
            value={target()}
            options={siblings().map((d) => ({ value: d.id, label: d.label }))}
            onChange={pickTarget}
          />
        </div>
      </Show>

      <Show when={target() === "agents"}>
        <Show
          when={props.canMint !== false}
          fallback={
            <Notice
              tone="paper"
              icon={<Terminal aria-hidden="true" />}
              title="You can't use this endpoint from the CLI yet"
            >
              The Ditto CLI mints a temporary key for the endpoint it uses, and you can't mint keys
              on this one. Ask an owner or admin for a spending allowance (Credits) or for key
              access; until then these commands would fail, and nothing is billed.
            </Notice>
          }
        >
          <Notice
            tone="green"
            icon={<Terminal aria-hidden="true" />}
            title="You usually don't need a key for coding agents"
          >
            The Ditto CLI signs you in through the browser, mints a temporary key for this endpoint
            and revokes it when the agent exits. Nothing to copy, nothing to rotate. Its usage is
            billed to this endpoint.
          </Notice>
        </Show>
      </Show>

      <Show when={current().fields.length > 0}>
        <div class="inline-form">
          <For each={current().fields}>
            {(field) => (
              <Field label={field.label} class="grow">
                <Input
                  mono
                  value={fieldValues()[field.key] ?? ""}
                  placeholder={field.placeholder}
                  aria-label={field.label}
                  onInput={(event) => setField(field.key, event.currentTarget.value)}
                />
              </Field>
            )}
          </For>
        </div>
      </Show>

      <Show when={props.canMint !== false && current().cli}>
        {(cli) => (
          <Notice
            icon={
              target() === "github" ? (
                <Github aria-hidden="true" />
              ) : (
                <Terminal aria-hidden="true" />
              )
            }
            title="Recommended: let the CLI set the secret"
          >
            `heyditto endpoints keys create` mints a fresh key and hands it to `{cli()}` over stdin,
            so the key never appears in your terminal, shell history or this page. It checks that `
            {cli()}` is installed and signed in before minting anything.
          </Notice>
        )}
      </Show>

      {/* Destinations that delegate to a CLI lead with that command, full width;
          the rest (coding agents) stay a pair of equal snippets. */}
      <Show when={props.canMint !== false && current().cli && blocks().length > 0}>
        <CodeBlock title={blocks()[0].title} code={blocks()[0].code} />
      </Show>
      <Show when={(props.canMint !== false || target() !== "agents") && secondary().length > 0}>
        <div class="grid-2">
          <For each={secondary()}>
            {(block) => <CodeBlock title={block.title} code={block.code} />}
          </For>
        </div>
      </Show>

      <Show when={target() === "api"}>
        <div class="grid-2">
          <For each={props.api ?? []}>
            {(snippet) => <CodeBlock title={snippet.title} code={snippet.code} />}
          </For>
        </div>
      </Show>
    </div>
  );
}
