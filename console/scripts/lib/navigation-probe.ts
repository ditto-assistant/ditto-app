/**
 * In-page probe for `bun run test:navigation`. Serialised into the page with
 * `page.evaluate`, so it must stay self-contained: no imports, no closures.
 *
 * It performs ONE client-side navigation (a full page load would hide exactly
 * the remounts it looks for) and reports what interrupted the page on the way:
 *
 * - `loading`: a skeleton, spinner or `aria-busy` element inserted into the
 *   page. On a revisit every query is already cached, so there is nothing to
 *   wait for — this is the "page flashes to a skeleton" bug.
 * - `remountAfterResponse`: solid-pulse saw a component disposed and recreated
 *   under the same parent AFTER a response landed. That is data arrival
 *   rebuilding rows (typed input, focus and open menus lost) rather than
 *   updating them in place. Remounts inside the navigation flush itself are
 *   the old page making way for the new one and are not counted.
 * - `detach`: live DOM taken out of the document and put back — a Suspense
 *   boundary flipping to its fallback — losing focus or a scroll position on
 *   the way (solid-pulse `dom.reattach`). The page being left is removed for
 *   good, with focus inside whenever a link on it (or its focused heading)
 *   started the navigation; that removal is not a detach.
 * - `shell`: the frame around the routes (sidebar, switcher, account menu) was
 *   disposed. It must survive every navigation.
 * - `focus`: where focus is once the new page settles. It must be connected
 *   and inside the new route's page (its heading, unless the page moved it),
 *   never <body> or a node of the page that was left.
 */
export type NavigationProbeResult = {
  route: string;
  url: string;
  loading: string[];
  remountAfterResponse: string[];
  detach: string[];
  shell: string[];
  /** Focus after the page settled: "" when it landed in the new route's page, else why not. */
  focusProblem: string;
  /** The focused element once settled (tag, and whether it is the page's h1). */
  focused: string;
  /** Queries fetched during the visit (key, trigger, whether data was cached), for diagnosis. */
  fetches: string[];
  error?: string;
};

type PulseEvent = {
  kind: string;
  seq: number;
  data?: Record<string, unknown>;
  component?: { chain?: string[] } | null;
};

type Pulse = { run: (command: string, args?: Record<string, unknown>) => Promise<unknown> };

