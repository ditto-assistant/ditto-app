import { createMutation } from "@tanstack/solid-query";
import { createEffect, createSignal, on, Show } from "solid-js";
import { chatAgentAPI, graphAPI, type InferenceEndpoint } from "@heyditto/api-client";
import { createQuery, createRetainedQuery } from "@heyditto/console-core";
import { Field, Select, Pill, Notice, errorMessage, toast } from "@heyditto/console-ui";

function useMemoryLocations() {
  return createQuery(() => ({
    queryKey: ["endpoint-memory-locations"],
    queryFn: graphAPI.writableLocations,
  }));
}

export function MemoryLocationPicker(props: {
  value: string;
  onChange: (kg: string) => void;
  disabled?: boolean;
  companyId?: string;
}) {
  const graphs = useMemoryLocations();
  const retained = createRetainedQuery({
    query: graphs,
    scope: () => props.companyId ?? "personal",
  });
  const selectedValue = () =>
    retained.data()?.some((g) => g.isMain && g.kgID === props.value) ? "" : props.value;
  const options = () => {
    const rows = retained.data() ?? [];
    const choices = rows
      .filter((g) => !props.companyId || g.companyID === props.companyId)
      .map((g) => ({
        value: g.isMain ? "" : g.kgID,
        label: `${g.name || "Untitled space"}${g.companyName ? ` · ${g.companyName}` : ""}`,
      }));
    if (!choices.some((g) => g.value === selectedValue())) {
      choices.unshift({
        value: selectedValue(),
        label: props.value
          ? "Current space"
          : props.companyId
            ? "Personal main space"
            : "Main space",
      });
    }
    return choices;
  };
  return (
    <Field label="Space" hint="Choose the space where this router recalls and records memories.">
      <Select
        aria-label="Space"
        value={selectedValue()}
        disabled={props.disabled || !retained.isReady() || graphs.isError}
        options={options()}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      />
      <Show when={graphs.isError}>
        <Notice tone="coral" title="Could not load memory banks">
          <Pill onClick={() => void graphs.refetch()}>Retry</Pill>
        </Notice>
      </Show>
    </Field>
  );
}

export function MoveEndpointLocation(props: {
  endpoint: InferenceEndpoint;
  disabled: boolean;
  onMoved: () => void;
}) {
  const graphs = useMemoryLocations();
  const retained = createRetainedQuery({ query: graphs, scope: () => props.endpoint.id });
  const canonicalLocation = (kg: string) =>
    retained.data()?.some((g) => g.isMain && g.kgID === kg) ? "" : kg;
  const [target, setTarget] = createSignal(props.endpoint.kgId);
  const [locationSeed, setLocationSeed] = createSignal({
    id: props.endpoint.id,
    kgId: props.endpoint.kgId,
  });
  createEffect(
    on(
      () => ({ id: props.endpoint.id, kgId: props.endpoint.kgId }),
      (current) => {
        const previous = locationSeed();
        if (current.id !== previous.id || target() === previous.kgId) setTarget(current.kgId);
        setLocationSeed(current);
      },
      { defer: true },
    ),
  );
  const move = createMutation(() => ({
    mutationFn: async () => {
      const endpoint = props.endpoint;
      const destination = target();
      if (
        endpoint.companyId &&
        !retained
          .data()
          ?.some(
            (g) => g.companyID === endpoint.companyId && (g.isMain ? "" : g.kgID) === destination,
          )
      )
        throw new Error("Choose a space in this organization.");
      const agents = await chatAgentAPI.list({ kg: endpoint.kgId });
      const agent = agents.find((a) =>
        a.connections.some((c) => c.kind === "inference_endpoint" && c.refId === endpoint.id),
      );
      if (!agent)
        throw new Error(
          "The endpoint's agent could not be found. Refresh the endpoint and try again.",
        );
      await chatAgentAPI.move(agent.id, endpoint.kgId, destination);
    },
    onSuccess: () => {
      toast.success("Router and its sessions moved to the selected space");
      props.onMoved();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack-sm">
      <MemoryLocationPicker
        value={target()}
        companyId={props.endpoint.companyId ?? undefined}
        onChange={setTarget}
        disabled={props.disabled || move.isPending}
      />
      <p class="tiny muted">
        Moving brings the router's owning agent and its sessions into the selected space.
      </p>
      <Pill
        disabled={
          props.disabled || canonicalLocation(target()) === canonicalLocation(props.endpoint.kgId)
        }
        busy={move.isPending}
        onClick={() => move.mutate()}
      >
        Move owning agent
      </Pill>
    </div>
  );
}
