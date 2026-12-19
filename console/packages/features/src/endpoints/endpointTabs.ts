/**
 * The endpoint detail sections, the `?tab=` / `?section=` / `?view=` deep-link
 * values, and the aliases that keep older links pointing at the section they
 * used to name.
 *
 * One list, in one module, because the route that validates `?tab=` used to
 * declare its own copy of it. Two lists meant a renamed section had to be
 * edited in two files, and the copy that was missed did not fail the build: an
 * unknown value simply falls back to the first tab, so the deep link lands on
 * Connect and looks like the link was never written. `?tab=sessions` is linked
 * from the developer overview, and people bookmark these.
 *
 * The page is four jobs: connect a client, decide how it behaves, decide who
 * may use it and what it may spend, and see what it did. Activity only
 * reports; every control it reports on lives in one of the other three and is
 * linked from the report.
 */
export type EndpointDetailTab = "connect" | "behavior" | "access" | "activity";

export const ENDPOINT_DETAIL_TABS: readonly EndpointDetailTab[] = [
  "connect",
  "behavior",
  "access",
  "activity",
];

export const ENDPOINT_TAB_LABELS: Record<EndpointDetailTab, string> = {
  connect: "Connect",
  behavior: "Behavior",
  access: "Access & spend",
  activity: "Activity",
};

/** Behavior: what a request to this endpoint actually runs as. */
export type BehaviorSection = "model" | "prompt" | "tools" | "memory" | "advanced";
export const BEHAVIOR_SECTIONS: readonly BehaviorSection[] = [
  "model",
  "prompt",
  "tools",
  "memory",
  "advanced",
];
export const BEHAVIOR_SECTION_LABELS: Record<BehaviorSection, string> = {
  model: "Model & routing",
  prompt: "Prompt",
  tools: "Tools",
  memory: "Memory",
  advanced: "Advanced",
};

/** Access & spend: who may call it, what pays, and what is kept. */
export type AccessSection = "people" | "budget" | "privacy";
export const ACCESS_SECTIONS: readonly AccessSection[] = ["people", "budget", "privacy"];
export const ACCESS_SECTION_LABELS: Record<AccessSection, string> = {
  people: "Who can use it",
  budget: "Budget & billing",
  privacy: "Data & recording",
};

export type EndpointSection = BehaviorSection | AccessSection;

/**
 * The views inside Activity: what this endpoint has actually done. The
 * switcher is the first thing on the tab — Savings and provider health used
 * to sit above it, a screen and a half tall, so the views read as missing —
 * and the summary they made is now the first view. None carries a control.
 */
export type EndpointActivityView =
  | "summary"
  | "sessions"
  | "traffic"
  | "subagents"
  | "providers"
  | "models";

export const ENDPOINT_ACTIVITY_VIEWS: readonly EndpointActivityView[] = [
  "summary",
  "sessions",
  "traffic",
  "subagents",
  "providers",
  "models",
];

export const DEFAULT_ACTIVITY_VIEW: EndpointActivityView = "summary";

/** Where on the page a link points. Omitted parts take that tab's default. */
export type EndpointPlace = {
  tab: EndpointDetailTab;
  section?: EndpointSection;
  view?: EndpointActivityView;
};

/**
 * Retired `?tab=` values, mapped to the place that absorbed them.
 *
 * Kept indefinitely rather than for a deprecation window: the cost is one
 * entry each, and the alternative is a bookmark that silently opens the wrong
 * section — which is not an error anyone sees, just a link that stopped
 * working.
 */
const ENDPOINT_TAB_ALIASES: Readonly<Record<string, EndpointPlace>> = {
  overview: { tab: "connect" },
  keys: { tab: "connect" },
  settings: { tab: "behavior", section: "model" },
  config: { tab: "behavior", section: "model" },
  dittos: { tab: "behavior", section: "memory" },
  prompt: { tab: "behavior", section: "prompt" },
  tools: { tab: "behavior", section: "tools" },
  providers: { tab: "activity", view: "providers" },
  sessions: { tab: "activity", view: "sessions" },
  models: { tab: "activity", view: "models" },
  traffic: { tab: "activity", view: "traffic" },
  subagents: { tab: "activity", view: "subagents" },
};

