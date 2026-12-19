import type { Page } from "playwright";

/** Real pending/refetch lifecycles, sampled while the request is in flight. */
export async function assertSimulatorStability(page: Page) {
  return page.evaluate(async () => {
    const sim = window.__sim;
    if (!sim) throw new Error("Simulator controls missing");
    const main = document.querySelector("main");
    if (!main) throw new Error("Main content missing");
    const heading = main.querySelector("h1");
    const interactionRoot =
      document.querySelector("dialog[open], [role=dialog][aria-modal=true]") ?? main;
    const input = Array.from(
      interactionRoot.querySelectorAll<HTMLInputElement>(
        "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea",
      ),
    ).find((node) => !node.disabled && !node.readOnly && node.getBoundingClientRect().height > 0);
    input?.focus({ preventScroll: true });
    if (input) {
      input.value = input.type === "number" ? "123" : "QA unsaved stability draft";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (document.activeElement !== input) throw new Error("Draft input could not receive focus");
    }
    const draft = input?.value;
    const containers = Array.from(
      new Set([document.scrollingElement, main, ...main.querySelectorAll("*")]),
    ).filter(
      (node): node is HTMLElement =>
        node instanceof HTMLElement &&
        node.scrollHeight > node.clientHeight + 30 &&
        node.clientHeight > 0 &&
        // Overflow-hidden screen-reader labels can have a nonzero scrollTop,
        // but they are not reading positions. Filtering findings may remove
        // them legitimately; only the viewport and user-scrollable boxes count.
        (node === document.scrollingElement ||
          /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)),
    );
    for (const node of containers)
      node.scrollTop = Math.min(300, node.scrollHeight - node.clientHeight);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const positions = containers
      .filter((node) => node.scrollTop > 2)
      .map((node) => ({ node, top: node.scrollTop }));
    const failures = new Set<string>();
    const sample = () => {
      if (!main.isConnected || (heading && !heading.isConnected)) failures.add("content remounted");
      if (
        input &&
        (!input.isConnected || document.activeElement !== input || input.value !== draft)
      )
        failures.add("input identity/focus/draft lost");
      for (const { node, top } of positions)
        if (!node.isConnected || Math.abs(node.scrollTop - top) > 2)
          failures.add("scroll position changed");
    };
    const oldLatency = sim.latencyMs;
    const results: Array<{
      mode: string;
      scrollContainers: number;
      input: boolean;
      failures: string[];
    }> = [];
    sim.setLatency(500, { reload: false });
    try {
      for (const mode of ["refetch", "reset"] as const) {
        failures.clear();
        const timer = setInterval(sample, 16);
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
          const cycle = await Promise.race([
            sim.refreshQueries(mode),
            new Promise<never>((_, reject) => {
              deadline = setTimeout(() => reject(new Error("Query cycle timed out")), 15000);
            }),
          ]);
          if (!cycle.queries || !cycle.observedFetching)
            failures.add("query lifecycle not exercised");
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          sample();
          results.push({
            mode,
            scrollContainers: positions.length,
            input: Boolean(input),
            failures: [...failures],
          });
        } finally {
          clearInterval(timer);
          clearTimeout(deadline);
        }
      }
    } finally {
      sim.setLatency(oldLatency, { reload: false });
    }
    return results;
  });
}
