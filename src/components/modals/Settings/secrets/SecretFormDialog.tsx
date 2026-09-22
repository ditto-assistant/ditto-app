import { createEffect, createSignal, For, on, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { SecretMetadata } from "@/api/secrets"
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
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { getBackendMessage, getErrorCode, getErrorStatus } from "@/types/errors"
import {
  usePatchSecret,
  usePutSecret,
  useSecretsVocabulary,
} from "@/hooks/useSecrets"
import {
  ANY_HOST,
  hasUnsetHostAllowlist,
  type HostAllowlistIssue,
  type HostAllowlistMode,
  hostAllowlistMode,
  resolveHostAllowlist,
  secretsRefusal,
} from "./hostAllowlist"
import {
  accessModeDescription,
  accessModeLabel,
  surfaceLabel,
  tierDescription,
  tierLabel,
} from "./secretsFormat"

interface SecretFormDialogProps {
  open: boolean
  /** Present when editing; absent when creating. */
  secret?: SecretMetadata
  onClose: () => void
}

interface SecretAccessPolicy {
  accessMode: string
  allowedHosts: readonly string[]
  allowedSurfaces: readonly string[]
}

const MODE_STRICTNESS: Record<string, number> = {
  always: 0,
  session: 1,
  ask: 2,
}

const widensAllowlist = (
  before: readonly string[],
  next: readonly string[]
): boolean => {
  // An empty stored allowlist already means unrestricted. Adding entries to it
  // narrows access, even though those entries are technically "new" strings.
  if (before.length === 0) return false
  // Moving from a restricted list to empty removes the restriction entirely.
  return next.length === 0 || next.some((value) => !before.includes(value))
}

export const widensSecretAccess = (
  before: SecretAccessPolicy,
  next: SecretAccessPolicy
): boolean =>
  widensAllowlist(before.allowedHosts, next.allowedHosts) ||
  widensAllowlist(before.allowedSurfaces, next.allowedSurfaces) ||
  (MODE_STRICTNESS[next.accessMode] ?? 2) <
    (MODE_STRICTNESS[before.accessMode] ?? 2)

/**
 * Create a secret, or edit an existing one's policy.
 *
 * The two modes are genuinely different operations against the backend, not one
 * form with a flag:
 *
 *   - CREATE writes ciphertext, so it needs the value and the passphrase.
 *   - EDIT changes policy only and never touches the ciphertext, so it does NOT
 *     need the passphrase, and deliberately does not offer to change the value.
 *     That asymmetry is the product: tightening an allowlist should never be
 *     the harder action.
 *
 * The one case an edit does need the passphrase is a WIDENING one (adding a
 * host or surface, or loosening the access mode). We detect that client-side to
 * decide whether to show the field, but the server re-derives it against the
 * stored policy under a compare-and-swap, so a client that lies gets refused.
 */
export default function SecretFormDialog(props: SecretFormDialogProps) {
  const t = useT()
  const vocabulary = useSecretsVocabulary()
  const putSecret = usePutSecret()
  const patchSecret = usePatchSecret()

  const isEdit = () => props.secret !== undefined

  const [name, setName] = createSignal("")
  const [scope, setScope] = createSignal("")
  const [value, setValue] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [tier, setTier] = createSignal("standard")
  const [accessMode, setAccessMode] = createSignal("ask")
  const [hostMode, setHostMode] = createSignal<HostAllowlistMode>("named")
  const [hosts, setHosts] = createSignal("")
  const [hostsError, setHostsError] = createSignal<string>()
  const [surfaces, setSurfaces] = createSignal<string[]>([])
  const [surfacesError, setSurfacesError] = createSignal<string>()
  const [passphrase, setPassphrase] = createSignal("")

  let hostsInput: HTMLInputElement | undefined

  // Reset from props on every open so a second edit never inherits the first.
  createEffect(
    on(
      () => [props.open, props.secret] as const,
      () => {
        const s = props.secret
        const storedHosts = s?.allowedHosts ?? []
        setName(s?.name ?? "")
        setScope(s?.scope ?? "")
        setDescription(s?.description ?? "")
        setTier(s?.tier ?? "standard")
        setAccessMode(s?.accessMode ?? "ask")
        // A secret written before the allowlist was required opens on the named
        // list with nothing in it, not on "any destination". It IS unrestricted
        // today, and the banner above the field says so, but carrying that
        // forward as a preselected choice would make the safe answer the one
        // that takes a click.
        setHostMode(
          hasUnsetHostAllowlist(storedHosts)
            ? "named"
            : hostAllowlistMode(storedHosts)
        )
        setHosts(storedHosts.filter((host) => host !== ANY_HOST).join(", "))
        setHostsError(undefined)
        setSurfaces(s?.allowedSurfaces ?? [])
        setSurfacesError(undefined)
        setValue("")
        setPassphrase("")
      }
    )
  )

  /** True for a stored secret that predates the required allowlist. */
  const unsetAllowlist = () =>
    props.secret !== undefined &&
    hasUnsetHostAllowlist(props.secret.allowedHosts)

  const availableSurfaces = () => {
    if (vocabulary.isPending || !vocabulary.isSuccess) return []
    return vocabulary.data?.surfaces ?? []
  }
  const availableTiers = () => {
    if (vocabulary.isPending || !vocabulary.isSuccess)
      return ["standard", "sealed"]
    return vocabulary.data?.tiers ?? ["standard", "sealed"]
  }
  const availableModes = () => {
    if (vocabulary.isPending || !vocabulary.isSuccess)
      return ["ask", "session", "always"]
    return vocabulary.data?.accessModes ?? ["ask", "session", "always"]
  }

  /** The allowlist as the API takes it, or the reason it cannot be built. */
  const allowlist = () => resolveHostAllowlist(hostMode(), hosts())

  /**
   * Whether this edit widens access, which is what the passphrase gates.
   * Mirrors the server's rule: a host set that is not a subset of the old one,
   * a surface set that is not a subset, or a less strict access mode.
   */
  const widensAccess = () => {
    const before = props.secret
    if (!before) return false
    const resolved = allowlist()
    return widensSecretAccess(before, {
      accessMode: accessMode(),
      // An allowlist that does not parse cannot be sent, so judge the widening
      // against what is still stored rather than against nothing.
      allowedHosts: resolved.ok ? resolved.hosts : before.allowedHosts,
      allowedSurfaces: surfaces(),
    })
  }

  /** The wording for a refused allowlist. The rules live in hostAllowlist.ts. */
  const hostIssueMessage = (issue: HostAllowlistIssue): string => {
    switch (issue.code) {
      case "empty":
        return t(
          msg('Name a destination, or choose "Any destination" to allow all.')
        )
      case "wildcard_entry":
        return t(
          msg('To allow every host, choose "Any destination" above instead.')
        )
      case "public_suffix":
        return t(
          msg(
            '"{{host}}" covers every site under {{suffix}}. Name a domain instead.'
          ),
          { host: issue.host, suffix: issue.suffix }
        )
      case "wildcard_over_ip":
        return t(
          msg(
            '"{{host}}" is an address, not a domain. A wildcard needs a domain under it.'
          ),
          { host: issue.host }
        )
      case "invalid":
        return t(msg('"{{host}}" is not a hostname Ditto can check.'), {
          host: issue.host,
        })
    }
  }

  const focusHosts = () =>
    queueMicrotask(() => {
      if (hostMode() !== "named") return
      hostsInput?.focus()
    })

  /**
   * The sentence for a refusal the form cannot place: no code, or a code this
   * client is older than. It names the destinations because they are the one
   * part of this form the client cannot fully check — the server's
   * public-suffix floor can grow past the copy mirrored here.
   */
  const unplacedRefusalMessage = () =>
    t(
      msg(
        'Ditto refused these settings. Check the destinations: name the hosts this secret may reach, or choose "Any destination".'
      )
    )

  /**
   * A refusal from the server, shown against the control it is about.
   *
   * The vault's 400 now names the rule it refused on (`code`, backend #2843),
   * so this routes on that rather than assuming every refusal is about the
   * destinations. Where the code points at one of this form's own controls the
   * form's copy answers it, so the pre-submit path and the server path say the
   * same thing; where it points at an entry the server's sentence answers it,
   * because the code alone does not carry WHICH destination was the problem.
   *
   * An unknown code falls back to the generic sentence rather than rendering
   * blank: this client has to keep working against a backend that has learned a
   * new rule since it shipped.
   */
  const reportSaveError = (error: Error) => {
    if (getErrorStatus(error) !== 400) return
    setHostsError(undefined)
    setSurfacesError(undefined)

    const refusal = secretsRefusal(getErrorCode(error))
    if (!refusal) {
      setHostsError(unplacedRefusalMessage())
      focusHosts()
      return
    }
    if (refusal.field === "surfaces") {
      setSurfacesError(
        getBackendMessage(error) ??
          t(
            msg(
              "Ditto no longer offers one of these surfaces. Unpick it and save again."
            )
          )
      )
      return
    }
    setHostsError(
      refusal.issue
        ? hostIssueMessage(refusal.issue)
        : (getBackendMessage(error) ?? unplacedRefusalMessage())
    )
    focusHosts()
  }

  const pending = () => putSecret.isPending || patchSecret.isPending

  const toggleSurface = (surface: string) => {
    setSurfacesError(undefined)
    setSurfaces((prev) =>
      prev.includes(surface)
        ? prev.filter((s) => s !== surface)
        : [...prev, surface]
    )
  }

  const submit = (e: Event) => {
    e.preventDefault()
    if (!name().trim()) {
      toast.error(t(msg("Give the secret a name")))
      return
    }
    // The allowlist is resolved before anything else is sent. The server
    // refuses a write that names no destination, and a request made only to
    // come back as an unexplained 400 tells the user less than this does.
    const resolved = allowlist()
    if (!resolved.ok) {
      setHostsError(hostIssueMessage(resolved.issue))
      focusHosts()
      return
    }
    setHostsError(undefined)
    setSurfacesError(undefined)
    if (isEdit()) {
      patchSecret.mutate(
        {
          name: name().trim(),
          scope: scope().trim(),
          description: description().trim(),
          accessMode: accessMode(),
          allowedHosts: resolved.hosts,
          allowedSurfaces: surfaces(),
          passphrase: widensAccess() ? passphrase() : undefined,
        },
        { onSuccess: () => props.onClose(), onError: reportSaveError }
      )
      return
    }
    if (!value()) {
      toast.error(t(msg("Paste the secret value")))
      return
    }
    if (!passphrase()) {
      toast.error(t(msg("Enter your vault passphrase")))
      return
    }
    putSecret.mutate(
      {
        passphrase: passphrase(),
        name: name().trim(),
        scope: scope().trim(),
        value: value(),
        description: description().trim(),
        tier: tier(),
        accessMode: accessMode(),
        allowedHosts: resolved.hosts,
        allowedSurfaces: surfaces(),
      },
      { onSuccess: () => props.onClose(), onError: reportSaveError }
    )
  }

  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <Show when={isEdit()} fallback={<T>Add a secret</T>}>
              <T>Edit access</T>
            </Show>
          </DialogTitle>
          <DialogDescription>
            <Show
              when={isEdit()}
              fallback={
                <T>
                  Ditto encrypts the value with your passphrase and never shows
                  it back to you or to a model.
                </T>
              }
            >
              <T>
                Change where Ditto may use this secret. The value stays as it
                is.
              </T>
            </Show>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} class="space-y-4">
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label for="secret-name" class="text-sm font-medium">
                <T>Name</T>
              </label>
              <Input
                id="secret-name"
                placeholder="STRIPE_API_KEY"
                value={name()}
                onInput={(e) => setName(e.currentTarget.value)}
                disabled={isEdit() || pending()}
                required
              />
            </div>
            <div class="space-y-1.5">
              <label for="secret-scope" class="text-sm font-medium">
                <T>Project</T>
              </label>
              <Input
                id="secret-scope"
                placeholder={t(msg("Leave empty for all projects"))}
                value={scope()}
                onInput={(e) => setScope(e.currentTarget.value)}
                disabled={isEdit() || pending()}
              />
            </div>
          </div>

          <Show when={!isEdit()}>
            <div class="space-y-1.5">
              <label for="secret-value" class="text-sm font-medium">
                <T>Value</T>
              </label>
              <Textarea
                id="secret-value"
                rows={3}
                class="font-mono text-sm"
                placeholder={t(
                  msg("Paste the key, token, or connection string")
                )}
                value={value()}
                onInput={(e) => setValue(e.currentTarget.value)}
                disabled={pending()}
                required
              />
            </div>
          </Show>

          <div class="space-y-1.5">
            <label for="secret-description" class="text-sm font-medium">
              <T>Note</T>
            </label>
            <Input
              id="secret-description"
              placeholder={t(msg("What is this for?"))}
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
              disabled={pending()}
            />
          </div>

          <Show when={!isEdit()}>
            <fieldset class="space-y-2">
              <legend class="text-sm font-medium">
                <T>Who can open it</T>
              </legend>
              <div class="flex gap-2">
                <For each={availableTiers()}>
                  {(option) => (
                    <button
                      type="button"
                      onClick={() => setTier(option)}
                      aria-pressed={tier() === option}
                      class={cn(
                        "flex-1 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                        tier() === option
                          ? "border-primary bg-primary/5"
                          : "hover:bg-accent"
                      )}
                    >
                      <span class="font-medium">{tierLabel(option)}</span>
                      <span class="mt-0.5 block text-xs text-muted-foreground">
                        {tierDescription(option)}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </fieldset>
          </Show>

          <fieldset class="space-y-2">
            <legend class="text-sm font-medium">
              <T>When Ditto may use it</T>
            </legend>
            <div class="space-y-1.5">
              <For each={availableModes()}>
                {(option) => (
                  <button
                    type="button"
                    onClick={() => setAccessMode(option)}
                    aria-pressed={accessMode() === option}
                    class={cn(
                      "block w-full rounded-md border px-3 py-2 text-left text-sm transition-colors",
                      accessMode() === option
                        ? "border-primary bg-primary/5"
                        : "hover:bg-accent"
                    )}
                  >
                    <span class="font-medium">{accessModeLabel(option)}</span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">
                      {accessModeDescription(option)}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </fieldset>

          <fieldset
            class="space-y-2"
            aria-describedby={
              surfacesError() ? "secret-surfaces-error" : undefined
            }
          >
            <legend class="text-sm font-medium">
              <T>Where Ditto may use it</T>
            </legend>
            <p class="text-xs text-muted-foreground">
              <T>
                Pick none to allow every surface. Picking some restricts it to
                those.
              </T>
            </p>
            <div class="flex flex-wrap gap-2">
              <For each={availableSurfaces()}>
                {(surface) => (
                  <button
                    type="button"
                    onClick={() => toggleSurface(surface)}
                    aria-pressed={surfaces().includes(surface)}
                    class={cn(
                      "rounded-full border px-3 py-1 text-xs transition-colors",
                      surfaces().includes(surface)
                        ? "border-primary bg-primary/10 font-medium"
                        : "hover:bg-accent"
                    )}
                  >
                    {surfaceLabel(surface)}
                  </button>
                )}
              </For>
            </div>
            <Show when={surfacesError()}>
              {(error) => (
                <p
                  id="secret-surfaces-error"
                  role="alert"
                  class="text-xs text-destructive"
                >
                  {error()}
                </p>
              )}
            </Show>
          </fieldset>

          <fieldset class="space-y-2">
            <legend class="text-sm font-medium">
              <T>Allowed destinations</T>
            </legend>
            <Show when={unsetAllowlist()}>
              <p class="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
                <T>
                  This secret has no destination limit yet, so Ditto can send it
                  anywhere. Pick one now.
                </T>
              </p>
            </Show>
            <div class="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setHostMode("named")
                  setHostsError(undefined)
                }}
                aria-pressed={hostMode() === "named"}
                class={cn(
                  "flex-1 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                  hostMode() === "named"
                    ? "border-primary bg-primary/5"
                    : "hover:bg-accent"
                )}
              >
                <span class="font-medium">
                  <T>Only these destinations</T>
                </span>
                <span class="mt-0.5 block text-xs text-muted-foreground">
                  <T>Ditto refuses to send it anywhere else.</T>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setHostMode("any")
                  setHostsError(undefined)
                }}
                aria-pressed={hostMode() === "any"}
                class={cn(
                  "flex-1 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                  hostMode() === "any"
                    ? "border-primary bg-primary/5"
                    : "hover:bg-accent"
                )}
              >
                <span class="font-medium">
                  <T>Any destination</T>
                </span>
                <span class="mt-0.5 block text-xs text-muted-foreground">
                  <T>
                    Ditto may send it to any host a tool names, including one a
                    model chose.
                  </T>
                </span>
              </button>
            </div>
            <Show when={hostMode() === "named"}>
              <div class="space-y-1.5">
                <label for="secret-hosts" class="sr-only">
                  <T>Hostnames</T>
                </label>
                <Input
                  ref={(element) => {
                    hostsInput = element
                  }}
                  id="secret-hosts"
                  placeholder="api.stripe.com, *.example.com"
                  value={hosts()}
                  onInput={(e) => {
                    setHostsError(undefined)
                    setHosts(e.currentTarget.value)
                  }}
                  aria-invalid={!!hostsError() || undefined}
                  aria-describedby={
                    hostsError() ? "secret-hosts-error" : undefined
                  }
                  disabled={pending()}
                />
                <p class="text-xs text-muted-foreground">
                  <T>
                    One host per entry, separated by commas. Write *.example.com
                    to cover a domain and its subdomains.
                  </T>
                </p>
              </div>
            </Show>
            <Show when={hostsError()}>
              {(error) => (
                <p
                  id="secret-hosts-error"
                  role="alert"
                  class="text-xs text-destructive"
                >
                  {error()}
                </p>
              )}
            </Show>
          </fieldset>

          <Show when={!isEdit() || widensAccess()}>
            <div class="space-y-1.5">
              <label for="secret-passphrase" class="text-sm font-medium">
                <T>Vault passphrase</T>
              </label>
              <Input
                id="secret-passphrase"
                type="password"
                autocomplete="current-password"
                value={passphrase()}
                onInput={(e) => setPassphrase(e.currentTarget.value)}
                disabled={pending()}
              />
              <Show when={isEdit()}>
                <p class="text-xs text-muted-foreground">
                  <T>
                    This change gives the secret more reach, so it needs your
                    passphrase. Narrowing access never does.
                  </T>
                </p>
              </Show>
            </div>
          </Show>

          <DialogFooter class="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={props.onClose}
              disabled={pending()}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={pending()}>
              <Show
                when={pending()}
                fallback={
                  <Show when={isEdit()} fallback={<T>Save secret</T>}>
                    <T>Save changes</T>
                  </Show>
                }
              >
                <T>Saving…</T>
              </Show>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
