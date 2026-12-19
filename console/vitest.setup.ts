import "@testing-library/jest-dom/vitest";

/**
 * jsdom has no matchMedia, and components that read the viewport (the tab
 * strip's phone sheet, the shell's mobile nav) call it on mount. Tests set the
 * width with `setViewportWidth` below; the default is desktop.
 */
let viewportWidth = 1440;
const listeners = new Set<{ query: string; notify: () => void }>();

function matches(query: string) {
  const max = /max-width:\s*(\d+)px/.exec(query);
  if (max) return viewportWidth <= Number(max[1]);
  const min = /min-width:\s*(\d+)px/.exec(query);
  if (min) return viewportWidth >= Number(min[1]);
  return false;
}

/**
 * Sets the width every `matchMedia` query in the page answers against.
 *
 * Hung off globalThis rather than exported: this file belongs to no package
 * tsconfig, so a test importing it across the workspace boundary fails
 * `tsc -b` with rootDir errors. Tests read it back and throw if it is missing,
 * so a stub that failed to install cannot quietly turn them into no-ops.
 */
export function setViewportWidth(width: number) {
  viewportWidth = width;
  for (const listener of listeners) listener.notify();
}

(globalThis as { __setViewportWidth?: (width: number) => void }).__setViewportWidth =
  setViewportWidth;

if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => {
    const handlers = new Set<() => void>();
    const entry = {
      query,
      notify: () => {
        for (const handler of [...handlers]) handler();
      },
    };
    const add = (handler: () => void) => {
      handlers.add(handler);
      listeners.add(entry);
    };
    const remove = (handler: () => void) => {
      handlers.delete(handler);
      if (!handlers.size) listeners.delete(entry);
    };
    const list = {
      get matches() {
        return matches(query);
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, handler: () => void) => add(handler),
      removeEventListener: (_type: string, handler: () => void) => remove(handler),
      addListener: add,
      removeListener: remove,
      dispatchEvent: () => false,
    };
    return list as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
}