/**
 * The retired Settings panels' anchors (`#endpoint-settings-budget`, linked
 * from Ditto Review), mapped to the section each panel moved to. The anchors
 * themselves still exist on the panels, so the browser scrolls to them once
 * the section is open.
 */
const SETTINGS_ANCHOR_PLACES: Readonly<Record<string, EndpointPlace>> = {
  model: { tab: "behavior", section: "model" },
  requests: { tab: "behavior", section: "model" },
  runtime: { tab: "behavior", section: "advanced" },
  recall: { tab: "behavior", section: "memory" },
  // Name and organization live in the header's ⋯ dialog, which this anchor
  // opens (see EndpointDetail); Connect is the tab behind it.
  identity: { tab: "connect" },
  budget: { tab: "access", section: "budget" },
  attribution: { tab: "access", section: "budget" },
  privacy: { tab: "access", section: "privacy" },
};

const isSection = (tab: EndpointDetailTab, raw: unknown): raw is EndpointSection =>
  typeof raw === "string" &&
  ((tab === "behavior" && (BEHAVIOR_SECTIONS as readonly string[]).includes(raw)) ||
    (tab === "access" && (ACCESS_SECTIONS as readonly string[]).includes(raw)));

const isView = (raw: unknown): raw is EndpointActivityView =>
  typeof raw === "string" && (ENDPOINT_ACTIVITY_VIEWS as readonly string[]).includes(raw);

/**
 * The place a `?tab=&section=&view=` search names, following aliases, with
 * `hash` (a retired `#endpoint-settings-*` anchor) consulted when the search
 * alone names no section. `undefined` when it names no tab.
 *
 * An explicit `section` or `view` wins over what an alias implies, and one
 * that does not belong to the tab is dropped rather than carried into a tab
 * that cannot show it.
 */
export function resolveEndpointPlace(
  search: { tab?: unknown; section?: unknown; view?: unknown },
  hash = "",
): EndpointPlace | undefined {
  const anchor = hash.replace(/^#/, "");
  const fromAnchor = anchor.startsWith("endpoint-settings-")
    ? SETTINGS_ANCHOR_PLACES[anchor.slice("endpoint-settings-".length)]
    : undefined;
  const raw = search.tab;
  let place: EndpointPlace | undefined;
  if (typeof raw === "string" && raw !== "") {
    const direct = ENDPOINT_DETAIL_TABS.find((tab) => tab === raw);
    place = direct ? { tab: direct } : ENDPOINT_TAB_ALIASES[raw];
    // `?tab=settings#endpoint-settings-privacy` names a panel that is no
    // longer under the tab the alias resolves to.
    if (place && (raw === "settings" || raw === "config") && fromAnchor) place = fromAnchor;
  } else if (fromAnchor) {
    place = fromAnchor;
  }
  if (!place) {
    // `?view=traffic` alone still says Activity.
    return isView(search.view) ? { tab: "activity", view: search.view } : undefined;
  }
  const out: EndpointPlace = { tab: place.tab };
  const section = isSection(place.tab, search.section) ? search.section : place.section;
  if (section) out.section = section;
  if (place.tab === "activity") {
    const view = isView(search.view) ? search.view : place.view;
    if (view) out.view = view;
  }
  return out;
}

/** The tab a `?tab=` value names, following aliases; `undefined` if it names none. */
export function resolveEndpointTab(raw: unknown): EndpointDetailTab | undefined {
  return resolveEndpointPlace({ tab: raw })?.tab;
}

/**
 * The Activity view a link opens on.
 *
 * An explicit `?view=` wins; otherwise a retired `?tab=providers` still names
 * a view even though it no longer names a tab.
 */
export function resolveEndpointActivityView(
  rawTab: unknown,
  rawView: unknown,
): EndpointActivityView | undefined {
  if (isView(rawView)) return rawView;
  if (typeof rawTab !== "string") return undefined;
  return ENDPOINT_TAB_ALIASES[rawTab]?.view;
}

/** The search string for a place, for links: `?tab=behavior&section=model`. */
export function endpointPlaceSearch(place: EndpointPlace): string {
  const params = new URLSearchParams({ tab: place.tab });
  if (place.section) params.set("section", place.section);
  if (place.view) params.set("view", place.view);
  return `?${params.toString()}`;
}
