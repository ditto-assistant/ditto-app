import { createMutation } from "@tanstack/solid-query";
import { createEffect, createSignal, For, Show } from "solid-js";
import {
  chatAgentAPI,
  graphAPI,
  inferenceAPI,
  type EndpointAgentTarget,
  type InferenceEndpoint,
} from "@heyditto/api-client";
import { Field, Notice, Pill, Select, errorMessage, toast } from "@heyditto/console-ui";
import { createQuery } from "@heyditto/console-core";

const targetKey = (target: EndpointAgentTarget) => JSON.stringify([target.kgId, target.agentId]);

/** A router has one session owner and an independent set of memory readers. */
export function EndpointAgents(props: { endpoint: InferenceEndpoint; canManage: boolean }) {
  const scope = createQuery(() => ({
    queryKey: ["endpoint-agents", props.endpoint.id],
    queryFn: () => inferenceAPI.agents(props.endpoint.id),
  }));
  const candidates = createQuery(() => ({
    queryKey: ["endpoint-agent-candidates", props.endpoint.id],
    queryFn: async () => {
      const graphs = await graphAPI.readableLocations();
      const lists = await Promise.all(
        graphs.map(async (graph) => ({
          graph,
          agents: await chatAgentAPI.list({ kg: graph.kgID || "main" }),
        })),
      );
      return lists.flatMap(({ graph, agents }) =>
        agents
          .filter((agent) => agent.status !== "deleted" && agent.status !== "archived")
          .map((agent) => ({
            target: { agentId: agent.id, kgId: graph.kgID },
            label: `${agent.name || agent.id} · ${graph.name || "Main space"}`,
            writable: graph.canWrite,
            isMain: graph.isMain,
            companyID: graph.companyID,
          })),
      );
    },
  }));
  const [writer, setWriter] = createSignal("");
  const [readers, setReaders] = createSignal<string[]>([]);
  let loadedEndpointId = "";
  createEffect(() => {
    const value = scope.data;
    if (!value || loadedEndpointId === props.endpoint.id) return;
    loadedEndpointId = props.endpoint.id;
    setWriter(value.writeAgent ? targetKey(value.writeAgent) : "");
    setReaders(value.readAgents.map(targetKey));
  });
  const options = () => {
    const found = candidates.data ?? [];
    const current = [scope.data?.writeAgent, ...(scope.data?.readAgents ?? [])].filter(
      (target): target is EndpointAgentTarget => target !== null && target !== undefined,
    );
    const missing = current
      .filter((target) => !found.some((row) => targetKey(row.target) === targetKey(target)))
      .filter(
        (target, index, all) =>
          all.findIndex((other) => targetKey(other) === targetKey(target)) === index,
      )
      .map((target) => ({
        target,
        label: `Current agent (${target.agentId})`,
        writable:
          !!scope.data?.writeAgent && targetKey(target) === targetKey(scope.data.writeAgent),
        isMain: false,
        companyID: undefined,
      }));
    return [...missing, ...found];
  };
  const writeOptions = () => {
    const currentGraph = scope.data?.writeAgent?.kgId;
    return options().filter(
      (row) =>
        row.writable &&
        (currentGraph
          ? row.target.kgId === currentGraph
          : props.endpoint.kgId
            ? row.target.kgId === props.endpoint.kgId
            : row.isMain && row.companyID === (props.endpoint.companyId || undefined)),
    );
  };
  const selection = () => new Map(options().map((row) => [targetKey(row.target), row.target]));
  const save = createMutation(() => ({
    mutationFn: async () => {
      const targets = selection();
      const writeAgent = targets.get(writer());
      if (!writeAgent) throw new Error("Choose the agent that owns this router's sessions.");
      const readAgents = readers()
        .map((key) => targets.get(key))
        .filter((x) => x !== undefined);
      if (readAgents.length !== readers().length)
        throw new Error("Refresh the agent list before saving.");
      return inferenceAPI.setAgents(props.endpoint.id, { writeAgent, readAgents });
    },
    onSuccess: (value) => {
      setWriter(value.writeAgent ? targetKey(value.writeAgent) : "");
      setReaders(value.readAgents.map(targetKey));
      toast.success("Router agents saved");
      void scope.refetch();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <section class="stack" aria-label="Router agents">
      <h3>Agent ownership</h3>
      <p class="muted">
        One agent owns new agent session threads and memory writes. The router can read memories
        from agents in several spaces without moving their threads.
      </p>
      <Show when={scope.isError || candidates.isError}>
        <Notice tone="coral" title="Could not load router agents">
          <Pill
            onClick={() => {
              void scope.refetch();
              void candidates.refetch();
            }}
          >
            Retry
          </Pill>
        </Notice>
      </Show>
      <Show when={scope.data?.readScope === "legacy"}>
        <Notice tone="paper" title="Legacy memory access">
          This router still reads its original graph. Saving an explicit reader list replaces that
          access, including when the list is empty.
        </Notice>
      </Show>
      <Field
        label="Session owner"
        hint="An existing owner stays with its sessions. Changing the owner requires an audited transfer."
      >
        <Select
          aria-label="Session owner"
          value={writer()}
          disabled={!props.canManage || scope.isPending || candidates.isPending || save.isPending}
          options={[
            { value: "", label: "Choose an agent" },
            ...writeOptions().map((row) => ({ value: targetKey(row.target), label: row.label })),
          ]}
          onChange={(event) => setWriter(event.currentTarget.value)}
        />
      </Field>
      <fieldset
        disabled={!props.canManage || scope.isPending || candidates.isPending || save.isPending}
      >
        <legend>Memory readers</legend>
        <p class="tiny muted">
          Choose agents from any readable space. An empty list means no agent memory reads.
        </p>
        <For each={options()}>
          {(row) => {
            const key = targetKey(row.target);
            return (
              <label class="cluster" style={{ gap: "8px" }}>
                <input
                  type="checkbox"
                  checked={readers().includes(key)}
                  onChange={(event) =>
                    setReaders((current) =>
                      event.currentTarget.checked
                        ? [...current, key]
                        : current.filter((item) => item !== key),
                    )
                  }
                />
                {row.label}
              </label>
            );
          }}
        </For>
      </fieldset>
      <Show when={props.canManage}>
        <Pill
          busy={save.isPending}
          disabled={!writer() || scope.isPending || candidates.isPending}
          onClick={() => save.mutate()}
        >
          Save agent access
        </Pill>
      </Show>
    </section>
  );
}
