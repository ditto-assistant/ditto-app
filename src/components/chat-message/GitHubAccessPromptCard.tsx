import { Github, Loader2 } from "lucide-solid"
import { createEffect, createMemo, For, Match, Show, Switch } from "solid-js"
import { z } from "zod"
import { Check, ExternalLink } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { DITTO_CODE_INSTALL_URL } from "@/components/code/codeGate"
import { useGitHubOAuth, useGitHubStatus } from "@/hooks/useGitHub"
import { msg, T, useT } from "@/i18n"
import {
  markGitHubAccessActionTaken,
  reportGitHubOAuthConnected,
} from "@/lib/interactiveToolResults"
import { queryData } from "@/lib/queryData"

const GitHubAccessRepoSchema = z.object({
  repository: z.string().min(1),
  owner: z.string().optional(),
  ownerType: z.string().optional(),
  state: z.string().min(1),
  admin: z.boolean().optional(),
  installationId: z.number().optional(),
  actionUrl: z.string().optional(),
  installUrl: z.string().optional(),
  configureUrl: z.string().optional(),
})

export const GitHubAccessPromptSchema = z.object({
  kind: z.literal("github_access_prompt"),
  status: z.string().optional(),
  state: z.enum([
    "not_connected",
    "reconnect_required",
    "not_installed",
    "repository_not_selected",
    "permissions_pending",
    "suspended",
    "repository_not_visible",
  ]),
  repositories: z.array(GitHubAccessRepoSchema).default([]),
  actionUrl: z.string().optional(),
  installUrl: z.string().optional(),
  configureUrl: z.string().optional(),
  prompt: z.string().optional(),
})

export type GitHubAccessPrompt = z.infer<typeof GitHubAccessPromptSchema>

const ALLOWED_GITHUB_ACTION_PATH =
  /^\/(?:apps\/[A-Za-z0-9._-]+\/installations\/new|settings\/installations(?:\/\d+)?|organizations\/[A-Za-z0-9._-]+\/settings\/installations(?:\/\d+)?)\/?$/

/**
 * Only allow GitHub HTTPS URLs pointing at a GitHub App installation page or
 * installation settings route (never arbitrary GitHub pages like OAuth flows).
 */
export function safeGitHubActionUrl(
  candidate: string | undefined,
  fallback?: string
): string | undefined {
  for (const raw of [candidate, fallback]) {
    if (!raw) continue
    try {
      const parsed = new URL(raw)
      if (
        parsed.protocol === "https:" &&
        parsed.hostname === "github.com" &&
        ALLOWED_GITHUB_ACTION_PATH.test(parsed.pathname)
      ) {
        return parsed.toString()
      }
    } catch {
      // Ignore malformed URLs and try the fallback.
    }
  }
  return undefined
}

/** Derive the GitHub installation settings page when no explicit URL was supplied. */
export function fallbackGitHubSettingsUrl(
  prompt: GitHubAccessPrompt
): string | undefined {
  if (prompt.state === "not_installed") return DITTO_CODE_INSTALL_URL
  if (
    prompt.state !== "repository_not_selected" &&
    prompt.state !== "permissions_pending" &&
    prompt.state !== "suspended"
  ) {
    return undefined
  }
  const blocked = prompt.repositories.find((repo) => repo.state !== "granted")
  const owner = blocked?.owner?.trim()
  const isOrg =
    blocked?.ownerType?.toLowerCase() === "organization" &&
    !!owner &&
    /^[A-Za-z0-9._-]+$/.test(owner)
  const installId =
    typeof blocked?.installationId === "number" && blocked.installationId > 0
      ? String(Math.trunc(blocked.installationId))
      : ""
  if (isOrg) {
    const base = `https://github.com/organizations/${encodeURIComponent(owner)}/settings/installations`
    return installId ? `${base}/${installId}` : base
  }
  return installId
    ? `https://github.com/settings/installations/${installId}`
    : "https://github.com/settings/installations"
}

function repoStateLabel(
  state: string,
  t: ReturnType<typeof useT>
): string | null {
  switch (state) {
    case "granted":
      return t(msg("Granted"))
    case "not_connected":
      return t(msg("Connect GitHub"))
    case "reconnect_required":
      return t(msg("Reconnect GitHub"))
    case "not_installed":
      return t(msg("Install Ditto Code"))
    case "repository_not_selected":
      return t(msg("Not selected"))
    case "permissions_pending":
      return t(msg("Permissions needed"))
    case "suspended":
      return t(msg("Suspended"))
    case "repository_not_visible":
      return t(msg("Not visible"))
    case "unverified":
      return t(msg("Couldn't verify"))
    default:
      return null
  }
}

