import { ChevronDown } from "lucide-solid";
import {
  type Accessor,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  Show,
  splitProps,
} from "solid-js";
import { KeyedFor } from "./keyed-for";

export type PillTone = "paper" | "dark" | "coral" | "ghost" | "danger";

export function Pill(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
    tone?: PillTone;
    size?: "sm" | "md";
    block?: boolean;
    icon?: JSX.Element;
    /** Trailing icon in the dark square, like the reference nav pills. */
    ic?: JSX.Element;
    busy?: boolean;
  },
) {
  const [local, rest] = splitProps(props, [
    "tone",
    "size",
    "block",
    "icon",
    "ic",
    "busy",
    "children",
    "class",
    "disabled",
  ]);
  return (
    <button
      type="button"
      {...rest}
      disabled={local.disabled || local.busy}
      classList={{
        pill: true,
        [local.tone ?? "paper"]: local.tone !== undefined && local.tone !== "paper",
        sm: local.size === "sm",
        block: local.block,
        [local.class ?? ""]: Boolean(local.class),
      }}
    >
      <Show when={local.busy} fallback={local.icon}>
        <span class="spinner" aria-hidden="true" />
      </Show>
      {local.children}
      <Show when={local.ic}>
        <span class="ic">{local.ic}</span>
      </Show>
    </button>
  );
}

export function PillLink(
  props: JSX.AnchorHTMLAttributes<HTMLAnchorElement> & { tone?: PillTone; ic?: JSX.Element },
) {
  const [local, rest] = splitProps(props, ["tone", "ic", "children", "class"]);
  return (
    <a
      {...rest}
      classList={{
        pill: true,
        [local.tone ?? "paper"]: local.tone !== undefined && local.tone !== "paper",
        [local.class ?? ""]: Boolean(local.class),
      }}
    >
      {local.children}
      <Show when={local.ic}>
        <span class="ic">{local.ic}</span>
      </Show>
    </a>
  );
}

export function IconButton(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
    label: string;
    danger?: boolean;
    size?: "sm" | "md";
  },
) {
  const [local, rest] = splitProps(props, ["label", "danger", "size", "children", "class"]);
  return (
    <button
      type="button"
      aria-label={local.label}
      title={local.label}
      {...rest}
      classList={{
        "icon-btn": true,
        danger: local.danger,
        sm: local.size === "sm",
        [local.class ?? ""]: Boolean(local.class),
      }}
    >
      {local.children}
    </button>
  );
}

export function TextLink(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean },
) {
  const [local, rest] = splitProps(props, ["danger", "children", "class"]);
  return (
    <button
      type="button"
      {...rest}
      classList={{
        "text-link": true,
        danger: local.danger,
        [local.class ?? ""]: Boolean(local.class),
      }}
    >
      {local.children}
    </button>
  );
}

export function Field(props: {
  label: string;
  hint?: string;
  for?: string;
  class?: string;
  children: JSX.Element;
}) {
  return (
    <label class={`field ${props.class ?? ""}`} for={props.for}>
      <span>{props.label}</span>
      {props.children}
      <Show when={props.hint}>
        <span class="hint">{props.hint}</span>
      </Show>
    </label>
  );
}

export function Input(props: JSX.InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  const [local, rest] = splitProps(props, ["mono", "class"]);
  return (
    <input
      {...rest}
      classList={{ input: true, mono: local.mono, [local.class ?? ""]: Boolean(local.class) }}
    />
  );
}

export function Textarea(
  props: JSX.TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean },
) {
  const [local, rest] = splitProps(props, ["mono", "class"]);
  return (
    <textarea
      {...rest}
      classList={{ textarea: true, mono: local.mono, [local.class ?? ""]: Boolean(local.class) }}
    />
  );
}

export function Select(
  props: JSX.SelectHTMLAttributes<HTMLSelectElement> & {
    options: ReadonlyArray<{ value: string; label: string; disabled?: boolean }>;
    placeholder?: string;
  },
) {
  const [local, rest] = splitProps(props, ["options", "placeholder", "class", "value"]);
  const current = () =>
    local.value === undefined || local.value === null ? "" : String(local.value);
  return (
    <select {...rest} class={`select ${local.class ?? ""}`} value={current()}>
      <Show when={local.placeholder}>
        <option value="" disabled selected={current() === ""}>
          {local.placeholder}
        </option>
      </Show>
      <For each={local.options}>
        {(option) => (
          <option
            value={option.value}
            disabled={option.disabled}
            selected={option.value === current()}
          >
            {option.label}
          </option>
        )}
      </For>
    </select>
  );
}

