import { createMutation } from "@tanstack/solid-query";
import "./move.css";
import { createFileRoute } from "@tanstack/solid-router";
import { ArrowRight, ArrowRightLeft, Building2, Database, Search } from "lucide-solid";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  graphAPI,
  listMoveResources,
  moveResource,
  moveRestriction,
  type MoveDestination,
  type MoveResource,
  type MoveResult,
} from "@heyditto/api-client";
import { createQuery, useAuth, useWorkspace } from "@heyditto/console-core";
import {
  CreateOrgDialog,
  IncomingTransfers,
  PersonPicker,
  useAuthScopedQuery,
  useCompanyList,
  useInvalidate,
} from "@heyditto/console-features";
import {
  Checkbox,
  EmptyState,
  ErrorState,
  errorMessage,
  Field,
  Input,
  LoadingRows,
  PageHeader,
  Pill,
  Select,
} from "@heyditto/console-ui";

export const Route = createFileRoute("/move")({ component: MovePage });

function MovePage() {
  const workspace = useWorkspace();
  const auth = useAuth();
  const companies = useCompanyList();
  const invalidate = useInvalidate();
  const [source, setSource] = createSignal(`workspace:${workspace.companyId()}`);
  const [query, setQuery] = createSignal("");
  const [filter, setFilter] = createSignal("all");
  const [picked, setPicked] = createSignal(new Set<string>());
  const [destinationKind, setDestinationKind] = createSignal<MoveDestination["kind"]>("workspace");
  const [destinationId, setDestinationId] = createSignal("");
  const [person, setPerson] = createSignal("");
  const [organizationHandle, setOrganizationHandle] = createSignal("");
  const [creating, setCreating] = createSignal(false);
  const [reviewing, setReviewing] = createSignal(false);
  const [results, setResults] = createSignal<MoveResult[]>([]);
  const [submissionError, setSubmissionError] = createSignal("");
  const locationsQuery = createQuery(() => ({
    queryKey: ["endpoint-memory-locations"],
    queryFn: graphAPI.writableLocations,
  }));
  const locations = useAuthScopedQuery(locationsQuery);
  const resourcesQuery = createQuery(() => ({
    queryKey: ["move-resources", auth.user()?.userID, source()],
    queryFn: () => listMoveResources(source(), companies()),
    enabled: companies.isReady(),
  }));
  const resources = useAuthScopedQuery(resourcesQuery, source);
  const rows = () => resources.data() ?? [];
  const sourceOptions = () => [
    { value: "workspace:", label: "Personal workspace" },
    ...companies().map((c) => ({
      value: `workspace:${c.id}`,
      label: `${c.name || c.slug} · organization`,
    })),
    ...(locations.data() ?? []).map((g) => ({
      value: `ditto:${g.isMain ? "main" : g.kgID}`,
      label: `Inside ${g.name || "Untitled space"}${g.companyName ? ` · ${g.companyName}` : ""}`,
    })),
  ];
  const sourceLabel = () => sourceOptions().find((s) => s.value === source())?.label || "Source";
  const destinationOptions = () =>
    destinationKind() === "ditto"
      ? (locations.data() ?? []).map((g) => ({
          value: g.isMain ? "main" : g.kgID,
          label: `${g.name || "Untitled space"}${g.companyName ? ` · ${g.companyName}` : ""}`,
        }))
      : [
          { value: "personal", label: "Personal workspace (endpoint creator)" },
          ...companies()
            .filter((c) => c.kind === "company")
            .map((c) => ({
              value: c.id,
              label: `${c.name || c.slug} (@${c.slug})`,
            })),
          { value: "other", label: "Another organization…" },
        ];
  const destination = createMemo<MoveDestination | null>(() => {
    if (destinationKind() === "person")
      return person().trim().length >= 2
        ? { kind: "person", id: person().trim(), label: person().trim() }
        : null;
    const option = destinationOptions().find((o) => o.value === destinationId());
    if (!option) return null;
    if (destinationKind() === "ditto")
      return { kind: "ditto", id: option.value, label: option.label };
    if (option.value === "other") {
      const slug = organizationHandle().trim().replace(/^@/, "");
      if (!slug) return null;
      const known = companies().find((c) => c.slug === slug && c.kind === "company");
      return known
        ? { kind: "workspace", id: known.id, label: known.name || `@${slug}`, role: known.role }
        : { kind: "workspace", id: `external:${slug}`, companySlug: slug, label: `@${slug}` };
    }
    return {
      kind: "workspace",
      id: option.value === "personal" ? "" : option.value,
      label: option.label,
      role: companies().find((c) => c.id === option.value)?.role,
    };
  });
  const selected = createMemo(() => rows().filter((r) => picked().has(r.key)));
  const visible = createMemo(() => {
    const needle = query().trim().toLowerCase();
    return rows().filter(
      (r) =>
        (filter() === "all" || r.kind === filter()) &&
        `${r.name} ${r.detail} ${r.kind}`.toLowerCase().includes(needle),
    );
  });
  const blocked = () => selected().filter((r) => moveRestriction(r, destination()));
  const unavailable = () =>
    !resources.isReady() ||
    resourcesQuery.isError ||
    Boolean(companies.error()) ||
    (destinationKind() === "ditto" && (!locations.isReady() || locationsQuery.isError));
  const ready = () =>
    selected().length > 0 && Boolean(destination()) && blocked().length === 0 && !unavailable();
  const editable = () => !reviewing() && !move.isPending;
  const toggle = (key: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  createEffect(() => {
    if (!resourcesQuery.isPending && !resourcesQuery.isError) {
      const valid = new Set(rows().map((r) => r.key));
      const next = new Set([...picked()].filter((key) => valid.has(key)));
      if (next.size !== picked().size) {
        setPicked(next);
        setReviewing(false);
      }
    }
  });
  const changeSource = (value: string) => {
    setResults([]);
    setSource(value);
    setPicked(new Set<string>());
    setReviewing(false);
    setSubmissionError("");
  };
  const typeLabel = (r: MoveResource) =>
    ({ app: "App", ditto: "Space", endpoint: "Endpoint", agent: "Agent" })[r.kind];
  const move = createMutation(() => ({
    mutationFn: async () => {
      const target = destination();
      if (!target || !ready())
        throw new Error("Review the source, destination, and selected resources.");
      const snapshot = [...selected()];
      const fresh = await listMoveResources(source(), companies());
      for (const resource of snapshot) {
        const current = fresh.find((r) => r.key === resource.key);
        if (
          !current ||
          current.companyId !== resource.companyId ||
          current.kgId !== resource.kgId ||
          moveRestriction(current, target)
        )
          throw new Error(
            "A resource changed since you selected it. Refresh the list and review again.",
          );
      }
      const outcome: MoveResult[] = [];
      for (const resource of snapshot) {
        try {
          outcome.push(await moveResource(resource, target));
        } catch (cause) {
          outcome.push({ resource, status: "failed", detail: errorMessage(cause) });
        }
        setResults([...outcome]);
      }
      return outcome;
    },
    onSuccess: (outcome) => {
      setPicked(new Set(outcome.filter((r) => r.status === "failed").map((r) => r.resource.key)));
      setReviewing(false);
      void invalidate(
        ["move-resources"],
        ["graphs"],
        ["companies"],
        ["apps"],
        ["inference-endpoints"],
        ["graph-transfers"],
        ["chat-agents"],
        ["endpoint-memory-locations"],
        ["entitlements"],
      );
    },
    onError: (cause) => {
      setSubmissionError(errorMessage(cause));
      setReviewing(false);
      void resourcesQuery.refetch();
    },
  }));
  return (
    <div class="page move-page">
      <PageHeader
        kicker="Organize"
        title="Move resources"
        description="Put your work where it belongs. Move between workspaces, hand ownership to someone else, or bring agents and their threads into a space."
      />
      <div class="move-layout">
        <section class="move-browser" aria-label="Choose resources">
          <div class="move-section-heading">
            <span class="move-step">1</span>
            <h2>Choose resources</h2>
          </div>
          <Field label="From">
            <Select
              aria-label="Move from"
              value={source()}
              options={sourceOptions()}
              disabled={!editable()}
              onChange={(e) => changeSource(e.currentTarget.value)}
            />
          </Field>
          <p class="tiny muted">
            Choose a workspace for apps, Spaces, and endpoints. Choose “Inside” a space for its
            agents.
          </p>
          <div class="move-search">
            <Search aria-hidden="true" />
            <Input
              type="search"
              aria-label="Search resources"
              placeholder="Search by name or ID"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              disabled={!editable()}
            />
          </div>
          <div class="move-filters" role="group" aria-label="Resource type">
            <For each={["all", "app", "ditto", "endpoint", "agent"]}>
              {(kind) => (
                <button
                  type="button"
                  aria-pressed={filter() === kind}
                  disabled={!editable()}
                  onClick={() => setFilter(kind)}
                >
                  {
                    {
                      all: "All",
                      app: "Apps",
                      ditto: "Spaces",
                      endpoint: "Endpoints",
                      agent: "Agents",
                    }[kind]
                  }
                  <span>
                    {kind === "all" ? rows().length : rows().filter((r) => r.kind === kind).length}
                  </span>
                </button>
              )}
            </For>
          </div>
          <Show
            when={!resources.error() && !companies.error()}
            fallback={
              <ErrorState
                message="Could not verify resources and permissions."
                onRetry={() => {
                  void resourcesQuery.refetch();
                  void companies.refetch();
                }}
              />
            }
          >
            <Show when={resources.isReady()} fallback={<LoadingRows rows={5} />}>
              <Show
                when={visible().length > 0}
                fallback={
                  <EmptyState
                    icon={<Search aria-hidden="true" />}
                    title={rows().length ? "No matches" : "No movable resources here"}
                    description={
                      rows().length
                        ? "Try another name or resource type."
                        : "Choose another workspace or look inside a space for agents."
                    }
                  />
                }
              >
                <div class="move-list-toolbar">
                  <Checkbox
                    label="Select visible"
                    disabled={!editable()}
                    checked={
                      visible().some((r) => !moveRestriction(r, destination())) &&
                      visible()
                        .filter((r) => !moveRestriction(r, destination()))
                        .every((r) => picked().has(r.key))
                    }
                    onChange={(on) =>
                      visible()
                        .filter((r) => !moveRestriction(r, destination()))
                        .forEach((r) => toggle(r.key, on))
                    }
                  />
                  <span class="tiny muted">{visible().length} resources</span>
                </div>
                <div class="move-resource-table">
                  <For each={visible()}>
                    {(r) => (
                      <div
                        class="move-resource-row"
                        classList={{
                          selected: picked().has(r.key),
                          unavailable: Boolean(moveRestriction(r, destination())),
                        }}
                      >
                        <Checkbox
                          label={r.name}
                          hint={moveRestriction(r, destination()) || r.detail}
                          checked={picked().has(r.key)}
                          disabled={
                            !editable() ||
                            (!picked().has(r.key) && Boolean(moveRestriction(r, destination())))
                          }
                          onChange={(on) => toggle(r.key, on)}
                        />
                        <span class="move-kind">{typeLabel(r)}</span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
          <p class="tiny muted move-footnote">
            Main memory stays in place. Credentials travel with their resource when supported;
            provider keys are managed in Provider keys.
          </p>
        </section>
        <aside class="move-destination" aria-label="Move destination and review">
          <div class="move-section-heading">
            <span class="move-step">2</span>
            <h2>Choose a destination</h2>
          </div>
          <div class="move-destination-types" role="group" aria-label="Destination type">
            <For each={["workspace", "person", "ditto"] as const}>
              {(kind) => (
                <button
                  type="button"
                  aria-pressed={destinationKind() === kind}
                  disabled={!editable()}
                  onClick={() => {
                    setDestinationKind(kind);
                    setDestinationId("");
                  }}
                >
                  {{ workspace: "Workspace", person: "Person", ditto: "Space" }[kind]}
                </button>
              )}
            </For>
          </div>
          <Show
            when={destinationKind() !== "person"}
            fallback={
              <Field label="Recipient">
                <PersonPicker
                  label="Recipient @handle or email"
                  value={person()}
                  onInput={setPerson}
                  onPick={() => undefined}
                  companyId={workspace.companyId()}
                  disabled={!editable()}
                />
              </Field>
            }
          >
            <Field label={destinationKind() === "ditto" ? "Destination space" : "To"}>
              <Select
                aria-label="Move to"
                value={destinationId()}
                placeholder="Choose a destination"
                options={destinationOptions()}
                disabled={!editable()}
                onChange={(e) => setDestinationId(e.currentTarget.value)}
              />
            </Field>
          </Show>
          <Show when={destinationKind() === "workspace" && destinationId() === "other"}>
            <Field label="Organization @handle">
              <Input
                aria-label="Organization @handle"
                placeholder="@organization"
                value={organizationHandle()}
                disabled={!editable()}
                onInput={(e) => setOrganizationHandle(e.currentTarget.value)}
              />
            </Field>
          </Show>
          <Show when={locationsQuery.isError}>
            <ErrorState
              message="Could not load space locations."
              onRetry={() => void locationsQuery.refetch()}
            />
          </Show>
          <Show when={destinationKind() === "workspace" && !reviewing()}>
            <button
              type="button"
              class="text-link move-new-org"
              disabled={move.isPending}
              onClick={() => setCreating(true)}
            >
              <Building2 aria-hidden="true" /> New organization
            </button>
          </Show>
          <p class="small muted move-explanation">
            {destinationKind() === "person"
              ? "Nothing moves until the recipient accepts. Spaces and apps revoke old graph keys; agents and endpoints transfer their threads and connected credentials together."
              : destinationKind() === "ditto"
                ? "Move agents or endpoints with their existing threads and connections into this space."
                : "Organization owners can complete ownership transfers here. Other recipients must accept. Endpoints move immediately, with their keys."}
          </p>
          <Show when={destination()?.kind === "workspace" && !destination()?.id}>
            <p class="small">
              Endpoints return to their original creator, who may be someone else.
            </p>
          </Show>
          <div class="move-review" aria-live="polite">
            <div class="move-section-heading">
              <span class="move-step">3</span>
              <h2>{reviewing() ? "Review your move" : "Ready when you are"}</h2>
            </div>
            <div class="move-journey">
              <span>{sourceLabel()}</span>
              <ArrowRight aria-hidden="true" />
              <strong>{destination()?.label || "Choose a destination"}</strong>
            </div>
            <p>
              <strong>{selected().length}</strong> resource{selected().length === 1 ? "" : "s"}{" "}
              selected
              <Show when={picked().size > 0 && editable()}>
                <button
                  type="button"
                  class="text-link move-clear"
                  onClick={() => setPicked(new Set<string>())}
                >
                  Clear
                </button>
              </Show>
            </p>
            <Show when={blocked().length > 0}>
              <p class="small" role="alert">
                {blocked().length} selected resource(s) cannot move here. Choose another destination
                or deselect them.
              </p>
            </Show>
            <Show when={reviewing()}>
              <ul class="move-review-list">
                <For each={selected()}>
                  {(r) => (
                    <li>
                      <span>{r.name}</span>
                      <small>{typeLabel(r)}</small>
                    </li>
                  )}
                </For>
              </ul>
              <p class="small muted">
                Review access before continuing. Transfers change who owns the resource. Each
                resource is processed separately.
              </p>
            </Show>
            <Show when={submissionError()}>
              <p class="small" role="alert">
                {submissionError()}
              </p>
            </Show>
            <Show
              when={reviewing()}
              fallback={
                <Pill
                  tone="coral"
                  disabled={!ready()}
                  onClick={() => {
                    setSubmissionError("");
                    setReviewing(true);
                  }}
                >
                  Review move <ArrowRight aria-hidden="true" />
                </Pill>
              }
            >
              <div class="move-confirm-actions">
                <Pill disabled={move.isPending} onClick={() => setReviewing(false)}>
                  Back
                </Pill>
                <Pill
                  tone="coral"
                  disabled={!ready()}
                  busy={move.isPending}
                  onClick={() => {
                    setResults([]);
                    move.mutate();
                  }}
                >
                  <ArrowRightLeft aria-hidden="true" /> Confirm move
                </Pill>
              </div>
            </Show>
          </div>
        </aside>
      </div>
      <Show when={results().length > 0}>
        <section class="move-results" aria-label="Move results" aria-live="polite">
          <h2>Move results</h2>
          <For each={results()}>
            {(r) => (
              <div class="move-result">
                <span class="move-kind">
                  {r.status === "moved"
                    ? "Moved"
                    : r.status === "pending"
                      ? "Awaiting acceptance"
                      : "Not moved"}
                </span>
                <div>
                  <strong>{r.resource.name}</strong>
                  <p class="small muted">{r.detail}</p>
                </div>
              </div>
            )}
          </For>
        </section>
      </Show>
      <IncomingTransfers />
      <div class="move-privacy">
        <Database aria-hidden="true" />
        <p class="small muted">
          Your main memory and unrelated private threads stay private. Moving a resource can change
          who has access to it.
        </p>
      </div>
      <CreateOrgDialog
        open={creating()}
        onClose={() => setCreating(false)}
        onCreated={(company) => {
          setCreating(false);
          setDestinationKind("workspace");
          setDestinationId(company.id);
        }}
      />
    </div>
  );
}
