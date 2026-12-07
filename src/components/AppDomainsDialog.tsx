import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  RefreshCw,
  Trash2,
} from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import {
  addAppDomain,
  type AppDomain,
  type AppDomainRecord,
  appDomainsQueryKey,
  type AppDomainTarget,
  checkAppDomain,
  listAppDomains,
  parseDomainInput,
  removeAppDomain,
} from "@/api/appDomains"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { msg, T, useT, Var } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"

interface AppDomainsDialogProps {
  open: boolean
  onClose: () => void
  /** null while closed; captured when the dialog was opened. */
  target: AppDomainTarget | null
  projectName: string
}

/**
 * Publish a Ditto Code app on <name>.heyditto.app or a domain the person
 * owns (DITTO-3548). Only rendered behind the app_custom_domains flag.
 */
export default function AppDomainsDialog(props: AppDomainsDialogProps) {
  const t = useT()
  const queryClient = useQueryClient()
  const [input, setInput] = createSignal("")
  const [busy, setBusy] = createSignal<string | null>(null)

  const domainsQuery = useQuery(() => {
    const target = props.target
    return {
      queryKey: target
        ? appDomainsQueryKey(target)
        : (["app-domains", "closed"] as const),
      queryFn: () => listAppDomains(target as AppDomainTarget),
      enabled: props.open && target !== null,
      staleTime: 10_000,
    }
  })
  const data = () => queryData(domainsQuery)
  const domains = () => data()?.domains ?? []
  const platformDomain = () => data()?.platformDomain ?? "heyditto.app"

  const refresh = () => {
    const target = props.target
    if (target) {
      void queryClient.invalidateQueries({
        queryKey: appDomainsQueryKey(target),
      })
    }
  }

  const run = async (
    key: string,
    operation: string,
    work: () => Promise<unknown>
  ) => {
    if (busy()) return
    setBusy(key)
    try {
      await work()
      refresh()
    } catch (err) {
      notifyError(err, t, { operation, where: "App domains" })
    } finally {
      setBusy(null)
    }
  }

  const add = (event: SubmitEvent) => {
    event.preventDefault()
    const target = props.target
    const request = parseDomainInput(input(), platformDomain())
    if (!target || !request) return
    void run("add", t(msg("Couldn't add the domain")), async () => {
      const added = await addAppDomain(target, request)
      setInput("")
      toast.success(
        added.status === "active"
          ? t(msg("{{host}} is live"), { host: added.hostname })
          : t(msg("Added {{host}}. Set the DNS records below, then check."), {
              host: added.hostname,
            })
      )
    })
  }

  const check = (domain: AppDomain) => {
    const target = props.target
    if (!target) return
    void run(
      `check:${domain.id}`,
      t(msg("Couldn't check the domain")),
      async () => {
        const updated = await checkAppDomain(target, domain.id)
        if (updated.status === "active") {
          toast.success(t(msg("{{host}} is live"), { host: updated.hostname }))
        }
      }
    )
  }

  const remove = (domain: AppDomain) => {
    const target = props.target
    if (!target) return
    void run(`remove:${domain.id}`, t(msg("Couldn't remove the domain")), () =>
      removeAppDomain(target, domain.id)
    )
  }

  const copy = async (value: string) => {
    if (await copyTextToClipboard(value)) {
      toast.success(t(msg("Copied")))
    } else {
      toast.error(
        t(msg("Couldn't copy. Select the text and copy it manually."))
      )
    }
  }

  const preview = () => {
    const parsed = parseDomainInput(input(), platformDomain())
    if (!parsed) return ""
    return "subdomain" in parsed
      ? `https://${parsed.subdomain}.${platformDomain()}`
      : `https://${parsed.hostname}`
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (open) return
        // A draft typed for one app must not be submitted to the next app
        // this dialog opens for.
        setInput("")
        props.onClose()
      }}
    >
      <DialogContent class="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader class="text-left">
          <DialogTitle>
            <T>Custom domains</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Choose a free <Var>{platformDomain()}</Var> address for{" "}
              <Var>{props.projectName}</Var>, or connect a domain you own.
            </T>
          </DialogDescription>
        </DialogHeader>

        <form class="space-y-2" onSubmit={add}>
          <label class="text-sm font-medium" for="app-domain-input">
            <T>Name or domain</T>
          </label>
          <div class="flex gap-2">
            <Input
              id="app-domain-input"
              class="min-w-0 flex-1"
              value={input()}
              onInput={(event) => setInput(event.currentTarget.value)}
              placeholder={t(msg("my-app or app.example.com"))}
              autocomplete="off"
              spellcheck={false}
              aria-describedby="app-domain-preview"
            />
            <Button
              type="submit"
              disabled={!preview() || busy() !== null}
              class="min-h-11 md:min-h-9"
            >
              <T>Add</T>
            </Button>
          </div>
          <p
            id="app-domain-preview"
            class="min-h-5 text-xs text-muted-foreground"
          >
            <Show when={preview()}>{(url) => url()}</Show>
          </p>
        </form>

        <Show
          when={!domainsQuery.isError}
          fallback={
            <p role="status" class="text-sm text-muted-foreground">
              <T>Domains could not be loaded. Close and try again.</T>
            </p>
          }
        >
          <Show when={data() && !data()?.edgeConfigured}>
            <p class="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <T>
                <Var>{platformDomain()}</Var> addresses work now. Domains you
                own can be verified, but cannot go live until secure connections
                for custom domains are switched on.
              </T>
            </p>
          </Show>
          <ul class="space-y-3" aria-label={t(msg("Domains"))}>
            <For each={domains()} keyed={(domain) => domain.id}>
              {(domain) => (
                <li class="space-y-3 rounded-lg border border-border p-3">
                  <div class="flex items-start gap-2">
                    <Globe class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <div class="min-w-0 flex-1">
                      <Show
                        when={domain().status === "active"}
                        fallback={
                          <span class="select-text break-all text-sm font-medium">
                            {domain().hostname}
                          </span>
                        }
                      >
                        <a
                          href={domain().url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex max-w-full items-center gap-1 break-all text-sm font-medium hover:underline"
                        >
                          {domain().hostname}
                          <ExternalLink class="h-3 w-3 shrink-0" />
                        </a>
                      </Show>
                      <StatusBadge status={domain().status} />
                    </div>
                    <Show
                      when={
                        domain().kind === "custom" &&
                        domain().status !== "active"
                      }
                    >
                      <Button
                        size="sm"
                        variant="outline"
                        class="min-h-11 md:min-h-8"
                        disabled={busy() !== null}
                        onClick={() => check(domain())}
                      >
                        <RefreshCw
                          class={`h-3.5 w-3.5 ${busy() === `check:${domain().id}` ? "animate-spin" : ""}`}
                        />
                        <T>Check</T>
                      </Button>
                    </Show>
                    <Button
                      size="sm"
                      variant="ghost"
                      class="min-h-11 min-w-11 md:min-h-8 md:min-w-8"
                      disabled={busy() !== null}
                      aria-label={t(msg("Remove {{host}}"), {
                        host: domain().hostname,
                      })}
                      onClick={() => remove(domain())}
                    >
                      <Trash2 class="h-4 w-4" />
                    </Button>
                  </div>

                  <Show when={domain().lastError}>
                    {(problem) => (
                      <p role="status" class="text-xs text-muted-foreground">
                        {problem()}
                      </p>
                    )}
                  </Show>

                  <Show
                    when={
                      domain().kind === "custom" && domain().status !== "active"
                    }
                  >
                    <div class="space-y-2">
                      <p class="text-xs font-medium">
                        <T>Add these records at your DNS provider</T>
                      </p>
                      <For
                        each={domain().records}
                        keyed={(record) => `${record.type}:${record.name}`}
                      >
                        {(record) => (
                          <RecordRow record={record()} onCopy={copy} />
                        )}
                      </For>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          If your domain is on Cloudflare, set the CNAME to DNS
                          only (grey cloud) so the certificate can be issued.
                        </T>
                      </p>
                    </div>
                  </Show>
                </li>
              )}
            </For>
          </ul>
          <Show when={data() && domains().length === 0}>
            <p class="text-sm text-muted-foreground">
              <T>No domains yet.</T>
            </p>
          </Show>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function StatusBadge(props: { status: AppDomain["status"] }) {
  return (
    <span class="mt-1 block">
      <Show
        when={props.status === "active"}
        fallback={
          <Badge variant="secondary">
            <Show
              when={props.status === "provisioning"}
              fallback={<T>Waiting for DNS</T>}
            >
              <T>Issuing certificate</T>
            </Show>
          </Badge>
        }
      >
        <Badge variant="success">
          <T>Live</T>
        </Badge>
      </Show>
    </span>
  )
}

function RecordRow(props: {
  record: AppDomainRecord
  onCopy: (value: string) => void
}) {
  const t = useT()
  return (
    <div class="rounded-md bg-muted/40 p-2 text-xs">
      <div class="mb-1 flex items-center gap-2">
        <span class="rounded bg-background px-1.5 py-0.5 font-mono">
          {props.record.type}
        </span>
        <Show when={props.record.verified}>
          <span class="inline-flex items-center gap-1 text-[var(--status-positive)]">
            <Check class="h-3 w-3" />
            <T>Found</T>
          </span>
        </Show>
      </div>
      <dl class="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1">
        <dt class="text-muted-foreground">
          <T>Name</T>
        </dt>
        <dd class="min-w-0 break-all font-mono">{props.record.name}</dd>
        <CopyButton
          label={t(msg("Copy name"))}
          onClick={() => props.onCopy(props.record.name)}
        />
        <dt class="text-muted-foreground">
          <T>Value</T>
        </dt>
        <dd class="min-w-0 break-all font-mono">{props.record.value}</dd>
        <CopyButton
          label={t(msg("Copy value"))}
          onClick={() => props.onCopy(props.record.value)}
        />
      </dl>
      <Show when={props.record.note}>
        {(note) => <p class="mt-1 text-muted-foreground">{note()}</p>}
      </Show>
    </div>
  )
}

function CopyButton(props: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      class="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2"
      aria-label={props.label}
      onClick={() => props.onClick()}
    >
      <Copy class="h-3.5 w-3.5" />
    </button>
  )
}