/**
 * Single select with a client-side filter box above the list. Same value
 * controlled value contract as `Select`, with onChange receiving the value, so it
 * drops in where a long option list needs type-to-filter. Options already
 * loaded in the browser are filtered here; nothing is fetched on input.
 */
export function SearchSelect(
  props: Omit<JSX.SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange"> & {
    value: string;
    onChange: (value: string) => void;
    options: ReadonlyArray<{ value: string; label: string; disabled?: boolean }>;
    placeholder?: string;
    searchPlaceholder?: string;
  },
) {
  const [local, rest] = splitProps(props, [
    "options",
    "placeholder",
    "searchPlaceholder",
    "class",
    "value",
    "onChange",
    "id",
  ]);
  const generatedId = createUniqueId();
  const selectId = () => local.id ?? `search-select-${generatedId}`;
  const [filter, setFilter] = createSignal("");
  const filtered = createMemo(() => {
    const term = filter().trim().toLowerCase();
    if (!term) return local.options;
    return local.options.filter((option) => option.label.toLowerCase().includes(term));
  });
  const visible = createMemo(() => {
    const matches = filtered();
    const selected = local.options.find((option) => option.value === local.value);
    return selected && !matches.some((option) => option.value === selected.value)
      ? [selected, ...matches]
      : matches;
  });
  return (
    <div
      class={`stack-sm search-select ${local.class ?? ""}`}
      onFocusOut={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFilter("");
      }}
    >
      <Input
        type="search"
        disabled={rest.disabled}
        value={filter()}
        onInput={(event) => setFilter(event.currentTarget.value)}
        placeholder={local.searchPlaceholder ?? "Filter…"}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        aria-controls={selectId()}
        aria-label={local.searchPlaceholder ?? "Filter options"}
      />
      <select
        {...rest}
        id={selectId()}
        class="select"
        size={Math.max(2, Math.min(8, visible().length + (local.placeholder ? 1 : 0)))}
        value={local.value}
        onChange={(event) => local.onChange(event.currentTarget.value)}
      >
        <Show when={local.placeholder}>
          <option value="" disabled selected={local.value === ""}>
            {local.placeholder}
          </option>
        </Show>
        <KeyedFor each={visible()} by={(option) => option.value}>
          {(option) => (
            <option
              value={option().value}
              disabled={option().disabled}
              selected={option().value === local.value}
            >
              {option().label}
            </option>
          )}
        </KeyedFor>
        <Show when={filter().trim() !== "" && filtered().length === 0}>
          <option value="" disabled>
            No matches
          </option>
        </Show>
      </select>
    </div>
  );
}

export function Switch(props: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  /**
   * A change is being saved: further toggles are ignored, but the control
   * stays enabled, so focus does not fall to the page (a disabled control
   * drops it) and a keyboard user keeps their place.
   */
  busy?: boolean;
  /** The accessible name when the visible label alone is ambiguous (several cards). */
  ariaLabel?: string;
  name?: string;
  /**
   * The change is only a request (it asks first, or saves before it applies):
   * the switch keeps showing `checked` until that prop changes, so a
   * cancelled confirm never leaves it showing the state it didn't take.
   */
  requestOnly?: boolean;
}) {
  /*
   * The hint sits inside the <label>, so without an explicit name it becomes
   * part of the control's accessible name: a switch called "Record sessions"
   * announces as "Record sessions Keep each session as a thread in your
   * Ditto. Off means the gateway answers and stores nothing about the
   * conversation." The label names it and the hint describes it.
   */
  const hintId = createUniqueId();
  return (
    <label class="switch">
      <input
        type="checkbox"
        // Announced as the on/off switch it looks like, not a checkbox.
        role="switch"
        name={props.name}
        checked={props.checked}
        disabled={props.disabled}
        aria-label={props.ariaLabel ?? props.label}
        aria-busy={props.busy ? "true" : undefined}
        aria-describedby={props.hint ? hintId : undefined}
        onChange={(event) => {
          if (props.busy) {
            event.currentTarget.checked = props.checked;
            return;
          }
          const next = event.currentTarget.checked;
          if (props.requestOnly) event.currentTarget.checked = props.checked;
          props.onChange(next);
        }}
      />
      <span class="track" aria-hidden="true" />
      <span class="lbl">
        {props.label}
        <Show when={props.hint}>
          <small id={hintId}>{props.hint}</small>
        </Show>
      </span>
    </label>
  );
}

