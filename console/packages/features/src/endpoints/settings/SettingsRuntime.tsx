import {
  CONTEXT_COMPACTIONS,
  type ContextCompaction,
  contextCompactionLabel,
  granularityLabel,
  INFERENCE_MAX_MEMORY_DEPTH,
  INFERENCE_MAX_TOOL_ROUNDS,
  SPECULATIVE_COMPACTIONS,
  type SpeculativeCompaction,
  speculativeCompactionLabel,
  STREAM_GRANULARITIES,
  type StreamGranularity,
} from "@heyditto/api-client";
import { Field, Input, Select, Switch } from "@heyditto/console-ui";
import { useEndpointFlags } from "../useEndpointFlags";
import type { SettingsPanelContext } from "./EndpointSettings";

/**
 * Whether memories are recalled into each request, and how many — under
 * Behavior › Memory, beside the space they are read from. People looking to
 * turn recall off went to Memory first, and found it under Advanced.
 *
 * The switch writes immediately rather than waiting for this panel's Save —
 * see useEndpointFlags.
 */
export function SettingsRecall(props: { context: SettingsPanelContext }) {
  const draft = props.context.draft;
  const disabled = props.context.disabled;
  const e = () => props.context.endpoint();
  const flags = useEndpointFlags(e, props.context.onSaved);
  const [depth, setDepth] = draft.bind("depth");
  return (
    <div class="stack">
      <Switch
        checked={e().recallEnabled}
        disabled={disabled() || flags.writingFlag("recallEnabled")}
        label="Recall memories"
        hint="Inject memories from this endpoint's space into each request. Applies as soon as you change it; off ignores the depth below."
        onChange={(on) => flags.setFlag("recallEnabled", on)}
      />
      <Field
        label="Memory depth"
        hint={
          e().recallEnabled
            ? `0–${INFERENCE_MAX_MEMORY_DEPTH} memories injected per request.`
            : "Recall is off, so nothing is injected whatever this says."
        }
      >
        <Input
          type="number"
          min="0"
          max={INFERENCE_MAX_MEMORY_DEPTH}
          value={depth()}
          disabled={disabled() || !e().recallEnabled}
          onInput={(event) => setDepth(Number(event.currentTarget.value))}
        />
      </Field>
    </div>
  );
}

/**
 * How many tool rounds a turn is allowed, how context is compacted, and how
 * tool calls stream.
 *
 * Code mode writes immediately rather than waiting for this panel's Save —
 * see useEndpointFlags.
 */
export function SettingsRuntime(props: { context: SettingsPanelContext }) {
  const draft = props.context.draft;
  const disabled = props.context.disabled;
  const e = () => props.context.endpoint();
  const flags = useEndpointFlags(e, props.context.onSaved);
  const [rounds, setRounds] = draft.bind("rounds");
  const [compaction, setCompaction] = draft.bind("compaction");
  const [speculative, setSpeculative] = draft.bind("speculative");
  const [granularity, setGranularity] = draft.bind("granularity");
  return (
    <div class="stack">
      <Switch
        checked={e().codeMode}
        disabled={disabled() || flags.writingFlag("codeMode")}
        hint="Give the agent a sandbox on Ditto's servers instead of one tool schema each. It writes JavaScript to call your tools, so browsers and scratch work run here, not on your machine. Applies as soon as you change it."
        label="Code mode"
        onChange={(on) => flags.setFlag("codeMode", on)}
      />
      <div class="grid-2">
        <Field
          label="Max tool rounds"
          hint={`0–${INFERENCE_MAX_TOOL_ROUNDS} server-side tool rounds per turn.`}
        >
          <Input
            type="number"
            min="0"
            max={INFERENCE_MAX_TOOL_ROUNDS}
            value={rounds()}
            disabled={disabled()}
            onInput={(event) => setRounds(Number(event.currentTarget.value))}
          />
        </Field>
        <Field
          label="Context compaction"
          hint="Replace old tool results in a re-sent coding transcript with short digests, so later turns stop paying to read them from the prompt cache."
        >
          <Select
            aria-label="Context compaction"
            value={compaction()}
            disabled={disabled()}
            onChange={(event) => setCompaction(event.currentTarget.value as ContextCompaction)}
            options={CONTEXT_COMPACTIONS.map((level) => ({
              value: level,
              label: contextCompactionLabel(level),
            }))}
          />
        </Field>
        <Field
          label="Speculative compaction"
          hint="When a coding session sits idle past the provider's prompt-cache lifetime, summarise it on its own model while the cache is still warm — a cheap read instead of a full cold write when the user returns. Auto also tells a cold return its context is full so the harness compacts from that snapshot."
        >
          <Select
            aria-label="Speculative compaction"
            value={speculative()}
            disabled={disabled()}
            onChange={(event) => setSpeculative(event.currentTarget.value as SpeculativeCompaction)}
            options={SPECULATIVE_COMPACTIONS.map((mode) => ({
              value: mode,
              label: speculativeCompactionLabel(mode),
            }))}
          />
        </Field>
        <Field label="Tool streaming" class="span-2">
          <Select
            value={granularity()}
            disabled={disabled()}
            onChange={(event) => setGranularity(event.currentTarget.value as StreamGranularity)}
            options={STREAM_GRANULARITIES.map((g) => ({ value: g, label: granularityLabel(g) }))}
          />
        </Field>
      </div>
    </div>
  );
}
