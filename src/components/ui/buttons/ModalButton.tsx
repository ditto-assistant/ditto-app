import { Loader } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface ModalButtonProps extends ComponentProps<typeof Button> {
  icon?: JSX.Element
  isLoading?: boolean
  fullWidth?: boolean
  fixedWidth?: boolean
  children?: JSX.Element
}

export const ModalButton: Component<ModalButtonProps> = ({
  children,
  variant = "default",
  icon,
  isLoading,
  fullWidth,
  fixedWidth,
  size = "default",
  className = "",
  ...props
}) => {
  return (
    <Button
      variant={variant}
      size={size}
      disabled={isLoading || props.disabled}
      className={cn(
        fullWidth && "w-full",
        fixedWidth && "min-w-[150px]",
        className
      )}
      {...props}
    >
      {isLoading ? (
        <Loader className="mr-2 h-4 w-4 animate-spin" />
      ) : (
        icon && icon
      )}
      {children}
    </Button>
  )
}
