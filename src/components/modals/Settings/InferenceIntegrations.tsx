import { Check, ClipboardCopy } from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

export type IntegrationID =
  | "ditto-cli"
  | "cline"
  | "cursor"
  | "claude-code"
  | "codex"
  | "vercel"
  | "openai"
  | "curl"

interface IntegrationSnippet {
  id: IntegrationID
  label: string
  /** Breadcrumb shown above the snippet, e.g. "VS Code → Cline settings". */
  path?: string
  /** Optional caveat rendered under the snippet. */
  note?: string
  lines: (
    baseUrl: string,
    apiRoot: string,
    model: string,
    key: string
  ) => string[]
}

const INTEGRATIONS: IntegrationSnippet[] = [
  {
    id: "ditto-cli",
    label: "Ditto CLI",
    path: "Terminal → the CLI mints a temporary key and launches the agent",
    note:
      "Each launch mints a key for that session and revokes it when the agent exits (pass --keep-key to keep it until it expires). " +
      "Every session becomes its own thread under this endpoint. " +
      'Flags pass through: --yolo, --yellow, --worktree, -p "prompt" for headless runs, --resume to reconnect a session.',
    lines: (_baseUrl, _root, model) => [
      `npx -y @heyditto/cli login`,
      `npx -y @heyditto/cli claude --endpoint ${model}`,
      `npx -y @heyditto/cli codex --endpoint ${model}`,
    ],
  },
  {
    id: "cline",
    label: "Cline",
    path: "VS Code → Cline settings → OpenAI Compatible",
    lines: (baseUrl, _root, model, key) => [
      `API Provider     OpenAI Compatible`,
      `Base URL         ${baseUrl}`,
      `API Key          ${key}`,
      `Model            ${model}`,
    ],
  },
  {
    id: "cursor",
    label: "Cursor",
    path: "Cursor → Settings → Models → OpenAI API key",
    lines: (baseUrl, _root, model, key) => [
      `OpenAI API Key          ${key}`,
      `Override base URL       ${baseUrl}`,
      `Custom model            ${model}`,
    ],
  },
  {
    id: "claude-code",
    label: "Claude Code",
    path: "Terminal → ANTHROPIC_BASE_URL points at the Ditto Messages route",
    note:
      "ANTHROPIC_AUTH_TOKEN skips Claude Code's custom-key approval prompt. " +
      "Claude Code sessions are detected automatically; the optional header names the thread yourself.",
    lines: (_baseUrl, root, _model, key) => [
      `export ANTHROPIC_BASE_URL=${root}`,
      `export ANTHROPIC_AUTH_TOKEN=${key}`,
      `# optional: pin this project to its own thread`,
      `export ANTHROPIC_CUSTOM_HEADERS="X-Ditto-Session-Id: my-project"`,
      `claude`,
    ],
  },
  {
    id: "codex",
    label: "Codex CLI",
    path: "Terminal → export the key, then run codex with -c overrides or a config.toml",
    note:
      'Codex speaks the Responses API only (wire_api = "chat" is rejected since Codex 0.153), ' +
      "so point it at the Ditto /responses route. Codex sessions are detected automatically.",
    lines: (baseUrl, _root, model, key) => [
      `export DITTO_API_KEY=${key}`,
      ``,
      `# Option A: no config edits`,
      `codex -c model_provider="ditto" \\`,
      `  -c model_providers.ditto.name="Ditto" \\`,
      `  -c model_providers.ditto.base_url="${baseUrl}" \\`,
      `  -c model_providers.ditto.env_key="DITTO_API_KEY" \\`,
      `  -c model_providers.ditto.wire_api="responses" \\`,
      `  -m "${model}"`,
      ``,
      `# Option B: ~/.codex/config.toml`,
      `model = "${model}"`,
      `model_provider = "ditto"`,
      ``,
      `[model_providers.ditto]`,
      `name = "Ditto"`,
      `base_url = "${baseUrl}"`,
      `env_key = "DITTO_API_KEY"`,
      `wire_api = "responses"`,
    ],
  },
  {
    id: "vercel",
    label: "Vercel AI SDK",
    lines: (baseUrl, _root, model, key) => [
      `import { createOpenAI } from "@ai-sdk/openai"`,
      `import { streamText } from "ai"`,
      ``,
      `const ditto = createOpenAI({ baseURL: "${baseUrl}", apiKey: "${key}" })`,
      `const result = streamText({`,
      `  model: ditto.chat("${model}"),`,
      `  prompt: "What was I working on last week?",`,
      `})`,
    ],
  },
  {
    id: "openai",
    label: "OpenAI SDK",
    lines: (baseUrl, _root, model, key) => [
      `from openai import OpenAI`,
      ``,
      `client = OpenAI(base_url="${baseUrl}", api_key="${key}")`,
      `reply = client.chat.completions.create(`,
      `    model="${model}",`,
      `    messages=[{"role": "user", "content": "What was I working on last week?"}],`,
      `)`,
      `print(reply.choices[0].message.content)`,
    ],
  },
  {
    id: "curl",
    label: "curl",
    lines: (baseUrl, _root, model, key) => [
      `curl ${baseUrl}/chat/completions \\`,
      `  -H "Authorization: Bearer ${key}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{"model":"${model}","stream":true,"messages":[{"role":"user","content":"What was I working on last week?"}]}'`,
    ],
  },
]

