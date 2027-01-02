import { useQueryClient } from "@tanstack/solid-query"
import { Check, Copy, Loader2, Plus, Wallet } from "lucide-solid"
import {
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  addProfileIdentity,
  createProfileIdentityChallenge,
  PROFILE_IDENTITIES_URL,
  PROFILE_IDENTITY_KINDS,
  ProfileIdentitiesSchema,
  type ProfileIdentity,
  type ProfileIdentityChallenge,
  type ProfileIdentityEvent,
  type ProfileIdentityKind,
  removeProfileIdentity,
  updateProfileIdentity,
  verifyProfileGitHub,
  verifyProfileIdentity,
} from "@/api/profileIdentities"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch as Toggle } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ThemedSelect } from "@/components/ui/themed-select"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, type TranslateFn, useT } from "@/i18n"
import {
  describeProviders,
  isCancelledCredentialError,
  linkSignInProvider,
  mapCredentialError,
  type ReauthInput,
  ReauthUnavailableError,
} from "@/lib/authCredentials"
import { SiGithub } from "@/lib/brand-icons"
import { copyTextToClipboard } from "@/lib/clipboard"
import { ConfirmCancelledError, withConfirmation } from "@/lib/confirmIdentity"
import { toUserFacingError } from "@/lib/errors"
import {
  browserWalletAvailable,
  isBittensorKind,
  profileSignCommand,
  readPastedSignature,
  signInBrowserWallet,
  type WalletProof,
} from "@/lib/profileWallets"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"

const QUERY_KEY = "profileIdentities"

function kindLabel(kind: string, network: string | undefined, t: TranslateFn) {
  switch (kind) {
    case "github":
      return "GitHub"
    case "bittensor_hotkey":
      return t(msg("Bittensor hotkey"))
    case "bittensor_coldkey":
      return t(msg("Bittensor coldkey"))
    case "ethereum":
      return t(msg("Ethereum / EVM"))
    case "solana":
      return "Solana"
    case "bitcoin":
      return "Bitcoin"
    default:
      return network || t(msg("Other network"))
  }
}

const shortDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  })

/** Firebase asks for a fresh sign-in before it links another one. */
function reauthInput(
  user: ReturnType<ReturnType<typeof useAuth>["user"]>
): Promise<ReauthInput> {
  const summary = describeProviders(user ?? null)
  const providerID = summary.federated[0]
  if (providerID) return Promise.resolve({ kind: "oauth", providerID })
  if (summary.isCustomAuthOnly) return Promise.resolve({ kind: "bittensor" })
  return Promise.reject(new ReauthUnavailableError())
}

/**
 * Account › Public profile: the GitHub account and wallet addresses on the
 * profile (DITTO-5341). Anything can be added. "Verified" appears only when the
 * backend says that the person proved it. Every change saves at once, apart
 * from the profile form above it.
 */
