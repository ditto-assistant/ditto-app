import { type Accessor, createMemo, For, type JSX } from "solid-js";

const sameKeys = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((key, i) => Object.is(key, b[i]));

/**
 * `<For>` keyed by an identity you name rather than by object reference.
 *
 * `<For>` keeps a row alive only while the SAME object is in the list. Lists
 * built inline — `options={[...]}`, `.map(...)` into view models, a `groups()`
 * helper — produce new objects on every evaluation, so each re-run disposed
 * and recreated every row: focus, hover and local state inside them were
 * lost, and pulse reported the rows as remounts. Here a row lives as long as
 * its key does, and reads the current item through an accessor.
 */
export function KeyedFor<T, K>(props: {
  each: readonly T[] | null | undefined;
  by: (item: T) => K;
  fallback?: JSX.Element;
  children: (item: Accessor<T>, index: Accessor<number>) => JSX.Element;
}) {
  const byKey = createMemo(() => {
    const map = new Map<K, T>();
    for (const item of props.each ?? []) map.set(props.by(item), item);
    return map;
  });
  const keys = createMemo(() => [...byKey().keys()], [], { equals: sameKeys });
  return (
    <For each={keys()} fallback={props.fallback}>
      {(key, index) => {
        // A departing row can still read its item while it is disposed.
        let last = byKey().get(key) as T;
        const item = () => {
          const current = byKey().get(key);
          if (current !== undefined) last = current;
          return last;
        };
        return props.children(item, index);
      }}
    </For>
  );
}
