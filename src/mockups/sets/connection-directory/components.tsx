import { createSignal, For, Show } from "solid-js"
import { ArrowLeft, ExternalLink, Plus } from "lucide-solid"
import AppIcon from "@/components/apps/AppIcon"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  SettingsAppRow,
  SettingsAppSection,
  SettingsAppStatusPill,
} from "@/components/modals/Settings/SettingsAppShell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import type { App, Scenario } from "./scenario"

export const appStatus = (app: App) =>
  app.status === "attention" || app.unavailable
    ? app.status
    : app.accounts.length
      ? "connected"
      : "available"
export function Logo(props: { app: App }) {
  return props.app.logo === "teamsnap" ? (
    <AppIcon
      url="/assets/integrations/teamsnap-icon.png"
      alt=""
      class="h-9 w-9 shrink-0"
    />
  ) : (
    <ConnectorLogo
      provider={props.app.logo}
      logoKey={props.app.logo}
      size={30}
      decorative
    />
  )
}
export function AppRow(props: { app: App; onOpen: () => void }) {
  return (
    <SettingsAppRow
      icon={<Logo app={props.app} />}
      name={props.app.name}
      summary={
        <>
          <span class="block">{props.app.description}</span>
          <Show when={props.app.accounts.length}>
            <span class="block">
              <Show
                when={props.app.oauth}
                fallback={
                  <>
                    {props.app.accounts.length}{" "}
                    {props.app.accounts.length === 1 ? "account" : "accounts"}
                    {props.app.chat ? " · Chat history" : ""}
                    {props.app.tools ? " · Agent tools" : ""}
                  </>
                }
              >
                Access to Ditto
              </Show>
            </span>
          </Show>
          <Show when={props.app.unavailable}>
            <span>{props.app.unavailable}</span>
          </Show>
        </>
      }
      status={appStatus(props.app)}
      onOpen={props.app.unavailable ? undefined : props.onOpen}
      ariaLabel={`${props.app.accounts.length ? "Manage" : "Connect"} ${props.app.name}`}
      action={
        props.app.unavailable ? undefined : (
          <Button
            variant={props.app.accounts.length ? "outline" : "default"}
            class="relative z-10 min-h-11 min-w-11"
            onClick={props.onOpen}
          >
            {props.app.paused
              ? "Manage"
              : props.app.status === "attention"
                ? "Review"
                : props.app.accounts.length
                  ? "Manage"
                  : "Connect"}
          </Button>
        )
      }
    />
  )
}

