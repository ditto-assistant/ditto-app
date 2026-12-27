import { Loading } from "solid-js"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import "./StudioSettings.css"
import type { JSX } from "@solidjs/web"

interface SettingsDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: JSX.Element
  description?: JSX.Element
  children: JSX.Element
  /** Room for a 16:9 player. */
  wide?: boolean
  "data-testid"?: string
}

/**
 * The side panel a Settings row opens for its details, so the page itself
 * stays a list of areas and their current state.
 */
export default function SettingsDrawer(props: SettingsDrawerProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        class={cn(
          "settings-side-panel flex max-w-none flex-col gap-4",
          props.wide && "is-wide"
        )}
        data-testid={props["data-testid"]}
      >
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <div class="settings-stack min-w-0 flex-1 content-start">
          <Loading fallback={null}>{props.children}</Loading>
        </div>
      </DialogContent>
    </Dialog>
  )
}
