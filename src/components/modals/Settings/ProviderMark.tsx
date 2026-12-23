import type { Component } from "solid-js"
import { KeyRound } from "@/components/shell/AppIcons"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"

/** A key provider's logo on its brand color, as Settings → API Keys shows it. */
export const ProviderMark: Component<{ providerID: string }> = (props) => (
  <span
    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-primary-foreground"
    style={{
      "background-color":
        VENDOR_COLORS[props.providerID] || "var(--muted-foreground)",
    }}
  >
    {getModelIcon(props.providerID, props.providerID, "h-4 w-4") ?? (
      <KeyRound class="h-4 w-4" />
    )}
  </span>
)
