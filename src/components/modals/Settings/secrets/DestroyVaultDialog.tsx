import { createEffect, createSignal, Match, Show, Switch } from "solid-js"
import { vaultHasEncryptedMemories } from "@/api/vaultDestruction"
import { useAuth } from "@/hooks/useAuth"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { T } from "@/i18n"

export type VaultDestructionBlock = "memories" | "retained_traffic"

interface Props {
  open: boolean
  blockedBy?: VaultDestructionBlock
  walletOnly?: boolean
  onClose: () => void
  onContinue: () => void
  onChangePassphrase: () => void
}

export default function DestroyVaultDialog(props: Props) {
  const { user } = useAuth()
  const [state, setState] = createSignal<
    "checking" | "blocked" | "ready" | "error"
  >("checking")
  const [retry, setRetry] = createSignal(0)
  createEffect(
    () => ({
      account: user(),
      retry: retry(),
      open: props.open,
      blockedBy: props.blockedBy,
    }),
    ({ account, open, blockedBy }) => {
      if (!open) return
      if (blockedBy) {
        setState("blocked")
        return
      }
      setState("checking")
      if (!account) {
        setState("error")
        return
      }
      const controller = new AbortController()
      void vaultHasEncryptedMemories(account, controller.signal).then(
        (result) => {
          if (controller.signal.aborted) return
          setState(result.err ? "error" : result.ok ? "blocked" : "ready")
        }
      )
      return () => controller.abort()
    }
  )

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent class="sm:max-w-md" data-testid="vault-destruction-dialog">
        <DialogHeader>
          <DialogTitle>
            <Show
              when={state() === "blocked"}
              fallback={<T>Destroy the vault?</T>}
            >
              <T>You can't destroy this vault</T>
            </Show>
          </DialogTitle>
          <DialogDescription>
            <Switch>
              <Match when={state() === "checking"}>
                <T>Checking whether encrypted memories need this vault…</T>
              </Match>
              <Match
                when={
                  state() === "blocked" &&
                  props.blockedBy === "retained_traffic"
                }
              >
                <Show
                  when={props.walletOnly}
                  fallback={
                    <T>
                      This vault protects encrypted AI request history.
                      Destroying it would remove the keys needed to read that
                      history, so Ditto blocks destruction. Change your
                      passphrase or use your recovery code instead. Contact
                      Ditto support if you need to remove encryption first.
                    </T>
                  }
                >
                  <T>
                    This vault protects encrypted AI request history. Destroying
                    it would remove the keys needed to read that history, so
                    Ditto blocks destruction. Set a passphrase with your
                    recovery kit instead. Contact Ditto support if you need to
                    remove encryption first.
                  </T>
                </Show>
              </Match>
              <Match when={state() === "blocked"}>
                <Show
                  when={props.walletOnly}
                  fallback={
                    <T>
                      This vault protects encrypted memories. Destroying it
                      would remove the keys needed to read them, so Ditto blocks
                      destruction while any Memory is encrypted. Your recovery
                      code cannot restore a deleted vault. Change your
                      passphrase or use your recovery code instead. Contact
                      Ditto support if you need to remove encryption first.
                    </T>
                  }
                >
                  <T>
                    This vault protects encrypted memories. Destroying it would
                    remove the keys needed to read them, so Ditto blocks
                    destruction while any Memory is encrypted. Your recovery
                    code cannot restore a deleted vault. Set a passphrase with
                    your recovery kit instead. Contact Ditto support if you need
                    to remove encryption first.
                  </T>
                </Show>
              </Match>
              <Match when={state() === "error"}>
                <T>
                  Couldn't check whether encrypted memories need this vault. Try
                  again before continuing.
                </T>
              </Match>
              <Match when={state() === "ready"}>
                <T>
                  Every secret is deleted and cannot be recovered, not even with
                  your recovery code. If encrypted memories or AI request
                  history depend on this vault, Ditto will refuse destruction.
                </T>
              </Match>
            </Switch>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter class="gap-2">
          <Button variant="outline" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Show when={state() === "error"}>
            <Button onClick={() => setRetry((value) => value + 1)}>
              <T>Try again</T>
            </Button>
          </Show>
          <Show when={state() === "blocked"}>
            <Button onClick={props.onChangePassphrase}>
              <Show when={props.walletOnly} fallback={<T>Change passphrase</T>}>
                <T>Set a passphrase with your recovery kit</T>
              </Show>
            </Button>
          </Show>
          <Show when={state() === "ready"}>
            <Button variant="destructive" onClick={props.onContinue}>
              <T>Destroy</T>
            </Button>
          </Show>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
