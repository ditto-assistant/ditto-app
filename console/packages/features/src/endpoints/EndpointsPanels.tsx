import { createMutation } from "@tanstack/solid-query";
import { Archive, ArchiveRestore, KeyRound, Plus, Server } from "lucide-solid";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import {
  audienceChipLabel,
  audienceLabel,
  billingModeLabel,
  companyAPI,
  type Company,
  endpointSnippets,
  INFERENCE_DEFAULT_MODEL,
  INFERENCE_SLUG_PATTERN,
  INFERENCE_UNLIMITED,
  inferenceAPI,
  type InferenceEndpoint,
  queryKeys,
  spendPeriodLabel,
} from "@heyditto/api-client";
import {
  APIError,
  createQuery,
  createRetainedQuery,
  formatCreditsUsd,
  formatDate,
  isUnlimitedCredits,
  getInferenceBase,
  slugify,
  useAuth,
} from "@heyditto/console-core";
import {
  ActionMenu,
  Chip,
  Dialog,
  EmptyState,
  ErrorState,
  errorMessage,
  Field,
  Input,
  KeyedFor,
  LoadingRows,
  Notice,
  Pill,
  TabPanel,
  Tabs,
  toast,
  URLLine,
} from "@heyditto/console-ui";
import { EndpointActivity } from "./EndpointActivity";
import { EndpointAgents } from "./EndpointAgents";
import {
  createEndpointSettingsDraft,
  EndpointSettings,
  type EndpointSettingsPanelId,
} from "./settings/EndpointSettings";
import { useArchiveEndpoint } from "./settings/SettingsIdentity";
import { EndpointSystemPrompt } from "./EndpointSystemPrompt";
import { overSpendLimit, spendLabel } from "./endpointFormat";
import {
  ACCESS_SECTION_LABELS,
  ACCESS_SECTIONS,
  type AccessSection,
  BEHAVIOR_SECTION_LABELS,
  BEHAVIOR_SECTIONS,
  type BehaviorSection,
  DEFAULT_ACTIVITY_VIEW,
  ENDPOINT_DETAIL_TABS,
  ENDPOINT_TAB_LABELS,
  type EndpointActivityView,
  type EndpointDetailTab,
  type EndpointPlace,
  type EndpointSection,
} from "./endpointTabs";
import { type EndpointNav, EndpointNavProvider, endpointPlaceHref, PlaceLink } from "./endpointNav";
import { canMintKeys, EndpointKeys } from "./EndpointKeys";
import { useInvalidate } from "../hooks";
import { EndpointAccess } from "./EndpointAccess";
import { MemoryLocationPicker, MoveEndpointLocation } from "./EndpointLocation";
import { KeyQuickSetup } from "./KeyQuickSetup";
import { PromptStudio } from "./PromptStudio";
import { ModelPicker } from "../models/ModelPicker";
import { EndpointTools } from "./EndpointTools";
import { ConnectionDetails } from "./ConnectionDetails";
import { readEndpointView, writeEndpointView } from "./endpointView";

/*
 * The endpoint sections live in sibling modules; this one keeps the list, the
 * create dialog and the detail shell that switches between them. They are
 * re-exported here because this module path is what callers and tests already
 * import them from, and moving a component between files is not a reason to
 * make every caller edit an import.
 */
export { canMintKeys } from "./EndpointKeys";
export { EndpointActivity } from "./EndpointActivity";
export { EndpointSettings } from "./settings/EndpointSettings";
export { EndpointProviders } from "./EndpointProviders";
export { SessionTraces } from "./EndpointSessions";

/** Status chip for an endpoint: live, over its spend limit, or waiting for the owner's plan. */
export function EndpointStatusChip(props: { endpoint: InferenceEndpoint }) {
  return (
    <Show
      when={props.endpoint.status === "pending_plan"}
      fallback={
        <Show
          when={overSpendLimit(props.endpoint)}
          fallback={
            <Chip tone="green" live>
              live
            </Chip>
          }
        >
          <Chip tone="coral" title="The Router refuses calls until the limit resets or is raised">
            over spend limit
          </Chip>
        </Show>
      }
    >
      <Chip tone="amber" title={props.endpoint.activation?.message}>
        waiting for {props.endpoint.activation?.requiredTierName || "plan"}
      </Chip>
    </Show>
  );
}

export function useEndpoints(companyId: () => string) {
  const auth = useAuth();
  return createQuery(() => ({
    queryKey: [...queryKeys.endpoints(companyId()), auth.user()?.userID ?? ""],
    queryFn: () => inferenceAPI.list(companyId()),
    staleTime: 30_000,
  }));
}

