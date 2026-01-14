import type { Component } from "solid-js"
import { cn } from "@/lib/utils"

export interface SpinnerProps {
  size?: "xs" | "sm" | "md" | "lg" | "xl"
  class?: string
}

const sizeClasses = {
  xs: "w-3 h-3 border-2",
  sm: "w-4 h-4 border-2",
  md: "w-8 h-8 border-[3px]",
  lg: "w-12 h-12 border-4",
  xl: "w-16 h-16 border-4",
}

const Spinner: Component<SpinnerProps> = (props) => (
  <div
    class={cn(
      "border-muted border-t-primary rounded-full animate-spin",
      sizeClasses[props.size || "md"],
      props.class
    )}
  />
)

export default Spinner
