import { Check, ChevronDown, Search } from "lucide-solid";
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { type CatalogModel, modelCatalogAPI, queryKeys } from "@heyditto/api-client";
import { createQuery, createRetainedQuery } from "@heyditto/console-core";
import { contextLabel, looksLikeModelId, modelPriceLabel, rankModels, searchText } from "./format";
import { MAKER_ORDER, makerLabel } from "./makers";
import { ModelMark } from "./ModelMark";
import "./model-picker.css";

/**
 * The gateway's model catalog, shared by every picker on the page. It changes
 * on the order of days, so one fetch per ten minutes is plenty; a failure
 * leaves every picker usable as a free-text id field.
 */
export function useModelCatalog() {
  const query = createQuery(() => ({
    queryKey: queryKeys.modelCatalog,
    queryFn: modelCatalogAPI.list,
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
  }));
  // Read through the retained projection: a tracked `query.data` under the
  // settings <Suspense> would swap the whole form for its fallback.
  const retained = createRetainedQuery({ query, scope: () => "model-catalog" });
  const index = createMemo(() => {
    const models = [...(retained.data() ?? [])].sort((a, b) => b.created - a.created);
    const byId = new Map(models.map((m) => [m.id, m]));
    const text = new Map(models.map((m) => [m.id, searchText(m)]));
    const counts = new Map<string, number>();
    for (const m of models) counts.set(m.maker, (counts.get(m.maker) ?? 0) + 1);
    const makers = [...counts.keys()].sort((a, b) => {
      const ra = MAKER_ORDER.indexOf(a);
      const rb = MAKER_ORDER.indexOf(b);
      if (ra !== rb) return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
      return (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b);
    });
    return { models, byId, text, makers };
  });
  return {
    index,
    ready: retained.isReady,
    loading: () => !retained.isReady() && retained.isPending(),
    failed: () => !retained.isReady() && Boolean(retained.error()),
    retry: () => void retained.refetch(),
  };
}

/** Without the Popover API a [popover] is simply hidden, so only ask for it where it exists. */
const SUPPORTS_POPOVER =
  typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;

type Row =
  | { kind: "header"; label: string }
  | { kind: "model"; model: CatalogModel }
  | { kind: "custom"; id: string; current: boolean };

export type ModelPickerProps = {
  /** The model id (`anthropic/claude-sonnet-5`); "" shows the placeholder. */
  value: string;
  onChange: (id: string) => void;
  /** Accessible name of the control, e.g. "Default model". */
  label: string;
  placeholder?: string;
  disabled?: boolean;
  /** Offer the typed text as an id when it is not in the catalog. Default true. */
  allowCustom?: boolean;
  /** Tighter trigger for rows that pair it with another input. */
  compact?: boolean;
  "data-testid"?: string;
};

/**
 * A searchable model combobox over the gateway catalog: maker marks, prices
 * and context windows, keyboard first, and any other id still accepted.
 *
 * The popup stays inside the trigger's DOM subtree and is lifted with the
 * Popover API rather than portalled to <body>: the console's dialogs are
 * native modal <dialog>s, and anything outside one is inert and painted
 * beneath it.
 */
