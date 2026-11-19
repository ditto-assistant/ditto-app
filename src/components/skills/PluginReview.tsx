import { Loader2 } from "lucide-solid"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import type { Company } from "@/api/companies"
import {
  ACCOUNT_PLUGIN_SCOPE,
  type InstalledPlugin,
  type Plugin,
  type PluginCatalog,
  type PluginPin,
  type PluginScope,
  type PluginSkill,
} from "@/api/plugins"
import { RadioList } from "@/components/merge/mergeParts"
import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useInstallPlugin, usePluginList } from "@/hooks/usePlugins"
import { useDesktopExternalLink } from "@/hooks/useDesktopExternalLink"
import { msg, T, useT, Var } from "@/i18n"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  repositoryName,
  reviewParts,
  safeHttpUrl,
  shortCommit,
  sourceUrl,
} from "@/lib/pluginSkills"
import { queryData } from "@/lib/queryData"
import { getErrorCode } from "@/types/errors"
import {
  CodeBlock,
  Disclosure,
  InlineError,
  LicenseLine,
  SourceLink,
} from "./PluginParts"
import {
  componentKindLabel,
  formatLabel,
  skillCountLabel,
  skillStatusLabel,
} from "./pluginLabels"

/** What an install sends: the previewed pin, or an official app's bundle. */
export type PluginInstallSource =
  | { kind: "pin"; pin: PluginPin }
  | { kind: "officialApp"; app: string }

const ACCOUNT_TARGET = "account"

function SectionTitle(props: { children: string }) {
  return <h4 class="text-sm font-semibold">{props.children}</h4>
}

function SkillItem(props: { plugin: Plugin; skill: PluginSkill }) {
  const t = useT()
  return (
    <li class="grid min-w-0 gap-1 py-3">
      <p class="break-words font-mono text-sm font-medium">
        {props.skill.name}
      </p>
      <p class="text-sm text-muted-foreground">{props.skill.description}</p>
      <Show when={!props.skill.modelInvocable}>
        <p class="text-xs text-muted-foreground">
          {t(msg("Runs only when you type /{{command}}"), {
            command: `${props.plugin.name}:${props.skill.name}`,
          })}
        </p>
      </Show>
      <Show when={!props.skill.userInvocable}>
        <p class="text-xs text-muted-foreground">
          <T>Ditto decides when to use it; it isn't offered as a / command.</T>
        </p>
      </Show>
      <Show when={props.skill.markdown}>
        {(markdown) => (
          <Disclosure summary={<T>Show SKILL.md</T>}>
            <CodeBlock text={markdown()} />
          </Disclosure>
        )}
      </Show>
      <Show when={props.skill.files.length > 0}>
        <Disclosure
          summary={
            props.skill.files.length === 1
              ? t(msg("1 reference file, loaded when needed"))
              : t(msg("{{count}} reference files, loaded when needed"), {
                  count: props.skill.files.length,
                })
          }
        >
          <For each={props.skill.files}>
            {(file) => (
              <Show
                when={file.text}
                fallback={
                  <p class="break-all font-mono text-xs">{file.path}</p>
                }
              >
                {(text) => (
                  <Disclosure
                    summary={
                      <span class="break-all font-mono text-xs">
                        {file.path}
                      </span>
                    }
                  >
                    <CodeBlock text={text()} />
                  </Disclosure>
                )}
              </Show>
            )}
          </For>
        </Disclosure>
      </Show>
      <Show when={props.skill.notCarried.length > 0}>
        <Disclosure
          summary={
            props.skill.notCarried.length === 1
              ? t(msg("1 file left behind"))
              : t(msg("{{count}} files left behind"), {
                  count: props.skill.notCarried.length,
                })
          }
        >
          <ul class="grid gap-1">
            <For each={props.skill.notCarried}>
              {(line) => <li class="break-all font-mono text-xs">{line}</li>}
            </For>
          </ul>
        </Disclosure>
      </Show>
    </li>
  )
}

/** Why something was left out, and the issue that tracks it. */
function Reason(props: { reason?: string; followup?: string }) {
  return (
    <>
      <Show when={props.reason}>
        <p class="text-sm text-muted-foreground">{props.reason}</p>
      </Show>
      <Show when={props.followup}>
        <p class="text-xs text-muted-foreground">
          <T>
            Follow-up: <Var>{props.followup}</Var>
          </T>
        </p>
      </Show>
    </>
  )
}

function AuthorName(props: { name: string; url?: string }) {
  return (
    <Show when={safeHttpUrl(props.url)} fallback={props.name}>
      {(href) => (
        <a
          href={href()}
          target="_blank"
          rel="noreferrer noopener"
          class="underline underline-offset-2"
        >
          {props.name}
        </a>
      )}
    </Show>
  )
}

