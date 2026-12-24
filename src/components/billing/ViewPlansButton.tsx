import type { Component } from "solid-js"
import { Button } from "@/components/ui/button"
import { requestSettings } from "@/hooks/useHomeScreen"
import { T } from "@/i18n"

/**
 * The way out of a plan limit: opens Settings › Plans & usage. That page picks
 * the purchase surface, so native apps keep the store's own billing and web
 * and desktop get the plan cards. Never link to checkout from a gate directly.
 */
export const ViewPlansButton: Component<{
  /**
   * Leaves whatever covers Settings first, and opens it by calling `open`
   * (at once, or after the person confirms discarding a draft).
   */
  leave?: (open: () => void) => void
}> = (props) => {
  const open = () => requestSettings("usage")
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      class="min-h-11"
      onClick={() => (props.leave ? props.leave(open) : open())}
    >
      <T>View plans</T>
    </Button>
  )
}
