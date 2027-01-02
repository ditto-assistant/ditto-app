import { useAuth } from "@/hooks/useAuth"
import { useNavigate, useParams } from "@solidjs/router"
import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js"
import {
  type AccountExport,
  AccountExportSchema,
  mintAccountExportTicket,
} from "@/api/accountExports"
import { AlertTriangle, Download, Loader2 } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { formatBytes } from "@/components/modals/Settings/passport/formatters"
import { msg, T, useT, Var } from "@/i18n"
import {
  accountExportLinkToken,
  claimAccountExportLinkToken,
  forgetAccountExportLinkToken,
} from "@/lib/accountExportLink"
import { accountExportRefusalMessage } from "@/lib/accountExportErrors"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

const WHERE = "Full export download page"

// The archive's categories, in the order the README lists them.
const CATEGORY_LABELS: Record<string, string> = {
  account: msg("Account, settings and consent"),
  graphs: msg("Memory spaces: memories, subjects, links and facts"),
  threads: msg("Chats"),
  todos: msg("To-dos"),
  files: msg("Your files: uploads, attachments, artifacts and images"),
  connectors: msg("Connected chat apps: messages and contacts"),
  automations: msg("Automations, recipes and workflows"),
  router: msg("Ditto Router endpoints and traces"),
  feedback: msg("Feedback you sent"),
  billing: msg("Billing receipts"),
}

function formatWhen(iso: string | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

/**
 * Where the full-export email lands (/account-export/:id). The route captured
 * the email's link secret before sign-in (captureAccountExportLinkToken); this
 * page, signed in as the account that asked, exchanges it for a one-time
 * download URL and navigates there, which starts the download.
 */
export default function AccountExportDownload() {
  const t = useT()
  const params = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user } = useAuth()
  const id = () => params.id ?? ""
  const query = useDittoQuery({
    queryKey: () => ["account-export", id()],
    url: () => `/api/v5/account/exports/${encodeURIComponent(id())}`,
    schema: AccountExportSchema,
    enabled: () => id() !== "",
    staleTime: 0,
    retry: false,
  })
  const [downloading, setDownloading] = createSignal(false)
  const [started, setStarted] = createSignal(false)
  const [downloadError, setDownloadError] = createSignal<string | null>(null)

  const exp = () => queryData(query)
  const uid = () => user()?.uid ?? ""
  const token = () => accountExportLinkToken(id(), undefined, uid())
  // An export that expired or failed can never be downloaded again, so its
  // link secret has no further use in this tab. A ready export keeps it: the
  // link works as often as needed until it expires.
  createEffect(
    () => ({ id: id(), status: exp()?.status, uid: uid() }),
    ({ id, status, uid }) => {
      if (status === "expired" || status === "failed") {
        forgetAccountExportLinkToken(id, undefined, uid)
      } else if (status) claimAccountExportLinkToken(id, uid)
    }
  )
  const loadError = () => {
    if (!query.isError || exp()) return null
    return (
      accountExportRefusalMessage(query.error, t) ??
      toUserFacingError(query.error, t, {
        operation: t(msg("Couldn't open your export")),
      }).message
    )
  }

  const handleDownload = async () => {
    setDownloadError(null)
    setDownloading(true)
    try {
      const result = await mintAccountExportTicket(id(), token())
      if (result.err || !result.ok) {
        const err = result.err ?? new Error("No download URL returned")
        const refusal = accountExportRefusalMessage(err, t)
        if (refusal) {
          setDownloadError(refusal)
          return
        }
        notifyError(err, t, {
          operation: t(msg("Couldn't start the download")),
          where: WHERE,
        })
        return
      }
      setStarted(true)
      // The ticket URL answers with Content-Disposition: attachment, so the
      // browser saves the file and this page stays where it is.
      window.location.assign(result.ok.url)
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Couldn't start the download")),
        where: WHERE,
      })
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-lg">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Download class="h-5 w-5" aria-hidden="true" />
            <T>Your Ditto data export</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Show
            when={!query.isPending || query.isError}
            fallback={
              <div class="space-y-2" aria-busy="true">
                <Skeleton class="h-4 w-3/4" />
                <Skeleton class="h-4 w-1/2" />
              </div>
            }
          >
            <Show when={loadError()}>
              {(message) => (
                <p role="alert" class="flex gap-2 text-sm text-foreground">
                  <AlertTriangle
                    class="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{message()}</span>
                </p>
              )}
            </Show>
            <Show when={exp()}>
              {(e) => (
                <ExportDetails
                  export={e()}
                  hasToken={token() !== ""}
                  downloading={downloading()}
                  started={started()}
                  error={downloadError()}
                  onDownload={() => void handleDownload()}
                />
              )}
            </Show>
          </Show>
          <Button variant="outline" onClick={() => navigate("/")}>
            <T>Go to Ditto</T>
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}