/**
 * Inline chat card rendered when execute_agent_job detects that GitHub is not
 * connected or that the Ditto Code GitHub App cannot yet reach one or more
 * repositories requested by the user.
 */
export function GitHubAccessPromptCard(props: {
  prompt: GitHubAccessPrompt
  toolCallId?: string
}) {
  const t = useT()
  const oauth = useGitHubOAuth()
  const status = useGitHubStatus()

  const liveConnected = createMemo(() => {
    if (status.status !== "success" || status.isPlaceholderData) return false
    const data = queryData(status)
    return !!data?.connected && !data.reauthorizationRequired
  })

  createEffect(
    () =>
      status.status === "success" && !status.isPlaceholderData
        ? liveConnected()
        : null,
    (connected) => {
      if (connected !== null) reportGitHubOAuthConnected(connected)
    }
  )

  const liveLogin = createMemo(() => {
    if (status.status !== "success" || status.isPlaceholderData) return ""
    return queryData(status)?.connection?.githubLogin ?? ""
  })

  const isOAuthState = () =>
    props.prompt.state === "not_connected" ||
    props.prompt.state === "reconnect_required"

  const needsAdminHint = createMemo(() =>
    props.prompt.repositories.some(
      (repo) =>
        repo.state === "repository_not_selected" &&
        repo.ownerType?.toLowerCase() === "organization" &&
        repo.admin === false
    )
  )

  const externalHref = createMemo(() => {
    const firstBlocked = props.prompt.repositories.find(
      (repo) => repo.state !== "granted"
    )
    const fallback = fallbackGitHubSettingsUrl(props.prompt)
    return safeGitHubActionUrl(
      props.prompt.actionUrl ??
        firstBlocked?.actionUrl ??
        props.prompt.configureUrl ??
        firstBlocked?.configureUrl ??
        props.prompt.installUrl ??
        firstBlocked?.installUrl,
      fallback
    )
  })

  const heading = createMemo(() => {
    if (isOAuthState() && liveConnected()) {
      return t(msg("GitHub connected"))
    }
    switch (props.prompt.state) {
      case "not_connected":
        return t(msg("Connect GitHub for Ditto Code"))
      case "reconnect_required":
        return t(msg("Reconnect GitHub for Ditto Code"))
      case "not_installed":
        return t(msg("Install Ditto Code on GitHub"))
      case "repository_not_selected":
        return t(msg("Grant repository access to Ditto Code"))
      case "permissions_pending":
        return t(msg("Approve Ditto Code permissions on GitHub"))
      case "suspended":
        return t(msg("Unsuspend Ditto Code on GitHub"))
      case "repository_not_visible":
        return t(msg("Repository not visible to this GitHub account"))
    }
  })

  const body = createMemo(() => {
    if (isOAuthState() && liveConnected()) {
      return liveLogin()
        ? t(
            msg(
              "Connected as {{login}}. Make sure the Ditto Code GitHub App has access to the repositories below, then ask Ditto to prepare the job again."
            ),
            { login: liveLogin() }
          )
        : t(
            msg(
              "GitHub is connected. Make sure the Ditto Code GitHub App has access to the repositories below, then ask Ditto to prepare the job again."
            )
          )
    }
    switch (props.prompt.state) {
      case "not_connected":
        return t(
          msg(
            "Connect your GitHub account so Ditto Code can inspect and work on the selected repositories."
          )
        )
      case "reconnect_required":
        return t(
          msg(
            "Your GitHub connection expired or was revoked. Reconnect GitHub so Ditto Code can access the selected repositories."
          )
        )
      case "not_installed":
        return t(
          msg(
            "Install the Ditto Code GitHub App and select the repositories below so Ditto Code can run this task."
          )
        )
      case "repository_not_selected":
        return needsAdminHint()
          ? t(
              msg(
                "Ditto Code is installed on this organization, but the repositories below are not selected yet. Ask an organization admin to add them, or open the installation settings on GitHub."
              )
            )
          : t(
              msg(
                "Ditto Code is installed, but the repositories below are not included in its repository access yet. Update the selection on GitHub."
              )
            )
      case "permissions_pending":
        return t(
          msg(
            "Accept Ditto Code's updated permissions on GitHub before running this task on the repositories below."
          )
        )
      case "suspended":
        return t(
          msg(
            "The Ditto Code installation for these repositories is suspended on GitHub. Unsuspend it to continue."
          )
        )
      case "repository_not_visible":
        return t(
          msg(
            "Your connected GitHub account cannot see the repositories below. Check the repository name or reconnect with a GitHub account that has access."
          )
        )
    }
  })

  return (
    <section
      class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-chat-inline-card
      data-testid="github-access-prompt-card"
      data-state={props.prompt.state}
      aria-label={heading()}
    >
      <div class="flex items-start gap-3">
        <div
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/50 text-foreground"
          aria-hidden="true"
        >
          <Show
            when={isOAuthState() && liveConnected()}
            fallback={<Github class="h-4 w-4" />}
          >
            <Check class="h-4 w-4 text-emerald-500" />
          </Show>
        </div>
        <div class="min-w-0 flex-1 space-y-2">
          <div class="space-y-1">
            <h3 class="text-sm font-semibold leading-5 text-foreground">
              {heading()}
            </h3>
            <p class="text-xs leading-5 text-muted-foreground">{body()}</p>
          </div>

          <Show when={props.prompt.repositories.length > 0}>
            <ul
              class="flex flex-wrap gap-1.5"
              aria-label={t(msg("Requested repositories"))}
            >
              <For each={props.prompt.repositories}>
                {(repo) => {
                  const statusLabel = repoStateLabel(repo.state, t)
                  return (
                    <li class="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2 py-1 text-xs">
                      <span class="font-mono text-foreground">
                        {repo.repository}
                      </span>
                      <Show when={statusLabel}>
                        <span class="text-[11px] text-muted-foreground">
                          · {statusLabel}
                        </span>
                      </Show>
                    </li>
                  )
                }}
              </For>
            </ul>
          </Show>

          <div class="flex flex-wrap items-center gap-2 pt-1">
            <Switch>
              <Match when={isOAuthState() && liveConnected()}>
                <Button
                  as="a"
                  size="sm"
                  variant="outline"
                  href={externalHref() ?? DITTO_CODE_INSTALL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="github-access-connected-configure-button"
                  onClick={() => oauth.prepareAppInstallation()}
                >
                  <Github class="h-3.5 w-3.5" aria-hidden="true" />
                  <T>Configure Ditto Code repositories</T>
                  <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Match>

              <Match
                when={
                  isOAuthState() ||
                  props.prompt.state === "repository_not_visible"
                }
              >
                <Button
                  size="sm"
                  onClick={() => void oauth.connect()}
                  disabled={oauth.isConnecting()}
                  aria-busy={oauth.isConnecting() ? "true" : "false"}
                  data-testid="github-access-connect-button"
                >
                  <Show
                    when={!oauth.isConnecting()}
                    fallback={<Loader2 class="h-3.5 w-3.5 animate-spin" />}
                  >
                    <Github class="h-3.5 w-3.5" aria-hidden="true" />
                  </Show>
                  <Show
                    when={props.prompt.state === "not_connected"}
                    fallback={<T>Reconnect GitHub</T>}
                  >
                    <T>Connect GitHub</T>
                  </Show>
                </Button>
              </Match>

              <Match when={externalHref()}>
                {(href) => (
                  <Button
                    as="a"
                    size="sm"
                    href={href()}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-busy={oauth.isInstalling() ? "true" : "false"}
                    data-testid="github-access-configure-button"
                    onClick={(event: MouseEvent) => {
                      if (oauth.isInstalling()) {
                        event.preventDefault()
                        return
                      }
                      markGitHubAccessActionTaken(
                        props.prompt,
                        props.toolCallId
                      )
                      oauth.prepareAppInstallation()
                    }}
                  >
                    <Show
                      when={!oauth.isInstalling()}
                      fallback={<Loader2 class="h-3.5 w-3.5 animate-spin" />}
                    >
                      <Github class="h-3.5 w-3.5" aria-hidden="true" />
                    </Show>
                    <Switch fallback={<T>Manage Ditto Code on GitHub</T>}>
                      <Match when={props.prompt.state === "not_installed"}>
                        <T>Install Ditto Code on GitHub</T>
                      </Match>
                      <Match
                        when={props.prompt.state === "repository_not_selected"}
                      >
                        <T>Configure repository access</T>
                      </Match>
                      <Match
                        when={props.prompt.state === "permissions_pending"}
                      >
                        <T>Review permissions on GitHub</T>
                      </Match>
                    </Switch>
                    <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </Match>
            </Switch>
          </div>
        </div>
      </div>
    </section>
  )
}