export async function probeNavigation(input: {
  route: string;
  stale: boolean;
  settleMs: number;
}): Promise<NavigationProbeResult> {
  const w = window as unknown as {
    __SOLID_PULSE__?: Pulse;
    __consoleRouter?: { history: { push: (path: string) => void } };
    __sim?: { cache: (mode: "stale" | "clear") => Promise<number> };
  };
  const result: NavigationProbeResult = {
    route: input.route,
    url: "",
    loading: [],
    remountAfterResponse: [],
    detach: [],
    shell: [],
    focusProblem: "",
    focused: "",
    fetches: [],
  };
  const pulse = w.__SOLID_PULSE__;
  if (!pulse || !w.__consoleRouter || !w.__sim) {
    result.error = "simulator devtools, window.__consoleRouter or window.__sim missing";
    return result;
  }
  for (const name of ["solid", "dom", "query"]) await pulse.run("features.set", { name, on: true });
  if (input.stale) await w.__sim.cache("stale");
  await pulse.run("events.clear");

  const LOADING = '[aria-busy="true"], .skeleton, .skel, .spinner';
  const describe = (el: Element) => {
    const section = el.closest("section, article, .card, [data-testid]");
    const label =
      section?.getAttribute("data-testid") ||
      section?.querySelector("h2, h3, .kicker")?.textContent ||
      el.className ||
      el.tagName;
    return String(label).trim().replace(/\s+/g, " ").slice(0, 60);
  };
  const loading = new Set<string>();
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes" && record.target instanceof Element) {
        const target = record.target;
        if (target.matches(LOADING) && target.closest("#main")) loading.add(describe(target));
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const hit = node.matches(LOADING) ? node : node.querySelector(LOADING);
        // Only the routed page: the shell's own controls may be busy on their own terms.
        if (hit && hit.closest("#main")) loading.add(describe(hit));
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["class", "aria-busy"],
  });

  // Everything routed before the push: focus must not stay in (or on) it.
  const before = new Set(Array.from(document.querySelector("#main")?.children ?? []));
  const DIALOG = '[role="dialog"], [role="alertdialog"], dialog';
  const dialogsBefore = new Set(Array.from(document.querySelectorAll(DIALOG)));
  w.__consoleRouter.history.push(input.route);
  await new Promise((resolve) => setTimeout(resolve, input.settleMs));
  observer.disconnect();

  const listed = (await pulse.run("events.list", { limit: 20000, raw: true })) as {
    value?: { events?: PulseEvent[] } | PulseEvent[];
  };
  const events: PulseEvent[] = Array.isArray(listed.value)
    ? listed.value
    : (listed.value?.events ?? []);
  const named = (chain: string[] | undefined) =>
    (chain ?? [])
      .map((name) => name.replace("[solid-refresh]", ""))
      .filter(
        (name) =>
          /^[A-Z]/.test(name) &&
          !/^(Show|For|Index|Switch|Match|MatchContent|MatchInner|Dynamic|Suspense|SafeFragment|Lazy|ErrorBoundary|Portal)$/.test(
            name,
          ),
      )
      .slice(0, 3)
      .join(" < ");
  const SHELL =
    /^(ConsoleShell|ConsoleNavigation|NavigationLink|WorkspaceSwitcher|AccountMenu|SignedInFrame|ShellWithWorkspace|WorkspaceProvider)$/;
  let responded = false;
  const remounts = new Set<string>();
  const shell = new Set<string>();
  for (const event of events) {
    if (event.kind === "query.fetch.success" || event.kind === "query.fetch.error")
      responded = true;
    if (event.kind === "solid.component.remount" && responded) {
      const name = String(event.data?.name ?? "").replace("[solid-refresh]", "");
      const where = named(event.component?.chain);
      if (where) remounts.add(where);
      else if (/^[A-Z]/.test(name)) remounts.add(name);
    }
    if (event.kind === "query.fetch.start")
      result.fetches.push(
        `${JSON.stringify(event.data?.key)} ${String(event.data?.trigger)}${event.data?.hadData ? "" : " (no cached data)"}`,
      );
    if (event.kind === "dom.reattach") {
      const data = event.data as
        | { focusLost?: boolean; suspenseInChain?: boolean; scrollReset?: { reset?: boolean }[] }
        | undefined;
      if (data?.focusLost || data?.suspenseInChain || data?.scrollReset?.some((s) => s.reset))
        result.detach.push(JSON.stringify(event.data).slice(0, 160));
    }
    if (event.kind === "solid.component.dispose") {
      const name = String(event.data?.name ?? "").replace("[solid-refresh]", "");
      if (SHELL.test(name) && name !== "NavigationLink") shell.add(name);
    }
  }
  const active = document.activeElement;
  const main = document.querySelector("#main");
  const page = active && main ? Array.from(main.children).find((c) => c.contains(active)) : null;
  // A route that opens a dialog (?create=…) puts focus in it: that is landing.
  const dialog = active?.closest(DIALOG) ?? null;
  const inNewDialog = Boolean(dialog && !dialogsBefore.has(dialog));
  result.focused = active
    ? `${active.tagName.toLowerCase()}${active.tagName === "H1" ? " (page heading)" : inNewDialog ? " (in the route's dialog)" : ""}`
    : "none";
  result.focusProblem =
    !active || active === document.body
      ? "focus fell to <body>"
      : !active.isConnected
        ? "focus is on a removed node"
        : inNewDialog
          ? ""
          : !page
            ? `focus is outside the routed page (${result.focused})`
            : before.has(page)
              ? `focus stayed in the page that was left (${result.focused})`
              : "";
  result.url = location.pathname + location.search;
  result.loading = [...loading];
  result.remountAfterResponse = [...remounts];
  result.shell = [...shell];
  return result;
}
