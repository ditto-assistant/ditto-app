import { Github, Loader2 } from "lucide-solid"
import { type Accessor, createMemo, Match, Show, Switch } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  useDittoCodeInstallation,
  useGitHubOAuth,
  useGitHubStatus,
} from "@/hooks/useGitHub"
import { msg, T, useT } from "@/i18n"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import {
  type CodeGateState,
  codeGateState,
  DITTO_CODE_INSTALL_URL,
} from "./codeGate"
import type { JSX } from "@solidjs/web"

export interface CodeGate {
  state: Accessor<CodeGateState>
  /** The linked GitHub login, when there is one. */
  login: Accessor<string>
  retry: () => void
}

/**
 * GitHub connection + Ditto Code installation, as one gate state. Reads query
 * payloads untracked (the page and the rail panel must not register their
 * boundaries with these resources) and keeps its reactivity on status fields.
 */
export function useCodeGate(): CodeGate {
  const status = useGitHubStatus()
  const connected = createMemo(() => {
    if (status.status !== "success" || status.isPlaceholderData) return false
    const data = untrackedQueryData(status)
    return !!data?.connected && !data.reauthorizationRequired
  })
  const installation = useDittoCodeInstallation({ enabled: connected })
  const state = createMemo<CodeGateState>(() => {
    const data =
      status.status === "success" ? untrackedQueryData(status) : undefined
    void installation.dataUpdatedAt
    const answer =
      installation.status === "success"
        ? untrackedQueryData(installation)
        : null
    return codeGateState({
      isPending: status.status === "pending",
      isPlaceholderData: status.isPlaceholderData,
      isError: status.status === "error",
      status: data,
      installed: answer ? answer.installed : undefined,
      // Seeded with null at updatedAt 0, so "never answered" is exactly
      // updatedAt 0 without an error — including the tick before the fetch
      // starts, which would otherwise flash the unverified hint.
      installationPending:
        connected() &&
        installation.dataUpdatedAt === 0 &&
        installation.status !== "error",
    })
  })
  const login = createMemo(() => {
    if (status.status !== "success" || status.isPlaceholderData) return ""
    return untrackedQueryData(status)?.connection?.githubLogin ?? ""
  })
  return {
    state,
    login,
    retry: () => {
      void status.refetch()
      if (connected()) void installation.refetch()
    },
  }
}

/**
 * The inline onboarding card: what is missing and the one action that fixes
 * it. Renders nothing once the gate is open.
 */
export function V2CodeGateCard(props: { gate: CodeGate }): JSX.Element {
  const t = useT()
  const oauth = useGitHubOAuth()
  const state = () => props.gate.state()
  return (
    <Show when={state() !== "ready"}>
      <Switch>
        <Match when={state() === "loading"}>
          <div
            class="v2-code-gate is-loading"
            role="status"
            aria-label={t(msg("Checking GitHub"))}
          >
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>
              <T>Checking your GitHub connection…</T>
            </span>
          </div>
        </Match>
        <Match when={state() === "error"}>
          <section class="v2-code-gate" aria-labelledby="v2-code-gate-title">
            <div class="v2-code-gate-copy">
              <h2 id="v2-code-gate-title">
                <T>Couldn't reach GitHub</T>
              </h2>
              <p>
                <T>
                  Ditto couldn't check your GitHub connection. It may be a
                  temporary outage.
                </T>
              </p>
            </div>
            <Button variant="outline" onClick={() => props.gate.retry()}>
              <T>Try again</T>
            </Button>
          </section>
        </Match>
        <Match when={state() === "connect" || state() === "reconnect"}>
          <section class="v2-code-gate" aria-labelledby="v2-code-gate-title">
            <div class="v2-code-gate-mark" aria-hidden="true">
              <Github class="h-5 w-5" />
            </div>
            <div class="v2-code-gate-copy">
              <h2 id="v2-code-gate-title">
                <Show
                  when={state() === "reconnect"}
                  fallback={<T>Connect GitHub to use Ditto Code</T>}
                >
                  <T>Reconnect GitHub to continue</T>
                </Show>
              </h2>
              <p>
                <Show
                  when={state() === "reconnect"}
                  fallback={
                    <T>
                      Connect GitHub, then install Ditto Code to let it clone
                      your repositories and open pull requests.
                    </T>
                  }
                >
                  <T>
                    GitHub revoked or expired Ditto's access. Sign in again to
                    keep starting tasks on your repositories.
                  </T>
                </Show>
              </p>
            </div>
            <Button
              onClick={() => void oauth.connect()}
              disabled={oauth.isConnecting()}
              aria-busy={oauth.isConnecting() ? "true" : "false"}
              data-testid="code-gate-connect"
            >
              <Show
                when={!oauth.isConnecting()}
                fallback={<Loader2 class="h-4 w-4 animate-spin" />}
              >
                <Github class="h-4 w-4" aria-hidden="true" />
              </Show>
              <Show
                when={state() === "reconnect"}
                fallback={<T>Connect GitHub</T>}
              >
                <T>Reconnect GitHub</T>
              </Show>
            </Button>
          </section>
        </Match>
        <Match when={state() === "install"}>
          <section class="v2-code-gate" aria-labelledby="v2-code-gate-title">
            <div class="v2-code-gate-mark" aria-hidden="true">
              <Github class="h-5 w-5" />
            </div>
            <div class="v2-code-gate-copy">
              <h2 id="v2-code-gate-title">
                <T>Install Ditto Code on GitHub to continue</T>
              </h2>
              <p>
                <Show
                  when={props.gate.login()}
                  fallback={
                    <T>
                      GitHub is connected. Install the Ditto Code app on the
                      accounts and organizations whose repositories it should
                      work on.
                    </T>
                  }
                >
                  {t(
                    msg(
                      "Signed in as {{login}}. Install the Ditto Code app on the accounts and organizations whose repositories it should work on."
                    ),
                    { login: props.gate.login() }
                  )}
                </Show>
              </p>
            </div>
            <div class="v2-code-gate-actions">
              <Button
                as="a"
                href={DITTO_CODE_INSTALL_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-busy={oauth.isInstalling() ? "true" : "false"}
                data-testid="code-gate-install"
                onClick={(event: MouseEvent) => {
                  if (oauth.isInstalling()) {
                    event.preventDefault()
                    return
                  }
                  oauth.prepareAppInstallation()
                }}
              >
                <Show
                  when={!oauth.isInstalling()}
                  fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                >
                  <Github class="h-4 w-4" aria-hidden="true" />
                </Show>
                <Show
                  when={!oauth.isInstalling()}
                  fallback={<T>Waiting for GitHub…</T>}
                >
                  <T>Install Ditto Code</T>
                </Show>
              </Button>
              <Button variant="ghost" onClick={() => props.gate.retry()}>
                <T>I've installed it</T>
              </Button>
            </div>
          </section>
        </Match>
        <Match when={state() === "unverified"}>
          <p class="v2-code-gate-hint">
            <T>
              Working on private repositories or an organization? Install the
              Ditto Code app there too.
            </T>{" "}
            <a
              href={DITTO_CODE_INSTALL_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => oauth.prepareAppInstallation()}
            >
              <T>Install Ditto Code</T>
            </a>
          </p>
        </Match>
      </Switch>
    </Show>
  )
}