export function ProfileIdentitiesSection() {
  const t = useT()
  const client = useQueryClient()
  const { user, refreshUser } = useAuth()
  const query = useDittoQuery({
    queryKey: QUERY_KEY,
    url: PROFILE_IDENTITIES_URL,
    schema: ProfileIdentitiesSchema,
    staleTime: 30_000,
  })
  const entries = () => queryData(query)?.identities ?? []
  const history = () => queryData(query)?.history ?? []
  const hasGitHub = () => entries().some((entry) => entry.kind === "github")

  const [adding, setAdding] = createSignal(false)
  const [open, setOpen] = createSignal<{
    id: string
    panel: "verify" | "change" | "remove"
  } | null>(null)
  const [busy, setBusy] = createSignal<string | null>(null)
  const [error, setError] = createSignal<{ at: string; text: string } | null>(
    null
  )

  const refresh = () => client.invalidateQueries({ queryKey: [QUERY_KEY] })

  /** Runs one change at a time and shows its error next to where it began. */
  const run = async (
    at: string,
    operation: string,
    action: () => Promise<void>
  ) => {
    if (busy()) return
    setBusy(at)
    setError(null)
    try {
      await action()
    } catch (caught) {
      if (
        caught instanceof ConfirmCancelledError ||
        isCancelledCredentialError(caught)
      )
        return
      const ue = toUserFacingError(caught, t, { operation })
      console.warn("[profile accounts]", ue.referenceId ?? "", ue.technical)
      const isFirebase = String(
        (caught as { code?: unknown } | null)?.code ?? ""
      ).startsWith("auth/")
      setError({
        at,
        text:
          isFirebase || caught instanceof ReauthUnavailableError
            ? t(mapCredentialError(caught))
            : `${ue.title}. ${ue.message}`,
      })
    } finally {
      setBusy(null)
      await refresh()
    }
  }

  /**
   * The username comes from GitHub, never from what was typed. Opens GitHub's
   * sign-in first when this account doesn't have it yet.
   */
  const verifyGitHub = (at: string, isPublic: boolean) =>
    run(at, t(msg("Couldn't verify your GitHub account")), async () => {
      if (!describeProviders(user() ?? null).federated.includes("github.com")) {
        await linkSignInProvider("github.com", () => reauthInput(user()))
        refreshUser?.()
      }
      await verifyProfileGitHub(isPublic)
      setAdding(false)
      toast.success(t(msg("GitHub account verified.")))
    })

  const setPublic = (entry: ProfileIdentity, isPublic: boolean) =>
    run(entry.id, t(msg("Couldn't change who sees this")), async () => {
      await updateProfileIdentity(entry.id, { public: isPublic })
    })

  const remove = (entry: ProfileIdentity) =>
    run(entry.id, t(msg("Couldn't remove this account")), async () => {
      await removeProfileIdentity(entry.id)
      setOpen(null)
      toast.success(t(msg("Removed from your profile.")))
    })

  const change = (entry: ProfileIdentity, value: string) =>
    run(entry.id, t(msg("Couldn't change this account")), async () => {
      const save = (
        who?: Parameters<typeof updateProfileIdentity>[2],
        proof?: string
      ) => updateProfileIdentity(entry.id, { value }, who, proof)
      const saved =
        entry.kind === "github"
          ? await save()
          : await withConfirmation("profile:address", save)
      setOpen(null)
      toast.success(
        saved.verified
          ? t(msg("Nothing changed."))
          : t(msg("Changed. It is unverified until you prove it again."))
      )
    })

  const add = (input: {
    kind: ProfileIdentityKind
    network: string
    value: string
    public: boolean
  }) =>
    run("add", t(msg("Couldn't add this account")), async () => {
      const save = (
        who?: Parameters<typeof addProfileIdentity>[1],
        proof?: string
      ) => addProfileIdentity(input, who, proof)
      const saved =
        input.kind === "github"
          ? await save()
          : await withConfirmation("profile:address", save)
      setAdding(false)
      // The next step is to prove it, so open that right away.
      if (saved.verifiable && saved.kind !== "github")
        setOpen({ id: saved.id, panel: "verify" })
      toast.success(t(msg("Added to your profile as unverified.")))
    })

  const proved = () => {
    setOpen(null)
    toast.success(t(msg("Address verified.")))
  }

  const toggle = (id: string, panel: "verify" | "change" | "remove") => {
    setError(null)
    setOpen((current) =>
      current?.id === id && current.panel === panel ? null : { id, panel }
    )
  }

  return (
    <SettingsGroup
      class="profile-accounts"
      title={<T>Accounts and addresses</T>}
      description={
        <T>
          Your GitHub account and wallet addresses. Anyone can claim an address,
          so Verified appears only after you prove that it is yours. Changes
          here save right away.
        </T>
      }
    >
      <div class="space-y-4 p-4" data-profile-identities>
        <Show when={query.isError}>
          <div role="alert" class="space-y-2">
            <p class="text-sm">
              <T>Couldn't load your accounts.</T>
            </p>
            <Button
              variant="outline"
              class="min-h-11"
              onClick={() => void query.refetch()}
            >
              <T>Try again</T>
            </Button>
          </div>
        </Show>

        <Show when={entries().length > 0}>
          <ul
            class="divide-y divide-border"
            aria-label={t(msg("Accounts on your profile"))}
          >
            <For each={entries()} keyed={(entry) => entry.id}>
              {(entry) => {
                const label = () => kindLabel(entry().kind, entry().network, t)
                const panel = () => {
                  const current = open()
                  return current?.id === entry().id ? current.panel : null
                }
                return (
                  <li
                    class="space-y-3 py-4 first:pt-0 last:pb-0"
                    data-identity-kind={entry().kind}
                    data-identity-verified={entry().verified ? "true" : "false"}
                  >
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-sm font-medium">{label()}</span>
                      <Show
                        when={entry().verified}
                        fallback={
                          <Badge variant="outline" class="border-dashed">
                            <T>Unverified</T>
                          </Badge>
                        }
                      >
                        <Badge variant="success">
                          <Check aria-hidden="true" />
                          <T>Verified</T>
                        </Badge>
                      </Show>
                      <label class="ml-auto flex min-h-11 items-center gap-2 text-sm">
                        <Show when={entry().public} fallback={<T>Only you</T>}>
                          <T>Public</T>
                        </Show>
                        <Toggle
                          checked={entry().public}
                          disabled={busy() !== null}
                          aria-label={t(
                            msg("Show {{account}} on your public profile"),
                            { account: label() }
                          )}
                          onChange={(next) => void setPublic(entry(), next)}
                        />
                      </label>
                    </div>
                    <div class="flex items-start gap-1">
                      <p class="min-w-0 flex-1 font-mono text-sm break-all">
                        <Show when={entry().url} fallback={entry().value}>
                          {(url) => (
                            <a
                              href={url()}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="text-link hover:text-link/90"
                            >
                              {entry().value}
                            </a>
                          )}
                        </Show>
                      </p>
                      <CopyButton
                        text={entry().value}
                        label={t(msg("Copy {{account}}"), { account: label() })}
                      />
                    </div>
                    <p class="text-xs text-muted-foreground">
                      <EntryStatus entry={entry()} />
                    </p>
                    <div class="flex flex-wrap items-center gap-2">
                      <Show when={!entry().verified && entry().verifiable}>
                        <Button
                          size="sm"
                          class="min-h-11"
                          disabled={busy() !== null}
                          aria-expanded={
                            panel() === "verify" ? "true" : "false"
                          }
                          onClick={() =>
                            entry().kind === "github"
                              ? void verifyGitHub(entry().id, entry().public)
                              : toggle(entry().id, "verify")
                          }
                        >
                          <Show
                            when={entry().kind === "github"}
                            fallback={<T>Verify</T>}
                          >
                            <GitHubMark />
                            <T>Verify with GitHub</T>
                          </Show>
                        </Button>
                      </Show>
                      <Button
                        variant="outline"
                        size="sm"
                        class="min-h-11"
                        disabled={busy() !== null}
                        aria-expanded={panel() === "change" ? "true" : "false"}
                        onClick={() => toggle(entry().id, "change")}
                      >
                        <T>Change</T>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        class="min-h-11"
                        disabled={busy() !== null}
                        aria-expanded={panel() === "remove" ? "true" : "false"}
                        onClick={() => toggle(entry().id, "remove")}
                      >
                        <T>Remove</T>
                      </Button>
                    </div>
                    <Show when={error()?.at === entry().id && error()}>
                      {(shown) => (
                        <p role="alert" class="text-sm text-destructive">
                          {shown().text}
                        </p>
                      )}
                    </Show>
                    <Switch>
                      <Match when={panel() === "verify"}>
                        <VerifyWallet
                          entry={entry()}
                          onProved={proved}
                          refresh={refresh}
                        />
                      </Match>
                      <Match when={panel() === "change"}>
                        <ChangeValue
                          entry={entry()}
                          busy={busy() !== null}
                          onSave={(value) => void change(entry(), value)}
                        />
                      </Match>
                      <Match when={panel() === "remove"}>
                        <div class="flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-3">
                          <p class="min-w-0 flex-1 text-sm">
                            <T>Remove this from your profile?</T>
                          </p>
                          <Button
                            variant="destructive"
                            size="sm"
                            class="min-h-11"
                            disabled={busy() !== null}
                            onClick={() => void remove(entry())}
                          >
                            <T>Remove</T>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            class="min-h-11"
                            onClick={() => setOpen(null)}
                          >
                            <T>Keep</T>
                          </Button>
                        </div>
                      </Match>
                    </Switch>
                  </li>
                )
              }}
            </For>
          </ul>
        </Show>

        <Show
          when={adding()}
          fallback={
            <Button
              variant="outline"
              class="min-h-11"
              disabled={query.isPending}
              onClick={() => {
                setError(null)
                setAdding(true)
              }}
            >
              <Plus class="h-4 w-4" />
              <T>Add account or address</T>
            </Button>
          }
        >
          <AddIdentity
            hasGitHub={hasGitHub()}
            busy={busy() !== null}
            error={error()?.at === "add" ? error()!.text : ""}
            onAdd={(input) => void add(input)}
            onGitHub={(isPublic) => void verifyGitHub("add", isPublic)}
            onCancel={() => setAdding(false)}
          />
        </Show>

        <Show when={history().length > 0}>
          <details class="text-sm">
            <summary class="flex min-h-11 cursor-pointer items-center text-muted-foreground">
              <T>Change history</T>
            </summary>
            <ul class="space-y-2 pt-1">
              <For each={history()}>
                {(event) => (
                  <li class="text-xs text-muted-foreground">
                    <HistoryLine event={event} />
                  </li>
                )}
              </For>
            </ul>
          </details>
        </Show>
      </div>
    </SettingsGroup>
  )
}

