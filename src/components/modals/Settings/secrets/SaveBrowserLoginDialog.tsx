import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { T } from "@/i18n"
import BrowserLoginForm from "./BrowserLoginForm"

export { loginNameForHost } from "./loginSite"

/**
 * "Add a login" as a dialog: Settings → Secrets and the browser_login chat
 * card when a site has no saved login (DITTO-3080). The form itself is
 * BrowserLoginForm, which the chat login card (FB-128) draws inline. Mount it
 * with `<Show when={open}>` so every opening starts from the initial values.
 */
export default function SaveBrowserLoginDialog(props: {
  open: boolean
  onClose: () => void
  onSaved?: () => void
  /** Prefilled Website, e.g. the host the agent's browser is on. */
  initialDomains?: string
  /** Vault name override. Normally derived from the site. */
  initialName?: string
}) {
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add a login</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Ditto types it in for you, only on this site. The password never
              reaches the AI.
            </T>
          </DialogDescription>
        </DialogHeader>
        <BrowserLoginForm
          initialSite={props.initialDomains}
          initialName={props.initialName}
          autofocus
          onCancel={() => props.onClose()}
          onSaved={() => {
            props.onClose()
            props.onSaved?.()
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
