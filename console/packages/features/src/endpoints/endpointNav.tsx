import { createContext, type JSX, Show, useContext } from "solid-js";
import { type EndpointPlace, endpointPlaceSearch } from "./endpointTabs";

/**
 * Moving between the endpoint's own sections from inside one of them.
 *
 * Activity reports on things Behavior and Access & spend control — a
 * background request's model, the keys that paid, whether a session was
 * recorded — and the report is where someone notices they want to change one.
 * Each report links to the control rather than carrying a copy of it, so this
 * is how a report says where that control lives without knowing how the
 * detail shell switches tabs.
 */
export type EndpointNav = {
  /** Open a place on this endpoint; `anchor` scrolls to an element id once it renders. */
  go: (place: EndpointPlace, anchor?: string) => void;
  /** The href for that place, so a link still opens in a new tab. */
  href: (place: EndpointPlace, anchor?: string) => string;
};

const EndpointNavContext = createContext<EndpointNav>();

export const EndpointNavProvider = EndpointNavContext.Provider;

/** `undefined` outside an endpoint detail (a component rendered on its own in a test). */
export const useEndpointNav = () => useContext(EndpointNavContext);

/**
 * The href for a place, keeping the page's other parameters (`?company=`
 * says which workspace the endpoint was opened from) so a link opened in a
 * new tab lands in the same workspace.
 */
export function endpointPlaceHref(
  endpointId: string,
  place: EndpointPlace,
  anchor?: string,
  currentSearch = typeof window === "undefined" ? "" : window.location.search,
) {
  const params = new URLSearchParams(currentSearch);
  for (const key of ["tab", "section", "view"]) params.delete(key);
  for (const [key, value] of new URLSearchParams(endpointPlaceSearch(place)))
    params.set(key, value);
  return `/endpoints/${encodeURIComponent(endpointId)}?${params.toString()}${anchor ? `#${anchor}` : ""}`;
}

/**
 * A link to another section of this endpoint, styled as a text link. Renders
 * nothing outside a detail shell: a report shown on its own has no section to
 * send anyone to.
 */
export function PlaceLink(props: {
  to: EndpointPlace;
  anchor?: string;
  children: JSX.Element;
  /** Defaults to a text link; the summary row renders these as chips. */
  class?: string;
  "data-testid"?: string;
}) {
  const nav = useEndpointNav();
  return (
    <Show when={nav}>
      {(current) => (
        <a
          class={props.class ?? "text-link"}
          href={current().href(props.to, props.anchor)}
          data-testid={props["data-testid"]}
          data-place={`${props.to.tab}${props.to.section ? `/${props.to.section}` : ""}${props.to.view ? `/${props.to.view}` : ""}`}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
            event.preventDefault();
            current().go(props.to, props.anchor);
          }}
        >
          {props.children}
        </a>
      )}
    </Show>
  );
}
