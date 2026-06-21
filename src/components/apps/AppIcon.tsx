import { type Component, Show } from "solid-js"
import { Store } from "lucide-solid"

// AppIcon renders a small square icon with a neutral placeholder fallback.
export const AppIcon: Component<{ url?: string; alt: string }> = (props) => (
  <Show
    when={props.url}
    fallback={
      <div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Store class="h-5 w-5" />
      </div>
    }
  >
    <img
      src={props.url}
      alt={props.alt}
      class="h-12 w-12 shrink-0 rounded-lg object-cover"
    />
  </Show>
)

export default AppIcon