function ExportDetails(props: {
  export: AccountExport
  hasToken: boolean
  downloading: boolean
  started: boolean
  error: string | null
  onDownload: () => void
}) {
  const t = useT()
  const categories = () =>
    Object.keys(CATEGORY_LABELS).filter(
      (c) => props.export.summary?.categories?.[c] !== undefined
    )
  const skipped = () =>
    (props.export.summary?.skipped ?? []).reduce(
      (n, s) => n + Math.max(1, s.count ?? 0),
      0
    )

  return (
    <Switch>
      <Match when={props.export.status === "ready"}>
        <div class="space-y-3 text-sm">
          <p>
            <T>
              Prepared <Var>{formatWhen(props.export.readyAt)}</Var>. The link
              works until <Var>{formatWhen(props.export.expiresAt)}</Var>.
            </T>
            <Show when={props.export.sizeBytes}>
              {(size) => (
                <>
                  {" "}
                  <T>
                    Size: <Var>{formatBytes(size())}</Var>.
                  </T>
                </>
              )}
            </Show>
          </p>
          <Show when={categories().length > 0}>
            <div>
              <p class="font-medium text-foreground">
                <T>What's included</T>
              </p>
              <ul class="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                <For each={categories()}>
                  {(c) => <li>{t(CATEGORY_LABELS[c])}</li>}
                </For>
              </ul>
            </div>
          </Show>
          <Show when={skipped() > 0}>
            <p class="text-muted-foreground">
              <T>
                A few items couldn't be included. The README in the download
                lists them and why.
              </T>
            </p>
          </Show>
          <Show
            when={props.hasToken}
            fallback={
              <p role="status" class="text-muted-foreground">
                <T>
                  To download, open the link from your export email on this
                  device. For your security the download needs that link and
                  this account.
                </T>
              </p>
            }
          >
            <Button
              onClick={props.onDownload}
              disabled={props.downloading}
              aria-busy={props.downloading ? "true" : "false"}
              class="min-h-11"
            >
              <Show
                when={props.downloading}
                fallback={
                  <span class="inline-flex items-center gap-2">
                    <Download class="h-4 w-4" aria-hidden="true" />
                    <T>Download your data</T>
                  </span>
                }
              >
                <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                <T>Preparing download…</T>
              </Show>
            </Button>
            <Show when={props.started}>
              <p role="status" class="text-muted-foreground">
                <T>
                  Your download should start now. If it doesn't, press Download
                  again.
                </T>
              </p>
            </Show>
          </Show>
          <Show when={props.error}>
            {(message) => (
              <p role="alert" class="flex gap-2 text-foreground">
                <AlertTriangle
                  class="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{message()}</span>
              </p>
            )}
          </Show>
        </div>
      </Match>
      <Match when={props.export.status === "expired"}>
        <p class="text-sm" role="status">
          <T>
            This export has expired and was deleted. You can ask for a new one
            in Settings, under Export & backup.
          </T>
        </p>
      </Match>
      <Match when={props.export.status === "failed"}>
        <p class="text-sm" role="status">
          <T>
            This export didn't finish, so there's nothing to download. You can
            ask for a new one in Settings, under Export & backup.
          </T>
        </p>
      </Match>
      <Match when={true}>
        <p class="text-sm" role="status">
          <T>
            This export is still being prepared. We'll email you when it's
            ready.
          </T>
        </p>
      </Match>
    </Switch>
  )
}
