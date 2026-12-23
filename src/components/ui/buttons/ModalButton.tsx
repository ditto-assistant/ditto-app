import { Loader } from "lucide-solid"
import { omit, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { ComponentProps, JSX } from "@solidjs/web"

interface ModalButtonProps extends ComponentProps<typeof Button> {
  icon?: JSX.Element
  isLoading?: boolean
  fullWidth?: boolean
  fixedWidth?: boolean
  children?: JSX.Element
}

export function ModalButton(props: ModalButtonProps) {
  const local = props
  const rest = omit(
    props,
    "children",
    "variant",
    "icon",
    "isLoading",
    "fullWidth",
    "fixedWidth",
    "size",
    "class"
  )

  return (
    <Button
      variant={local.variant ?? "default"}
      size={local.size ?? "default"}
      disabled={local.isLoading || rest.disabled}
      class={cn(
        local.fullWidth && "w-full",
        local.fixedWidth && "min-w-[150px]",
        local.class
      )}
      {...rest}
    >
      <Show when={local.isLoading} fallback={local.icon}>
        <Loader class="mr-2 h-4 w-4 animate-spin" />
      </Show>
      {local.children}
    </Button>
  )
}
