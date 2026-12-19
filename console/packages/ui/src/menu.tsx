import { Ellipsis } from "lucide-solid";
import {
  type Accessor,
  createEffect,
  createSignal,
  For,
  type JSX,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { IconButton } from "./primitives";

/** Focusable items of a `role=menu` inside `root`, in order. */
const menuItems = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll<HTMLElement>(
      '[role="menu"] [role^="menuitem"]:not(:disabled):not([aria-disabled="true"])',
    ),
  ).filter((el) => el.getClientRects().length > 0);

/** The control that opens the menu: focus goes back to it on Escape. */
const triggerOf = (root: HTMLElement) =>
  root.querySelector<HTMLElement>("[aria-haspopup]") ?? root.querySelector<HTMLElement>("button");

/**
 * A floating menu's behaviour: closes on outside mousedown or Escape (focus
 * back on its trigger), and follows the menu pattern: opened from the
 * keyboard it focuses its first item; ArrowDown/ArrowUp/Home/End move between
 * items; arrows move and select within a radio group. Returns a ref setter
 * for the root.
 */
export function useOutsideClose(isOpen: Accessor<boolean>, close: () => void) {
  let root: HTMLElement | undefined;
  let openedByKeyboard = false;
  const onDoc = (event: MouseEvent) => {
    if (!isOpen()) return;
    if (root && !root.contains(event.target as Node)) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !isOpen()) return;
    const inside = Boolean(root?.contains(document.activeElement));
    close();
    // Never drop focus to <body>: back to the control that opened the menu.
    if (inside && root) queueMicrotask(() => triggerOf(root!)?.focus());
  };
  const onRootKey = (event: KeyboardEvent) => {
    if (!root) return;
    const target = event.target as HTMLElement;
    if (!isOpen() && (event.key === "Enter" || event.key === " ") && target === triggerOf(root))
      openedByKeyboard = true;
    const group = target.closest<HTMLElement>('[role="radiogroup"]');
    if (group && ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
      const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
      const at = radios.indexOf(target);
      if (at < 0) return;
      event.preventDefault();
      const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      const next = radios[(at + step + radios.length) % radios.length]!;
      next.focus();
      next.click();
      return;
    }
    if (!isOpen()) return;
    const items = menuItems(root);
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to =
      event.key === "ArrowDown"
        ? (at + 1) % items.length
        : event.key === "ArrowUp"
          ? (at - 1 + items.length) % items.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : -1;
    if (to < 0) return;
    event.preventDefault();
    items[to]!.focus();
  };
  createEffect(
    on(isOpen, (open) => {
      if (!open || !openedByKeyboard || !root) return;
      openedByKeyboard = false;
      requestAnimationFrame(() => root && menuItems(root)[0]?.focus());
    }),
  );
  onMount(() => {
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
  });
  onCleanup(() => {
    document.removeEventListener("mousedown", onDoc);
    document.removeEventListener("keydown", onKey);
    root?.removeEventListener("keydown", onRootKey);
  });
  // Tab out of an open menu closes it (focus left for another control; a
  // menu left open over the page hides what focus is on).
  const onFocusOut = (event: FocusEvent) => {
    if (!isOpen() || !root) return;
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    // A click on a menu item moves focus within; no relatedTarget means focus
    // left the document or went to a non-focusable spot: leave it to mousedown.
    if (!next) return;
    close();
  };
  onCleanup(() => root?.removeEventListener("focusout", onFocusOut));
  return (el: HTMLElement) => {
    root?.removeEventListener("keydown", onRootKey);
    root?.removeEventListener("focusout", onFocusOut);
    root = el;
    root.addEventListener("keydown", onRootKey);
    root.addEventListener("focusout", onFocusOut);
  };
}

// ---------------------------------------------------------------------------
// Back closes an open menu or sheet
//
// Opening a menu pushes one history entry with the same URL (the "dummy");
// Back pops it and closes the menu instead of leaving the page. Closing the
// menu any other way never touches history (an asynchronous history.back()
// would race a navigation that follows the close): the dummy stays, marked
// done, is reused by the next menu, and a later Back steps over it together
// with the page's own entry, so no Back press is ever lost.

const OVERLAY = "__consoleOverlay";
/** Open overlays that own the dummy entry, innermost last. */
const overlays: Array<{ token: string; close: () => void }> = [];
/** The dummy, while it is the top history entry. `done`: its menus closed. */
let dummy: { token: string; base: string; done: boolean } | null = null;
let installed = false;

const plainState = (state: unknown): Record<string, unknown> =>
  state && typeof state === "object" ? { ...(state as Record<string, unknown>) } : {};
const baseOf = (state: unknown) => {
  const rest = plainState(state);
  delete rest[OVERLAY];
  return JSON.stringify(rest);
};
const tokenOf = (state: unknown) => plainState(state)[OVERLAY] as string | undefined;

