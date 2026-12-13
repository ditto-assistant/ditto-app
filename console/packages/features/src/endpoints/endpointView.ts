import { type EndpointPlace, resolveEndpointPlace } from "./endpointTabs";

export type EndpointView = {
  /** The last place opened, for a link that names none. The URL wins when it does. */
  place?: EndpointPlace;
  filter: string;
  enabledOnly: boolean;
  showDescriptions: boolean;
  expanded: Record<string, boolean>;
  unavailableGroups: Record<string, boolean>;
};
const empty = (): EndpointView => ({
  filter: "",
  enabledOnly: false,
  showDescriptions: false,
  expanded: {},
  unavailableGroups: {},
});
const key = (viewerId: string, endpointId: string) =>
  `ditto:endpoint-view:v1:${JSON.stringify([viewerId, endpointId])}`;
function flags(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw)
      .slice(0, 100)
      .filter(([, value]) => typeof value === "boolean"),
  );
}
/** Inspection only: never store selected tools, approval policy or save state. */
export function readEndpointView(viewerId: string | undefined, endpointId: string): EndpointView {
  if (!viewerId) return empty();
  try {
    const raw = JSON.parse(sessionStorage.getItem(key(viewerId, endpointId)) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty();
    return {
      place:
        raw.place && typeof raw.place === "object"
          ? resolveEndpointPlace(raw.place)
          : resolveEndpointPlace({ tab: raw.tab }),
      filter: typeof raw.filter === "string" ? raw.filter.slice(0, 200) : "",
      enabledOnly: raw.enabledOnly === true,
      showDescriptions: raw.showDescriptions === true,
      expanded: flags(raw.expanded),
      unavailableGroups: flags(raw.unavailableGroups),
    };
  } catch {
    return empty();
  }
}
export function writeEndpointView(
  viewerId: string | undefined,
  endpointId: string,
  patch: Partial<EndpointView>,
) {
  if (!viewerId) return;
  try {
    sessionStorage.setItem(
      key(viewerId, endpointId),
      JSON.stringify({ ...readEndpointView(viewerId, endpointId), ...patch }),
    );
  } catch {
    /* Inspection stays usable when browser storage is unavailable. */
  }
}