type DetailProps = {
  app: App
  scenario: Scenario
  onClose?: () => void
}
export function CompactAppRow(props: { app: App; onOpen: () => void }) {
  return (
    <article
      class="grid min-h-18 min-w-0 grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-2 py-2"
      data-testid="connector-row"
      data-app-name={props.app.name}
      data-connected={props.app.accounts.length > 0}
    >
      <Logo app={props.app} />
      <div class="min-w-0">
        <h3 class="line-clamp-2 text-sm font-semibold" title={props.app.name}>
          {props.app.name}
        </h3>
        <p
          class="mt-1 truncate text-xs text-muted-foreground"
          title={props.app.description}
        >
          {props.app.oauth
            ? "Access to Ditto"
            : props.app.status === "attention"
              ? "Needs attention · "
              : props.app.accounts.length
                ? `${props.app.accounts.length} ${props.app.accounts.length === 1 ? "account" : "accounts"} · `
                : ""}
          {!props.app.oauth && props.app.description}
        </p>
      </div>
      <div class="flex flex-col items-end gap-1">
        <Show
          when={!props.app.unavailable}
          fallback={<SettingsAppStatusPill status="coming-soon" compact />}
        >
          <Button
            variant="outline"
            class="min-h-11 min-w-11"
            aria-label={`${props.app.accounts.length ? "Manage" : "Connect"} ${props.app.name}`}
            onClick={props.onOpen}
          >
            {props.app.status === "attention"
              ? "Review"
              : props.app.accounts.length
                ? "Manage"
                : "Connect"}
          </Button>
        </Show>
      </div>
    </article>
  )
}
function OAuthDetails(props: DetailProps) {
  const [confirm, setConfirm] = createSignal(false)
  const [failure, setFailure] = createSignal(false)
  return (
    <div class="space-y-6">
      <Show when={props.onClose}>
        <Button variant="ghost" class="min-h-11" onClick={props.onClose}>
          <ArrowLeft />
          All connectors
        </Button>
      </Show>
      <Show
        when={!props.app.oauth?.revokedAt}
        fallback={
          <p
            role="status"
            tabindex="-1"
            ref={(element: HTMLParagraphElement) =>
              queueMicrotask(() => element.focus())
            }
            class="rounded-xl bg-muted p-4 text-sm"
          >
            DittoBench disconnected in this demo. Its authorization is removed
            from the connector list. No live access changed.
          </p>
        }
      >
        <SettingsAppSection
          title="Access to Ditto"
          description="DittoBench uses Sign in with Ditto. Review the access you've granted it here."
        >
          <p class="text-sm text-muted-foreground">
            Illustrative authorization for Subnet 118. The real connection shows
            its own granted permissions and expiry.
          </p>
          <dl class="space-y-3 text-sm">
            <div>
              <dt class="font-semibold">Connection</dt>
              <dd>Sign in with Ditto</dd>
            </div>
            <div>
              <dt class="font-semibold">Permissions in this demo</dt>
              <dd>Sign-in identity and profile</dd>
            </div>
            <div>
              <dt class="font-semibold">Credit spending</dt>
              <dd>No spending permission in this fixture</dd>
            </div>
          </dl>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={() => setConfirm(true)}
          >
            Disconnect DittoBench
          </Button>
        </SettingsAppSection>
        <Show when={confirm()}>
          <section
            class="space-y-3 border-t border-border pt-4"
            role="alert"
            data-testid="oauth-disconnect-confirmation"
          >
            <h3 class="font-semibold">Disconnect DittoBench?</h3>
            <p class="text-sm">
              Revoke this authorization to Ditto. Connecting again would require
              a new Sign in with Ditto approval.
            </p>
            <Show when={failure()}>
              <p role="status" class="rounded-xl bg-muted p-3 text-sm">
                Couldn’t disconnect this demo authorization. Try again. Your
                access is unchanged.
              </p>
            </Show>
            <div class="flex flex-wrap gap-2">
              <Button
                variant="destructive"
                class="min-h-11"
                onClick={() => props.scenario.revokeOAuth(props.app.id)}
              >
                Revoke demo access
              </Button>
              <Button
                variant="outline"
                class="min-h-11"
                ref={(element: HTMLButtonElement) =>
                  queueMicrotask(() => element.focus())
                }
                onClick={() => setConfirm(false)}
              >
                Keep connection
              </Button>
              <Button
                variant="ghost"
                class="min-h-11"
                onClick={() => setFailure(true)}
              >
                Preview failure
              </Button>
            </div>
          </section>
        </Show>
      </Show>
    </div>
  )
}
export function Details(props: DetailProps) {
  return (
    <Show when={props.app.oauth} fallback={<ProviderDetails {...props} />}>
      <OAuthDetails {...props} />
    </Show>
  )
}
function ProviderDetails(props: DetailProps) {
  const [confirm, setConfirm] = createSignal("")
  const [editing, setEditing] = createSignal("")
  const [alias, setAlias] = createSignal("")
  const [write, setWrite] = createSignal(true)
  const [flow, setFlow] = createSignal("idle")
  const [bot, setBot] = createSignal(false)
  const [sync, setSync] = createSignal(true)
  const [feedback, setFeedback] = createSignal("")
  let disconnectTrigger: HTMLButtonElement | undefined
  let feedbackElement: HTMLParagraphElement | undefined
  return (
    <div class="space-y-6">
      <Show when={feedback()}>
        <p
          role="status"
          tabindex="-1"
          ref={(element: HTMLParagraphElement) => {
            feedbackElement = element
          }}
          data-testid="account-feedback"
          class="sticky top-0 z-10 rounded-xl bg-muted p-4 text-sm"
        >
          {feedback()}
        </p>
      </Show>
      <Show when={props.onClose}>
        <Button variant="ghost" class="min-h-11" onClick={props.onClose}>
          <ArrowLeft />
          All apps
        </Button>
      </Show>
      <Show when={props.app.paused}>
        <p role="status" class="text-sm">
          This integration is paused. You can still disconnect your accounts.
        </p>
      </Show>
      <SettingsAppSection
        title="Accounts"
        description="Choose which account Ditto uses. Synthetic accounts only."
      >
        <Show
          when={props.app.accounts.length}
          fallback={
            <p class="text-sm text-muted-foreground">
              No account connected yet.
            </p>
          }
        >
          <For each={props.app.accounts}>
            {(account) => (
              <section class="space-y-3 border-b border-border pb-4">
                <h3 class="font-semibold break-words">{account.label}</h3>
                <p class="text-sm break-all text-muted-foreground">
                  {account.id}@example.com
                </p>
                <p class="text-xs text-muted-foreground">
                  {account.default ? "Default account · " : ""}
                  {account.readOnly ? "Read only" : "Read and write access"}
                </p>
                <div class="flex flex-wrap gap-2">
                  <Show when={!account.default}>
                    <Button
                      variant="outline"
                      class="min-h-11"
                      onClick={() => {
                        props.scenario.makeDefault(props.app.id, account.id)
                        setFeedback(
                          `${account.label} is now the default demo account.`
                        )
                      }}
                    >
                      Use by default
                    </Button>
                  </Show>
                  <Button
                    variant="ghost"
                    class="min-h-11"
                    onClick={() => {
                      setEditing(account.id)
                      setAlias(account.label)
                    }}
                  >
                    Rename
                  </Button>
                  <Show when={account.readOnly && !props.app.paused}>
                    <Button
                      variant="outline"
                      class="min-h-11"
                      onClick={() => setFlow("editing")}
                    >
                      Enable editing
                    </Button>
                  </Show>
                  <Button
                    variant="ghost"
                    class="min-h-11 text-destructive"
                    onClick={(event) => {
                      disconnectTrigger = event.currentTarget
                      setConfirm(account.id)
                    }}
                  >
                    Disconnect
                  </Button>
                </div>
                <Show when={editing() === account.id}>
                  <form
                    class="flex flex-wrap gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (alias().trim()) {
                        props.scenario.rename(
                          props.app.id,
                          account.id,
                          alias().trim()
                        )
                        setEditing("")
                        setFeedback("Demo account label saved.")
                      }
                    }}
                  >
                    <Input
                      aria-label="Account label"
                      value={alias()}
                      onInput={(event) => setAlias(event.currentTarget.value)}
                      class="min-w-0 flex-1"
                    />
                    <Button type="submit" class="min-h-11">
                      Save label
                    </Button>
                  </form>
                </Show>
                <Show when={confirm() === account.id}>
                  <div
                    class="space-y-3"
                    role="alert"
                    data-testid="disconnect-confirmation"
                  >
                    <p class="text-sm">
                      Disconnect {account.label}? Ditto loses access to this
                      account. Workflows using it may need another connection.
                    </p>
                    <div class="flex flex-wrap gap-2">
                      <Button
                        variant="destructive"
                        class="min-h-11"
                        onClick={() => {
                          setFeedback(
                            `${account.label} disconnected in this demo. No provider was contacted.`
                          )
                          props.scenario.disconnect(props.app.id, account.id)
                          setConfirm("")
                          queueMicrotask(() => feedbackElement?.focus())
                        }}
                      >
                        Disconnect demo account
                      </Button>
                      <Button
                        variant="outline"
                        class="min-h-11"
                        ref={(element: HTMLButtonElement) =>
                          queueMicrotask(() => element.focus())
                        }
                        onClick={() => {
                          setConfirm("")
                          disconnectTrigger?.focus()
                        }}
                      >
                        Keep account
                      </Button>
                      <Button
                        variant="ghost"
                        class="min-h-11"
                        onClick={() =>
                          setFeedback(
                            "Couldn’t disconnect this demo account. Your connection is unchanged. Try Disconnect demo account again."
                          )
                        }
                      >
                        Preview failure
                      </Button>
                    </div>
                  </div>
                </Show>
              </section>
            )}
          </For>
        </Show>
        <Show when={!props.app.paused}>
          <Show when={props.app.id === "teamsnap"}>
            <label class="flex items-start justify-between gap-4 text-sm">
              <span>
                Write access
                <span class="block text-muted-foreground">
                  Choose read and write or read only before authorizing.
                </span>
              </span>
              <Switch
                aria-label="Write access"
                checked={write()}
                onChange={setWrite}
              />
            </label>
          </Show>
          <Button class="min-h-11" onClick={() => setFlow("review")}>
            <Plus />
            {props.app.accounts.length
              ? "Connect another account"
              : `Connect ${props.app.name}`}
          </Button>
        </Show>
      </SettingsAppSection>
      <Show when={flow() !== "idle"}>
        <section class="space-y-3 rounded-xl bg-muted p-4" aria-live="polite">
          <h3 class="font-semibold">
            {flow() === "waiting"
              ? `Waiting for ${props.app.name}`
              : flow() === "denied"
                ? "Authorization cancelled"
                : flow() === "editing"
                  ? "Enable editing?"
                  : "Review requested access"}
          </h3>
          <p class="text-sm">
            {flow() === "waiting"
              ? "Authorize with the provider, then return to check the result. Opening a window is not a connected receipt."
              : flow() === "denied"
                ? "No new account was connected. Your existing accounts remain available."
                : `Choose the account and review the requested ${write() ? "access" : "read-only access"} in the provider window. Ditto tool approval settings still apply.`}
          </p>
          <p class="text-xs text-muted-foreground">
            Prototype only. No provider window or request is opened.
          </p>
          <div class="flex flex-wrap gap-2">
            <Button
              class="min-h-11 max-w-full whitespace-normal text-left"
              onClick={() =>
                setFlow(flow() === "waiting" ? "denied" : "waiting")
              }
            >
              {flow() === "waiting"
                ? "Simulate cancellation"
                : flow() === "denied"
                  ? "Try again"
                  : "Preview authorization"}
              <ExternalLink />
            </Button>
            <Button
              variant="ghost"
              class="min-h-11"
              onClick={() => setFlow("idle")}
            >
              Cancel
            </Button>
          </div>
        </section>
      </Show>
      <Show when={props.app.chat}>
        <SettingsAppSection
          title="Chat history"
          description="Read conversations here. Agent tools have separate access controls."
        >
          <label class="flex items-center justify-between gap-4 text-sm">
            <span>Automatic updates</span>
            <Switch
              aria-label="Automatic history updates"
              checked={sync()}
              onChange={setSync}
            />
          </label>
          <p class="text-sm text-muted-foreground">
            Updates: {sync() ? "automatic" : "paused"} · Demo status
          </p>
          <details>
            <summary class="min-h-11 cursor-pointer py-3 text-sm">
              Import status and setup guide
            </summary>
            <p class="text-sm text-muted-foreground">
              Connection state, last check, last import with messages and counts
              stay here. Phone, code, QR, password and cookie steps remain
              provider-specific.
            </p>
          </details>
          <Show when={props.app.id === "slack" || props.app.id === "discord"}>
            <label class="flex items-start justify-between gap-4 text-sm">
              <span>
                /ditto bot
                <span class="block text-muted-foreground">
                  Separate installation from personal chat history.
                </span>
              </span>
              <Switch
                aria-label="Ditto bot demo"
                checked={bot()}
                onChange={setBot}
              />
            </label>
          </Show>
        </SettingsAppSection>
      </Show>
      <Show when={props.app.tools}>
        <SettingsAppSection
          title="Agent tools"
          description="Tool access and send approvals keep their existing rules."
        >
          <p class="text-sm text-muted-foreground">
            {props.app.id === "groupme"
              ? "GroupMe chat and agent access share one connection."
              : props.app.id === "github"
                ? "Repository installation, linked accounts and tool preferences stay here."
                : props.app.id === "google"
                  ? "Google services, per-service accounts, defaults and permissions stay here."
                  : "Provider-specific tool access controls stay with this app."}
          </p>
          <details>
            <summary class="min-h-11 cursor-pointer py-3 text-sm">
              Tools and permissions
            </summary>
            <p class="text-sm text-muted-foreground">
              Location preview for the existing controls. This prototype grants
              no access and changes no approval policy.
            </p>
          </details>
        </SettingsAppSection>
      </Show>
      <Show when={props.app.id === "google-legacy"}>
        <SettingsAppSection
          title="Older Google connection"
          description="Service toggles and disconnect-all remain here. Retiring legacy access after a new connection keeps its separate confirmation."
        >
          <Button
            variant="outline"
            class="min-h-11"
            onClick={() =>
              props.scenario.setNotice(
                "Demo: open the existing legacy disconnect confirmation."
              )
            }
          >
            Review old connections
          </Button>
        </SettingsAppSection>
      </Show>
    </div>
  )
}