export function Checkbox(props: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label class="check">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span class="lbl">
        {props.label}
        <Show when={props.hint}>
          <small>{props.hint}</small>
        </Show>
      </span>
    </label>
  );
}

export function Segmented<T extends string>(props: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div class="segmented" role="group" aria-label={props.label}>
      <KeyedFor each={props.options} by={(option) => option.value}>
        {(option) => (
          <button
            type="button"
            disabled={props.disabled}
            aria-pressed={props.value === option().value}
            onClick={() => props.onChange(option().value)}
          >
            {option().label}
          </button>
        )}
      </KeyedFor>
    </div>
  );
}

export type ChipTone = "paper" | "ink" | "coral" | "green" | "amber" | "blue";

export function Chip(props: {
  tone?: ChipTone;
  dot?: boolean;
  live?: boolean;
  children: JSX.Element;
  title?: string;
}) {
  return (
    <span
      class="chip"
      title={props.title}
      classList={{
        [props.tone ?? "paper"]: props.tone !== undefined && props.tone !== "paper",
        live: props.live,
      }}
    >
      <Show when={props.dot || props.live}>
        <i aria-hidden="true" />
      </Show>
      {props.children}
    </span>
  );
}

export function RoleChip(props: { role: string }) {
  const tone = (): ChipTone => {
    switch (props.role) {
      case "owner":
        return "ink";
      case "admin":
        return "coral";
      case "editor":
        return "blue";
      case "viewer":
        return "paper";
      default:
        return "paper";
    }
  };
  return <Chip tone={tone()}>{props.role || "member"}</Chip>;
}

export function StatusChip(props: { status: string }) {
  const tone = (): ChipTone => {
    switch (props.status) {
      case "active":
      case "approved":
      case "enabled":
      case "live":
        return "green";
      case "pending":
      case "invited":
      case "paused":
        return "amber";
      case "revoked":
      case "rejected":
      case "disabled":
      case "removed":
        return "coral";
      default:
        return "paper";
    }
  };
  return (
    <Chip tone={tone()} dot live={props.status === "live"}>
      {props.status}
    </Chip>
  );
}

export function Avatar(props: {
  name: string;
  /** `ditto` renders Ditto's own face for the personal context. */
  tone?: "ink" | "paper" | "coral" | "ditto";
  icon?: JSX.Element;
}) {
  const initials = () => {
    // Letters and digits only, so "Pat (personal)" reads PP rather than P(.
    const parts = props.name
      .split(/\s+/)
      .map((part) => part.replace(/[^\p{L}\p{N}]/gu, ""))
      .filter(Boolean)
      .slice(0, 2);
    return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
  };
  return (
    <span
      class="avatar"
      classList={{
        paper: props.tone === "paper",
        coral: props.tone === "coral",
        ditto: props.tone === "ditto",
      }}
    >
      <Show when={props.icon} fallback={initials()}>
        {props.icon}
      </Show>
    </span>
  );
}

export function Stat(props: {
  label: string;
  value: JSX.Element;
  sub?: JSX.Element;
  mono?: boolean;
  href?: string;
}) {
  const inner = (
    <>
      <span class="k">{props.label}</span>
      <span class="v" classList={{ mono: props.mono }}>
        {props.value}
      </span>
      <Show when={props.sub}>
        <span class="s">{props.sub}</span>
      </Show>
    </>
  );
  return props.href ? (
    <a class="stat link" href={props.href}>
      {inner}
    </a>
  ) : (
    <div class="stat">{inner}</div>
  );
}

export function StatGrid(props: { children: JSX.Element }) {
  return <div class="stat-grid">{props.children}</div>;
}

export function Panel(props: {
  title?: string;
  actions?: JSX.Element;
  soft?: boolean;
  tight?: boolean;
  foot?: JSX.Element;
  children: JSX.Element;
  id?: string;
}) {
  return (
    <section class="panel" classList={{ soft: props.soft }} id={props.id}>
      <Show when={props.title || props.actions}>
        <header class="panel-head">
          <h3>{props.title}</h3>
          <div class="cluster">{props.actions}</div>
        </header>
      </Show>
      <div class="panel-body" classList={{ tight: props.tight }}>
        {props.children}
      </div>
      <Show when={props.foot}>
        <footer class="panel-foot">{props.foot}</footer>
      </Show>
    </section>
  );
}

