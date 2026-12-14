import { createSignal, For, onCleanup, onMount } from "solid-js";
import { Portal } from "solid-js/web";

type ToastAction = { label: string; run: () => void };
type Toast = {
  id: number;
  message: string;
  tone: "ok" | "error";
  action?: ToastAction;
  /** How long it stays, in ms (default by tone). */
  ms?: number;
};

const [toasts, setToasts] = createSignal<Toast[]>([]);
let nextId = 1;
/** Pending auto-dismissals, and toasts held open while hovered or focused. */
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const held = new Set<number>();

/** Long enough to read (and reach with F6) before it goes. */
const lifetime = (item: Toast) => item.ms ?? (item.tone === "error" ? 10_000 : 6_000);

function schedule(item: Toast) {
  clearTimeout(timers.get(item.id));
  timers.set(
    item.id,
    setTimeout(() => {
      if (!held.has(item.id)) dismiss(item.id);
    }, lifetime(item)),
  );
}

function push(message: string, tone: Toast["tone"], action?: ToastAction, ms?: number) {
  // The same message twice in a row (a double submit, two saves in one
  // flush) is one event to the reader: keep a single toast.
  if (!action && toasts().some((toast) => toast.message === message && toast.tone === tone)) return;
  const item: Toast = { id: nextId++, message, tone, action, ms };
  if (toasts().length >= 4) dismiss(toasts()[0]!.id);
  setToasts((list) => [...list, item]);
  schedule(item);
}

function dismiss(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  held.delete(id);
  setToasts((list) => list.filter((toast) => toast.id !== id));
}

export const toast = {
  success: (message: string) => push(message, "ok"),
  error: (message: string) => push(message, "error"),
  /** A toast with one action (Undo), kept `ms` long (default 8 s). */
  action: (message: string, action: ToastAction, ms = 8_000) => push(message, "ok", action, ms),
};

export function errorMessage(cause: unknown, fallback = "Something went wrong") {
  if (cause instanceof Error && cause.message) return cause.message;
  if (typeof cause === "string" && cause) return cause;
  return fallback;
}

export function Toaster() {
  let region: HTMLDivElement | undefined;
  let returnTo: HTMLElement | null = null;
  // F6 reaches the newest toast from anywhere (Escape goes back): a Dismiss
  // button 45 Tabs away is not reachable in practice.
  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "F6" || !toasts().length || !region) return;
      const buttons = region.querySelectorAll<HTMLButtonElement>("button");
      const last = buttons[buttons.length - 1];
      if (!last) return;
      event.preventDefault();
      returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      last.focus();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });
  const hold = (item: Toast, on: boolean) => {
    if (on) held.add(item.id);
    else {
      held.delete(item.id);
      schedule(item);
    }
  };
  return (
    <Portal>
      {/* One live region, and no role on each toast: a status inside a live
          region is announced twice. */}
      <div
        ref={(el) => (region = el)}
        class="toaster"
        role="status"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Notifications (F6)"
      >
        <For each={toasts()}>
          {(item) => (
            <div
              class="toast"
              classList={{ error: item.tone === "error" }}
              // Kept while the pointer or focus is on it.
              onMouseEnter={() => hold(item, true)}
              onMouseLeave={() => hold(item, false)}
              onFocusIn={() => hold(item, true)}
              onFocusOut={() => hold(item, false)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                dismiss(item.id);
                returnTo?.focus();
                returnTo = null;
              }}
            >
              <i aria-hidden="true" />
              <span>{item.message}</span>
              {item.action ? (
                <button
                  type="button"
                  class="toast-action"
                  onClick={() => {
                    dismiss(item.id);
                    item.action!.run();
                  }}
                >
                  {item.action.label}
                </button>
              ) : null}
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => {
                  dismiss(item.id);
                  returnTo?.focus();
                  returnTo = null;
                }}
              >
                ×
              </button>
            </div>
          )}
        </For>
      </div>
    </Portal>
  );
}
