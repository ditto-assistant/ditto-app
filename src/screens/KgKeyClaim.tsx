import { useNavigate, useParams } from "@solidjs/router"
import { Check, Copy, KeyRound, Loader2, Pencil, XCircle } from "lucide-solid"
import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import type { KgKeyClaimResult } from "@/api/kgKeyClaims"
import GraphKeyToolEditor from "@/components/modals/Settings/GraphKeyToolEditor"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import CIInstructions from "@/components/modals/Settings/CIInstructions"
import { useMintGraphKey } from "@/hooks/useAppStore"
import { useAuth } from "@/hooks/useAuth"
import { useClaimKgKey, useKgKeyClaimPreview } from "@/hooks/useKgKeyClaim"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"

type ClaimState = "idle" | "claiming" | "success" | "error"

// A preview the owner can no longer redeem (expired, already used, cancelled).
// Keyed on status as well as `claimable`: the schema defaults a missing
// `claimable` to false, which must not hide the Claim button on a live link.
// An expired claim from a backend that predates the "expired" status still
// reads "pending" with claimable=false, so it counts as spent too.
function isSpentClaim(
  p: { appID: string; claimable: boolean; status: string } | undefined
): boolean {
  return !!p?.appID && !p.claimable && p.status !== "pending_human_verification"
}