function pushOverlayEntry(token: string) {
  const state = window.history.state;
  const base = baseOf(state);
  History.prototype.pushState.call(
    window.history,
    { ...plainState(state), [OVERLAY]: token },
    "",
    window.location.href,
  );
  dummy = { token, base, done: false };
}

function installBackListener() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // Any push or replace (the router's own navigation) buries the dummy.
  for (const method of ["pushState", "replaceState"] as const) {
    const previous = window.history[method];
    window.history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
      dummy = null;
      return previous.apply(this, args);
    };
  }
  // Capture, so it runs before the router's popstate listener and can keep a
  // Back that only closes a menu (or steps over the dummy) from reaching it.
  window.addEventListener(
    "popstate",
    (event) => {
      const landed = tokenOf(event.state);
      if (dummy && !landed && baseOf(event.state) === dummy.base) {
        const left = dummy;
        dummy = null;
        event.stopImmediatePropagation();
        if (!left.done && overlays.length) {
          // Back with a menu open: close it and stay on the page, whose own
          // entry this is (the router has nothing to do).
          const beforeClose = window.location.href;
          overlays.pop()!.close();
          const outer = overlays.at(-1);
          if (outer && !dummy && window.location.href === beforeClose)
            pushOverlayEntry(outer.token);
          return;
        }
        // Back from a spent dummy onto its twin: take the Back the person
        // meant, to the page before this one.
        History.prototype.back.call(window.history);
        return;
      }
      // Back from another page onto a spent dummy: the router shows this page;
      // remember the dummy so the next Back steps over its twin.
      dummy = landed ? { token: landed, base: baseOf(event.state), done: true } : null;
    },
    { capture: true },
  );
}

/**
 * The phone's Back button closes an open menu or sheet before it leaves the
 * page. Pass the menu's open state and how to close it.
 */
export function useBackCloses(isOpen: Accessor<boolean>, close: () => void) {
  if (typeof window === "undefined" || typeof History === "undefined") return;
  installBackListener();
  let token = "";
  createEffect(
    on(isOpen, (open) => {
      if (open && !token) {
        token = Math.random().toString(36).slice(2);
        overlays.push({ token, close });
        if (dummy?.done) {
          // Reuse the spent dummy on top: one extra entry at most, ever.
          dummy = { ...dummy, done: false };
          return;
        }
        if (dummy) return; // an outer menu already owns it
        pushOverlayEntry(token);
        return;
      }
      if (!open && token) {
        const index = overlays.findIndex((o) => o.token === token);
        token = "";
        if (index < 0) return; // closed by Back: the dummy is already gone
        overlays.splice(index, 1);
        if (!overlays.length && dummy) dummy.done = true;
      }
    }),
  );
  onCleanup(() => {
    const index = overlays.findIndex((o) => o.token === token);
    if (index >= 0) overlays.splice(index, 1);
    if (!overlays.length && dummy) dummy.done = true;
  });
}

export type MenuAction = {
  label: string;
  icon?: JSX.Element;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Draw a hairline above this item. */
  separator?: boolean;
  /** Marks the item as the currently active choice (aria-checked). */
  active?: boolean;
};

/**
 * One "···" button that opens a floating menu of row actions, so a list row
 * carries a single control instead of a strip of buttons. Aligns to the right
 * edge by default because it lives in a row's trail.
 */
export function ActionMenu(props: {
  /** Accessible name for the trigger, e.g. "Actions for Support playbook". */
  label: string;
  items: MenuAction[];
  size?: "sm" | "md";
  align?: "left" | "right";
  icon?: JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const setRoot = useOutsideClose(open, () => setOpen(false));
  useBackCloses(open, () => setOpen(false));
  return (
    <div ref={setRoot} class="action-menu">
      <IconButton
        label={props.label}
        size={props.size ?? "sm"}
        aria-haspopup="menu"
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
      >
        <Show when={props.icon} fallback={<Ellipsis aria-hidden="true" />}>
          {props.icon}
        </Show>
      </IconButton>
      <Show when={open()}>
        <div
          class="menu compact"
          classList={{ right: (props.align ?? "right") === "right" }}
          role="menu"
          aria-label={props.label}
        >
          <For each={props.items}>
            {(item) => (
              <>
                <Show when={item.separator}>
                  <div class="menu-sep" />
                </Show>
                <button
                  type="button"
                  class="menu-item"
                  classList={{ danger: item.danger }}
                  role={item.active === undefined ? "menuitem" : "menuitemcheckbox"}
                  aria-checked={item.active === undefined ? undefined : item.active}
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect();
                  }}
                >
                  {item.icon}
                  <span class="lbl">{item.label}</span>
                </button>
              </>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