/** The button next to it already says GitHub. */
function GitHubMark() {
  return (
    <span aria-hidden="true" class="inline-flex">
      <SiGithub class="h-4 w-4" />
    </span>
  )
}

function CopyButton(props: { text: string; label: string }) {
  const [copied, setCopied] = createSignal(false)
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      class="-my-2.5 min-h-11 min-w-11 shrink-0"
      aria-label={props.label}
      onClick={() => {
        void copyTextToClipboard(props.text).then((ok) => {
          if (!ok) return
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        })
      }}
    >
      <Show when={copied()} fallback={<Copy class="h-4 w-4" />}>
        <Check class="h-4 w-4" />
      </Show>
    </Button>
  )
}

function EntryStatus(props: { entry: ProfileIdentity }) {
  const t = useT()
  const parts = () => {
    const e = props.entry
    const dated = e.changedAt
      ? t(msg("Changed {{date}}"), { date: shortDate(e.changedAt) })
      : t(msg("Added {{date}}"), { date: shortDate(e.addedAt) })
    if (e.verified)
      return [
        e.kind === "github"
          ? t(msg("Proved with your GitHub sign-in"))
          : t(msg("Proved with a signature")),
        dated,
      ]
    return [
      t(msg("Added by you, not proved")),
      e.verifiable ? "" : t(msg("Ditto can't verify this kind yet")),
      dated,
    ]
  }
  return <>{parts().filter(Boolean).join(" · ")}</>
}