export function AppAccess(props: { scenario: Scenario }) {
  const [review, setReview] = createSignal("")
  return (
    <section class="mt-8 border-t border-border pt-6">
      <h2 class="text-lg font-semibold">Ditto apps & access</h2>
      <p class="mt-1 max-w-prose text-sm text-muted-foreground">
        Apps built on Ditto have separate memory and spending permissions.
      </p>
      <div class="mt-3 flex flex-wrap gap-2">
        <For
          each={[
            "App invitations",
            "First-party Ditto apps",
            "Apps using your credits",
            "App data sharing",
            "Cross-app access",
          ]}
        >
          {(name) => (
            <Button
              variant="ghost"
              class="min-h-11 whitespace-normal text-left"
              onClick={() => setReview(review() === name ? "" : name)}
              aria-expanded={review() === name}
            >
              {name}
            </Button>
          )}
        </For>
      </div>
      <Show when={review()}>
        <SettingsAppSection
          title={review()}
          description="Location preview: existing controls remain in this section."
        >
          <p class="text-sm text-muted-foreground">
            {review() === "App invitations"
              ? "Accept into an isolated workspace. Main-memory access is a separate choice."
              : review() === "App data sharing"
                ? "Inspect requests and scopes; approve, decline, open an app, revoke a scope or disconnect."
                : review() === "Apps using your credits"
                  ? "Inspect spending, daily limits and expiry; revoke a grant deliberately."
                  : review() === "Cross-app access"
                    ? "Inspect, grant or revoke access to other app workspaces."
                    : "Open approved apps that use isolated memory."}
          </p>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={() =>
              props.scenario.setNotice(
                "Location preview only. No permission was changed."
              )
            }
          >
            Preview existing controls
          </Button>
        </SettingsAppSection>
      </Show>
    </section>
  )
}
