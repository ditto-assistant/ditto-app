import { For, Match, Show, Switch } from "solid-js"
import { Lock, ShieldAlert, SquareTerminal, TriangleAlert } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { msg, T, useT, Var } from "@/i18n"
import type {
  AuthDevicePermission,
  AuthDevicePermissionRisk,
  AuthPageData,
} from "./contracts"
import { devicePermissionGroupID } from "./consentForms"
import { ConsentPublicError, ConsentRequestFields } from "./consentElements"

interface PermissionGroup {
  id: string
  title: string
  permissions: AuthDevicePermission[]
}

const DEFAULT_GROUP_TITLES: Record<string, string> = {
  files: "Files",
  memories: "Memories",
  spaces: "Spaces & Organizations",
  agents: "Agents & Conversations",
  endpoints: "Endpoints & Keys",
  inference: "Inference & Compute",
  connectors: "Messaging & Connectors",
  automations: "Automations",
  billing: "Billing & Spending",
}

function fallbackGroupTitle(groupID: string): string {
  const known = DEFAULT_GROUP_TITLES[groupID]
  if (known) return known
  return groupID.charAt(0).toUpperCase() + groupID.slice(1).replaceAll("_", " ")
}

function groupPermissions(
  permissions: AuthDevicePermission[]
): PermissionGroup[] {
  const groups: PermissionGroup[] = []
  const byID = new Map<string, PermissionGroup>()
  for (const permission of permissions) {
    const id = devicePermissionGroupID(permission)
    let group = byID.get(id)
    if (!group) {
      group = {
        id,
        title: permission.groupTitle?.trim() || fallbackGroupTitle(id),
        permissions: [],
      }
      byID.set(id, group)
      groups.push(group)
    }
    group.permissions.push(permission)
  }
  return groups
}

function permissionRisk(
  permission: AuthDevicePermission
): AuthDevicePermissionRisk {
  return permission.risk ?? "standard"
}

/**
 * The heyditto CLI's device sign-in on auth.heyditto.ai (DITTO-3976, DITTO-4008).
 * `heyditto login` opens /device?code=XXXX-XXXX; the person compares the code
 * with their terminal, picks which extra permissions to grant across scope
 * groups (none ticked by default), and approves. Other intents approve in the
 * app's /device.
 */
