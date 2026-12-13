import { Building2 } from "lucide-solid";
import { type Component, createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { getDittoAppURL, siblingConsoleURL } from "@heyditto/console-core";
import { AppearanceMenu } from "./appearance";
import { Dialog } from "./dialog";
import { KeyedFor } from "./keyed-for";

export type NavItem = {
  to: string;
  label: string;
  /** A component, never a shared DOM node: each navigation surface owns its icon. */
  icon: Component<{ "aria-hidden"?: "true" }>;
  match?: string;
  count?: number;
  mobile?: boolean;
  group?: string;
};

/** Matches the shell CSS breakpoint, including while an open menu is resized. */
export function useMobileViewport() {
  const [mobile, setMobile] = createSignal(false);
  onMount(() => {
    // Guarded the way `prefersDark` in console-core is: jsdom ships no
    // matchMedia, and a component that merely *reads* the viewport should not
    // take a whole test file down with it. Desktop is the safe default —
    // it renders the full control rather than a collapsed stand-in.
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 860px)");
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener("change", update);
    onCleanup(() => media.removeEventListener("change", update));
  });
  return mobile;
}

export function NavigationLink(props: {
  item: NavItem;
  pathname: string;
  onNavigate: (to: string) => void;
  onPreload?: (to: string) => void;
  class?: string;
}) {
  const active = () => {
    const prefix = props.item.match ?? props.item.to;
    return props.pathname === prefix || (prefix !== "/" && props.pathname.startsWith(`${prefix}/`));
  };
  return (
    <a
      href={props.item.to}
      class={props.class}
      classList={{ active: active() }}
      data-testid="nav-item"
      data-to={props.item.to}
      aria-current={active() ? "page" : undefined}
      onPointerEnter={() => props.onPreload?.(props.item.to)}
      onFocus={() => props.onPreload?.(props.item.to)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
          return;
        event.preventDefault();
        props.onNavigate(props.item.to);
      }}
    >
      <Dynamic component={props.item.icon} aria-hidden="true" />
      <span>{props.item.label}</span>
      <Show when={props.item.count !== undefined && props.item.count > 0}>
        <span class="count">{props.item.count}</span>
      </Show>
    </a>
  );
}

type NavigationProps = {
  items: NavItem[];
  pathname: string;
  onNavigate: (to: string) => void;
  onPreload?: (to: string) => void;
  environment: string;
  kind: "admin" | "developer";
  footer?: JSX.Element;
};

/** Shared configuration and rendering; each instance creates independent DOM. */
export function ConsoleNavigation(props: NavigationProps) {
  // Keyed by group name and route: the nav list is rebuilt whenever the
  // workspace or role changes, and must not remount the sidebar when it does.
  const groups = () => [...new Set(props.items.map((item) => item.group ?? ""))];
  const itemsIn = (group: string) => props.items.filter((item) => (item.group ?? "") === group);
  return (
    <nav class="sidenav" aria-label="Console navigation">
      <For each={groups()}>
        {(group, index) => (
          <div classList={{ "sidenav-group": index() > 0 }}>
            <Show when={group}>
              <div class="sidenav-label">{group}</div>
            </Show>
            <KeyedFor each={itemsIn(group)} by={(item) => item.to}>
              {(item) => (
                <NavigationLink
                  item={item()}
                  pathname={props.pathname}
                  onNavigate={props.onNavigate}
                  onPreload={props.onPreload}
                  class="sidenav-item"
                />
              )}
            </KeyedFor>
          </div>
        )}
      </For>
      <div class="sidenav-foot">
        {/* A label, not a control (round 14 manager L1): where the data comes from. */}
        <span
          class="chip sidenav-env"
          title={
            props.environment === "Simulator"
              ? "This console runs on sample data in your browser: nothing here reaches GitHub or your account."
              : `This console reads the ${props.environment} backend.`
          }
          data-testid="environment-label"
        >
          {props.environment === "Simulator" ? "Simulator · sample data" : props.environment}
        </span>
        {props.footer}
        {/* A simulator session without the other console running has no
            URL for it ("#"): no link that does nothing. */}
        <Show when={siblingConsoleURL(props.kind === "admin" ? "developer" : "admin", "/") !== "#"}>
          <a
            class="sidenav-item"
            href={siblingConsoleURL(props.kind === "admin" ? "developer" : "admin", "/")}
          >
            <Building2 aria-hidden="true" />
            <span>{props.kind === "admin" ? "Developer console" : "Admin console"}</span>
          </a>
        </Show>
      </div>
    </nav>
  );
}

/** Native modal semantics provide Escape dismissal, focus containment and restoration. */
export function MobileNavigation(props: NavigationProps & { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={props.open} onClose={props.onClose} title="Menu" presentation="mobile-navigation">
      <ConsoleNavigation {...props} />
      <div class="cluster sheet-appearance">
        <span class="chip">Appearance</span>
        <AppearanceMenu align="start" />
      </div>
      <a class="pill" href={getDittoAppURL()}>
        Open Ditto
      </a>
    </Dialog>
  );
}