function HistoryLine(props: { event: ProfileIdentityEvent }) {
  const t = useT()
  const text = () => {
    const e = props.event
    const values = {
      account: kindLabel(e.kind, e.network, t),
      value: e.value,
      previous: e.previousValue ?? "",
    }
    switch (e.action) {
      case "added":
        return t(msg("{{account}} added: {{value}}"), values)
      case "changed":
        return t(
          msg("{{account}} changed from {{previous}} to {{value}}"),
          values
        )
      case "verified":
        return t(msg("{{account}} verified: {{value}}"), values)
      case "unverified":
        return t(msg("{{account}} no longer verified: {{value}}"), values)
      case "shown":
        return t(msg("{{account}} made public: {{value}}"), values)
      case "hidden":
        return t(msg("{{account}} made private: {{value}}"), values)
      default:
        return t(msg("{{account}} removed: {{value}}"), values)
    }
  }
  return (
    <>
      <time datetime={props.event.at}>{shortDate(props.event.at)}</time>
      {" · "}
      <span class="break-all">{text()}</span>
    </>
  )
}

const addressField = {
  autocomplete: "off",
  autocapitalize: "off",
  autocorrect: "off",
  spellcheck: false,
} as const

function AddIdentity(props: {
  hasGitHub: boolean
  busy: boolean
  error: string
  onAdd: (input: {
    kind: ProfileIdentityKind
    network: string
    value: string
    public: boolean
  }) => void
  onGitHub: (isPublic: boolean) => void
  onCancel: () => void
}) {
  const t = useT()
  const id = createUniqueId()
  const kinds = () =>
    PROFILE_IDENTITY_KINDS.filter((k) => k !== "github" || !props.hasGitHub)
  const [picked, setPicked] = createSignal<ProfileIdentityKind | null>(null)
  const kind = () => picked() ?? kinds()[0]!
  const [network, setNetwork] = createSignal("")
  const [value, setValue] = createSignal("")
  const [isPublic, setIsPublic] = createSignal(true)
  const [typing, setTyping] = createSignal(false)
  const github = () => kind() === "github"
  const ready = () =>
    value().trim() !== "" && (kind() !== "other" || network().trim() !== "")
  return (
    <form
      class="space-y-4 rounded-md border border-border p-4"
      aria-label={t(msg("Add account or address"))}
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready() || props.busy) return
        props.onAdd({
          kind: kind(),
          network: network().trim(),
          value: value().trim(),
          public: isPublic(),
        })
      }}
    >
      <div class="space-y-2">
        <Label id={`${id}-kind`} class="block">
          <T>Type</T>
        </Label>
        <ThemedSelect
          aria-labelledby={`${id}-kind`}
          class="min-h-11"
          value={kind()}
          disabled={props.busy}
          options={kinds().map((k) => ({
            value: k,
            label: kindLabel(k, undefined, t),
          }))}
          onChange={(next) => {
            setPicked(next)
            setValue("")
            setTyping(false)
          }}
        />
      </div>

      <label class="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span>
          <T>Show on your public profile</T>
          <Show when={!github()}>
            <span class="block text-xs text-muted-foreground">
              <T>
                Anyone who sees an address can look up its balance and history.
              </T>
            </span>
          </Show>
        </span>
        <Toggle
          checked={isPublic()}
          disabled={props.busy}
          aria-label={t(msg("Show on your public profile"))}
          onChange={setIsPublic}
        />
      </label>

      <Show when={github()}>
        <div class="space-y-2">
          <Button
            type="button"
            class="min-h-11 w-full"
            disabled={props.busy}
            onClick={() => props.onGitHub(isPublic())}
          >
            <Show when={props.busy} fallback={<GitHubMark />}>
              <Loader2 class="h-4 w-4 animate-spin" />
            </Show>
            <T>Sign in with GitHub</T>
          </Button>
          <p class="text-xs text-muted-foreground">
            <T>
              Adds your account as verified. It also becomes a way to sign in to
              Ditto.
            </T>
          </p>
          <Show when={!typing()}>
            <Button
              type="button"
              variant="ghost"
              class="min-h-11"
              disabled={props.busy}
              onClick={() => setTyping(true)}
            >
              <T>Enter a username without verifying</T>
            </Button>
          </Show>
        </div>
      </Show>

      <Show when={kind() === "other"}>
        <div class="space-y-2">
          <Label class="block" for={`${id}-network`}>
            <T>Network</T>
          </Label>
          <Input
            id={`${id}-network`}
            class="h-11"
            maxlength={40}
            value={network()}
            disabled={props.busy}
            onInput={(e) => setNetwork(e.currentTarget.value)}
          />
        </div>
      </Show>

      <Show when={!github() || typing()}>
        <div class="space-y-2">
          <Label class="block" for={`${id}-value`}>
            <Show when={github()} fallback={<T>Address</T>}>
              <T>GitHub username</T>
            </Show>
          </Label>
          <Input
            id={`${id}-value`}
            class="h-11 font-mono text-sm"
            value={value()}
            disabled={props.busy}
            onInput={(e) => setValue(e.currentTarget.value)}
            {...addressField}
          />
          <Show when={!github()}>
            <p class="text-xs text-muted-foreground">
              <T>
                Enter the public address. Ditto never needs your seed phrase or
                private key.
              </T>
            </p>
          </Show>
        </div>
      </Show>

      <Show when={props.error}>
        <p role="alert" class="text-sm text-destructive">
          {props.error}
        </p>
      </Show>

      <div class="flex flex-wrap gap-2">
        <Show when={!github() || typing()}>
          <Button
            type="submit"
            class="min-h-11"
            disabled={props.busy || !ready()}
          >
            <Show when={props.busy}>
              <Loader2 class="h-4 w-4 animate-spin" />
            </Show>
            <T>Add as unverified</T>
          </Button>
        </Show>
        <Button
          type="button"
          variant="outline"
          class="min-h-11"
          disabled={props.busy}
          onClick={props.onCancel}
        >
          <T>Cancel</T>
        </Button>
      </div>
    </form>
  )
}

