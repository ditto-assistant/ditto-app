import { ChevronDown } from "lucide-solid";
import { createEffect, createMemo, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import { Dialog } from "./dialog";
import { useMobileViewport } from "./navigation";

/*
 * Tabs lives outside primitives.tsx because it needs Dialog for the phone
 * sheet, and Dialog imports primitives. The cycle typechecks and mostly works
 * — the references are inside render functions — but a module cycle that
 * resolves by luck of evaluation order is not worth a shared UI package.
 */

/**
 * Above this many sections, a phone gets a sheet rather than a strip it has to
 * swipe. Seven is where the endpoint detail's organization case lands, and a
 * strip that scrolls with no scrollbar gives no sign the later ones exist.
 */
const TABS_SHEET_THRESHOLD = 7;

export function Tabs<T extends string>(props: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; count?: number }>;
  onChange: (value: T) => void;
  label: string;
  /**
   * Ties the strip to the region it controls. Without it the buttons claim
   * `role="tab"` while controlling nothing, which is what they did before.
   */
  panelId?: string;
}) {
  const mobile = useMobileViewport();
  const [sheet, setSheet] = createSignal(false);
  const [strip, setStrip] = createSignal<HTMLElement>();
  const [overflow, setOverflow] = createSignal<"none" | "start" | "end" | "both">("none");
  const buttons = new Map<T, HTMLButtonElement>();
  const active = () => props.options.find((tab) => tab.value === props.value);
  /**
   * The buttons are keyed by value, not by option object. Callers build
   * `options` inline, so a count arriving (History's revision count, say)
   * hands over a new array of new objects; iterating those directly disposed
   * and recreated every button — and dropped the focus of a keyboard user
   * sitting on one.
   */
  const values = createMemo(() => props.options.map((tab) => tab.value), [], {
    equals: (a, b) => a.length === b.length && a.every((value, i) => value === b[i]),
  });
  const option = (value: T) => props.options.find((tab) => tab.value === value);
  const asSheet = () => mobile() && props.options.length >= TABS_SHEET_THRESHOLD;
  const tabId = (value: T) => (props.panelId ? `${props.panelId}-tab-${value}` : undefined);

  createEffect(() => {
    if (!asSheet()) setSheet(false);
  });

  /**
   * Which edges have more tabs past them, so the fade marks the ones that do.
   * A permanent fade on both sides implies scrollable content at the ends,
   * where there is none.
   */
  const measure = () => {
    const nav = strip();
    if (!nav) return;
    const room = nav.scrollWidth - nav.clientWidth;
    if (room <= 1) return setOverflow("none");
    const atStart = nav.scrollLeft <= 1;
    const atEnd = nav.scrollLeft >= room - 1;
    setOverflow(atStart ? "end" : atEnd ? "start" : "both");
  };

  /**
   * Keeps the selected tab on screen.
   *
   * A deep link can select a tab that starts outside the scroller, where
   * nothing shows it is selected or even present. Only the strip's own
   * scrollLeft is written — `scrollIntoView` walks up and scrolls ancestors
   * too, which moves the page under someone who did not ask for it.
   */
  createEffect(() => {
    const nav = strip();
    const button = buttons.get(props.value);
    if (!nav || !button) return;
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    if (left < nav.scrollLeft) nav.scrollLeft = Math.max(0, left - 12);
    else if (right > nav.scrollLeft + nav.clientWidth)
      nav.scrollLeft = right - nav.clientWidth + 12;
    measure();
  });

  /** Arrow keys move through a tablist; without them it is a row of buttons. */
  const onKeyDown = (event: KeyboardEvent) => {
    const index = props.options.findIndex((tab) => tab.value === props.value);
    if (index < 0) return;
    const last = props.options.length - 1;
    let next = index;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    const target = props.options[next];
    if (!target) return;
    props.onChange(target.value);
    if (asSheet() && event.currentTarget instanceof HTMLElement)
      event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    else buttons.get(target.value)?.focus();
  };

  return (
    <Show
      when={!asSheet()}
      fallback={
        <>
          <button
            type="button"
            class="subnav-trigger"
            data-testid="tabs-sheet-trigger"
            aria-haspopup="dialog"
            aria-expanded={sheet()}
            onClick={() => setSheet(true)}
          >
            {/*
              Named as a section switcher: a bare "Connect ▾" read as a
              heading or a form dropdown, and people did not find the
              sections behind it.
            */}
            <span class="subnav-trigger-label">
              <span class="tiny muted">{props.label}</span>
              <span>{active()?.label ?? props.label}</span>
            </span>
            <span class="tiny muted subnav-trigger-count">
              <Show when={active()}>
                {props.options.findIndex((tab) => tab.value === props.value) + 1} of{" "}
                {props.options.length}
              </Show>
              <ChevronDown aria-hidden="true" />
            </span>
          </button>
          <Dialog
            open={sheet()}
            onClose={() => setSheet(false)}
            title={props.label}
            presentation="mobile-navigation"
          >
            <nav class="subnav-sheet" role="tablist" aria-label={props.label} onKeyDown={onKeyDown}>
              <For each={values()}>
                {(value) => (
                  <button
                    type="button"
                    role="tab"
                    id={tabId(value)}
                    tabindex={props.value === value ? 0 : -1}
                    aria-selected={props.value === value}
                    aria-controls={props.panelId}
                    onClick={() => {
                      props.onChange(value);
                      setSheet(false);
                    }}
                  >
                    {option(value)?.label}
                    <Show when={option(value)?.count !== undefined}>
                      <span class="faint">{option(value)?.count}</span>
                    </Show>
                  </button>
                )}
              </For>
            </nav>
          </Dialog>
        </>
      }
    >
      <nav
        ref={setStrip}
        class="subnav"
        role="tablist"
        aria-label={props.label}
        data-overflow={overflow()}
        onScroll={measure}
        onKeyDown={onKeyDown}
      >
        <For each={values()}>
          {(value) => (
            <button
              // Evicted with the row, not just overwritten: the options list
              // really does change (Access exists only on an organization
              // endpoint), and a map that only ever grows would hand the
              // keyboard handler a detached button to focus.
              ref={(el) => {
                buttons.set(value, el);
                onCleanup(() => {
                  if (buttons.get(value) === el) buttons.delete(value);
                });
              }}
              type="button"
              role="tab"
              id={tabId(value)}
              aria-selected={props.value === value}
              aria-controls={props.panelId}
              // Roving: the strip is one stop, and the arrows move within it.
              tabindex={props.value === value ? 0 : -1}
              onClick={() => props.onChange(value)}
            >
              {option(value)?.label}
              <Show when={option(value)?.count !== undefined}>
                <span class="faint">{option(value)?.count}</span>
              </Show>
            </button>
          )}
        </For>
      </nav>
    </Show>
  );
}

/**
 * The region a `Tabs` strip controls.
 *
 * Named by the selected tab rather than by a static string, so a screen
 * reader entering the panel hears which section it is in.
 */
export function TabPanel(props: { panelId: string; activeTab: string; children: JSX.Element }) {
  return (
    <div
      id={props.panelId}
      role="tabpanel"
      aria-labelledby={`${props.panelId}-tab-${props.activeTab}`}
      tabindex={-1}
    >
      {props.children}
    </div>
  );
}
