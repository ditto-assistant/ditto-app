import { type Accessor, createEffect, createSignal, on, type Setter } from "solid-js";

/**
 * Structural comparison, because most draft fields are arrays of pairs or
 * parsed JSON rather than scalars, and a fresh `list()` hands back new objects
 * for a row nobody edited.
 */
function sameDraftValue(value: unknown, previous: unknown) {
  return JSON.stringify(value) === JSON.stringify(previous);
}

export type EndpointDraft<T extends Record<string, unknown>> = {
  /** Tracked read of one field's current draft value. */
  value: <K extends keyof T>(key: K) => T[K];
  original: <K extends keyof T>(key: K) => T[K];
  set: <K extends keyof T>(key: K, next: T[K]) => void;
  /** One field as a `[read, write]` pair, shaped like the `createSignal` it replaces. */
  bind: <K extends keyof T>(key: K) => readonly [() => T[K], (next: T[K]) => void];
  /** Fields whose draft value differs from the last row the draft adopted. */
  dirtyKeys: () => Array<keyof T>;
  dirty: () => boolean;
  /** Drop every local edit and take the row as it now stands. */
  reset: () => void;
};

/**
 * Per-field edit state over a server row that keeps arriving.
 *
 * A PATCH is a partial update, so every field a form restates is a real write.
 * The editor therefore may not simply re-seed itself when the row refetches
 * (that discards what someone is typing) nor simply ignore the refetch (that
 * saves a row read minutes ago over a newer one). The rule both sides need is
 * per field: adopt the server's value wherever the draft still equals the row
 * the draft last adopted, and keep the local value everywhere else. A draft
 * value that matches the previous row is not an edit.
 *
 * `identity` changing means a different endpoint is rendering through the same
 * component, where nothing local is worth keeping.
 *
 * This was `EndpointConfig`'s own inlined reconcile loop, one hand-written line
 * per field, written for ditto-assistant/backend#2629 — where the editor
 * PATCHed toggles the owner never touched and turned recording back on for an
 * endpoint proxying private source. Splitting that form into sections meant
 * either repeating the loop per section or lifting it here; repeated, it only
 * has to be forgotten once to put #2629 back.
 *
 * Signals are per field rather than one store so that a refetch touching
 * `model` does not re-render the `name` input — which would take the caret and
 * the focus out of it mid-edit.
 */
export function createEndpointDraft<T extends Record<string, unknown>>(
  fields: () => T,
  identity: () => string,
): EndpointDraft<T> {
  const first = fields();
  const keys = Object.keys(first) as Array<keyof T>;
  const cells = new Map<keyof T, [Accessor<unknown>, Setter<unknown>]>();
  for (const key of keys) {
    const [read, write] = createSignal<unknown>(first[key]);
    cells.set(key, [read, write as Setter<unknown>]);
  }
  const original = { ...first };
  const [seed, setSeed] = createSignal<T>(first);
  const [seedIdentity, setSeedIdentity] = createSignal(identity());

  const read = (key: keyof T) => cells.get(key)?.[0]();
  // The updater form, so a field whose value is itself callable is stored
  // rather than invoked as one.
  const write = (key: keyof T, next: unknown) => cells.get(key)?.[1](() => next);

  createEffect(
    on(
      () => [fields(), identity()] as const,
      ([current, currentIdentity]) => {
        const previous = seed();
        const changedEndpoint = currentIdentity !== seedIdentity();
        if (!changedEndpoint && sameDraftValue(current, previous)) return;
        for (const key of keys) {
          if (changedEndpoint || sameDraftValue(read(key), previous[key])) write(key, current[key]);
          if (sameDraftValue(read(key), current[key])) original[key] = current[key];
        }
        setSeed(() => current);
        setSeedIdentity(currentIdentity);
      },
      { defer: true },
    ),
  );

  return {
    original: <K extends keyof T>(key: K) => original[key],
    value: <K extends keyof T>(key: K) => read(key) as T[K],
    set: <K extends keyof T>(key: K, next: T[K]) => write(key, next),
    bind: <K extends keyof T>(key: K) =>
      [() => read(key) as T[K], (next: T[K]) => write(key, next)] as const,
    dirtyKeys: () => keys.filter((key) => !sameDraftValue(read(key), seed()[key])),
    dirty: () => keys.some((key) => !sameDraftValue(read(key), seed()[key])),
    reset: () => {
      const current = fields();
      for (const key of keys) {
        write(key, current[key]);
        original[key] = current[key];
      }
      setSeed(() => current);
      setSeedIdentity(identity());
    },
  };
}
