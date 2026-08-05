import { ChevronDown, ChevronRight, Copy } from "@/components/v2/V2AppIcons"
import { type Component, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { AppResponse } from "@/api/appStore"
import { getAPIBaseURL } from "@/lib/apiBase"

function CopyRow(props: { label: string; value: string }) {
  return (
    <div class="space-y-0.5">
      <div class="text-xs text-muted-foreground">{props.label}</div>
      <div class="flex items-center gap-2">
        <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">
          {props.value}
        </code>
        <button
          type="button"
          class="shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={`Copy ${props.label}`}
          onClick={() => {
            navigator.clipboard
              .writeText(props.value)
              .then(() => toast.success(`Copied ${props.label}`))
              .catch(() => toast.error("Copy failed"))
          }}
        >
          <Copy size={14} />
        </button>
      </div>
    </div>
  )
}

// AppOAuthConfig shows the per-app "Sign in with Ditto" (OIDC) client config a
// developer needs to wire up: the client_id is the app_id, the redirect URIs are
// the app's verified callback origins, and the client secret is the app secret
// (both managed elsewhere in this panel). It also surfaces the OIDC endpoints +
// the launch URL the Ditto Apps-tab "Open" button uses.
export const AppOAuthConfig: Component<{ app: AppResponse }> = (props) => {
  const [open, setOpen] = createSignal(false)
  const base = getAPIBaseURL()
  const endpoints = [
    { label: "Issuer", value: base },
    { label: "Discovery", value: `${base}/.well-known/openid-configuration` },
    { label: "Authorization endpoint", value: `${base}/authorize` },
    { label: "Token endpoint", value: `${base}/token` },
    { label: "UserInfo endpoint", value: `${base}/userinfo` },
    { label: "JWKS", value: `${base}/.well-known/jwks.json` },
  ]

  return (
    <div class="space-y-2 border-t border-border/60 pt-4">
      <button
        type="button"
        class="flex w-full items-center gap-2 text-left text-sm font-medium"
        onClick={() => setOpen(!open())}
        aria-expanded={open()}
      >
        <Show when={open()} fallback={<ChevronRight class="h-4 w-4" />}>
          <ChevronDown class="h-4 w-4" />
        </Show>
        Sign in with Ditto (OAuth)
      </button>
      <Show when={open()}>
        <div class="space-y-3 pl-1">
          <p class="text-xs text-muted-foreground">
            Let users sign into your app with their Ditto account (OpenID
            Connect). Use these values in your OAuth client. Your{" "}
            <span class="font-medium">redirect URIs</span> must be among this
            app's verified callback origins, and your{" "}
            <span class="font-medium">client secret</span> is this app's secret
            (manage both above).
          </p>
          <CopyRow label="Client ID" value={props.app.appID} />
          <CopyRow
            label="Launch URL (opened from the user's Apps tab)"
            value={
              props.app.metadata?.appURL ||
              "— set an App link under Listing & links —"
            }
          />
          <div class="space-y-2 rounded-md bg-muted/40 p-2">
            <For each={endpoints}>
              {(e) => <CopyRow label={e.label} value={e.value} />}
            </For>
          </div>
        </div>
      </Show>
    </div>
  )
}