/** The endpoints list for the active context with inline creation. */
export function EndpointsList(props: {
  companyId: string;
  contextLabel: string;
  companies?: Company[];
  canCreate: boolean;
  onOpen: (endpoint: InferenceEndpoint) => void;
}) {
  const invalidate = useInvalidate();
  const endpoints = useEndpoints(() => props.companyId);
  const retained = createRetainedQuery({
    query: endpoints,
    scope: () => props.companyId,
  });
  const [creating, setCreating] = createSignal(false);
  const response = () => retained.data();
  const list = createMemo(() => response()?.endpoints ?? []);
  const baseUrl = createMemo(() => response()?.baseUrl ?? `${getInferenceBase()}/v1`);
  const atLimit = createMemo(() => {
    const limit = response()?.limit ?? INFERENCE_UNLIMITED;
    return limit !== INFERENCE_UNLIMITED && (response()?.used ?? 0) >= limit;
  });
  return (
    <div class="stack" style={{ gap: "20px" }}>
      <Show when={response()}>
        <URLLine method="BASE" url={baseUrl()} label="base URL" />
      </Show>
      <div class="between">
        <span class="kicker">
          <Show
            when={response()}
            fallback={retained.error() ? "Endpoint count unavailable" : "Loading endpoints…"}
          >
            {list().length}
            {props.companyId &&
              ((response()?.limit ?? INFERENCE_UNLIMITED) === INFERENCE_UNLIMITED
                ? " / unlimited"
                : ` / ${response()?.limit}`)}{" "}
            endpoints · {props.companyId ? props.contextLabel : "personal and shared"}
          </Show>
        </span>
        <Show when={props.canCreate}>
          <Pill
            tone="coral"
            data-testid="new-endpoint"
            disabled={(!retained.isReady() && retained.isPending()) || atLimit()}
            title={atLimit() ? "Your plan's endpoint slots are full" : undefined}
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden="true" /> New endpoint
          </Pill>
        </Show>
      </div>
      <Show when={!props.companyId && list().some((endpoint) => endpoint.companyId)}>
        <p class="muted">
          Personal and shared organization endpoints. Open one to switch to its owning workspace.
        </p>
      </Show>
      <Show when={atLimit()}>
        <Notice tone="coral" title="Endpoint slots are full">
          Your plan allows {response()?.limit} endpoint(s). Keys are unlimited, so rotate keys on an
          existing endpoint, or upgrade to Hero for unlimited endpoints.
        </Notice>
      </Show>
      <Show
        when={retained.isReady()}
        fallback={
          <Show when={retained.error()} fallback={<LoadingRows />}>
            <ErrorState
              title="Couldn't load endpoints"
              message="Try again, or create a new endpoint."
              onRetry={() => void endpoints.refetch()}
            />
          </Show>
        }
      >
        <Show
          when={list().length > 0}
          fallback={
            <EmptyState
              icon={<Server aria-hidden="true" />}
              title="No endpoints yet"
              description="An endpoint is one OpenAI-compatible URL with its own model, memory bank, tools and keys. Point Cursor, Claude Code or Codex at it by changing one setting."
              action={
                props.canCreate ? (
                  <Pill tone="coral" onClick={() => setCreating(true)}>
                    <Plus aria-hidden="true" /> Create your first endpoint
                  </Pill>
                ) : undefined
              }
            />
          }
        >
          <div class="rows">
            <KeyedFor each={list()} by={(row) => row.id}>
              {(endpoint) => (
                <button
                  type="button"
                  class="row"
                  onClick={() => props.onOpen(endpoint())}
                  style={{
                    width: "100%",
                    "text-align": "left",
                    background: "none",
                    border: "0",
                    cursor: "pointer",
                  }}
                >
                  <span class="avatar coral">
                    <Server aria-hidden="true" />
                  </span>
                  <span class="lead">
                    <strong class="cluster">
                      {endpoint().name || endpoint().slug}
                      <code class="tiny muted">model = "{endpoint().slug}"</code>
                    </strong>
                    <small class="wrap">
                      {endpoint().model} · memory{" "}
                      {endpoint().recallEnabled ? `${endpoint().memoryDepth} deep` : "off"} ·{" "}
                      {endpoint().tools.length} tools · {spendLabel(endpoint())}
                    </small>
                  </span>
                  <span class="trail cluster">
                    <Show when={endpoint().companyId}>
                      <Chip tone="ink">
                        {props.companies?.find((company) => company.id === endpoint().companyId)
                          ?.name ?? "Organization"}
                      </Chip>
                    </Show>
                    <EndpointStatusChip endpoint={endpoint()} />
                  </span>
                </button>
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
      {/* Not gated on canCreate: an endpoint-level manager may restore what
          they archived, and the API lists only what the caller can restore. */}
      <ArchivedEndpoints companyId={props.companyId} />
      <CreateEndpointDialog
        open={creating()}
        companyId={props.companyId}
        onClose={() => setCreating(false)}
        onCreated={(endpoint) => {
          setCreating(false);
          void invalidate(queryKeys.endpoints(props.companyId), queryKeys.entitlements);
          props.onOpen(endpoint);
        }}
      />
    </div>
  );
}

/**
 * Why a restore was refused, said as the next safe step. The two refusals a
 * person can fix are named; anything else is the server's message.
 */
function restoreErrorMessage(cause: unknown, slug: string) {
  if (cause instanceof APIError && cause.code === "endpoint_slug_taken")
    return `A live endpoint now uses the slug "${slug}". Archive or rename that endpoint, then restore this one.`;
  if (cause instanceof APIError && cause.status === 402)
    return "No free endpoint slot. Archive another endpoint or upgrade your plan, then restore this one.";
  return errorMessage(cause);
}

/**
 * Archived endpoints, folded under the live list: a secondary place someone
 * opens on purpose to bring one back. Nothing is fetched until it is opened,
 * so the list page costs no extra request for people who never archive.
 */
function ArchivedEndpoints(props: { companyId: string }) {
  const invalidate = useInvalidate();
  const [open, setOpen] = createSignal(false);
  const auth = useAuth();
  const archived = createQuery(() => ({
    queryKey: [...queryKeys.archivedEndpoints(props.companyId), auth.user()?.userID ?? ""],
    queryFn: () => inferenceAPI.listArchived(props.companyId),
    enabled: open(),
    staleTime: 30_000,
  }));
  const retained = createRetainedQuery({
    query: archived,
    scope: () => JSON.stringify([auth.user()?.userID, props.companyId]),
  });
  const list = createMemo(() => retained.data()?.endpoints ?? []);
  // Inline, per row: a refusal belongs next to the endpoint it is about.
  const [errors, setErrors] = createSignal<Record<string, string>>({});
  const setError = (id: string, message: string) =>
    setErrors((current) => {
      const next = { ...current };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });
  const [restoringId, setRestoringId] = createSignal("");
  const restore = createMutation(() => ({
    mutationFn: (endpoint: InferenceEndpoint) => inferenceAPI.unarchive(endpoint.id),
    onMutate: (endpoint) => {
      setRestoringId(endpoint.id);
      setError(endpoint.id, "");
    },
    onSuccess: (restored, endpoint) => {
      toast.success(`Endpoint ${restored.slug || endpoint.slug} restored`);
      // The live keys cover the archived lists beneath them.
      void invalidate(
        queryKeys.endpoints(props.companyId),
        queryKeys.endpoints(""),
        queryKeys.endpoints(endpoint.companyId),
        queryKeys.entitlements,
      );
    },
    onError: (cause, endpoint) => setError(endpoint.id, restoreErrorMessage(cause, endpoint.slug)),
    onSettled: () => setRestoringId(""),
  }));
  return (
    <details
      class="archived-endpoints"
      data-testid="archived-endpoints"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary class="tiny muted" style={{ cursor: "pointer" }}>
        Archived
      </summary>
      <div class="stack-sm" style={{ "padding-top": "12px" }}>
        <Show
          when={retained.isReady()}
          fallback={
            <Show when={retained.error()} fallback={open() && <LoadingRows />}>
              <ErrorState
                title="Couldn't load archived endpoints"
                message="Try again in a moment."
                onRetry={() => void archived.refetch()}
              />
            </Show>
          }
        >
          <Show
            when={list().length > 0}
            fallback={
              <p class="tiny muted">
                No archived endpoints. An archived endpoint keeps its threads, traces, usage and
                keys, and can be restored here.
              </p>
            }
          >
            <div class="rows">
              <KeyedFor each={list()} by={(endpoint) => endpoint.id}>
                {(endpoint) => (
                  <div class="row" data-testid="archived-endpoint">
                    <span class="avatar paper">
                      <Archive aria-hidden="true" />
                    </span>
                    <span class="lead">
                      <strong class="cluster">
                        {endpoint().name || endpoint().slug}
                        <code class="tiny muted">model = "{endpoint().slug}"</code>
                      </strong>
                      <small class="wrap">archived {formatDate(endpoint().archivedAt)}</small>
                      <Show when={errors()[endpoint().id]}>
                        {(message) => (
                          <p class="inline-error" role="alert">
                            {message()}
                          </p>
                        )}
                      </Show>
                    </span>
                    <span class="trail cluster">
                      <Pill
                        size="sm"
                        tone="ghost"
                        busy={restoringId() === endpoint().id}
                        disabled={restore.isPending && restoringId() !== endpoint().id}
                        data-testid="restore-endpoint"
                        onClick={() => restore.mutate(endpoint())}
                      >
                        <ArchiveRestore aria-hidden="true" /> Restore
                      </Pill>
                    </span>
                  </div>
                )}
              </KeyedFor>
            </div>
          </Show>
        </Show>
      </div>
    </details>
  );
}

function CreateEndpointDialog(props: {
  open: boolean;
  companyId: string;
  onClose: () => void;
  onCreated: (endpoint: InferenceEndpoint) => void;
}) {
  const [name, setName] = createSignal("");
  const [slug, setSlug] = createSignal("");
  const [slugTouched, setSlugTouched] = createSignal(false);
  const [model, setModel] = createSignal(INFERENCE_DEFAULT_MODEL);
  const [kgId, setKgId] = createSignal("");
  const effectiveSlug = () => (slugTouched() ? slug() : slugify(name()));
  const slugOk = () => effectiveSlug() === "" || INFERENCE_SLUG_PATTERN.test(effectiveSlug());
  const create = createMutation(() => ({
    mutationFn: () =>
      inferenceAPI.create({
        name: name().trim() || undefined,
        slug: effectiveSlug() || undefined,
        model: model().trim() || undefined,
        companyId: props.companyId || undefined,
        kgId: kgId(),
      }),
    onSuccess: (endpoint) => {
      toast.success(`Endpoint ${endpoint.slug} is live`);
      setName("");
      setSlug("");
      setSlugTouched(false);
      props.onCreated(endpoint);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title="New endpoint"
      foot={
        <>
          <Pill tone="ghost" onClick={props.onClose}>
            Cancel
          </Pill>
          <Pill
            tone="coral"
            busy={create.isPending}
            disabled={!slugOk()}
            data-testid="create-endpoint"
            onClick={() => create.mutate()}
          >
            Create endpoint
          </Pill>
        </>
      }
    >
      <p>The slug doubles as the model name your client sends. Everything else can change later.</p>
      <Field label="Name">
        <Input
          value={name()}
          placeholder="e.g. Support bot"
          autofocus
          onInput={(event) => setName(event.currentTarget.value)}
        />
      </Field>
      <Field
        label="Slug (model name)"
        hint="2–64 lowercase letters, digits or dashes. Leave empty to generate one."
      >
        <Input
          mono
          value={slugTouched() ? slug() : effectiveSlug()}
          placeholder="e.g. support-bot"
          aria-invalid={!slugOk()}
          onInput={(event) => {
            setSlugTouched(true);
            setSlug(event.currentTarget.value.toLowerCase());
          }}
        />
      </Field>
      <MemoryLocationPicker
        value={kgId()}
        onChange={setKgId}
        companyId={props.companyId}
        disabled={create.isPending}
      />
      <Field label="Default model" hint="Search by name or maker, or paste any provider/model id.">
        <ModelPicker
          label="Default model"
          value={model()}
          onChange={setModel}
          disabled={create.isPending}
          data-testid="create-endpoint-model"
        />
      </Field>
    </Dialog>
  );
}

/**
 * Full endpoint detail, as four jobs: Connect a client, decide its Behavior,
 * decide its Access & spend, and read its Activity.
 *
 * It used to be eight tabs and thirteen destinations, with single jobs split
 * across several of them — who may use it across Access, Keys and Tools; what
 * it costs across Settings, Overview and Activity; how requests route across
 * two Settings panels and an Activity view. Each control now has one home,
 * and the reports in Activity link to it instead of carrying a second copy.
 *
 * Where you are — tab, section, Activity view — is in the URL
 * (`?tab=behavior&section=model`), so a hard refresh or a shared link opens
 * the same place; `onPlaceChange` is how the route hears about a move.
 */
export function EndpointDetail(props: {
  endpoint: InferenceEndpoint;
  baseUrl: string;
  companyId: string;
  companies: Company[];
  canManage: boolean;
  onDeleted: () => void;
  /** The place the URL names; omitted parts take each tab's default. */
  place?: EndpointPlace;
  onPlaceChange?: (place: EndpointPlace) => void;
  /** Shorthands for `place`, for callers that only name a tab. */
  initialTab?: EndpointDetailTab;
  initialActivityView?: EndpointActivityView;
  viewerId?: string;
}) {
  const invalidate = useInvalidate();
  // Outside an AuthProvider (tests, embeds) nobody is "you".
  const viewer = (() => {
    try {
      return useAuth();
    } catch {
      return null;
    }
  })();
  // Query emissions may replace the endpoint object without changing its
  // scope. A stable boolean keeps conditional panel construction (Budget &
  // billing) from disposing its focused input on every refetch/reset.
  const isOrg = createMemo(() => Boolean(props.endpoint.companyId));
  const sectionsOf = (tab: EndpointDetailTab): readonly EndpointSection[] =>
    tab === "behavior" ? BEHAVIOR_SECTIONS : tab === "access" ? ACCESS_SECTIONS : [];
  const defaultSection = (tab: EndpointDetailTab): EndpointSection | undefined =>
    tab === "behavior" ? "model" : tab === "access" ? (isOrg() ? "people" : "budget") : undefined;
  /** A place with every part its tab needs, and none it cannot show. */
  const complete = (place: EndpointPlace): EndpointPlace => {
    const out: EndpointPlace = { tab: place.tab };
    const section =
      place.section && sectionsOf(place.tab).includes(place.section)
        ? place.section
        : defaultSection(place.tab);
    if (section) out.section = section;
    if (place.tab === "activity") out.view = place.view ?? DEFAULT_ACTIVITY_VIEW;
    return out;
  };
  const named = (): EndpointPlace | undefined =>
    props.place ??
    (props.initialTab ? { tab: props.initialTab, view: props.initialActivityView } : undefined);
  const [place, setPlace] = createSignal<EndpointPlace>(complete(named() ?? { tab: "connect" }));
  // The URL wins whenever it names a place; otherwise this viewer's last
  // place on this endpoint, then Connect.
  const placeScope = createMemo(() =>
    JSON.stringify([props.viewerId, props.endpoint.id, named() ?? null]),
  );
  createEffect(
    on(placeScope, () => {
      const next = complete(
        named() ?? readEndpointView(props.viewerId, props.endpoint.id).place ?? { tab: "connect" },
      );
      setPlace(next);
      if (named()) writeEndpointView(props.viewerId, props.endpoint.id, { place: next });
    }),
  );
  const tab = () => place().tab;
  const section = () => place().section;

  let detailRoot: HTMLDivElement | undefined;
  let stopSettling: (() => void) | undefined;
  let alive = true;
  onCleanup(() => {
    alive = false;
    stopSettling?.();
  });
  /**
   * Keep a jumped-to anchor aligned while the cards above it load and grow:
   * a jump to Sub-agent routes right after a reload landed on Background
   * requests once the traffic above it arrived. Re-aligns on every size
   * change of the page, and stops at the first sign the reader is scrolling
   * themselves, after a while, on the next jump, or when the page goes away.
   *
   * "Scrolling themselves" is a scroll that moves the anchor on screen —
   * which is what catches a dragged scrollbar, which sends no wheel or key
   * event — or wheel, touch, pointer or a key outside a form field. The
   * browser's own scroll anchoring changes scrollY as content above grows but
   * keeps the anchor where it was, so it is not mistaken for the reader; nor
   * is typing into the key name the jump focused.
   */
  const settle = (anchor: string) => {
    stopSettling?.();
    if (typeof window === "undefined" || typeof ResizeObserver === "undefined" || !detailRoot)
      return;
    // Where the anchor sat on screen when this code last placed it.
    const anchorTop = () => document.getElementById(anchor)?.getBoundingClientRect().top ?? null;
    let expectedTop = anchorTop();
    const align = () => {
      const target = document.getElementById(anchor);
      if (!target || typeof target.scrollIntoView !== "function") return;
      if (Math.abs(target.getBoundingClientRect().top) > 4)
        target.scrollIntoView({ block: "start" });
      expectedTop = anchorTop();
    };
    const observer = new ResizeObserver(align);
    observer.observe(detailRoot);
    const userInput = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    const isField = (node: EventTarget | null) =>
      node instanceof HTMLElement &&
      (node.isContentEditable ||
        node instanceof HTMLInputElement ||
        node instanceof HTMLTextAreaElement ||
        node instanceof HTMLSelectElement);
    const onInput = (event: Event) => {
      if (event.type === "keydown" && isField(event.target)) return;
      stop();
    };
    const onScroll = () => {
      const top = anchorTop();
      if (top === null || expectedTop === null || Math.abs(top - expectedTop) > 2) stop();
    };
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of userInput) window.removeEventListener(type, onInput, true);
      window.removeEventListener("scroll", onScroll);
      if (stopSettling === stop) stopSettling = undefined;
    };
    for (const type of userInput)
      window.addEventListener(type, onInput, { capture: true, passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    const timer = setTimeout(stop, 10_000);
    stopSettling = stop;
  };
  /** Scroll to an element once it has rendered: sections render after their data. */
  const reveal = (anchor: string, attempts = 20) => {
    if (!alive || typeof document === "undefined") return;
    const target = document.getElementById(anchor);
    if (!target) {
      if (attempts > 0) requestAnimationFrame(() => reveal(anchor, attempts - 1));
      return;
    }
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
    settle(anchor);
    // "Create a key" means typing its name next; a link to a report's control
    // only shows the control, and must not open a picker by focusing it.
    if (anchor === "endpoint-keys")
      target.querySelector<HTMLElement>("input:not([disabled])")?.focus({ preventScroll: true });
  };
  // Coming back to a tab reopens the section last open in it, as a browser
  // tab strip would; only a link that names a section overrides that.
  // A signal, so a tab-only link's href names the same section its click opens.
  // Keyed by endpoint: one endpoint's last section is no default for another.
  const [lastSection, setLastSection] = createSignal<
    Record<string, Partial<Record<EndpointDetailTab, EndpointSection>>>
  >({});
  createEffect(() => {
    const current = place();
    const opened = current.section;
    const id = props.endpoint.id;
    if (opened)
      setLastSection((previous) => ({
        ...previous,
        [id]: { ...previous[id], [current.tab]: opened },
      }));
  });
  const resolve = (next: EndpointPlace): EndpointPlace =>
    complete(
      next.section || next.tab === "activity"
        ? next
        : { ...next, section: lastSection()[props.endpoint.id]?.[next.tab] },
    );
  const go = (next: EndpointPlace, anchor?: string) => {
    const full = resolve(next);
    writeEndpointView(props.viewerId, props.endpoint.id, { place: full });
    setPlace(full);
    props.onPlaceChange?.(full);
    if (anchor) requestAnimationFrame(() => reveal(anchor));
  };
  const nav: EndpointNav = {
    go,
    href: (next, anchor) => endpointPlaceHref(props.endpoint.id, resolve(next), anchor),
  };
  // A retired `#endpoint-settings-budget` anchor (Ditto Review links to them)
  // still lands on its panel, which now renders inside a section.
  onMount(() => {
    const hash = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    if (hash.startsWith("endpoint-settings-") || hash.startsWith("endpoint-"))
      requestAnimationFrame(() => reveal(hash));
  });

  /**
   * The settings panels each save themselves, so their edit state has to
   * outlive a trip to another section — the panels unmount, and a draft
   * created inside them would go with it. Owning it here means switching
   * away and back finds the work where it was left.
   *
   * A reload or a closed tab still loses it, so that one is warned about.
   * The system prompt is the exception: it is large enough to hurt, so its
   * pending text is kept in IndexedDB instead (`EndpointSystemPrompt`).
   */
  const settingsDraft = createEndpointSettingsDraft(() => props.endpoint);
  createEffect(() => {
    if (!settingsDraft.dirty()) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    globalThis.addEventListener("beforeunload", warn);
    onCleanup(() => globalThis.removeEventListener("beforeunload", warn));
  });
  const refresh = () =>
    invalidate(
      queryKeys.endpoints(props.companyId),
      queryKeys.endpoints(""),
      queryKeys.endpoints(props.endpoint.companyId),
    );
  const snippets = createMemo(() => endpointSnippets(props.baseUrl, props.endpoint.slug));
  const owningCompany = () => props.companies.find((c) => c.id === props.endpoint.companyId);
  // Who created it, by name: "you" only when it really was the viewer.
  const members = createQuery(() => ({
    queryKey: queryKeys.companyMembers(props.endpoint.companyId ?? ""),
    queryFn: () => companyAPI.members(props.endpoint.companyId ?? ""),
    enabled: Boolean(props.endpoint.companyId && props.endpoint.createdByUid),
    staleTime: 60_000,
  }));
  const creator = () => {
    const uid = props.endpoint.createdByUid;
    if (!uid) return "";
    if (uid === viewer?.user()?.userID) return "you";
    const row = (members.data ?? []).find((m) => m.userUid === uid);
    return row?.name || (row?.handle ? `@${row.handle}` : "") || row?.email || "a teammate";
  };
  const manage = () => props.endpoint.access?.manage ?? props.canManage;
  const canMint = () => canMintKeys(props.endpoint, props.canManage);
  const archiveEndpoint = useArchiveEndpoint(
    () => props.endpoint,
    props.onDeleted,
    () => props.viewerId,
  );
  const [identityOpen, setIdentityOpen] = createSignal(false);
  // The retired `#endpoint-settings-identity` anchor named the rename and
  // move fields, which now open from the ⋯ menu.
  onMount(() => {
    if (
      props.canManage &&
      typeof window !== "undefined" &&
      window.location.hash === "#endpoint-settings-identity"
    )
      setIdentityOpen(true);
  });
  const settings = (
    panels: readonly EndpointSettingsPanelId[],
    options: { bare?: boolean; onSaved?: () => void } = {},
  ) => (
    <EndpointSettings
      endpoint={props.endpoint}
      companies={props.companies}
      canManage={manage()}
      onSaved={() => {
        void refresh();
        options.onSaved?.();
      }}
      draft={settingsDraft}
      panels={panels}
      bare={options.bare}
    />
  );
  // Without a limit the counter is list price, not cash, so it is not shown as
  // money spent.
  const spendFact = () =>
    isUnlimitedCredits(props.endpoint.spendLimitTokens)
      ? "no spend limit"
      : `${formatCreditsUsd(props.endpoint.spentTokens, { precise: true })} of ${formatCreditsUsd(props.endpoint.spendLimitTokens!)} · ${spendPeriodLabel(props.endpoint.spendPeriod)}`;

  return (
    <EndpointNavProvider value={nav}>
      <div
        ref={detailRoot}
        class="stack endpoint-detail"
        data-active-tab={tab()}
        data-active-section={section() ?? ""}
        style={{ gap: "20px" }}
      >
        <Show when={props.endpoint.status === "pending_plan" && props.endpoint.activation}>
          {(activation) => (
            <Notice
              tone="coral"
              title={`Waiting for the ${activation().requiredTierName} plan (${activation().priceHint})`}
            >
              {activation().message}{" "}
              <a class="text-link" href={activation().url} target="_blank" rel="noreferrer">
                Activate
              </a>
            </Notice>
          )}
        </Show>
        {/*
          The facts people check from every section, each a link to the
          control that sets it, and the two actions that are not a section:
          a key, and the rare moves (rename, move, archive).
        */}
        <div class="endpoint-summary" data-testid="endpoint-summary">
          <div class="endpoint-summary-facts">
            <PlaceLink
              class="chip"
              to={{ tab: "behavior", section: "model" }}
              data-testid="fact-model"
            >
              model · <span class="mono">{props.endpoint.model}</span>
            </PlaceLink>
            <PlaceLink
              class={overSpendLimit(props.endpoint) ? "chip amber" : "chip"}
              to={{ tab: "access", section: "budget" }}
              data-testid="fact-spend"
            >
              {spendFact()}
            </PlaceLink>
            <span class="endpoint-summary-optional">
              <PlaceLink
                class="chip"
                to={{ tab: "access", section: "budget" }}
                data-testid="fact-billing"
              >
                {billingModeLabel(props.endpoint.billingMode)}
              </PlaceLink>
            </span>
            <PlaceLink
              class={props.endpoint.recordEnabled ? "chip" : "chip amber"}
              to={{ tab: "access", section: "privacy" }}
              data-testid="fact-recording"
            >
              <span
                title={
                  props.endpoint.recordEnabled
                    ? `Sessions recorded · raw traces ${props.endpoint.recordTrace ? "on" : "off"} · attachments ${props.endpoint.recordAttachments ? "on" : "off"}`
                    : "Nothing about these conversations is stored"
                }
              >
                {props.endpoint.recordEnabled ? "recording" : "not recording"}
              </span>
            </PlaceLink>
            <span class="endpoint-summary-optional">
              <Show
                when={isOrg()}
                fallback={
                  <Chip tone="paper">
                    personal{props.companyId ? " · yours, not this organization's" : ""}
                  </Chip>
                }
              >
                <Chip tone="ink">
                  owned by {owningCompany()?.name || "an organization"}
                  {creator() ? ` · created by ${creator()}` : ""}
                </Chip>
              </Show>
              <Show when={props.endpoint.codeMode}>
                <Chip tone="paper" title="The agent gets a sandbox on Ditto's servers">
                  code mode
                </Chip>
              </Show>
            </span>
          </div>
          <div class="endpoint-summary-actions">
            <Show when={canMint()}>
              <Pill
                size="sm"
                tone="dark"
                onClick={() => go({ tab: "connect" }, "endpoint-keys")}
                data-testid="summary-create-key"
              >
                <KeyRound aria-hidden="true" /> Create a key
              </Pill>
            </Show>
            <Show when={props.canManage}>
              <ActionMenu
                label={`More actions for ${props.endpoint.name || props.endpoint.slug}`}
                size="md"
                items={[
                  { label: "Rename…", onSelect: () => setIdentityOpen(true) },
                  {
                    label: "Move to another organization…",
                    onSelect: () => setIdentityOpen(true),
                  },
                  {
                    label: "Archive endpoint…",
                    danger: true,
                    separator: true,
                    icon: <Archive aria-hidden="true" />,
                    onSelect: archiveEndpoint,
                  },
                ]}
              />
            </Show>
          </div>
        </div>
        <Dialog
          open={identityOpen()}
          onClose={() => setIdentityOpen(false)}
          title="Name & organization"
        >
          {/* Saved means done: the dialog closes, and its toast is not left under the overlay. */}
          {settings(["identity"], { bare: true, onSaved: () => setIdentityOpen(false) })}
        </Dialog>
        <Tabs
          label="Endpoint sections"
          panelId="endpoint-sections"
          value={tab()}
          onChange={(next) => go({ tab: next })}
          options={ENDPOINT_DETAIL_TABS.map((value) => ({
            value,
            label: ENDPOINT_TAB_LABELS[value],
          }))}
        />
        <TabPanel panelId="endpoint-sections" activeTab={tab()}>
          <Show when={tab() === "connect"}>
            <ConnectionDetails
              endpoint={props.endpoint}
              baseUrl={props.baseUrl}
              canMint={canMint()}
              onKeys={() => go({ tab: "connect" }, "endpoint-keys")}
            />
            <h3 class="kicker plain" style={{ margin: "8px 0 0" }}>
              Set up a client
            </h3>
            <KeyQuickSetup
              slug={props.endpoint.slug}
              baseUrl={props.baseUrl}
              canMint={canMint()}
              api={[
                { title: "cURL · OpenAI compatible", code: snippets().curl },
                { title: "Python · openai", code: snippets().python },
                { title: "Claude Code · manual env", code: snippets().claudeCode },
                { title: "Codex · config.toml", code: snippets().codex },
              ]}
            />
            <p class="small">
              <PlaceLink
                to={{ tab: "behavior", section: "prompt" }}
                anchor="claude-launch-defaults"
              >
                Configure Claude Code launch defaults
              </PlaceLink>
              {" · "}Choose Router or your native account, and how remote prompts arrive.
            </p>
            <section class="panel" id="endpoint-keys" aria-labelledby="endpoint-keys-title">
              <header class="panel-head">
                <div class="stack-sm">
                  <h3 id="endpoint-keys-title">API keys</h3>
                  <p class="tiny muted">
                    Long-lived keys for CI, servers and other clients. Who may create them is under{" "}
                    <PlaceLink to={{ tab: "access", section: "people" }}>
                      Access & spend › Who can use it
                    </PlaceLink>
                    .
                  </p>
                </div>
              </header>
              <div class="panel-body">
                <EndpointKeys
                  endpoint={props.endpoint}
                  baseUrl={props.baseUrl}
                  canManage={props.canManage}
                />
              </div>
            </section>
          </Show>
          <Show when={tab() === "behavior"}>
            <SectionLayout
              label="Behavior sections"
              sections={BEHAVIOR_SECTIONS}
              labels={BEHAVIOR_SECTION_LABELS}
              value={section() as BehaviorSection}
              onChange={(next) => go({ tab: "behavior", section: next })}
              subLinks={{
                model: [
                  { label: "Background requests", anchor: "endpoint-settings-requests" },
                  { label: "Sub-agent routes", anchor: "endpoint-settings-subagents" },
                ],
                tools: isOrg()
                  ? [{ label: "Apps teammates connect", anchor: "endpoint-tools-connections" }]
                  : [],
              }}
              onSubLink={(next, anchor) => go({ tab: "behavior", section: next }, anchor)}
            >
              <Show when={section() === "model"}>
                {/*
                  The nav lists these two under Model & routing on a desktop;
                  the phone strip has no room, and a phone tester scrolled two
                  screens past a Save button before finding them.
                */}
                <p class="place-links section-jump small">
                  Jump to{" "}
                  <PlaceLink
                    to={{ tab: "behavior", section: "model" }}
                    anchor="endpoint-settings-requests"
                    data-testid="jump-background-requests"
                  >
                    Background requests
                  </PlaceLink>
                  <PlaceLink
                    to={{ tab: "behavior", section: "model" }}
                    anchor="endpoint-settings-subagents"
                  >
                    Sub-agent routes
                  </PlaceLink>
                </p>
                {settings(["model", "requests", "subagents"])}
              </Show>
              <Show when={section() === "prompt"}>
                {/*
                  Two prompts, side by side and named apart. The endpoint's own
                  systemPrompt goes out on every request; the studio below
                  overrides what a specific coding harness ships with.
                */}
                <EndpointSystemPrompt
                  endpoint={props.endpoint}
                  canManage={props.canManage}
                  viewerId={props.viewerId}
                  onSaved={() => void refresh()}
                />
                <PromptStudio
                  endpoint={props.endpoint}
                  canManage={props.canManage}
                  onSaved={() => void refresh()}
                />
              </Show>
              <Show when={section() === "tools"}>
                {/*
                  Same reason Model & routing carries one: on a phone — which
                  has no room for the nav's sub-links — the approval policy and
                  the shared list sit above the apps teammates connect
                  themselves. Only an org endpoint has that list to jump to.
                */}
                <Show when={isOrg()}>
                  <p class="place-links section-jump small">
                    Jump to{" "}
                    <PlaceLink
                      to={{ tab: "behavior", section: "tools" }}
                      anchor="endpoint-tools-connections"
                      data-testid="jump-required-apps"
                    >
                      Apps teammates connect
                    </PlaceLink>
                  </p>
                </Show>
                {/*
                  Shared tools and apps teammates connect themselves are one
                  picker now (DITTO-2393); the member half only renders for an
                  organization endpoint, which is the only kind with callers
                  other than its owner.
                */}
                <EndpointTools
                  viewerId={props.viewerId}
                  endpoint={props.endpoint}
                  companyName={owningCompany()?.name}
                  canManage={props.canManage}
                />
              </Show>
              <Show when={section() === "memory"}>
                <section class="panel" id="endpoint-memory-space">
                  <header class="panel-head">
                    <div class="stack-sm">
                      <h3>Memory space</h3>
                      <p class="tiny muted">
                        Where this endpoint's memories are read from and written to.
                      </p>
                    </div>
                  </header>
                  <div class="panel-body">
                    <MoveEndpointLocation
                      endpoint={props.endpoint}
                      disabled={!props.canManage}
                      onMoved={() => void refresh()}
                    />
                  </div>
                </section>
                {settings(["recall"])}
                <EndpointAgents endpoint={props.endpoint} canManage={props.canManage} />
              </Show>
              <Show when={section() === "advanced"}>{settings(["runtime"])}</Show>
            </SectionLayout>
          </Show>
          <Show when={tab() === "access"}>
            <SectionLayout
              label="Access & spend sections"
              sections={ACCESS_SECTIONS}
              labels={ACCESS_SECTION_LABELS}
              value={section() as AccessSection}
              onChange={(next) => go({ tab: "access", section: next })}
            >
              <Show when={section() === "people"}>
                <Show when={isOrg()} fallback={<PersonalAccess endpoint={props.endpoint} />}>
                  <EndpointAccess
                    endpoint={props.endpoint}
                    companyName={owningCompany()?.name}
                    canManage={manage()}
                  />
                </Show>
              </Show>
              <Show when={section() === "budget"}>
                {settings(isOrg() ? ["budget", "attribution"] : ["budget"])}
                <p class="place-links tiny muted">
                  <PlaceLink to={{ tab: "activity", view: "providers" }}>
                    Spend by provider in Activity
                  </PlaceLink>
                  <PlaceLink
                    to={{ tab: "behavior", section: "model" }}
                    anchor="endpoint-settings-requests"
                  >
                    Route background requests to a cheaper model
                  </PlaceLink>
                </p>
              </Show>
              <Show when={section() === "privacy"}>
                {settings(["privacy"])}
                <p class="place-links tiny muted">
                  <PlaceLink to={{ tab: "activity", view: "sessions" }}>
                    Recorded sessions in Activity
                  </PlaceLink>
                </p>
              </Show>
            </SectionLayout>
          </Show>
          <Show when={tab() === "activity"}>
            <Show
              when={
                props.endpoint.slug.startsWith("ditto-review") ||
                props.endpoint.name.startsWith("Ditto Review")
              }
            >
              <Notice title="Ditto Review runs are listed on the Review page" tone="paper">
                Reviews are billed to this endpoint, and each run's cost, model and tokens are on
                the Review page (Spend by repository, and each run). This tab shows other traffic.
              </Notice>
            </Show>
            <EndpointActivity
              endpoint={props.endpoint}
              view={place().view}
              onViewChange={(view) => go({ tab: "activity", view })}
            />
          </Show>
        </TabPanel>
      </div>
    </EndpointNavProvider>
  );
}

/**
 * A tab's sections: the list, and the one that is open. One at a time, named
 * in the URL, rather than every panel stacked down one long page — the Tools
 * section alone is longer than a screen.
 */
function SectionLayout<T extends string>(props: {
  label: string;
  sections: readonly T[];
  labels: Record<T, string>;
  value: T;
  onChange: (next: T) => void;
  /**
   * Panels far down a long section, listed under it in the nav: Background
   * requests sat a screen below Model & routing's first field, and nothing
   * on that first screen said it existed.
   */
  subLinks?: Partial<Record<T, { label: string; anchor: string }[]>>;
  onSubLink?: (section: T, anchor: string) => void;
  children: JSX.Element;
}) {
  return (
    <div class="endpoint-sections">
      <nav class="endpoint-section-nav" aria-label={props.label}>
        <For each={props.sections}>
          {(value) => (
            <>
              <button
                type="button"
                aria-current={props.value === value ? "true" : undefined}
                data-section={value}
                onClick={() => props.onChange(value)}
              >
                {props.labels[value]}
              </button>
              <For each={props.subLinks?.[value] ?? []}>
                {(link) => (
                  <button
                    type="button"
                    class="endpoint-section-sublink"
                    data-anchor={link.anchor}
                    onClick={() => props.onSubLink?.(value, link.anchor)}
                  >
                    {link.label}
                  </button>
                )}
              </For>
            </>
          )}
        </For>
      </nav>
      <div class="stack" style={{ "min-width": "0" }}>
        {props.children}
      </div>
    </div>
  );
}

/** A personal endpoint's audience: its owner, and whoever holds one of its keys. */
function PersonalAccess(props: { endpoint: InferenceEndpoint }) {
  return (
    <section class="panel">
      <header class="panel-head">
        <div class="stack-sm">
          <h3>Who can use it</h3>
          <p class="tiny muted">
            A personal endpoint is yours: anyone holding one of its keys can call it, and nobody
            else can see or change it. Move it to an organization (⋯ menu) to share it with members.
          </p>
        </div>
      </header>
      <Show when={props.endpoint.accessPolicy}>
        {(policy) => (
          <div class="panel-body cluster" style={{ gap: "8px", "flex-wrap": "wrap" }}>
            <Chip tone="paper" title={audienceLabel(policy().useKeys, "use")}>
              use: {audienceChipLabel(policy().useKeys)}
            </Chip>
            <Chip tone="paper" title={audienceLabel(policy().mintKeys, "mint")}>
              mint keys: {audienceChipLabel(policy().mintKeys)}
            </Chip>
            <Chip tone="paper" title={audienceLabel(policy().manage, "manage")}>
              manage: {audienceChipLabel(policy().manage)}
            </Chip>
          </div>
        )}
      </Show>
    </section>
  );
}

export { CreateEndpointDialog };
