import { AtSign } from "lucide-solid"
import { Component, createSignal } from "solid-js"
import { type HandleResponse } from "@/api/handle"
import { DittoHandleForm } from "@/components/DittoHandleForm"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"

type FreeUsernamePromptProps = {
  blocked?: boolean
}

const FreeUsernamePrompt: Component<FreeUsernamePromptProps> = (props) => {
  const t = useT()
  const userQuery = useUser()
  const [dismissedThisSession, setDismissedThisSession] = createSignal(false)

  // Guard with isPending (not just isLoading): a persist-rehydrated / re-keyed
  // user query is status:"pending" + fetchStatus:"idle" (isLoading false) but
  // .data is still undefined, so reading it here — in render scope, on the
  // always-mounted HomeScreen — would suspend the app-wide AppSkeleton boundary
  // and remount the whole shell (incl. the chat composer). See #1845.
  const currentHandle = () =>
    userQuery.isLoading || userQuery.isPending
      ? ""
      : (userQuery.data?.handle?.trim() ?? "")
  const shouldOpen = () =>
    !props.blocked &&
    !dismissedThisSession() &&
    !userQuery.isLoading &&
    !userQuery.isPending &&
    Boolean(userQuery.data) &&
    !currentHandle()

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      setDismissedThisSession(true)
    }
  }

  const handleSaved = (_response: HandleResponse) => {
    setDismissedThisSession(true)
  }

  return (
    <Dialog open={shouldOpen()} onOpenChange={handleOpenChange}>
      <DialogContent class="max-w-sm sm:max-w-md">
        <DialogHeader class="text-left">
          <div class="mb-1 flex h-10 w-10 items-center justify-center rounded-md border border-border bg-muted text-primary">
            <AtSign class="h-5 w-5" aria-hidden="true" />
          </div>
          <DialogTitle>
            <T>Claim your free Ditto handle</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Choose the public handle people will see when you share files from
              Ditto.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DittoHandleForm
          initialHandle={currentHandle()}
          submitLabel={t(msg("Claim handle"))}
          onSaved={handleSaved}
        />
      </DialogContent>
    </Dialog>
  )
}

export default FreeUsernamePrompt
