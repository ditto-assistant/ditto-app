import { ExternalLink, Globe } from "lucide-solid"
import { For, Show } from "solid-js"
import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"
import { msg, T, useT, Var } from "@/i18n"
import type { JSX } from "@solidjs/web"

function isSafeHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === "https:"
  } catch {
    return false
  }
}

export function effectiveTaskStatusLabel(
  job: Pick<AgentJob, "status" | "publishSummary">,
  defaultLabels: Record<AgentJobStatus, string>
): string {
  if (
    job.status === "awaiting_approval" &&
    (job.publishSummary?.pendingApprovals.length ?? 0) > 0
  ) {
    return msg("Awaiting publish approval")
  }
  return defaultLabels[job.status]
}

/**
 * Honest publish state summary for a Ditto Code job. Clearly separates live
 * URLs, staged bundles that are not live yet, and publish or custom-domain
 * requests still waiting for human approval.
 */
export function JobPublishStatus(props: { job: AgentJob }): JSX.Element {
  const t = useT()
  const summary = () => props.job.publishSummary ?? null

  return (
    <Show when={summary()}>
      {(pub) => (
        <div
          class="mt-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
          data-testid="job-publish-status"
          data-publish-state={pub().state}
        >
          <div class="flex flex-wrap items-center gap-2 font-medium">
            <Globe class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span data-testid="job-publish-summary-text">{pub().summary}</span>
          </div>

          <Show when={pub().live.length > 0}>
            <div class="mt-1.5 space-y-1" data-testid="job-publish-live-list">
              <div class="text-[11px] font-medium text-muted-foreground">
                <T>Live</T>
              </div>
              <ul class="space-y-1">
                <For each={pub().live}>
                  {(item) => (
                    <li class="flex flex-wrap items-center gap-1.5">
                      <Show
                        when={isSafeHttpsUrl(item.url)}
                        fallback={
                          <span class="font-mono text-xs">
                            {item.hostname || item.url}
                          </span>
                        }
                      >
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
                        >
                          {item.hostname || item.url}
                          <ExternalLink class="h-3 w-3 shrink-0" />
                        </a>
                      </Show>
                      <Show when={item.fileCount && item.fileCount > 0}>
                        <span class="text-[11px] text-muted-foreground">
                          <T>
                            (<Var>{item.fileCount}</Var> files)
                          </T>
                        </span>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>

          <Show when={pub().pendingApprovals.length > 0}>
            <div
              class="mt-1.5 space-y-1"
              data-testid="job-publish-pending-list"
            >
              <div class="text-[11px] font-medium text-muted-foreground">
                <T>Pending approval (not live yet)</T>
              </div>
              <ul class="space-y-1">
                <For each={pub().pendingApprovals}>
                  {(item) => (
                    <li class="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                      <span class="font-mono text-foreground">
                        {item.hostname || item.subdomain || item.toolName}
                      </span>
                      <Show when={item.summary}>
                        <span>{item.summary}</span>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>

          <Show when={pub().staged.length > 0}>
            <div class="mt-1.5 space-y-1" data-testid="job-publish-staged-list">
              <div class="text-[11px] font-medium text-muted-foreground">
                <T>Staged (not live)</T>
              </div>
              <ul class="space-y-1">
                <For each={pub().staged}>
                  {(bundle) => (
                    <li class="text-muted-foreground">
                      <span class="font-mono text-foreground">
                        {bundle.projectDir}
                      </span>{" "}
                      (
                      {t(msg("{{count}} files, entry {{entry}}"), {
                        count: bundle.fileCount,
                        entry: bundle.entrypoint,
                      })}
                      )
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>

          <Show
            when={
              (pub().rejectedCount ?? 0) > 0 || (pub().failedCount ?? 0) > 0
            }
          >
            <p class="mt-1.5 text-[11px] text-muted-foreground">
              <Show when={(pub().rejectedCount ?? 0) > 0}>
                <span>
                  <T>
                    <Var>{pub().rejectedCount}</Var> publish request(s)
                    rejected.
                  </T>{" "}
                </span>
              </Show>
              <Show when={(pub().failedCount ?? 0) > 0}>
                <span>
                  <T>
                    <Var>{pub().failedCount}</Var> publish request(s) failed or
                    expired.
                  </T>
                </span>
              </Show>
            </p>
          </Show>
        </div>
      )}
    </Show>
  )
}
