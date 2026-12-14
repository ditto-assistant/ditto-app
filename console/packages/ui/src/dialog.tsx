import { toast } from "./toast";
import { X } from "lucide-solid";
import { createEffect, createSignal, type JSX, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { IconButton, Input, Pill } from "./primitives";
import { useBackCloses } from "./menu";

/** How long after opening a pointer dismissal is taken as the opening tap's twin. */
export const DISMISS_GRACE_MS = 500;
const DOUBLE_TAP_SLOP_PX = 32;

// Where the last press landed, so a dialog knows which tap opened it.
let lastPointer: { x: number; y: number; at: number } | null = null;
if (typeof document !== "undefined")
  document.addEventListener(
    "pointerdown",
    (event) => {
      lastPointer = { x: event.clientX, y: event.clientY, at: Date.now() };
    },
    { capture: true, passive: true },
  );

export function Dialog(props: {
  open: boolean;
  onClose: () => void;
  title: JSX.Element;
  /** A navigation prompt (leave without saving): Back is its question, not a close. */
  keepOnBack?: boolean;
  wide?: boolean;
  presentation?: "mobile-navigation";
  children: JSX.Element;
  foot?: JSX.Element;
}) {
  const [ref, setRef] = createSignal<HTMLDialogElement>();
  // The second tap of a double-tap that opened the dialog lands on its
  // backdrop or Close button: ignore a dismissal at the opening tap's spot
  // that soon after opening. A deliberate tap elsewhere still closes it.
  let opening: { x: number; y: number; at: number } | null = null;
  const settled = (event: MouseEvent) =>
    !opening ||
    Date.now() - opening.at >= DISMISS_GRACE_MS ||
    Math.hypot(event.clientX - opening.x, event.clientY - opening.y) > DOUBLE_TAP_SLOP_PX;
  // Back closes the dialog before it leaves the page (round 13 flow D12),
  // as it closes a menu or sheet; the next Back leaves. A navigation prompt
  // (leave without saving) opts out: Back is its question.
  useBackCloses(
    () => props.open && !props.keepOnBack,
    () => props.onClose(),
  );
  createEffect(() => {
    const el = ref();
    if (!el) return;
    // jsdom has no showModal(); fall back to the open attribute there.
    if (props.open && !el.open) {
      const now = Date.now();
      opening =
        lastPointer && now - lastPointer.at < DISMISS_GRACE_MS
          ? { x: lastPointer.x, y: lastPointer.y, at: now }
          : null;
      if (typeof el.showModal === "function") el.showModal();
      else el.setAttribute("open", "");
    }
    if (!props.open && el.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
    }
  });
  onCleanup(() => {
    const el = ref();
    if (!el?.open) return;
    if (typeof el.close === "function") el.close();
    else el.removeAttribute("open");
  });
  return (
    <Portal>
      <dialog
        ref={setRef}
        class="dialog"
        // Named for assistive tech only while it is open: a closed <dialog>
        // marked modal would read as an open one to anything that looks.
        role={props.open ? "dialog" : undefined}
        aria-modal={props.open ? "true" : undefined}
        classList={{
          wide: props.wide,
          "mobile-navigation": props.presentation === "mobile-navigation",
        }}
        aria-label={typeof props.title === "string" ? props.title : undefined}
        onKeyDown={(event) => {
          // Native modal Tab navigation can leave the document for browser chrome
          // at a boundary (macOS), or stick on the last enabled control when the
          // one after it is disabled (Firefox): keep every dialog's loop inside it.
          if (event.key !== "Tab" || event.defaultPrevented) return;
          const dialog = event.currentTarget;
          const stops = Array.from(
            dialog.querySelectorAll<HTMLElement>(
              "a[href], button, input, select, textarea, [tabindex]",
            ),
          ).filter(
            (el) =>
              el.tabIndex >= 0 &&
              !el.matches(":disabled") &&
              !el.closest("[inert], [hidden]") &&
              el.getClientRects().length > 0 &&
              getComputedStyle(el).visibility !== "hidden",
          );
          const first = stops[0];
          const last = stops.at(-1);
          const active = dialog.ownerDocument.activeElement;
          if (
            first &&
            last &&
            ((event.shiftKey && active === first) || (!event.shiftKey && active === last))
          ) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          }
        }}
        on:cancel={(event) => {
          event.preventDefault();
          props.onClose();
        }}
        onClose={() => {
          if (props.open && !ref()?.open) props.onClose();
        }}
        onClick={(event) => {
          if (event.target === ref() && settled(event)) props.onClose();
        }}
      >
        <Show when={props.open}>
          <div class="dialog-head">
            <h2>{props.title}</h2>
            <IconButton
              label="Close"
              size="sm"
              onClick={(event: MouseEvent) => {
                if (settled(event)) props.onClose();
              }}
            >
              <X aria-hidden="true" />
            </IconButton>
          </div>
          <div class="dialog-body">{props.children}</div>
          <Show when={props.foot}>
            <div class="dialog-foot">{props.foot}</div>
          </Show>
        </Show>
      </dialog>
    </Portal>
  );
}

export type ConfirmOptions = {
  title: string;
  /**
   * The dialog's content. A function is rendered inside the dialog (its own
   * reactive owner): use one for content with signals, Show or For, so its
   * computations are owned and disposed (no "created outside a root").
   */
  body: JSX.Element | (() => JSX.Element);
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** When set, the user must type this exact token to enable the confirm button. */
  typeToConfirm?: string;
  onConfirm: () => Promise<unknown> | unknown;
  /** Closed without confirming (Cancel, Escape, the backdrop). */
  onCancel?: () => void;
  /** Only a workspace manager can confirm it: closed when the role drops. */
  managerOnly?: boolean;
};

