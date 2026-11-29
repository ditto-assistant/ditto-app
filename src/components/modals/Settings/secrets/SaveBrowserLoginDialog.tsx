import { createSignal, createUniqueId, onCleanup, Show } from "solid-js"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { usePutBrowserLogin } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { parseList } from "./secretsFormat"

/**
 * The "add a website login" form, shared by Settings → Secrets and the chat
 * card the agent shows when a site has no saved login (DITTO-3080). Mount it
 * with `<Show when={open}>` so every opening starts from the initial values.
 */
export default function SaveBrowserLoginDialog(props: {
  open: boolean
  onClose: () => void
  onSaved?: () => void
  /** Prefilled "Sites Ditto may use it on", e.g. the host the browser is on. */
  initialDomains?: string
  initialName?: string
}) {
  const t = useT()
  const putLogin = usePutBrowserLogin()
  const idPrefix = createUniqueId()
  // Both callers mount on open, before the dialog moves focus into its form.
  const returnFocusTo =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : undefined
  onCleanup(() => restoreFocusAfterModalClose(returnFocusTo))
  const [name, setName] = createSignal(props.initialName ?? "")
  const [username, setUsername] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [totpSeed, setTotpSeed] = createSignal("")
  const [domains, setDomains] = createSignal(props.initialDomains ?? "")
  const [passphrase, setPassphrase] = createSignal("")

  const submit = (e: Event) => {
    e.preventDefault()
    if (!name().trim() || !username() || !password()) {
      toast.error(t(msg("Fill in the name, username, and password")))
      return
    }
    const domainList = parseList(domains())
    if (domainList.length === 0) {
      toast.error(t(msg("Name at least one site this login may be used on")))
      return
    }
    if (!passphrase()) {
      toast.error(t(msg("Enter your vault passphrase")))
      return
    }
    track("secrets", { action: "create_browser_login" })
    void putLogin
      .mutate({
        passphrase: passphrase(),
        name: name().trim(),
        username: username(),
        password: password(),
        totpSeed: totpSeed() || undefined,
        domains: domainList,
      })
      .then(() => {
        setPassword("")
        setTotpSeed("")
        setPassphrase("")
        props.onClose()
        props.onSaved?.()
      })
      .catch(() => {})
  }

  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Add a website login</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Ditto fills these into the page itself. The password never reaches
              the model or the transcript.
            </T>
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} class="space-y-4">
          <div class="space-y-1.5">
            <label for={`${idPrefix}-login-name`} class="text-sm font-medium">
              <T>Name</T>
            </label>
            <Input
              id={`${idPrefix}-login-name`}
              placeholder="GITHUB_LOGIN"
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              required
            />
          </div>
          <div class="space-y-1.5">
            <label
              for={`${idPrefix}-login-domains`}
              class="text-sm font-medium"
            >
              <T>Sites Ditto may use it on</T>
            </label>
            <Input
              id={`${idPrefix}-login-domains`}
              placeholder="github.com, *.github.com"
              value={domains()}
              onInput={(e) => setDomains(e.currentTarget.value)}
              required
            />
            <p class="text-xs text-muted-foreground">
              <T>
                Required. Ditto refuses to type this login into any other site,
                which is what stops a lookalike page collecting it.
              </T>
            </p>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label
                for={`${idPrefix}-login-username`}
                class="text-sm font-medium"
              >
                <T>Username</T>
              </label>
              <Input
                id={`${idPrefix}-login-username`}
                autocomplete="off"
                value={username()}
                onInput={(e) => setUsername(e.currentTarget.value)}
                required
              />
            </div>
            <div class="space-y-1.5">
              <label
                for={`${idPrefix}-login-password`}
                class="text-sm font-medium"
              >
                <T>Password</T>
              </label>
              <Input
                id={`${idPrefix}-login-password`}
                type="password"
                autocomplete="off"
                value={password()}
                onInput={(e) => setPassword(e.currentTarget.value)}
                required
              />
            </div>
          </div>
          <div class="space-y-1.5">
            <label for={`${idPrefix}-login-totp`} class="text-sm font-medium">
              <T>Two-factor secret</T>
            </label>
            <Input
              id={`${idPrefix}-login-totp`}
              class="font-mono"
              placeholder={t(
                msg("Optional. The base32 setup key, not a code.")
              )}
              value={totpSeed()}
              onInput={(e) => setTotpSeed(e.currentTarget.value)}
            />
            <p class="text-xs text-muted-foreground">
              <T>
                Add this and Ditto can finish a two-factor sign-in on its own.
                Leave it out and it will stop and wait for you.
              </T>
            </p>
          </div>
          <div class="space-y-1.5">
            <label
              for={`${idPrefix}-login-passphrase`}
              class="text-sm font-medium"
            >
              <T>Vault passphrase</T>
            </label>
            <Input
              id={`${idPrefix}-login-passphrase`}
              type="password"
              autocomplete="current-password"
              value={passphrase()}
              onInput={(e) => setPassphrase(e.currentTarget.value)}
              required
            />
          </div>
          <DialogFooter class="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => props.onClose()}
              disabled={putLogin.isPending}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={putLogin.isPending}>
              <Show when={putLogin.isPending} fallback={<T>Save login</T>}>
                <T>Saving…</T>
              </Show>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A vault-safe default login name for a host: `github.com` → `GITHUB_COM_LOGIN`. */
export function loginNameForHost(host: string): string {
  const stem = host
    .replace(/^www\./, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  return stem ? `${stem}_LOGIN` : ""
}
