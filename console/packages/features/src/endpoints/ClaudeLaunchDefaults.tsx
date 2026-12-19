import { createMutation } from "@tanstack/solid-query";
import { Show } from "solid-js";
import { type InferenceEndpoint, inferenceAPI } from "@heyditto/api-client";
import { errorMessage, Field, Select, toast } from "@heyditto/console-ui";
import { createEndpointDraft } from "./createEndpointDraft";

type Defaults = { inference: "router" | "native"; transport: "cli" | "channels" };
const readDefaults = (endpoint: InferenceEndpoint): Defaults => {
  const inference = endpoint.providerOptions?.claude_inference === "native" ? "native" : "router";
  return {
    inference,
    transport:
      inference === "native" && endpoint.providerOptions?.claude_remote_transport === "channels"
        ? "channels"
        : "cli",
  };
};

/** Launch policy is saved together; prompt edits and provider parameters are retained. */
export function ClaudeLaunchDefaults(props: {
  endpoint: InferenceEndpoint;
  canManage: boolean;
  onSaved: () => void;
}) {
  // Treat both choices as one policy: a delayed first-save refetch must not
  // partially replace the next selection.
  const policy = createEndpointDraft(
    () => ({ value: readDefaults(props.endpoint) }),
    () => props.endpoint.id,
  );
  const draft = () => policy.value("value");
  const save = createMutation(() => ({
    mutationFn: async (job: { id: string; companyId?: string; next: Defaults }) => {
      const { id, next } = job;
      const fresh = await inferenceAPI.list(job.companyId);
      const current = fresh.endpoints.find((endpoint) => endpoint.id === id);
      if (!current) throw new Error("This endpoint is no longer visible. Reload before saving.");
      const options = { ...current.providerOptions };
      delete options.ditto_failover;
      delete options.private_upstream_routing;
      return inferenceAPI.update(
        id,
        {
          providerOptions: {
            ...options,
            claude_inference: next.inference,
            claude_remote_transport: next.transport,
          },
        },
        { surface: "console" },
      );
    },
    onSuccess: (_result, job) => {
      toast.success("Claude Code defaults saved");
      if (props.endpoint.id === job.id) props.onSaved();
    },
    onError: (cause, job) => {
      if (props.endpoint.id === job.id) policy.reset();
      toast.error(errorMessage(cause));
    },
  }));
  const change = (next: Defaults) => {
    policy.set("value", next);
    save.mutate({ id: props.endpoint.id, companyId: props.endpoint.companyId ?? undefined, next });
  };
  return (
    <section class="stack" id="claude-launch-defaults" aria-label="Claude Code launch defaults">
      <div>
        <h3>Claude Code launch defaults</h3>
        <p class="small muted">
          Run <code>heyditto claude</code> from a configured repository, or select this endpoint
          with <code>--endpoint</code>. Flags override these defaults for one launch.
        </p>
      </div>
      <Field
        label="Inference"
        hint="Native Claude Code uses your signed-in Claude account. Ditto supplies MCP tools and remote control; the Router model and prompt settings do not apply."
      >
        <Select
          aria-label="Claude Code inference"
          value={draft().inference}
          disabled={!props.canManage || save.isPending}
          options={[
            { value: "router", label: "Ditto Router" },
            { value: "native", label: "Native Claude Code account · MCP only" },
          ]}
          onChange={(event) =>
            change({
              inference: event.currentTarget.value as Defaults["inference"],
              transport: event.currentTarget.value === "native" ? draft().transport : "cli",
            })
          }
        />
      </Field>
      <Field
        label="Remote prompt delivery"
        hint="Applies to new interactive sessions. CLI uses the terminal bridge. Channels injects prompts through the ditto-remote MCP server."
      >
        <Select
          aria-label="Claude Code remote prompt delivery"
          value={draft().transport}
          disabled={!props.canManage || save.isPending}
          options={[
            { value: "cli", label: "CLI terminal bridge" },
            {
              value: "channels",
              label: "MCP Channels · research preview",
              disabled: draft().inference !== "native",
            },
          ]}
          onChange={(event) =>
            change({ ...draft(), transport: event.currentTarget.value as Defaults["transport"] })
          }
        />
      </Field>
      <Show when={draft().transport === "channels"}>
        <p class="small muted">
          The CLI attaches ditto-remote and enables Claude’s development channel flag in the same
          launch. Claude still asks you to confirm the experimental channel. Your organization must
          allow Channels.
        </p>
      </Show>
    </section>
  );
}