/**
 * A confirm dialog store: call `confirm({...})` from anywhere below a mounted
 * `<ConfirmHost />`. Destructive actions always route through here so they
 * read the same everywhere and never hide behind a browser `confirm()`.
 */
const [pending, setPending] = createSignal<ConfirmOptions | null>(null);

export function confirm(options: ConfirmOptions) {
  setPending(options);
}

/**
 * Close any open confirmation: a route change must not leave a destructive
 * dialog live on another page, bound to what the old page showed.
 */
export function closeConfirm() {
  setPending(null);
}

/**
 * The viewer stopped being a manager: close an open manager-only
 * confirmation (never another one, "Switch without saving?" say) and say so
 * once, however many pages noticed. Pages close their own manager-only
 * dialogs and pass whether they did.
 */
let roleNoticeAt = 0;
export function roleDropped(closedOwn = false) {
  const current = pending();
  const closing = Boolean(current?.managerOnly);
  if (closing) setPending(null);
  if (!closing && !closedOwn) return;
  if (Date.now() - roleNoticeAt < 2_000) return;
  roleNoticeAt = Date.now();
  toast.error("Your role changed: this action needs a workspace manager, so its dialog closed.");
}

/**
 * Work a context switch would throw away (unsaved settings): each guard
 * returns why, or null. Workspace and account switches ask first.
 */
type LeaveGuard = { reason: () => string | null; discard: () => void };
const leaveGuards = new Set<LeaveGuard>();
/**
 * `reason`: why a switch would lose work, or null. `discard`: drop that work
 * now, synchronously, so nothing asks again (a route's own leave guard, say)
 * once the person has agreed.
 */
export function registerLeaveGuard(
  reason: () => string | null,
  discard: () => void = () => undefined,
): () => void {
  const guard = { reason, discard };
  leaveGuards.add(guard);
  return () => leaveGuards.delete(guard);
}

/**
 * Run `action` (a workspace or account switch, adding an account, creating
 * an organization, a link that switches workspace) now, or after the person
 * agrees to lose their changes. One question: agreeing discards the work
 * first, so the switch meets no second guard; Keep editing switches nothing.
 */
export function guardedSwitch(action: () => void, onCancel?: () => void) {
  const blocking = [...leaveGuards].filter((guard) => guard.reason());
  // A confirmation bound to the old workspace (a manager-only action on its
  // data) must not survive the switch.
  const run = () => {
    if (pending()?.managerOnly) setPending(null);
    action();
  };
  if (!blocking.length) return run();
  confirm({
    title: "Switch without saving?",
    body: <p>{blocking[0]!.reason()}</p>,
    confirmLabel: "Discard changes and switch",
    cancelLabel: "Keep editing",
    danger: true,
    onConfirm: () => {
      for (const guard of blocking) guard.discard();
      run();
    },
    onCancel,
  });
}

export function ConfirmHost() {
  const [typed, setTyped] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  createEffect(() => {
    pending();
    setTyped("");
    setError("");
  });
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    // Confirmations capture callbacks from the current account/resource owner.
    // Never let one survive into the next keyed shell.
    setPending(null);
  });
  const close = () => {
    if (busy()) return;
    pending()?.onCancel?.();
    setPending(null);
    setTyped("");
    setError("");
  };
  const ready = () => {
    const current = pending();
    if (!current) return false;
    if (!current.typeToConfirm) return true;
    return typed().trim() === current.typeToConfirm;
  };
  const run = async () => {
    const current = pending();
    if (busy() || !current || !ready()) return;
    setBusy(true);
    setError("");
    try {
      await current.onConfirm();
      if (disposed) return;
      setBusy(false);
      // Confirmed: not a cancel. A confirmation opened while this one was
      // finishing stays open.
      if (pending() === current) {
        setPending(null);
        setTyped("");
        setError("");
      }
    } catch (cause) {
      if (disposed) return;
      setBusy(false);
      if (pending() === current)
        setError(cause instanceof Error ? cause.message : "Something went wrong");
    }
  };
  return (
    <Dialog
      open={pending() !== null}
      onClose={close}
      title={pending()?.title ?? ""}
      foot={
        <>
          <Pill tone="ghost" onClick={close} disabled={busy()}>
            {pending()?.cancelLabel ?? "Cancel"}
          </Pill>
          <Pill
            tone={pending()?.danger ? "coral" : "dark"}
            onClick={() => void run()}
            disabled={!ready()}
            busy={busy()}
          >
            {pending()?.confirmLabel ?? "Confirm"}
          </Pill>
        </>
      }
    >
      {/* Typing again clears a refusal ("Say why…") that no longer applies. */}
      <div class="stack" onInput={() => setError("")}>
        {(() => {
          const body = pending()?.body;
          return typeof body === "function" ? (body as () => JSX.Element)() : body;
        })()}
      </div>
      <Show when={pending()?.typeToConfirm}>
        {(token) => (
          <label class="field">
            <span>
              Type <code>{token()}</code> to continue
            </span>
            <Input
              mono
              value={typed()}
              onInput={(event) => setTyped(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void run();
              }}
              autofocus
            />
          </label>
        )}
      </Show>
      <Show when={error()}>
        <p class="inline-error" role="alert">
          {error()}
        </p>
      </Show>
    </Dialog>
  );
}
