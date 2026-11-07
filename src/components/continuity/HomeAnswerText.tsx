import { For, Match, Switch } from "solid-js"

/** A deliberately small formatting vocabulary: no HTML, links or remote media. */
export function HomeAnswerText(props: { text: string }) {
  const parts = () =>
    props.text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g)
  return (
    <For each={parts()}>
      {(part) => (
        <Switch fallback={part}>
          <Match when={/^\*\*[^*\n]+\*\*$/.test(part)}>
            <strong class="font-semibold">{part.slice(2, -2)}</strong>
          </Match>
          <Match when={/^\*[^*\n]+\*$/.test(part)}>
            <em>{part.slice(1, -1)}</em>
          </Match>
          <Match when={/^`[^`\n]+`$/.test(part)}>
            <code class="rounded bg-black/5 px-1 font-mono text-[0.92em]">
              {part.slice(1, -1)}
            </code>
          </Match>
        </Switch>
      )}
    </For>
  )
}