function ChangeValue(props: {
  entry: ProfileIdentity
  busy: boolean
  onSave: (value: string) => void
}) {
  const id = createUniqueId()
  const [value, setValue] = createSignal("")
  const ready = () => {
    const next = value().trim()
    return next !== "" && next !== props.entry.value
  }
  return (
    <form
      class="space-y-3 rounded-md bg-muted/60 p-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready() && !props.busy) props.onSave(value().trim())
      }}
    >
      <Label class="block" for={id}>
        <Show
          when={props.entry.kind === "github"}
          fallback={<T>New address</T>}
        >
          <T>New GitHub username</T>
        </Show>
      </Label>
      <Input
        id={id}
        class="h-11 font-mono text-sm"
        value={value()}
        disabled={props.busy}
        onInput={(e) => setValue(e.currentTarget.value)}
        {...addressField}
      />
      <p class="text-xs text-muted-foreground">
        <T>
          The new one starts as unverified. People who see your profile also see
          the date it changed.
        </T>
      </p>
      <Button
        type="submit"
        size="sm"
        class="min-h-11"
        disabled={props.busy || !ready()}
      >
        <T>Save change</T>
      </Button>
    </form>
  )
}

/** Proves an address: with a browser wallet, or signed somewhere else. */
function VerifyWallet(props: {
  entry: ProfileIdentity
  onProved: () => void
  refresh: () => Promise<void>
}) {
  const t = useT()
  const id = createUniqueId()
  const [challenge, setChallenge] =
    createSignal<ProfileIdentityChallenge | null>(null)
  const [pasted, setPasted] = createSignal("")
  const [cryptoType, setCryptoType] = createSignal<"sr25519" | "ed25519">(
    "sr25519"
  )
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const bittensor = () => isBittensorKind(props.entry.kind)

  const run = async (action: () => Promise<void>) => {
    if (busy()) return
    setBusy(true)
    setError("")
    try {
      await action()
    } catch (caught) {
      const ue = toUserFacingError(caught, t, {
        operation: t(msg("Couldn't verify this address")),
      })
      console.warn("[profile accounts]", ue.referenceId ?? "", ue.technical)
      setError(`${ue.title}. ${ue.message}`)
      if (ue.code === "profile_account_challenge_gone") {
        setChallenge(null)
        setPasted("")
      }
    } finally {
      setBusy(false)
    }
  }

  const prove = async (proof: WalletProof) => {
    await verifyProfileIdentity(props.entry.id, proof)
    await props.refresh()
    props.onProved()
  }

  const withBrowser = () =>
    run(async () => {
      // Also replaces a message shown for signing elsewhere.
      const fresh = await createProfileIdentityChallenge(props.entry.id)
      setChallenge((shown) => (shown ? fresh : null))
      await prove(await signInBrowserWallet(props.entry, fresh.message))
    })

  const showMessage = () =>
    run(async () => {
      setChallenge(await createProfileIdentityChallenge(props.entry.id))
      setPasted("")
    })

  const submit = () =>
    run(async () => {
      const signature = readPastedSignature(props.entry, pasted())
      await prove(
        bittensor() ? { signature, cryptoType: cryptoType() } : { signature }
      )
    })

  return (
    <div
      class="space-y-4 rounded-md bg-muted/60 p-3"
      data-testid="profile-verify-wallet"
    >
      <p class="text-sm">
        <T>
          Sign a one-time message with the key of this address. It makes no
          transaction and costs nothing. Ditto never asks for your seed phrase
          or private key.
        </T>
      </p>
      <div class="flex flex-wrap gap-2">
        <Show when={browserWalletAvailable(props.entry.kind)}>
          <Button
            type="button"
            class="min-h-11"
            disabled={busy()}
            onClick={() => void withBrowser()}
          >
            <Wallet class="h-4 w-4" />
            <T>Sign with browser wallet</T>
          </Button>
        </Show>
        <Show when={!challenge()}>
          <Button
            type="button"
            variant="outline"
            class="min-h-11"
            disabled={busy()}
            onClick={() => void showMessage()}
          >
            <Show when={busy()}>
              <Loader2 class="h-4 w-4 animate-spin" />
            </Show>
            <T>Sign somewhere else</T>
          </Button>
        </Show>
      </div>
      <Show when={challenge()}>
        {(current) => (
          <form
            class="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (pasted().trim()) void submit()
            }}
          >
            <CodeBlock
              title={t(msg("Message to sign"))}
              copyLabel={t(msg("Copy message"))}
              text={current().message}
            />
            <Show when={bittensor()}>
              <CodeBlock
                title={t(msg("Or run this with btcli, also offline"))}
                copyLabel={t(msg("Copy command"))}
                text={profileSignCommand(props.entry.kind, current().message)}
              />
            </Show>
            <p class="text-xs text-muted-foreground">
              {t(msg("Works once, until {{time}}."), {
                time: new Date(current().expiresAt).toLocaleTimeString(
                  undefined,
                  { hour: "numeric", minute: "2-digit" }
                ),
              })}
            </p>
            <Show when={bittensor()}>
              <div class="space-y-2">
                <Label id={`${id}-type`} class="block">
                  <T>Key type</T>
                </Label>
                <ThemedSelect
                  aria-labelledby={`${id}-type`}
                  class="min-h-11"
                  value={cryptoType()}
                  disabled={busy()}
                  options={[
                    { value: "sr25519", label: t(msg("sr25519 (usual)")) },
                    { value: "ed25519", label: "ed25519" },
                  ]}
                  onChange={setCryptoType}
                />
              </div>
            </Show>
            <div class="space-y-2">
              <Label class="block" for={`${id}-signature`}>
                <T>Signature</T>
              </Label>
              <Textarea
                id={`${id}-signature`}
                class="font-mono text-xs"
                value={pasted()}
                spellcheck={false}
                disabled={busy()}
                onInput={(e) => setPasted(e.currentTarget.value)}
              />
            </div>
            <Button
              type="submit"
              class="min-h-11"
              disabled={busy() || !pasted().trim()}
            >
              <Show when={busy()}>
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
              <T>Check signature</T>
            </Button>
          </form>
        )}
      </Show>
      <Show when={error()}>
        <p role="alert" class="text-sm text-destructive">
          {error()}
        </p>
      </Show>
    </div>
  )
}

function CodeBlock(props: { title: string; copyLabel: string; text: string }) {
  return (
    <div class="space-y-1.5">
      <p class="text-sm font-medium">{props.title}</p>
      <div class="flex items-start gap-1 rounded-md border border-border bg-background p-3">
        <code class="min-w-0 flex-1 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
          {props.text}
        </code>
        <CopyButton text={props.text} label={props.copyLabel} />
      </div>
    </div>
  )
}