// KgKeyClaim is the standalone landing page for an agent-native API key claim
// link (/kg/claim/:token). An agent created a dedicated graph and handed the
// owner this URL instead of a raw key; here the owner (after SSO) redeems it and
// the scoped key is minted + shown ONCE, with one-click copy / .env export. The
// secret is only ever seen here, never in the agent's output.
//
// The space itself already belongs to the account whose key created it; the
// link only mints a key. So when the link has expired or was already used
// (DITTO-2014), the owner is not stuck: the preview, which the backend returns
// only to that owner, still names the space, and the owner can mint a fresh key
// through the owner-scoped graph-key endpoint or manage/delete the space in
// Settings. Anyone else gets the preview's 404 and no recovery actions.
export default function KgKeyClaim() {
  const t = useT()
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const claim = useClaimKgKey()
  const mintFresh = useMintGraphKey()
  const token = () => params.token ?? ""
  const preview = useKgKeyClaimPreview(token)

  const [state, setState] = createSignal<ClaimState>("idle")
  const [errMsg, setErrMsg] = createSignal("")
  const [minted, setMinted] = createSignal<KgKeyClaimResult | null>(null)
  const [copiedKey, setCopiedKey] = createSignal(false)
  const [toolsOpen, setToolsOpen] = createSignal(true)

  const graphName = createMemo(
    () => queryData(preview)?.graphName ?? queryData(preview)?.appID ?? ""
  )
  const agentId = createMemo(() => queryData(preview)?.managedByAgentId ?? "")
  // The owner's preview loaded but the link can no longer be redeemed (expired
  // or already used). The space is still theirs: offer a fresh key instead of a
  // Claim button that can only fail.
  const linkSpent = createMemo(() => isSpentClaim(queryData(preview)))
  const mintedToolsLabel = createMemo(() => {
    const tools = minted()?.tools
    return tools && tools.length
      ? t(msg("{{count}} tools"), { count: tools.length })
      : t(msg("all tools"))
  })

  const onClaim = async () => {
    if (!user()?.uid) {
      setErrMsg(t(msg("Please sign in to claim this key.")))
      setState("error")
      return
    }
    setState("claiming")
    try {
      const res = await claim.mutate(token())
      setMinted(res ?? null)
      setToolsOpen(true)
      setState("success")
    } catch (err) {
      // The link may have expired while the page was open: re-read the
      // preview so an owner lands on the recovery view, not a dead end.
      const refreshed = await preview.refetch().catch(() => undefined)
      if (isSpentClaim(refreshed?.data)) {
        setState("idle")
        return
      }
      setErrMsg(
        err instanceof Error
          ? err.message
          : t(msg("This claim link is invalid, expired, or already used."))
      )
      setState("error")
    }
  }

  const onMintFresh = async () => {
    const appID = queryData(preview)?.appID
    if (!appID) return
    setErrMsg("")
    setState("claiming")
    try {
      const res = await mintFresh.mutate({
        appId: appID,
        name: graphName() ? `Space key: ${graphName()}` : undefined,
      })
      setMinted({
        apiKey: res.apiKey,
        keyID: res.keyID,
        appID: res.appID,
        alias: res.alias,
        kgID: res.kgID,
        name: res.name,
        tools: null,
        envSnippet: res.apiKey ? `DITTO_API_KEY=${res.apiKey}` : "",
      })
      setToolsOpen(true)
      setState("success")
    } catch {
      // useMintGraphKey's onError already raised the classified toast; keep
      // backend text out of the page. Stay in the recovery view so the owner
      // can retry or go manage the space.
      setErrMsg(t(msg("Couldn't mint a key for this space. Try again.")))
      setState("idle")
    }
  }

  // Memory settings lists the user's spaces, with delete.
  const openSpaces = () => navigate("/settings/groups")

  const copyKey = async () => {
    const k = minted()?.apiKey
    if (!k) return
    await copyTextToClipboard(k)
    setCopiedKey(true)
    setTimeout(() => setCopiedKey(false), 2000)
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card
        class={cn("w-full", state() === "success" ? "max-w-xl" : "max-w-md")}
      >
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <KeyRound class="h-5 w-5" />
            <T>Claim your workspace API key</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Show when={state() !== "success"}>
            <ActingAccountChooser
              id="kg-key-claim"
              heading={<T>Claiming as</T>}
              disabled={state() === "claiming"}
              onBeforeSwitch={() => {
                setErrMsg("")
                setState("idle")
              }}
            />
          </Show>
          <Switch>
            <Match when={state() === "success" && minted()}>
              <div class="space-y-3">
                <p class="text-sm">
                  <T>Your CI/agent key is ready. Copy it now because</T>{" "}
                  <span class="font-medium">
                    <T>you won't see it again.</T>
                  </span>{" "}
                  <T>
                    It's scoped to this workspace only and can never touch your
                    personal Space.
                  </T>
                </p>
                <div class="flex items-center gap-2">
                  <code class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
                    {minted()?.apiKey}
                  </code>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={copyKey}
                    aria-label={t(msg("Copy key"))}
                  >
                    <Show
                      when={copiedKey()}
                      fallback={<Copy class="h-3.5 w-3.5" />}
                    >
                      <Check class={cn("h-3.5 w-3.5 text-primary")} />
                    </Show>
                  </Button>
                </div>
                <div class="rounded-md border border-border p-2.5">
                  <CIInstructions
                    apiKey={minted()?.apiKey ?? ""}
                    graphAlias={minted()?.alias}
                  />
                </div>
                <Show when={(minted()?.keyID ?? 0) > 0}>
                  <div class="rounded-md border border-border p-2.5">
                    <div class="mb-2 flex items-center justify-between gap-2">
                      <div class="min-w-0">
                        <p class="text-xs font-medium">
                          <T>Key tools</T>
                        </p>
                        <p class="truncate text-[11px] text-muted-foreground">
                          {mintedToolsLabel()}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setToolsOpen((v) => !v)}
                      >
                        <Pencil class="h-3 w-3" /> <T>Edit tools</T>
                      </Button>
                    </div>
                    <Show when={toolsOpen()}>
                      <GraphKeyToolEditor
                        keyId={minted()?.keyID ?? 0}
                        initialTools={minted()?.tools}
                        onSaved={(tools) =>
                          setMinted((m) => (m ? { ...m, tools } : m))
                        }
                      />
                    </Show>
                  </div>
                </Show>
                <Button class="w-full" onClick={() => navigate("/")}>
                  <T>Done</T>
                </Button>
              </div>
            </Match>

            <Match when={state() === "error"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">{errMsg()}</p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  <T>Back to Ditto</T>
                </Button>
              </div>
            </Match>

            <Match
              when={
                (state() === "idle" || state() === "claiming") && linkSpent()
              }
            >
              <div class="space-y-3">
                <p class="text-sm text-muted-foreground">
                  <T>This link has expired or was already used. The space</T>
                  <Show when={graphName()}>
                    {" "}
                    <span class="font-medium">{graphName()}</span>
                  </Show>{" "}
                  <T>
                    is still yours: you can mint a fresh key for it, or manage
                    or delete it in Settings.
                  </T>
                </p>
                <Show when={errMsg()}>
                  <p role="alert" class="text-sm text-destructive">
                    {errMsg()}
                  </p>
                </Show>
                <Button
                  class="w-full"
                  disabled={state() === "claiming"}
                  onClick={onMintFresh}
                >
                  <Show when={state() === "claiming"}>
                    <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                  </Show>
                  <T>Mint a new key</T>
                </Button>
                <Button
                  class="w-full"
                  variant="outline"
                  disabled={state() === "claiming"}
                  onClick={openSpaces}
                >
                  <T>Manage spaces</T>
                </Button>
              </div>
            </Match>

            <Match when={state() === "idle" || state() === "claiming"}>
              <p class="text-sm text-muted-foreground">
                <T>An agent created a dedicated workspace</T>
                <Show when={graphName()}>
                  {" "}
                  <span class="font-medium">{graphName()}</span>
                </Show>{" "}
                <T>
                  and needs a key scoped to it. Claiming mints a CI/agent key
                  bound to
                </T>{" "}
                <span class="font-medium">
                  {user()?.email ?? t(msg("your account"))}
                </span>
                <T>. Your email is shown only here and never to the agent.</T>
                <Show when={agentId()}>
                  <span class="mt-2 block text-xs">
                    <T>Requested by</T>{" "}
                    <span class="font-mono">{agentId()}</span>.
                  </span>
                </Show>
              </p>
              <Button
                class="w-full"
                disabled={state() === "claiming"}
                onClick={onClaim}
              >
                <Show when={state() === "claiming"}>
                  <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                </Show>
                <T>Claim key</T>
              </Button>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