/**
 * A plugin as the importer read it: who published it, the licence, the exact
 * commit, each skill (with its text when previewed), what is not imported and
 * why, the MCP servers it names and its notices. Installed plugins show the
 * same outline without skill text.
 */
export function PluginDetails(props: {
  plugin: Plugin
  /** The marketplace it was chosen from, shown when that is another repository. */
  catalog?: PluginCatalog
  /** Off where the surrounding row already names the plugin. */
  showHeader?: boolean
}) {
  const t = useT()
  const parts = createMemo(() => reviewParts(props.plugin))
  const homepage = () => safeHttpUrl(props.plugin.homepage)
  const listedIn = () =>
    props.catalog && props.catalog.repository !== props.plugin.source.repository
      ? props.catalog
      : undefined

  return (
    <div class="grid min-w-0 gap-5">
      <Show when={props.showHeader !== false}>
        <header class="grid min-w-0 gap-1">
          <h3 class="break-words text-base font-semibold">
            {props.plugin.displayName || props.plugin.name}
          </h3>
          <p class="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
            <Show when={props.plugin.author.name}>
              {(name) => (
                <span>
                  <T>
                    by{" "}
                    <Var>
                      <AuthorName name={name()} url={props.plugin.author.url} />
                    </Var>
                  </T>
                </span>
              )}
            </Show>
            <Show when={props.plugin.version}>
              {(version) => <span class="font-mono">v{version()}</span>}
            </Show>
            <Show when={props.plugin.category}>
              {(category) => <span>{category()}</span>}
            </Show>
            <Show when={homepage()}>
              {(href) => (
                <a
                  href={href()}
                  target="_blank"
                  rel="noreferrer noopener"
                  class="underline underline-offset-2"
                >
                  <T>Homepage</T>
                </a>
              )}
            </Show>
          </p>
          <Show when={props.plugin.description}>
            <p class="text-sm">{props.plugin.description}</p>
          </Show>
        </header>
      </Show>

      <dl class="grid min-w-0 gap-x-4 gap-y-2 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
        <dt class="text-muted-foreground">
          <T>Source</T>
        </dt>
        <dd class="grid min-w-0 gap-1">
          <SourceLink source={props.plugin.source} />
          <Show when={listedIn()}>
            {(catalog) => (
              <span class="text-xs text-muted-foreground">
                <T>
                  Listed in <Var>{repositoryName(catalog().repository)}</Var>
                </T>
              </span>
            )}
          </Show>
        </dd>
        <dt class="text-muted-foreground">
          <T>Licence</T>
        </dt>
        <dd class="min-w-0">
          <LicenseLine license={props.plugin.license} />
        </dd>
        <Show when={props.plugin.formats.length > 0}>
          <dt class="text-muted-foreground">
            <T>Published for</T>
          </dt>
          <dd class="min-w-0">
            {props.plugin.formats
              .map((format) => formatLabel(format, t))
              .join(", ")}
          </dd>
        </Show>
      </dl>

      <div class="grid min-w-0 gap-1">
        <SectionTitle>
          {t(msg("Skills that install ({{count}})"), {
            count: parts().importable.length,
          })}
        </SectionTitle>
        <Show
          when={parts().importable.length > 0}
          fallback={
            <p class="text-sm text-muted-foreground" role="note">
              <T>
                Nothing in this plugin can be imported yet. The reasons are
                listed below.
              </T>
            </p>
          }
        >
          <ul class="divide-y divide-border">
            <For each={parts().importable}>
              {(skill) => <SkillItem plugin={props.plugin} skill={skill} />}
            </For>
          </ul>
        </Show>
      </div>

      <Show
        when={
          parts().notImported.length > 0 ||
          props.plugin.components.length > 0 ||
          props.plugin.problems.length > 0
        }
      >
        <div class="grid min-w-0 gap-1">
          <SectionTitle>{t(msg("Not imported"))}</SectionTitle>
          <ul class="divide-y divide-border">
            <For each={parts().notImported}>
              {(skill) => (
                <li class="grid min-w-0 gap-1 py-3">
                  <p class="flex flex-wrap items-center gap-2">
                    <span class="break-words font-mono text-sm">
                      {skill.name}
                    </span>
                    <Badge variant="secondary">
                      {skillStatusLabel(skill.status, t)}
                    </Badge>
                  </p>
                  <Reason reason={skill.reason} followup={skill.followup} />
                  <Show when={skill.scripts.length > 0}>
                    <p class="break-all font-mono text-xs text-muted-foreground">
                      {skill.scripts.join(", ")}
                    </p>
                  </Show>
                </li>
              )}
            </For>
            <For each={props.plugin.components}>
              {(component) => (
                <li class="grid min-w-0 gap-1 py-3">
                  <p class="flex flex-wrap items-center gap-2">
                    <span class="text-sm font-medium">
                      {componentKindLabel(component.kind, t)}
                    </span>
                    <Badge variant="secondary">
                      {skillStatusLabel(component.status, t)}
                    </Badge>
                  </p>
                  <Reason
                    reason={component.reason}
                    followup={component.followup}
                  />
                  <Show when={component.paths.length > 0}>
                    <p class="break-all font-mono text-xs text-muted-foreground">
                      {component.paths.join(", ")}
                    </p>
                  </Show>
                </li>
              )}
            </For>
            <Show when={props.plugin.problems.length > 0}>
              <li class="grid min-w-0 gap-1 py-3">
                <p class="text-sm font-medium">
                  <T>Manifest problems</T>
                </p>
                <ul class="grid gap-1">
                  <For each={props.plugin.problems}>
                    {(problem) => (
                      <li class="break-words text-sm text-muted-foreground">
                        {problem}
                      </li>
                    )}
                  </For>
                </ul>
              </li>
            </Show>
          </ul>
        </div>
      </Show>

      <Show when={props.plugin.mcpServers.length > 0}>
        <div class="grid min-w-0 gap-2">
          <SectionTitle>{t(msg("MCP servers it names"))}</SectionTitle>
          <p class="text-sm text-muted-foreground">
            <T>
              Installing connects nothing. A remote server connects through
              Connectors or Custom tools (MCP), with its own sign-in. Local
              servers aren't supported yet.
            </T>
          </p>
          <ul class="divide-y divide-border">
            <For each={props.plugin.mcpServers}>
              {(server) => (
                <li class="grid min-w-0 gap-1 py-2">
                  <p class="flex flex-wrap items-center gap-2 text-sm">
                    <span class="break-words font-medium">{server.name}</span>
                    <Badge variant="outline">{server.transport}</Badge>
                  </p>
                  <p class="break-all font-mono text-xs text-muted-foreground">
                    {server.url ?? server.command}
                  </p>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <Show when={props.plugin.notices.length > 0}>
        <div class="grid min-w-0 gap-1">
          <SectionTitle>{t(msg("Licence and notices"))}</SectionTitle>
          <p class="text-sm text-muted-foreground">
            <T>Ditto keeps these texts with the install.</T>
          </p>
          <For each={props.plugin.notices}>
            {(notice) => (
              <Disclosure
                summary={
                  <span class="break-all font-mono text-xs">{notice.path}</span>
                }
              >
                <CodeBlock text={notice.text} />
              </Disclosure>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

/**
 * Everything a person should see before a plugin's skills install, then the
 * install itself, pinned to the reviewed commit. Shared by Settings → Skills
 * and an official app's "Add skills".
 */
export function PluginReview(props: {
  plugin: Plugin
  catalog?: PluginCatalog
  install: PluginInstallSource
  /** Team organizations the person can install for; none hides the choice. */
  organizations: readonly Company[]
  onInstalled: (installed: InstalledPlugin, scope: PluginScope) => void
  /** The reviewed version moved upstream: preview it again. */
  onChanged: () => void
}) {
  const t = useT()
  const [linkRecovery, setLinkRecovery] = createSignal<{
    href: string
    scope: number
    message: string
  }>()
  const reviewLinks = () => [
    safeHttpUrl(props.plugin.homepage),
    safeHttpUrl(props.plugin.author.url),
    safeHttpUrl(props.catalog?.owner.url),
    sourceUrl(props.plugin.source),
    props.catalog && sourceUrl(props.catalog),
  ]
  const followDesktopLink = useDesktopExternalLink((href) => {
    if (!reviewLinks().includes(href)) return
    setLinkRecovery({
      href,
      scope: getNotificationScopeRevision(),
      message: t(msg("Couldn't open this link.")),
    })
  })
  const recovery = () => {
    const current = linkRecovery()
    return current &&
      current.scope === getNotificationScopeRevision() &&
      reviewLinks().includes(current.href)
      ? current
      : undefined
  }
  const copyLink = async () => {
    const current = recovery()
    if (!current) return
    const copied = await copyTextToClipboard(current.href)
    if (current !== recovery()) return
    setLinkRecovery({
      ...current,
      message: copied
        ? t(msg("Link copied"))
        : t(msg("Failed to copy to clipboard")),
    })
  }
  const targetLabelId = createUniqueId()
  const importable = createMemo(() => reviewParts(props.plugin).importable)
  const title = () => props.plugin.displayName || props.plugin.name
  const [chosenTarget, setTarget] = createSignal(ACCOUNT_TARGET)
  // An official app's bundle installs for the person's own account.
  const organizations = () =>
    props.install.kind === "officialApp" ? [] : props.organizations
  const organization = () =>
    organizations().find((company) => company.id === chosenTarget())
  // An organization that left the list (a role change, a refetch) falls back
  // to the account, so the selected option is always where the install goes.
  const target = () => organization()?.id ?? ACCOUNT_TARGET
  const scope = (): PluginScope => {
    const company = organization()
    return company
      ? { scope: "company", companyId: company.id }
      : ACCOUNT_PLUGIN_SCOPE
  }
  const installs = usePluginList(scope)
  const alreadyInstalled = () =>
    queryData(installs)?.installs.some(
      (install) => install.name === props.plugin.name
    ) ?? false
  const install = useInstallPlugin()
  const [error, setError] = createSignal<UserFacingError | null>(null)
  // Wait for the chosen scope's list: until it loads, "already installed"
  // cannot be known.
  const canInstall = () =>
    importable().length > 0 &&
    !installs.isPending &&
    !alreadyInstalled() &&
    !install.isPending

  const submit = async () => {
    if (!canInstall()) return
    setError(null)
    const chosen = scope()
    try {
      const installed = await install.mutate({
        scope: chosen,
        install:
          props.install.kind === "pin"
            ? { pin: props.install.pin }
            : { officialApp: props.install.app },
      })
      props.onInstalled(installed, chosen)
    } catch (err) {
      if (getErrorCode(err) === "plugin_changed") {
        props.onChanged()
        return
      }
      setError(
        toUserFacingError(err, t, {
          operation: t(msg("Couldn't install {{name}}"), { name: title() }),
        })
      )
    }
  }

  return (
    <section
      class="grid min-w-0 gap-5"
      aria-label={t(msg("Review {{name}}"), { name: title() })}
      data-testid="plugin-review"
      onClick={followDesktopLink}
      onAuxClick={followDesktopLink}
    >
      <PluginDetails plugin={props.plugin} catalog={props.catalog} />
      <Show when={recovery()}>
        {(link) => (
          <div class="flex flex-wrap items-center gap-2 text-sm" role="status">
            <span>{link().message}</span>
            <Button
              type="button"
              variant="outline"
              class="min-h-11"
              onClick={() => void copyLink()}
            >
              <T>Copy link</T>
            </Button>
          </div>
        )}
      </Show>
      <form
        class="grid min-w-0 gap-3 border-t border-border pt-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Show when={organizations().length > 0}>
          <div class="grid gap-1.5">
            <p id={targetLabelId} class="text-sm font-medium">
              <T>Install for</T>
            </p>
            <RadioList
              name={`plugin-install-target-${targetLabelId}`}
              labelledBy={targetLabelId}
              value={target()}
              disabled={install.isPending}
              options={[
                { value: ACCOUNT_TARGET, label: t(msg("My account")) },
                ...organizations().map((company) => ({
                  value: company.id,
                  label: company.name,
                  detail: t(msg("Organization")),
                })),
              ]}
              onChange={(value) => {
                setTarget(value)
                setError(null)
              }}
            />
          </div>
        </Show>
        <p class="text-sm text-muted-foreground">
          {t(
            msg(
              "Installs are pinned to commit {{commit}} and never update on their own. Check for updates shows what changed before anything applies."
            ),
            { commit: shortCommit(props.plugin.source.commit) }
          )}
        </p>
        <Show when={alreadyInstalled()}>
          <p class="text-sm" role="status">
            {organization()
              ? t(
                  msg(
                    "Already installed for {{organization}}. Check it for updates in the list below."
                  ),
                  { organization: organization()!.name }
                )
              : props.install.kind === "officialApp"
                ? // An app's dialog has no list below it.
                  t(
                    msg(
                      "Already installed for your account. Check it for updates in Settings › Skills."
                    )
                  )
                : t(
                    msg(
                      "Already installed for your account. Check it for updates in the list below."
                    )
                  )}
          </p>
        </Show>
        <Show when={error()}>
          {(current) => <InlineError error={current()} />}
        </Show>
        <div class="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            class="min-h-11 md:min-h-9"
            disabled={!canInstall()}
            aria-busy={install.isPending ? "true" : "false"}
            data-testid="plugin-install"
          >
            <Show when={install.isPending}>
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            </Show>
            {t(msg("Install {{skills}}"), {
              skills: skillCountLabel(importable().length, t),
            })}
          </Button>
        </div>
      </form>
    </section>
  )
}
