import { createSignal, Show } from "solid-js"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { T, Var } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { PayWithTaoCard } from "./modals/Settings/PayWithTaoCard"

export default function TaoCheckout(props: {
  model: string
  balance?: number | null
  close: () => void
  other: () => void
  resume: () => void
}) {
  const [active, setActive] = createSignal(false)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.close()
      }}
    >
      <DialogContent class="overflow-y-auto">
        <div class="mx-auto grid w-full min-w-0 max-w-md grid-cols-[minmax(0,1fr)] gap-2">
          <DialogHeader>
            <DialogTitle>
              <T>Add credits</T>
            </DialogTitle>
            <DialogDescription>
              <T>Your draft stays here. Send it when you’re ready.</T>{" "}
              {props.model} ·{" "}
              <Show
                when={props.balance != null}
                fallback={<T>Refreshing balance…</T>}
              >
                <T>
                  Balance: <Var>{formatDollarBalance(props.balance ?? 0)}</Var>
                </T>
              </Show>
            </DialogDescription>
          </DialogHeader>
          <Show when={!active()}>
            <Button
              type="button"
              variant="link"
              class="justify-self-start"
              onClick={props.other}
            >
              <T>Other payment methods</T>
            </Button>
          </Show>
          <PayWithTaoCard onContinue={props.resume} onActive={setActive} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