/** Copy-to-clipboard text for a snippet. */
export const KEY_PLACEHOLDER = "<paste your endpoint key>"

export function integrationText(
  id: IntegrationID,
  baseUrl: string,
  model: string,
  key: string = KEY_PLACEHOLDER
): string {
  const snippet = INTEGRATIONS.find((s) => s.id === id) ?? INTEGRATIONS[0]
  return snippet.lines(baseUrl, apiRootOf(baseUrl), model, key).join("\n")
}

/** "https://router.heyditto.ai/v1" → "https://router.heyditto.ai". */
export function apiRootOf(baseUrl: string): string {
  return baseUrl.replace(/\/v1\/?$/, "")
}

/**
 * Easy integrations: launch Claude Code or Codex through the Ditto CLI, or
 * point Cline, Cursor, Claude Code, Codex, the Vercel AI SDK, the OpenAI SDK
 * or curl at the Ditto gateway. One base URL, no rewrites.
 */
const InferenceIntegrations: Component<{
  baseUrl: string
  model: string
  /** Plaintext key to embed; falls back to a placeholder. */
  apiKey?: string
}> = (props) => {
  const t = useT()
  const [active, setActive] = createSignal<IntegrationID>("ditto-cli")
  const [copied, setCopied] = createSignal(false)
  const snippet = createMemo(
    () => INTEGRATIONS.find((s) => s.id === active()) ?? INTEGRATIONS[0]
  )
  const lines = createMemo(() =>
    snippet().lines(
      props.baseUrl,
      apiRootOf(props.baseUrl),
      props.model,
      props.apiKey || KEY_PLACEHOLDER
    )
  )

  const copy = async () => {
    if (!(await copyTextToClipboard(lines().join("\n")))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div class="space-y-2">
      <div>
        <h4 class="text-sm font-medium">
          <T>Easy integrations</T>
        </h4>
        <p class="text-xs text-muted-foreground">
          <Show
            when={props.apiKey}
            fallback={
              <T>
                The Ditto CLI mints its own temporary keys. The other snippets
                use a placeholder because keys are only shown once; create a new
                key to get a copy-paste-ready snippet.
              </T>
            }
          >
            <T>
              Your new key is filled in below. Launch Claude Code or Codex
              through the Ditto CLI, or point Cline, Cursor, or your AI SDK at
              the Ditto gateway. One base URL. No rewrites.
            </T>
          </Show>
        </p>
      </div>
      <div class="overflow-hidden rounded-lg border border-border/60 bg-card">
        <div class="flex items-center justify-between gap-2 border-b border-border/60 px-2 py-1.5">
          <div class="flex flex-wrap gap-1" role="tablist">
            <For each={INTEGRATIONS}>
              {(s) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={active() === s.id}
                  class={cn(
                    "rounded-full px-3 py-1 font-mono text-[11px] uppercase tracking-wide transition-colors",
                    active() === s.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  onClick={() => setActive(s.id)}
                >
                  {s.label}
                </button>
              )}
            </For>
          </div>
          <Button
            variant="outline"
            size="sm"
            class="h-7 shrink-0"
            onClick={copy}
            aria-label={t(msg("Copy snippet"))}
          >
            <Show
              when={copied()}
              fallback={<ClipboardCopy class="h-3.5 w-3.5" />}
            >
              <Check class="h-3.5 w-3.5 text-green-500" />
            </Show>
            <span class="ml-1 text-xs">
              <T>Copy</T>
            </span>
          </Button>
        </div>
        <Show when={snippet().path}>
          {(path) => (
            <p class="border-b border-border/60 px-4 py-1.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
              {path()}
            </p>
          )}
        </Show>
        <pre class="overflow-x-auto px-2 py-3 font-mono text-[11px] leading-relaxed">
          <For each={lines()}>
            {(line, i) => (
              <div class="flex">
                <span class="w-8 shrink-0 select-none pr-2 text-right text-muted-foreground/60">
                  {i() + 1}
                </span>
                <span class="whitespace-pre-wrap break-all">{line}</span>
              </div>
            )}
          </For>
        </pre>
        <Show when={snippet().note}>
          {(note) => (
            <p class="border-t border-border/60 px-4 py-2 text-xs text-muted-foreground">
              {note()}
            </p>
          )}
        </Show>
      </div>
    </div>
  )
}

export default InferenceIntegrations
