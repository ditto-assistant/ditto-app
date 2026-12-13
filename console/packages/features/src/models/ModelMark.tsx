import { Show } from "solid-js";
import { makerLabel, makerOf, markSvg } from "./makers";

/** A model's maker mark, or its initial when the maker has none. */
export function ModelMark(props: { id: string }) {
  const initial = () => (makerLabel(makerOf(props.id))[0] ?? "?").toUpperCase();
  return (
    <Show
      when={markSvg(props.id)}
      fallback={
        <span class="model-mark is-initial" aria-hidden="true">
          {initial()}
        </span>
      }
    >
      {(markup) => <span class="model-mark" aria-hidden="true" innerHTML={markup()} />}
    </Show>
  );
}