export function ModelPicker(props: ModelPickerProps) {
  const id = createUniqueId();
  const catalog = useModelCatalog();
  const allowCustom = () => props.allowCustom !== false;
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [maker, setMaker] = createSignal("");
  const [active, setActive] = createSignal(0);
  // Opening upward anchors the popup's bottom edge to the trigger, so a list
  // that shrinks while filtering stays attached instead of floating.
  const [box, setBox] = createSignal<{
    left: number;
    top?: number;
    bottom?: number;
    width: number;
    height: number;
  }>({ left: 0, top: 0, width: 420, height: 440 });
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let popup: HTMLDivElement | undefined;
  let search: HTMLInputElement | undefined;
  let list: HTMLDivElement | undefined;

  const selected = () => catalog.index().byId.get(props.value);

  // Row objects are cached so <For> keeps each row's DOM across keystrokes
  // instead of rebuilding the list on every character. Model rows key on the
  // catalog object itself, so a refetched catalog gets fresh rows.
  const cache = new Map<string, Row>();
  const cached = (key: string, make: () => Row): Row => {
    let row = cache.get(key);
    if (!row) cache.set(key, (row = make()));
    return row;
  };
  const modelRows = { m: new WeakMap<CatalogModel, Row>(), r: new WeakMap<CatalogModel, Row>() };
  const header = (label: string) => cached(`h:${label}`, () => ({ kind: "header", label }));
  const modelRow = (scope: "m" | "r", model: CatalogModel) => {
    let row = modelRows[scope].get(model);
    if (!row) modelRows[scope].set(model, (row = { kind: "model", model }));
    return row;
  };
  const customRow = (value: string, current: boolean) =>
    cached(`c:${current}:${value}`, () => ({ kind: "custom", id: value, current }));

  const view = createMemo(() => {
    const { models, byId, text, makers } = catalog.index();
    const q = query().trim();
    const onlyMaker = maker();
    const pool = onlyMaker ? models.filter((m) => m.maker === onlyMaker) : models;
    const rows: Row[] = [];
    const current = props.value.trim();
    const customCurrent = current !== "" && catalog.ready() && !byId.has(current);
    if (q) {
      for (const model of rankModels(pool, (m) => text.get(m.id) ?? "", q))
        rows.push(modelRow("m", model));
      // Offer the typed text itself only when it reads as an id (`acme/x`) or
      // nothing matched. Until the catalog answers, a bare word ("claude") is a
      // search, and offering it would let an early Enter save it.
      const settled = catalog.ready() || catalog.failed();
      const offer = q.includes("/") || (settled && rows.length === 0);
      if (allowCustom() && offer && looksLikeModelId(q) && !byId.has(q)) {
        const custom = customRow(q, false);
        if (rows.length) rows.push(custom);
        else rows.unshift(custom);
      }
    } else {
      if (customCurrent && !onlyMaker) rows.push(header("Current"), customRow(current, true));
      if (onlyMaker) {
        for (const model of pool) rows.push(modelRow("m", model));
      } else {
        const recommended = models.filter((m) => m.recommended);
        if (recommended.length) {
          rows.push(header("Recommended"));
          for (const model of recommended) rows.push(modelRow("r", model));
        }
        for (const key of makers) {
          rows.push(header(makerLabel(key)));
          for (const model of models) if (model.maker === key) rows.push(modelRow("m", model));
        }
      }
    }
    const options: Row[] = [];
    const indexOf = new Map<Row, number>();
    for (const row of rows) {
      if (row.kind === "header") continue;
      indexOf.set(row, options.length);
      options.push(row);
    }
    return { rows, options, indexOf };
  });

  const optionId = (index: number) => `${id}-option-${index}`;
  const rowValue = (row: Row) =>
    row.kind === "model" ? row.model.id : row.kind === "custom" ? row.id : "";

  const scrollActiveIntoView = () =>
    requestAnimationFrame(() => {
      const el = document.getElementById(optionId(active()));
      if (!list || !el) return;
      const top = el.offsetTop;
      if (top < list.scrollTop + 28) list.scrollTop = Math.max(0, top - 28);
      else if (top + el.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = top + el.offsetHeight - list.clientHeight;
    });

  /** Put the highlight on the current value, else the first option. */
  const resetActive = () => {
    const { options } = view();
    const at = options.findIndex((row) => rowValue(row) === props.value);
    setActive(query().trim() || at < 0 ? 0 : at);
    scrollActiveIntoView();
  };

  const position = () => {
    const r = trigger.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 420), innerWidth - 24);
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const useBelow = below >= 360 || below >= above;
    const height = Math.max(200, Math.min(460, useBelow ? below : above));
    const left = Math.max(12, Math.min(r.left, innerWidth - width - 12));
    setBox(
      useBelow
        ? { left, top: r.bottom + 4, width, height }
        : { left, bottom: innerHeight - r.top + 4, width, height },
    );
  };

  const reveal = (seed = "") => {
    if (props.disabled) return;
    setQuery(seed);
    setMaker("");
    position();
    setOpen(true);
    resetActive();
  };
  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) trigger.focus();
  };
  const choose = (row: Row | undefined) => {
    if (!row || row.kind === "header") return;
    props.onChange(rowValue(row));
    close(true);
  };
  const move = (delta: number) => {
    const count = view().options.length;
    if (!count) return;
    setActive(Math.max(0, Math.min(count - 1, active() + delta)));
    scrollActiveIntoView();
  };

  onMount(() => {
    const outside = (event: PointerEvent) => {
      if (open() && !root.contains(event.target as Node)) close();
    };
    const scroll = (event: Event) => {
      if (!open() || popup?.contains(event.target as Node)) return;
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight) close();
      else position();
    };
    const resize = () => open() && position();
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", scroll, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", scroll, true);
    });
  });

  const mountPopup = (node: HTMLDivElement) => {
    popup = node;
    queueMicrotask(() => {
      if (!node.isConnected) return;
      if (SUPPORTS_POPOVER) node.showPopover();
      search?.focus({ preventScroll: true });
    });
  };

  const priceTitle = "Price per million tokens: input · output";

  return (
    <div
      ref={(node) => (root = node)}
      class="model-picker"
      classList={{ compact: props.compact }}
      data-testid={props["data-testid"]}
    >
      <button
        ref={(node) => (trigger = node)}
        type="button"
        class="model-picker-trigger"
        role="combobox"
        aria-label={props.label}
        aria-haspopup="listbox"
        aria-busy={catalog.loading()}
        aria-expanded={open()}
        aria-controls={open() ? `${id}-listbox` : undefined}
        disabled={props.disabled}
        data-value={props.value}
        title={props.value || undefined}
        onClick={() => (open() ? close() : reveal())}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            if (!open()) reveal();
          } else if (
            event.key.length === 1 &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !open()
          ) {
            event.preventDefault();
            reveal(event.key);
          }
        }}
      >
        <Switch>
          <Match when={selected()}>
            {(model) => (
              <>
                <ModelMark id={model().id} />
                <span class="model-picker-value">
                  <span class="model-picker-name">{model().name}</span>
                  <span class="model-picker-id mono">{model().id}</span>
                </span>
                <Show when={modelPriceLabel(model())}>
                  {/* The unit on screen, not only in the tooltip. */}
                  <span class="model-picker-price" title={priceTitle}>
                    {modelPriceLabel(model())}
                    <span class="muted"> per M tokens</span>
                  </span>
                </Show>
              </>
            )}
          </Match>
          <Match when={props.value.trim()}>
            <ModelMark id={props.value} />
            <span class="model-picker-value">
              <span class="model-picker-name mono">{props.value}</span>
            </span>
            <Show when={catalog.ready()}>
              <span class="model-picker-tag">{props.compact ? "Custom" : "Custom id"}</span>
            </Show>
          </Match>
          <Match when={true}>
            <span class="model-picker-placeholder">{props.placeholder ?? "Choose a model"}</span>
          </Match>
        </Switch>
        <ChevronDown class="model-picker-chevron" aria-hidden="true" />
      </button>

      <Show when={open()}>
        <div
          ref={mountPopup}
          popover={SUPPORTS_POPOVER ? "manual" : undefined}
          class="model-picker-popup"
          style={{
            left: `${box().left}px`,
            top: box().top === undefined ? "auto" : `${box().top}px`,
            bottom: box().bottom === undefined ? "auto" : `${box().bottom}px`,
            width: `${box().width}px`,
            "max-height": `${box().height}px`,
          }}
          // Inside a <label>, a click anywhere here would be forwarded to the
          // trigger and close the popup.
          onClick={(event) => event.preventDefault()}
        >
          <div class="model-picker-search">
            <Search aria-hidden="true" />
            <input
              ref={(node) => (search = node)}
              type="text"
              role="combobox"
              aria-label={`Search models for ${props.label}`}
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={`${id}-listbox`}
              aria-activedescendant={view().options.length ? optionId(active()) : undefined}
              autocomplete="off"
              spellcheck={false}
              placeholder={allowCustom() ? "Search models or paste a model id" : "Search models"}
              value={query()}
              onInput={(event) => {
                setQuery(event.currentTarget.value);
                resetActive();
              }}
              // A native listener rather than Solid's document-level delegation,
              // so stopPropagation on Escape actually keeps it from the page.
              on:keydown={(event: KeyboardEvent) => {
                switch (event.key) {
                  case "ArrowDown":
                  case "ArrowUp":
                    event.preventDefault();
                    move(event.key === "ArrowDown" ? 1 : -1);
                    break;
                  case "PageDown":
                  case "PageUp":
                    event.preventDefault();
                    move(event.key === "PageDown" ? 8 : -8);
                    break;
                  case "Enter":
                    event.preventDefault();
                    choose(view().options[active()]);
                    break;
                  case "Escape":
                    // Keep the Escape from also cancelling a surrounding dialog.
                    event.preventDefault();
                    event.stopPropagation();
                    close(true);
                    break;
                  case "Tab":
                    close();
                    trigger.focus();
                    break;
                }
              }}
            />
          </div>
          <Show when={catalog.index().makers.length > 1}>
            <div class="model-picker-makers" role="group" aria-label="Filter by maker">
              <button
                type="button"
                tabIndex={-1}
                aria-pressed={maker() === ""}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  setMaker("");
                  resetActive();
                }}
              >
                All
              </button>
              <For each={catalog.index().makers}>
                {(key) => (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-pressed={maker() === key}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setMaker(maker() === key ? "" : key);
                      resetActive();
                    }}
                  >
                    <ModelMark id={`${key}/`} />
                    {makerLabel(key)}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <div
            ref={(node) => (list = node)}
            id={`${id}-listbox`}
            class="model-picker-list"
            role="listbox"
            aria-label={props.label}
          >
            <For each={view().rows}>
              {(row) => {
                if (row.kind === "header")
                  return (
                    <div class="model-picker-group" role="presentation">
                      {row.label}
                    </div>
                  );
                const index = () => view().indexOf.get(row) ?? -1;
                const value = rowValue(row);
                return (
                  <div
                    id={optionId(index())}
                    role="option"
                    class="model-picker-option"
                    classList={{ "is-active": active() === index() }}
                    aria-selected={props.value === value}
                    data-model-id={value}
                    onPointerMove={() => active() !== index() && setActive(index())}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => choose(row)}
                  >
                    <ModelMark id={value} />
                    <Show
                      when={row.kind === "model" ? row.model : undefined}
                      fallback={
                        <span class="model-picker-value">
                          <span class="model-picker-name">
                            {row.kind === "custom" && row.current
                              ? "Current id (not in the catalog)"
                              : "Use this model id"}
                          </span>
                          <span class="model-picker-id mono">{value}</span>
                        </span>
                      }
                    >
                      {(model) => (
                        <>
                          <span class="model-picker-value">
                            <span class="model-picker-name">{model().name}</span>
                            <span class="model-picker-id mono">{model().id}</span>
                          </span>
                          <span class="model-picker-meta">
                            <Show when={modelPriceLabel(model())}>
                              <span title={priceTitle}>{modelPriceLabel(model())}</span>
                            </Show>
                            <Show when={contextLabel(model().contextLength)}>
                              <span title="Context window">
                                {contextLabel(model().contextLength)}
                              </span>
                            </Show>
                          </span>
                        </>
                      )}
                    </Show>
                    <Check class="model-picker-check" aria-hidden="true" />
                  </div>
                );
              }}
            </For>
            <Switch>
              <Match when={catalog.loading() && !view().options.length}>
                <p class="model-picker-empty">Loading models…</p>
              </Match>
              <Match when={catalog.failed() && !query().trim()}>
                <p class="model-picker-empty">
                  The model list could not be loaded. {allowCustom() ? "Type a model id, or " : ""}
                  <button type="button" class="model-picker-retry" onClick={catalog.retry}>
                    try again
                  </button>
                  .
                </p>
              </Match>
              <Match when={!view().options.length}>
                <p class="model-picker-empty">
                  No models match “{query().trim()}”{maker() ? ` from ${makerLabel(maker())}` : ""}.
                </p>
              </Match>
            </Switch>
          </div>
          <div class="model-picker-foot" aria-hidden="true">
            <span>↑↓ move · Enter choose · Esc close</span>
            <span>Per 1M tokens: in · out</span>
          </div>
        </div>
      </Show>
    </div>
  );
}
