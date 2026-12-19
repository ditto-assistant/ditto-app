import { createSignal, createUniqueId, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "./brand-select.css";

/** Branded single-selection listbox. Focus stays on the trigger. */
export function BrandSelect(props: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = createUniqueId();
  const [open, setOpen] = createSignal(false),
    [active, setActive] = createSignal(0);
  const [box, setBox] = createSignal({ left: 0, top: 0, width: 220, height: 280 });
  let trigger!: HTMLButtonElement;
  let popup: HTMLDivElement | undefined;
  let search = "",
    searchAt = 0;
  const selected = () =>
    Math.max(
      0,
      props.options.findIndex((o) => o.value === props.value),
    );
  const close = () => setOpen(false);
  const position = () => {
    const r = trigger.getBoundingClientRect(),
      width = Math.min(Math.max(r.width, 220), innerWidth - 24);
    const below = innerHeight - r.bottom - 12,
      above = r.top - 12;
    const desired = Math.min(280, popup?.scrollHeight || props.options.length * 44 + 8);
    const useBelow = below >= desired || below >= above;
    const height = Math.max(44, Math.min(280, (useBelow ? below : above) - 4));
    setBox({
      left: Math.max(12, Math.min(r.right - width, innerWidth - width - 12)),
      top: useBelow ? r.bottom + 4 : Math.max(12, r.top - Math.min(height, desired) - 4),
      width,
      height,
    });
  };
  const reveal = () => {
    position();
    setActive(selected());
    setOpen(true);
    requestAnimationFrame(() => {
      if (open()) position();
    });
  };
  const move = (index: number) => {
    const next = Math.max(0, Math.min(props.options.length - 1, index));
    setActive(next);
    requestAnimationFrame(() => {
      const option = document.getElementById(id + "-" + next);
      if (!popup || !option) return;
      const top = option.offsetTop;
      if (top < popup.scrollTop) popup.scrollTop = top;
      else if (top + option.offsetHeight > popup.scrollTop + popup.clientHeight)
        popup.scrollTop = top + option.offsetHeight - popup.clientHeight;
    });
  };
  const choose = (index: number) => {
    const option = props.options[index];
    if (option) props.onChange(option.value);
    close();
    trigger.focus();
  };
  onMount(() => {
    const outside = (event: PointerEvent) => {
      if (!trigger.contains(event.target as Node) && !popup?.contains(event.target as Node))
        close();
    };
    const scroll = (event: Event) => {
      if (open() && !popup?.contains(event.target as Node)) {
        const rect = trigger.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > innerHeight) close();
        else position();
      }
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scroll, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", scroll, true);
    });
  });
  return (
    <>
      <button
        ref={(node) => (trigger = node)}
        type="button"
        class="brand-select-trigger"
        role="combobox"
        aria-label={props.label}
        aria-haspopup="listbox"
        aria-expanded={open()}
        aria-controls={open() ? id : undefined}
        aria-activedescendant={open() ? id + "-" + active() : undefined}
        disabled={props.disabled || !props.options.length}
        onClick={() => (open() ? close() : reveal())}
        onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "Tab") {
            close();
            return;
          }
          if (["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            if (!open()) {
              reveal();
              return;
            }
            if (event.key === "Enter" || event.key === " ") choose(active());
            else
              move(
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? props.options.length - 1
                    : active() + (event.key === "ArrowDown" ? 1 : -1),
              );
          } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            if (!open()) reveal();
            search = Date.now() - searchAt > 600 ? event.key : search + event.key;
            searchAt = Date.now();
            const match = props.options.findIndex((o) =>
              o.label.toLowerCase().startsWith(search.toLowerCase()),
            );
            if (match >= 0) move(match);
          }
        }}
      >
        <span>{props.options.find((o) => o.value === props.value)?.label ?? props.label}</span>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" />
        </svg>
      </button>
      <Show when={open()}>
        <Portal>
          <div
            ref={(node) => (popup = node)}
            id={id}
            class="brand-select-popup"
            role="listbox"
            aria-label={props.label}
            style={{
              left: box().left + "px",
              top: box().top + "px",
              width: box().width + "px",
              "max-height": box().height + "px",
            }}
          >
            <For each={props.options}>
              {(option, index) => (
                <div
                  id={id + "-" + index()}
                  role="option"
                  aria-selected={props.value === option.value}
                  class="brand-select-option"
                  classList={{ "is-active": active() === index() }}
                  onPointerMove={() => setActive(index())}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => choose(index())}
                >
                  <span>{option.label}</span>
                  <span aria-hidden="true">{props.value === option.value ? "✓" : ""}</span>
                </div>
              )}
            </For>
          </div>
        </Portal>
      </Show>
    </>
  );
}
