import {
  Ban,
  Database,
  ExternalLink,
  FileArchive,
  FileText,
  FileWarning,
  Image as ImageIcon,
  Info,
  Music,
  Package,
} from "lucide-solid"
import { createMemo, createSignal, For, type JSX, Show } from "solid-js"
import { SiGithub } from "@/lib/brand-icons"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { AgentJobArtifactManifestEntry } from "@/api/agentJobs"
import { VirtualizedList } from "@/components/ui/VirtualizedList"
import { useAgentJobArtifactsInfinite } from "@/hooks/useAgentJobs"
import { setRightPaneTab, useArtifactViewer } from "@/hooks/useArtifactViewer"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { CollapsibleSection } from "./CollapsibleSection"

interface AgentJobArtifactsProps {
  jobId: string
  executionKind?: "agent" | "docx"
  /** Defer the fetch until true (e.g. the job has reached a terminal state). */
  enabled?: () => boolean
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`
}

function extOf(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))
  const base = slash >= 0 ? path.slice(slash + 1) : path
  const dot = base.lastIndexOf(".")
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ""
}

function artifactIcon(fileType: string): JSX.Element {
  const ft = fileType.toLowerCase()
  if (["png", "jpeg", "jpg", "webp", "gif"].includes(ft))
    return <ImageIcon class="h-3.5 w-3.5" />
  if (
    ["wav", "mp3", "mpeg", "mp4", "m4a", "flac", "ogg", "aac", "webm"].includes(
      ft
    )
  )
    return <Music class="h-3.5 w-3.5" />
  if (ft === "pdf") return <FileText class="h-3.5 w-3.5" />
  return <FileText class="h-3.5 w-3.5" />
}

// Friendly text + styling for non-persisted manifest dispositions.
const DISPOSITION_LABELS: Record<string, string> = {
  skipped_too_big: msg("Too large to save"),
  skipped_binary: msg("Unsupported binary"),
  skipped_empty: msg("Empty"),
  skipped_read_error: msg("Couldn't read"),
  skipped_ignored: msg("Ignored (.gitignore)"),
  repo_placeholder: msg("Linked to GitHub"),
  repo_stored: msg("Stored in Ditto"),
  failed: msg("Failed to save"),
}

// Dispositions shown elsewhere (Files list / Repositories), excluded from "Not saved".
const SKIP_HIDDEN = new Set(["persisted", "repo_placeholder", "repo_stored"])

// Sections render at most this many rows inline; the rest are behind a "Show all"
// toggle that swaps in a virtualized list — so a run with 1000s of files mounts
// ~20 DOM nodes per section by default instead of thousands.
const SECTION_CAP = 20

function dispositionLabel(d: string): string {
  return DISPOSITION_LABELS[d] ?? d
}

function dispositionIcon(d: string): JSX.Element {
  if (d === "repo_placeholder") return <SiGithub class="h-3.5 w-3.5" />
  if (d === "repo_stored") return <Database class="h-3.5 w-3.5" />
  if (d === "failed") return <FileWarning class="h-3.5 w-3.5" />
  return <Ban class="h-3.5 w-3.5" />
}

type Meta = Record<string, unknown> | undefined
const metaStr = (m: Meta, k: string): string => {
  const v = m?.[k]
  return typeof v === "string" ? v : ""
}
const metaBool = (m: Meta, k: string): boolean => m?.[k] === true

// A small "where does this live" chip. Every file Ditto keeps is stored in Ditto
// and opens in Files; GitHub-backed repos are linked, not copied.
const StorageBadge = (p: { kind: "ditto" | "github"; label?: string }) => {
  const t = useT()
  return (
    <span
      class={cn(
        "shrink-0 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-medium",
        p.kind === "github"
          ? "border-border bg-muted/40 text-muted-foreground"
          : "border-primary/30 bg-primary/10 text-primary"
      )}
    >
      {p.kind === "github" ? (
        <SiGithub class="h-2.5 w-2.5" />
      ) : (
        <Database class="h-2.5 w-2.5" />
      )}
      {p.label ?? (p.kind === "github" ? "GitHub" : t(msg("In Ditto")))}
    </span>
  )
}

// Row heights (px) for the virtualized "Show all" view — must clear each row's
// actual rendered height (two-line file/repo rows vs one-line manifest rows).
const FILE_ROW_H = 52
const COMPACT_ROW_H = 38

// Module-scope row component (hoisted so it isn't recreated per parent render).
// A clickable file row that opens the artifact in the Files pane.
const FileRow = (p: {
  artifactId: string
  agentId?: string | null
  fileType: string
  title: string
  path: string
  sizeBytes: number
  fromRepo?: boolean
  onOpen: (artifactId: string, agentId?: string | null) => void
}) => {
  const t = useT()
  return (
    <button
      type="button"
      onClick={() => p.onOpen(p.artifactId, p.agentId ?? null)}
      class="flex w-full items-center gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-left transition-colors hover:bg-muted/50"
      title={t(msg("Open {{path}} in Files"), { path: p.path })}
    >
      <span class="shrink-0 text-muted-foreground">
        {artifactIcon(p.fileType)}
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[12px] font-medium text-foreground/90">
          {p.title || p.path}
        </span>
        <span class="block truncate text-[10px] text-muted-foreground">
          {p.path}
        </span>
      </span>
      <StorageBadge
        kind="ditto"
        label={p.fromRepo ? t(msg("In Ditto · repo")) : t(msg("In Ditto"))}
      />
      <Show when={p.sizeBytes > 0}>
        <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground">
          {formatBytes(p.sizeBytes)}
        </span>
      </Show>
      <span class="shrink-0 inline-flex items-center gap-1 text-[10px] text-muted-foreground/80">
        <ExternalLink class="h-3 w-3" />
        <T>Open in Files</T>
      </span>
    </button>
  )
}

// A repository card: a GitHub link when we have a URL, else a non-clickable row.
const RepoLinkRow = (p: { repo: AgentArtifact }) => {
  const t = useT()
  const url = metaStr(p.repo.metadata, "repoUrl")
  const name =
    metaStr(p.repo.metadata, "repoFullName") || p.repo.title || p.repo.path
  const branch = metaStr(p.repo.metadata, "branch")
  const rowClass =
    "flex w-full items-center gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-left"
  const Inner = () => (
    <>
      <span class="shrink-0 text-muted-foreground">
        <SiGithub class="h-3.5 w-3.5" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[12px] font-medium text-foreground/90">
          {name}
        </span>
        <Show when={branch}>
          <span class="block truncate text-[10px] text-muted-foreground">
            <T>
              branch <Var>{branch}</Var>
            </T>
          </span>
        </Show>
      </span>
      <StorageBadge kind="github" label={t(msg("On GitHub"))} />
    </>
  )
  // Only render a clickable link when we actually have a URL; otherwise an
  // href="#" is a dead "View" that looks actionable.
  return (
    <Show
      when={url}
      fallback={
        <div class={rowClass} title={name}>
          <Inner />
        </div>
      }
    >
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        class={`${rowClass} transition-colors hover:bg-muted/50`}
        title={t(msg("Open {{name}} on GitHub"), { name })}
      >
        <Inner />
        <span class="shrink-0 inline-flex items-center gap-1 text-[10px] text-muted-foreground/80">
          <ExternalLink class="h-3 w-3" />
          <T>View</T>
        </span>
      </a>
    </Show>
  )
}

// A repo stored in Ditto. Large repos are bundled into a single .zip artifact
// (rather than thousands of per-file rows) — when that archive exists the row
// becomes clickable and opens the .zip in Files; otherwise it's an info-only row.
const StoredRepoRow = (p: {
  entry: AgentJobArtifactManifestEntry
  archive?: AgentArtifact
  onOpen: (artifactId: string, agentId?: string | null) => void
}) => {
  const t = useT()
  const archivedCount = () => {
    const n = p.archive?.metadata?.archivedFileCount
    return typeof n === "number" && n > 0 ? n : 0
  }
  const rowClass =
    "flex w-full items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-1.5 text-left"
  const Inner = () => (
    <>
      <span class="shrink-0 text-primary/80">
        <Show when={p.archive} fallback={<Database class="h-3.5 w-3.5" />}>
          <FileArchive class="h-3.5 w-3.5" />
        </Show>
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[11px] text-foreground/80">
          {p.entry.sourcePath}
        </span>
        <Show when={archivedCount() > 0}>
          <span class="block truncate text-[10px] text-muted-foreground">
            <T>
              <Var>{archivedCount()}</Var> files bundled into a .zip
            </T>
          </span>
        </Show>
      </span>
      <StorageBadge kind="ditto" label={t(msg("Stored in Ditto"))} />
    </>
  )
  return (
    <Show
      when={p.archive}
      fallback={
        <div class={rowClass} title={p.entry.reason || undefined}>
          <Inner />
        </div>
      }
    >
      {(archive) => (
        <button
          type="button"
          onClick={() => p.onOpen(archive().id, archive().agentId)}
          class={`${rowClass} transition-colors hover:bg-primary/10`}
          title={t(msg("Open {{title}} in Files"), { title: archive().title })}
        >
          <Inner />
          <span class="shrink-0 inline-flex items-center gap-1 text-[10px] text-muted-foreground/80">
            <ExternalLink class="h-3 w-3" />
            <T>Open .zip</T>
          </span>
        </button>
      )}
    </Show>
  )
}

const NotSavedRow = (p: { entry: AgentJobArtifactManifestEntry }) => {
  const t = useT()
  return (
    <div
      class="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/10 px-3 py-1.5"
      title={p.entry.reason || undefined}
    >
      <span class="shrink-0 text-muted-foreground/70">
        {dispositionIcon(p.entry.disposition)}
      </span>
      <span class="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
        {p.entry.sourcePath}
      </span>
      <span class="shrink-0 text-[10px] text-muted-foreground/80">
        {t(dispositionLabel(p.entry.disposition))}
      </span>
      <Show when={p.entry.sizeBytes && p.entry.sizeBytes > 0}>
        <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground/60">
          {formatBytes(p.entry.sizeBytes ?? 0)}
        </span>
      </Show>
    </div>
  )
}

// Renders up to SECTION_CAP rows inline; beyond that, a "Show all N" toggle swaps
// in a virtualized (windowed) list so large sections never mount thousands of
// DOM nodes. Keeps the panel responsive at 1000+ artifacts / manifest rows.
function CappedList<T>(props: {
  items: T[]
  itemHeight: number
  render: (item: T, index: number) => JSX.Element
}) {
  const [showAll, setShowAll] = createSignal(false)
  const overflowing = createMemo(() => props.items.length > SECTION_CAP)
  return (
    <>
      <Show
        when={showAll() && overflowing()}
        fallback={
          <For
            each={
              overflowing() ? props.items.slice(0, SECTION_CAP) : props.items
            }
          >
            {(item, i) => props.render(item, i())}
          </For>
        }
      >
        <VirtualizedList
          items={props.items}
          itemHeight={props.itemHeight}
          overscan={8}
          class="max-h-80 rounded-lg"
          renderItem={(item, i) => (
            <div class="pb-1.5">{props.render(item, i)}</div>
          )}
        />
      </Show>
      <Show when={overflowing()}>
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          class="self-start px-1 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {showAll() ? (
            <T>Show fewer</T>
          ) : (
            <T>
              Show all <Var>{props.items.length}</Var>
            </T>
          )}
        </button>
      </Show>
    </>
  )
}

/**
 * Per-run artifact panel: lists the files a DittoCode run persisted (click to
 * open in the artifact viewer), the repositories it touched (linked to GitHub or
 * stored in Ditto), plus a manifest of files that were NOT saved with a reason —
 * so a run's full output, and where each part lives, is always accountable.
 */
export function AgentJobArtifacts(props: AgentJobArtifactsProps) {
  const t = useT()
  const query = useAgentJobArtifactsInfinite(() => props.jobId, props.enabled)
  const pages = createMemo(() =>
    query.isPending ? [] : (query.data?.pages ?? [])
  )
  const { viewArtifact } = useArtifactViewer()

  // This panel lives in the agent-tasks pane, so requesting the artifact isn't
  // enough — viewArtifact opens the sidebar but doesn't switch the active tab,
  // and the Files surface (ArtifactsWorkspace) only renders on the "files" tab.
  // Bring it forward the same way AgentJobDetail's "View project in Files" does.
  const openInFiles = (artifactId: string, agentId?: string | null) => {
    viewArtifact(artifactId, agentId ?? null)
    if (typeof document !== "undefined") {
      const filesInCenter = document.querySelector(
        '[data-main-surface="files"]'
      )
      if (filesInCenter) {
        window.dispatchEvent(
          new CustomEvent("ditto:set-files-tab", { detail: { tab: "files" } })
        )
        return
      }
    }
    setRightPaneTab("files")
  }

  const allArtifacts = createMemo<AgentArtifact[]>(() =>
    pages().flatMap((p) => p.artifacts)
  )

  // GitHub-backed repos are persisted as placeholder artifacts (a link card),
  // not real file copies — pull them out so they render as repositories, not as
  // an ordinary "file produced".
  const repoLinks = createMemo(() =>
    allArtifacts().filter((a) => metaBool(a.metadata, "isRepoPlaceholder"))
  )
  // A large Ditto-stored repo is bundled into one .zip artifact instead of
  // thousands of per-file rows. Pull those out of the file list and attach them
  // to their stored-repo card (below) so they don't swell "Files produced".
  const repoArchives = createMemo(() =>
    allArtifacts().filter((a) => metaBool(a.metadata, "isRepoArchive"))
  )
  const archiveByDir = createMemo(() => {
    const m = new Map<string, AgentArtifact>()
    for (const a of repoArchives()) {
      const dir =
        metaStr(a.metadata, "repoDir") || metaStr(a.metadata, "projectDir")
      if (dir) m.set(dir, a)
    }
    return m
  })
  const artifacts = createMemo(() =>
    allArtifacts().filter(
      (a) =>
        !metaBool(a.metadata, "isRepoPlaceholder") &&
        !metaBool(a.metadata, "isRepoArchive")
    )
  )

  // Ids already rendered in the "Files produced" list above, so the manifest
  // sections don't duplicate them.
  const shownIds = createMemo(() => new Set(allArtifacts().map((a) => a.id)))

  const manifest = createMemo<AgentJobArtifactManifestEntry[]>(() =>
    pages().flatMap((p) => p.manifest)
  )

  // Repos whose canonical home is Ditto (no GitHub link / unpushed / dirty) —
  // their non-ignored files were copied into Ditto. Reported in the manifest.
  // Dedup against linked repos so a repo can't appear in both lists.
  const linkedDirs = createMemo(
    () => new Set(repoLinks().map((r) => metaStr(r.metadata, "projectDir")))
  )
  const storedRepos = createMemo(() =>
    manifest().filter(
      (m) => m.disposition === "repo_stored" && !linkedDirs().has(m.sourcePath)
    )
  )

  // Persisted files the manifest records that AREN'T in the artifacts page above
  // — i.e. files saved beyond the server's page cap. They live in Files, so each
  // gets an "Open in Files" link.
  const moreSaved = createMemo(() =>
    manifest().filter(
      (m) =>
        m.disposition === "persisted" &&
        m.artifactId &&
        !shownIds().has(m.artifactId)
    )
  )

  // Files that did NOT make it into Files (skipped/failed) — listed with a
  // reason, no link. Repo link/store outcomes are shown above as repositories,
  // not as failures, so they're excluded here.
  const notSaved = createMemo(() =>
    manifest().filter((m) => !SKIP_HIDDEN.has(m.disposition))
  )

  // More artifacts than loaded so far → a "+" in the section title. The total is
  // stable across pages, so compare it to what's been accumulated.
  const total = createMemo(() => pages()[0]?.total ?? allArtifacts().length)
  const truncated = createMemo(() => allArtifacts().length < total())

  const repoCount = createMemo(() => repoLinks().length + storedRepos().length)

  const hasAnything = createMemo(
    () =>
      artifacts().length > 0 ||
      repoCount() > 0 ||
      moreSaved().length > 0 ||
      notSaved().length > 0
  )

  // Title reflects only the file rows shown. artifacts() excludes repo
  // placeholders, so it must NOT be compared against the server total() (which
  // counts them) — that produced false "N of total"/truncation. A trailing "+"
  // signals the page was capped; repo-only runs drop the file count entirely.
  const sectionTitle = createMemo(() => {
    const n = artifacts().length
    if (n === 0 && repoCount() > 0) return t(msg("Run output"))
    return t(msg("Files produced ({{count}})"), {
      count: `${n}${truncated() ? "+" : ""}`,
    })
  })

  return (
    <Show when={!query.isPending && (hasAnything() || query.isError)}>
      <CollapsibleSection
        title={sectionTitle()}
        icon={<Package class="h-4 w-4" />}
        defaultExpanded={false}
      >
        <Show
          when={!query.isError}
          fallback={
            <div class="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2">
              <span class="flex items-center gap-2 text-[12px] text-muted-foreground">
                <FileWarning class="h-3.5 w-3.5 shrink-0" />
                <T>Couldn't load this run's files.</T>
              </span>
              <button
                type="button"
                onClick={() => query.refetch()}
                class="shrink-0 rounded-md border border-border px-2 py-1 text-[11px] font-medium text-foreground/90 transition-colors hover:bg-muted/50"
              >
                <T>Retry</T>
              </button>
            </div>
          }
        >
          <div class="flex flex-col gap-1.5">
            {/* Plain-language explainer of where this run's output lives. */}
            <div class="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/10 px-3 py-2 text-[10.5px] leading-relaxed text-muted-foreground">
              <Info class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <Show
                  when={props.executionKind === "docx"}
                  fallback={
                    <T>
                      Files this run created are saved in{" "}
                      <span class="font-medium text-foreground/80">Ditto</span>{" "}
                      and open in Files. Connected repositories remain on
                      GitHub; unlinked repositories are stored in Ditto. Build
                      outputs and ignored files are skipped.
                    </T>
                  }
                >
                  <T>
                    This document revision is saved in{" "}
                    <span class="font-medium text-foreground/80">Ditto</span>{" "}
                    and opens in Files.
                  </T>
                </Show>
              </span>
            </div>

            <CappedList
              items={artifacts()}
              itemHeight={FILE_ROW_H}
              render={(artifact) => (
                <FileRow
                  artifactId={artifact.id}
                  agentId={artifact.agentId}
                  fileType={artifact.fileType}
                  title={artifact.title}
                  path={artifact.path}
                  sizeBytes={artifact.sizeBytes}
                  fromRepo={metaBool(artifact.metadata, "isStoredRepo")}
                  onOpen={openInFiles}
                />
              )}
            />

            <Show when={moreSaved().length > 0}>
              <div class="mt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <T>
                  More files in this run (<Var>{moreSaved().length}</Var>)
                </T>
              </div>
              <CappedList
                items={moreSaved()}
                itemHeight={FILE_ROW_H}
                render={(entry) => {
                  const label = entry.artifactPath || entry.sourcePath
                  return (
                    <FileRow
                      artifactId={entry.artifactId}
                      fileType={extOf(label)}
                      title={label}
                      path={label}
                      sizeBytes={entry.sizeBytes ?? 0}
                      onOpen={openInFiles}
                    />
                  )
                }}
              />
            </Show>

            {/* Repositories: where code lives — GitHub link or Ditto copy. */}
            <Show when={repoCount() > 0}>
              <div class="mt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <T>
                  Repositories (<Var>{repoCount()}</Var>)
                </T>
              </div>
              <CappedList
                items={repoLinks()}
                itemHeight={FILE_ROW_H}
                render={(repo) => <RepoLinkRow repo={repo} />}
              />
              <CappedList
                items={storedRepos()}
                itemHeight={FILE_ROW_H}
                render={(entry) => (
                  <StoredRepoRow
                    entry={entry}
                    archive={archiveByDir().get(entry.sourcePath)}
                    onOpen={openInFiles}
                  />
                )}
              />
            </Show>

            <Show when={notSaved().length > 0}>
              <div class="mt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <T>
                  Not saved (<Var>{notSaved().length}</Var>)
                </T>
              </div>
              <CappedList
                items={notSaved()}
                itemHeight={COMPACT_ROW_H}
                render={(entry) => <NotSavedRow entry={entry} />}
              />
            </Show>

            {/* Server-side pagination: fetch the next page of files/manifest
                rows on demand instead of loading everything up front. */}
            <Show when={query.hasNextPage}>
              <button
                type="button"
                onClick={() => query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
                class="mt-1 self-center rounded-md border border-border px-3 py-1 text-[11px] font-medium text-foreground/90 transition-colors hover:bg-muted/50 disabled:opacity-60"
              >
                {query.isFetchingNextPage ? <T>Loading…</T> : <T>Load more</T>}
              </button>
            </Show>
          </div>
        </Show>
      </CollapsibleSection>
    </Show>
  )
}
