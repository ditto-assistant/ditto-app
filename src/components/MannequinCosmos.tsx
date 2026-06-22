import type { Component } from "solid-js"
import { cn } from "@/lib/utils"
import "./MannequinCosmos.css"

interface MannequinCosmosProps {
  variant?: "home" | "live"
  class?: string
}

export const MannequinCosmos: Component<MannequinCosmosProps> = (props) => (
  <div
    class={cn(
      "new-chat-cosmos",
      props.variant === "live" && "new-chat-cosmos-live",
      props.class
    )}
    aria-hidden="true"
  >
    <div class="new-chat-mannequin">
      <div class="new-chat-mannequin-color" />
      <div class="new-chat-mannequin-depth" />
      <div class="new-chat-mannequin-sheen" />
    </div>
  </div>
)