export function Section(props: {
  number?: string;
  title: string;
  description?: string;
  actions?: JSX.Element;
  children: JSX.Element;
  id?: string;
}) {
  return (
    <section class="section" id={props.id}>
      <div class="section-head">
        <div class="stack-sm">
          <h2>
            <Show when={props.number}>
              {/* The number is decoration: heard as "01 Repositories" at best, "01Repositories" at worst. */}
              <span class="section-num" aria-hidden="true">
                {props.number}
              </span>
            </Show>
            {props.title}
          </h2>
          <Show when={props.description}>
            <p>{props.description}</p>
          </Show>
        </div>
        <Show when={props.actions}>
          <div class="cluster">{props.actions}</div>
        </Show>
      </div>
      {props.children}
    </section>
  );
}

export function Row(props: {
  icon?: JSX.Element;
  title: string;
  subtitle?: string;
  trail?: JSX.Element;
  href?: string;
  onClick?: () => void;
  compact?: boolean;
  chevron?: boolean;
}) {
  const content = (
    <>
      <Show when={props.icon} fallback={<span />}>
        {props.icon}
      </Show>
      <span class="lead">
        <strong>{props.title}</strong>
        <Show when={props.subtitle}>
          <small>{props.subtitle}</small>
        </Show>
      </span>
      <span class="trail">
        {props.trail}
        <Show when={props.chevron ?? Boolean(props.href || props.onClick)}>
          <ChevronDown class="chev" style={{ transform: "rotate(-90deg)" }} aria-hidden="true" />
        </Show>
      </span>
    </>
  );
  if (props.href) {
    return (
      <a class="row" classList={{ compact: props.compact }} href={props.href}>
        {content}
      </a>
    );
  }
  if (props.onClick) {
    return (
      <button
        type="button"
        class="row"
        classList={{ compact: props.compact }}
        onClick={props.onClick}
        style={{ width: "100%", "text-align": "left", background: "none", border: "0" }}
      >
        {content}
      </button>
    );
  }
  return (
    <div class="row" classList={{ compact: props.compact }}>
      {content}
    </div>
  );
}

export function Rows(props: { children: JSX.Element }) {
  return <div class="rows">{props.children}</div>;
}

export function Notice(props: {
  tone?: "paper" | "coral" | "green";
  icon?: JSX.Element;
  title?: string;
  children?: JSX.Element;
  actions?: JSX.Element;
}) {
  return (
    <div
      class="notice"
      classList={{ coral: props.tone === "coral", green: props.tone === "green" }}
      role={props.tone === "coral" ? "alert" : undefined}
    >
      {props.icon}
      <div class="body">
        <Show when={props.title}>
          <strong>{props.title}</strong>
        </Show>
        <Show when={props.children}>
          <p>{props.children}</p>
        </Show>
        <Show when={props.actions}>
          <div class="act">{props.actions}</div>
        </Show>
      </div>
    </div>
  );
}

export function Sparkline(props: { values: Accessor<number[]> | number[]; label: string }) {
  const values = () => (typeof props.values === "function" ? props.values() : props.values);
  const max = () => values().reduce((m, v) => Math.max(m, v), 1);
  return (
    <div class="spark" role="img" aria-label={props.label}>
      <For each={values()}>
        {(value) => <i style={{ height: `${Math.max(6, Math.round((value / max()) * 100))}%` }} />}
      </For>
    </div>
  );
}

export function KV(props: { items: Array<{ k: string; v: JSX.Element; mono?: boolean }> }) {
  return (
    <dl class="kv">
      <For each={props.items}>
        {(item) => (
          <>
            <dt>{item.k}</dt>
            <dd classList={{ mono: item.mono }}>{item.v}</dd>
          </>
        )}
      </For>
    </dl>
  );
}

export function ErrorText(props: { error: unknown }) {
  const message = () => {
    const e = props.error;
    if (!e) return "";
    if (e instanceof Error) return e.message;
    return String(e);
  };
  return (
    <Show when={message()}>
      <p class="inline-error" role="alert">
        {message()}
      </p>
    </Show>
  );
}
