import { queryData } from "@/lib/queryData"
import { Check, Copy, Search } from "@/components/shell/AppIcons"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type { GitHubRepo } from "@/api/github"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useGitHubRepos, useGitHubStatus } from "@/hooks/useGitHub"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { cn } from "@/lib/utils"

// CopyBlock — a one-line/multi-line command with a copy button (2s success state).
const CopyBlock: Component<{ text: string; label?: string }> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const copy = async () => {
    if (!(await copyTextToClipboard(props.text))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div class="space-y-1">
      <Show when={props.label}>
        <p class="text-[11px] text-muted-foreground">{props.label}</p>
      </Show>
      <div class="flex items-stretch gap-2">
        <pre class="flex-1 overflow-x-auto rounded bg-muted px-2 py-1.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
          {props.text}
        </pre>
        <Button
          variant="ghost"
          size="sm"
          class="shrink-0"
          onClick={copy}
          aria-label={t(msg("Copy command"))}
        >
          <Show when={copied()} fallback={<Copy class="h-3.5 w-3.5" />}>
            <Check class="h-3.5 w-3.5 text-primary" />
          </Show>
        </Button>
      </div>
    </div>
  )
}

type Platform = "github" | "aws" | "gcloud" | "mcp" | "cli"
const PLATFORMS: { id: Platform; label: string }[] = [
  { id: "github", label: "GitHub Actions" },
  { id: "aws", label: "AWS" },
  { id: "gcloud", label: "Google Cloud" },
  { id: "mcp", label: "MCP" },
  { id: "cli", label: "ditto-cli" },
]