export default function CLIDeviceSignIn(props: { page: AuthPageData }) {
  const t = useT()
  const device = () => props.page.device
  const context = () => device()?.context ?? null
  const keyAccess = () => context()?.intent === "keys"
  const clientLabel = () => {
    const client = context()?.client.trim() || t(msg("Ditto CLI"))
    const version = context()?.clientVersion.trim()
    return version ? `${client} ${version}` : client
  }
  const account = () => {
    const session = props.page.session
    const active = session?.accounts.find(
      (entry) => entry.userID === session.userID
    )
    return session?.email || active?.displayName || ""
  }

  return (
    <Card class="mx-auto w-full max-w-lg" data-testid="auth-cli-device">
      <CardHeader class="text-center">
        <div class="mb-3 flex justify-center">
          <SquareTerminal class="h-10 w-10 text-primary" aria-hidden="true" />
        </div>
        <CardTitle>
          <h1 class="auth-title">
            <Switch
              fallback={
                <Show
                  when={keyAccess()}
                  fallback={<T>Sign in to the Ditto CLI</T>}
                >
                  <T>Sign in with access to your provider keys</T>
                </Show>
              }
            >
              <Match when={device()?.outcome === "approved"}>
                <T>You're signed in</T>
              </Match>
              <Match when={device()?.outcome === "cancelled"}>
                <T>Sign-in not approved</T>
              </Match>
            </Switch>
          </h1>
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <ConsentPublicError page={props.page} />
        <Switch
          fallback={
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                Couldn't load this sign-in. Reload the page to try again. If it
                keeps failing, run heyditto login again.
              </T>
            </p>
          }
        >
          <Match when={device()?.outcome === "approved"}>
            <p
              role="status"
              class="text-center text-sm"
              data-testid="auth-cli-device-approved"
            >
              <T>You're signed in. Return to your terminal.</T>
            </p>
          </Match>
          <Match when={device()?.outcome === "cancelled"}>
            <p role="status" class="text-center text-sm text-muted-foreground">
              <T>
                Nothing was approved, so the CLI is not signed in. You can close
                this tab.
              </T>
            </p>
          </Match>
          <Match when={device()?.lookup === "invalid"}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                This sign-in link is missing its code. Run heyditto login again
                and open the link it prints.
              </T>
            </p>
          </Match>
          <Match when={device()?.lookup === "not_found"}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                This sign-in code was already used or has expired. Run heyditto
                login again.
              </T>
            </p>
          </Match>
          <Match when={context()?.status === "approved"}>
            <p
              role="status"
              class="text-sm text-muted-foreground"
              data-testid="auth-cli-device-already-approved"
            >
              <T>This sign-in was already approved. Return to your terminal.</T>
            </p>
          </Match>
          <Match when={context()?.status === "denied"}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                This sign-in was not approved. Run heyditto login again to start
                over.
              </T>
            </p>
          </Match>
          <Match when={context()?.status === "expired"}>
            <p
              role="status"
              class="text-sm text-muted-foreground"
              data-testid="auth-cli-device-expired"
            >
              <T>This sign-in code has expired. Run heyditto login again.</T>
            </p>
          </Match>
          <Match when={context()?.status === "pending" && context()}>
            {(pending) => {
              const groups = () => groupPermissions(pending().permissions)
              const totalCount = () => pending().permissions.length
              return (
                <form
                  method="post"
                  action="/auth/device/approve"
                  class="space-y-4"
                  data-cli-device-form="true"
                >
                  <ConsentRequestFields page={props.page} />
                  <p class="text-center text-sm text-muted-foreground">
                    <Show
                      when={pending().hostname}
                      fallback={
                        <T>
                          Confirm the code shown in your terminal to sign the
                          CLI in to Ditto.
                        </T>
                      }
                    >
                      <T>
                        Confirm the code from <Var>{pending().hostname}</Var> to
                        sign the CLI in to Ditto.
                      </T>
                    </Show>
                  </p>
                  <p
                    class="text-center font-mono text-3xl font-semibold tracking-[0.2em]"
                    data-testid="auth-cli-device-code"
                  >
                    <span aria-hidden="true">{device()?.userCode}</span>
                    <span class="sr-only">
                      {t(msg("Sign-in code {{code}}"), {
                        code: (device()?.userCode ?? "").split("").join(" "),
                      })}
                    </span>
                  </p>
                  <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border border-border p-3 text-sm">
                    <dt class="text-muted-foreground">
                      <T>App</T>
                    </dt>
                    <dd class="min-w-0 break-words">{clientLabel()}</dd>
                    <Show when={pending().hostname}>
                      <dt class="text-muted-foreground">
                        <T>Computer</T>
                      </dt>
                      <dd class="min-w-0 break-words">{pending().hostname}</dd>
                    </Show>
                    <Show when={account()}>
                      <dt class="text-muted-foreground">
                        <T>Account</T>
                      </dt>
                      <dd class="min-w-0 break-words">{account()}</dd>
                    </Show>
                  </dl>
                  <Show
                    when={
                      pending().clientUnverified || pending().networkMismatch
                    }
                  >
                    <div
                      class="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
                      data-testid="auth-cli-device-unverified"
                    >
                      <Lock
                        class="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                        aria-hidden="true"
                      />
                      <p>
                        <Show
                          when={pending().networkMismatch}
                          fallback={
                            <T>
                              The app name and computer shown above are
                              self-reported and unverified. Approve only if you
                              requested this code yourself.
                            </T>
                          }
                        >
                          <T>
                            This sign-in code was requested from a different
                            network than your browser, and the app name and
                            computer are unverified. Do not approve if someone
                            sent you this link.
                          </T>
                        </Show>
                      </p>
                    </div>
                  </Show>
                  <Show when={keyAccess()}>
                    <div
                      class="flex gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground"
                      data-testid="auth-cli-device-key-access"
                    >
                      <Lock
                        class="mt-0.5 h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <p>
                        <T>
                          This sign-in can also save, replace, turn off and
                          remove the AI provider keys in your Ditto account (GM,
                          OpenRouter, OpenAI and others). It can't read them
                          back. Approve only if you started it.
                        </T>
                      </p>
                    </div>
                  </Show>
                  <Show when={totalCount() > 0}>
                    <section
                      class="space-y-3 pt-1"
                      aria-labelledby="cli-device-permissions-heading"
                      data-testid="auth-cli-device-permissions"
                    >
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <h2
                          id="cli-device-permissions-heading"
                          class="text-sm font-semibold text-foreground"
                        >
                          <T>This sign-in also asks to:</T>
                        </h2>
                        <span
                          class="text-xs tabular-nums text-muted-foreground"
                          data-permission-summary="true"
                          data-permission-total={String(totalCount())}
                          data-permission-summary-template={t(
                            msg("{{checked}} of {{total}} allowed"),
                            {
                              checked: "__CHECKED__",
                              total: "__TOTAL__",
                            }
                          )}
                        >
                          {t(msg("{{checked}} of {{total}} allowed"), {
                            checked: "0",
                            total: String(totalCount()),
                          })}
                        </span>
                      </div>
                      <div class="space-y-3">
                        <For each={groups()}>
                          {(group) => (
                            <div
                              role="group"
                              aria-labelledby={`cli-perm-group-${group.id}`}
                              class="auth-perm-group"
                              data-testid={`auth-cli-perm-group-${group.id}`}
                              data-permission-group-container={group.id}
                            >
                              <div class="auth-perm-group-header">
                                <div class="min-w-0">
                                  <h3
                                    id={`cli-perm-group-${group.id}`}
                                    class="text-sm font-semibold text-foreground"
                                  >
                                    {group.title}
                                  </h3>
                                  <p
                                    class="text-xs tabular-nums text-muted-foreground"
                                    data-permission-group-count={group.id}
                                    data-permission-group-total={String(
                                      group.permissions.length
                                    )}
                                    data-permission-group-template={t(
                                      msg("{{checked}} of {{total}} selected"),
                                      {
                                        checked: "__CHECKED__",
                                        total: "__TOTAL__",
                                      }
                                    )}
                                  >
                                    {t(
                                      msg("{{checked}} of {{total}} selected"),
                                      {
                                        checked: "0",
                                        total: String(group.permissions.length),
                                      }
                                    )}
                                  </p>
                                </div>
                                <Show when={group.permissions.length > 1}>
                                  <label class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 text-xs font-medium text-foreground hover:bg-muted/60 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring">
                                    <input
                                      type="checkbox"
                                      name="permission_group_all"
                                      value={group.id}
                                      data-permission-group-all={group.id}
                                      class="h-4 w-4 shrink-0 accent-primary"
                                    />
                                    <span>
                                      <T>Allow all</T>
                                    </span>
                                  </label>
                                </Show>
                              </div>
                              <div>
                                <For each={group.permissions}>
                                  {(permission) => {
                                    const risk = () =>
                                      permissionRisk(permission)
                                    return (
                                      <label
                                        class="auth-perm-row"
                                        data-risk={risk()}
                                        data-testid={`auth-cli-perm-${permission.id}`}
                                      >
                                        <input
                                          type="checkbox"
                                          name="permission"
                                          value={permission.id}
                                          data-permission-group={group.id}
                                          class="mt-px h-4 w-4 shrink-0 accent-primary"
                                        />
                                        <span class="min-w-0 flex-1 space-y-1">
                                          <span class="flex flex-wrap items-center gap-2">
                                            <span class="text-sm font-medium text-foreground">
                                              {permission.title ||
                                                permission.id}
                                            </span>
                                            <Show when={risk() === "sensitive"}>
                                              <span
                                                class="auth-perm-badge"
                                                data-risk="sensitive"
                                              >
                                                <TriangleAlert
                                                  class="h-3 w-3 shrink-0"
                                                  aria-hidden="true"
                                                />
                                                <T>Sensitive</T>
                                              </span>
                                            </Show>
                                            <Show when={risk() === "high"}>
                                              <span
                                                class="auth-perm-badge"
                                                data-risk="high"
                                              >
                                                <ShieldAlert
                                                  class="h-3 w-3 shrink-0"
                                                  aria-hidden="true"
                                                />
                                                <T>High impact</T>
                                              </span>
                                            </Show>
                                          </span>
                                          <Show when={permission.description}>
                                            <span class="block text-xs leading-relaxed text-muted-foreground">
                                              {permission.description}
                                            </span>
                                          </Show>
                                        </span>
                                      </label>
                                    )
                                  }}
                                </For>
                              </div>
                            </div>
                          )}
                        </For>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Tick only what you want to allow. The CLI signs in
                          without the rest.
                        </T>
                      </p>
                    </section>
                  </Show>
                  <Show when={(pending().alsoGranted ?? []).length > 0}>
                    <section
                      class="space-y-1.5 pt-1 text-xs leading-relaxed text-muted-foreground"
                      aria-labelledby="cli-device-basics-heading"
                      data-testid="auth-cli-device-basics"
                    >
                      <h2
                        id="cli-device-basics-heading"
                        class="font-semibold text-foreground"
                      >
                        <T>Every CLI sign-in can also:</T>
                      </h2>
                      <ul class="list-disc space-y-0.5 pl-4">
                        <For each={pending().alsoGranted ?? []}>
                          {(permission) => (
                            <li>{permission.title || permission.id}</li>
                          )}
                        </For>
                      </ul>
                    </section>
                  </Show>
                  <div class="flex flex-col gap-2.5 pt-1 sm:flex-row sm:gap-3">
                    <Button
                      type="submit"
                      class="min-h-11 w-full font-semibold sm:flex-1"
                    >
                      <T>Approve</T>
                    </Button>
                    <Button
                      type="submit"
                      formaction="/auth/device/cancel"
                      formnovalidate
                      variant="outline"
                      class="min-h-11 w-full sm:flex-1"
                    >
                      <T>Cancel</T>
                    </Button>
                  </div>
                  <p class="auth-muted text-center text-xs">
                    <T>
                      If you didn't just run heyditto login, cancel and close
                      this tab.
                    </T>
                  </p>
                </form>
              )
            }}
          </Match>
        </Switch>
      </CardContent>
    </Card>
  )
}
