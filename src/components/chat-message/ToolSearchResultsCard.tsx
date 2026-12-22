import { ChevronDown, ChevronRight, Wrench } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { msg, T, useT } from "@/i18n"
import { type ToolSearchResults } from "./toolSearchResultsCardProtocol"

export function ToolSearchResultsCard(props: {
  result: ToolSearchResults
  query?: string
}) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const count = () => props.result.tools.length
  const countLabel = () =>
    count() === 1
      ? t(msg("1 tool found"))
      : t(msg("{{count}} tools found"), { count: count() })

  return (
    <Collapsible
      open={open()}
      onOpenChange={setOpen}
      class="overflow-hidden rounded-md border border-border bg-muted/20"
      aria-label="Tool search results"
      data-testid="tool-search-results"
    >
      <CollapsibleTrigger class="flex min-h-11 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40">
        <span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Wrench size={16} aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium text-foreground">{countLabel()}</p>
          <Show when={props.query}>
            {(query) => (
              <p class="truncate text-xs text-muted-foreground">
                <T>Results for</T>{" "}
                <span class="font-medium text-foreground">“{query()}”</span>
              </p>
            )}
          </Show>
        </div>
        <Show
          when={open()}
          fallback={<ChevronRight size={16} aria-hidden="true" />}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </Show>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <Show
          when={count() > 0}
          fallback={
            <div class="border-t border-border px-3 py-3 text-sm text-muted-foreground">
              <p class="font-medium text-foreground">
                <T>No matching tools</T>
              </p>
              <p class="mt-0.5 text-xs leading-5">
                <T>Try a broader search to discover related actions.</T>
              </p>
            </div>
          }
        >
          <ul class="divide-y divide-border border-t border-border">
            <For each={props.result.tools}>
              {(tool) => (
                <li class="px-3 py-2.5">
                  <code class="block overflow-x-auto whitespace-pre text-xs font-medium text-foreground">
                    {tool.signature}
                  </code>
                  <Show when={tool.description}>
                    {(description) => (
                      <p class="mt-1 text-xs leading-5 text-muted-foreground">
                        {description()}
                      </p>
                    )}
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </CollapsibleContent>
    </Collapsible>
  )
}