// CIInstructions — "drop this key into your pipeline" copy-commands for a freshly
// minted dedicated-graph key, mirroring the MCP tab's per-platform setup. Shown
// after minting in Settings and on the /kg/claim page. The key is already
// visible to the user here (shown once), so inlining it in the commands is fine.
const CIInstructions: Component<{ apiKey: string; graphAlias?: string }> = (
  props
) => {
  const t = useT()
  const [platform, setPlatform] = createSignal<Platform>("github")
  const [secretName, setSecretName] = createSignal("DITTO_API_KEY")
  const name = () => secretName().trim() || "DITTO_API_KEY"
  const key = () => props.apiKey
  // POSIX single-quote escape for safe interpolation into copyable shell
  // commands — the secret name and repo are user-typed, so never inline them raw.
  const shq = (v: string) => `'${v.replace(/'/g, "'\\''")}'`

  // GitHub repo picker (only if the user connected GitHub).
  const ghStatus = useGitHubStatus()
  const repos = useGitHubRepos()
  const [repoQuery, setRepoQuery] = createSignal("")
  const [repo, setRepo] = createSignal("")
  // Guard the .data read — useGitHubStatus is pending on mount, and reading
  // .data while pending would suspend to the nearest boundary (blanking the
  // claim screen / settings modal). Until it resolves, treat as not-connected
  // (falls through to the manual owner/repo input).
  const ghConnected = createMemo(
    () => !ghStatus.isPending && !!queryData(ghStatus)?.connected
  )
  const repoList = createMemo<GitHubRepo[]>(() =>
    repos.isPending ? [] : (queryData(repos) ?? [])
  )
  const filteredRepos = createMemo(() => {
    const q = repoQuery().trim().toLowerCase()
    const list = repoList()
    return (
      q ? list.filter((r) => r.fullName.toLowerCase().includes(q)) : list
    ).slice(0, 8)
  })

  const mcpURL = getCurrentMCPURL()
  const ghCmd = () =>
    // The <owner>/<repo> placeholder must stay unicode-escaped: vite-plugin-solid's
    // dev source annotator mistakes a literal "<repo>" in this string for JSX and
    // injects data-solid-source into it, producing unparseable code.
    `gh secret set ${shq(name())} --repo ${shq(repo() || "\u003cowner\u003e/\u003crepo\u003e")} --body ${shq(key())}`
  const awsCmd = () =>
    `aws secretsmanager create-secret --name ${shq(name())} --secret-string ${shq(key())}`
  const gcloudCmd = () =>
    `printf '%s' ${shq(key())} | gcloud secrets create ${shq(name())} --data-file=-`
  const mcpConfig = () =>
    `{
  "mcpServers": {
    "ditto": {
      "url": "${mcpURL}",
      "headers": { "Authorization": "Bearer ${key()}" }
    }
  }
}`
  const cliCmd = () =>
    `heyditto login ${shq(key())}\nheyditto save "hello from CI"${
      props.graphAlias ? ` --kg ${shq(props.graphAlias)}` : ""
    }`

  return (
    <div class="space-y-3">
      <p class="text-xs text-muted-foreground">
        <T>Drop this key into your pipeline. Pick your platform:</T>
      </p>

      <div class="flex flex-wrap gap-1.5">
        <For each={PLATFORMS}>
          {(p) => (
            <button
              type="button"
              aria-pressed={platform() === p.id ? "true" : "false"}
              onClick={() => setPlatform(p.id)}
              class={cn(
                "rounded border px-2.5 py-1 text-xs transition-colors",
                platform() === p.id
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-muted/50"
              )}
            >
              {p.label}
            </button>
          )}
        </For>
      </div>

      {/* Secret name — used by the secret-manager platforms. */}
      <Show
        when={
          platform() === "github" ||
          platform() === "aws" ||
          platform() === "gcloud"
        }
      >
        <label class="block space-y-1">
          <span class="text-[11px] text-muted-foreground">
            <T>Secret name</T>
          </span>
          <Input
            value={secretName()}
            onInput={(e) => setSecretName(e.currentTarget.value)}
            class="h-7 font-mono text-xs"
            aria-label={t(msg("Secret name"))}
          />
        </label>
      </Show>

      <Show when={platform() === "github"}>
        <div class="space-y-2">
          <Show
            when={ghConnected()}
            fallback={
              <p class="text-[11px] text-muted-foreground">
                <T>Connect GitHub in Settings → Apps to pick a repo, or type</T>{" "}
                <code class="font-mono">owner/repo</code> <T>below.</T>
              </p>
            }
          >
            <div class="relative">
              <Search class="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={repoQuery()}
                onInput={(e) => setRepoQuery(e.currentTarget.value)}
                placeholder={t(msg("Search your repos…"))}
                class="h-7 pl-7 text-xs"
                aria-label={t(msg("Search repositories"))}
              />
            </div>
            <div class="flex flex-wrap gap-1.5">
              <For each={filteredRepos()}>
                {(r) => (
                  <button
                    type="button"
                    aria-pressed={repo() === r.fullName ? "true" : "false"}
                    onClick={() => setRepo(r.fullName)}
                    class={cn(
                      "rounded border px-2 py-1 font-mono text-[11px] transition-colors",
                      repo() === r.fullName
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-muted/50"
                    )}
                  >
                    {r.fullName}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={!ghConnected()}>
            <Input
              value={repo()}
              onInput={(e) => setRepo(e.currentTarget.value)}
              placeholder="owner/repo"
              class="h-7 font-mono text-xs"
              aria-label={t(msg("Repository"))}
            />
          </Show>
          <CopyBlock text={ghCmd()} />
        </div>
      </Show>

      <Show when={platform() === "aws"}>
        <div class="space-y-2">
          <CopyBlock label={t(msg("Create the secret"))} text={awsCmd()} />
          <CopyBlock
            label={t(msg("Or update an existing secret"))}
            text={`aws secretsmanager put-secret-value --secret-id ${shq(name())} --secret-string ${shq(key())}`}
          />
        </div>
      </Show>

      <Show when={platform() === "gcloud"}>
        <div class="space-y-2">
          <CopyBlock label={t(msg("Create the secret"))} text={gcloudCmd()} />
          <CopyBlock
            label={t(msg("Or add a new version"))}
            text={`printf '%s' ${shq(key())} | gcloud secrets versions add ${shq(name())} --data-file=-`}
          />
        </div>
      </Show>

      <Show when={platform() === "mcp"}>
        <div class="space-y-2">
          <p class="text-[11px] text-muted-foreground">
            <T>
              Point any MCP client at Ditto with bearer auth. This key is scoped
              to this workspace only.
            </T>
          </p>
          <CopyBlock label={t(msg("Server URL"))} text={mcpURL} />
          <CopyBlock
            label={t(msg("Authorization header"))}
            text={`Authorization: Bearer ${key()}`}
          />
          <CopyBlock
            label={t(msg("Client config (mcp.json)"))}
            text={mcpConfig()}
          />
        </div>
      </Show>

      <Show when={platform() === "cli"}>
        <div class="space-y-2">
          <p class="text-[11px] text-muted-foreground">
            <T>Install with</T>{" "}
            <code class="font-mono">npm i -g @heyditto/cli</code>
            <T>, then:</T>
          </p>
          <CopyBlock text={cliCmd()} />
        </div>
      </Show>
    </div>
  )
}

export default CIInstructions
