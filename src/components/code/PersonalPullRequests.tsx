import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  GitHubPRConversationDeletedError,
  listPersonalPRConversations,
  listPersonalPullRequests,
  openPersonalPullRequest,
  type PersonalPullRequest,
  type PersonalPullRequestKind,
} from "@/api/github"
import { Button } from "@/components/ui/button"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useGitHubStatus } from "@/hooks/useGitHub"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import type { JSX } from "@solidjs/web"

/** Personal GitHub results are kept separate from the current Code workspace. */
export function PersonalPullRequests(): JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { user, accountScopedStateVersion } = useAuth()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const status = useGitHubStatus()
  const connection = createMemo(() => {
    void user()?.uid
    void accountScopedStateVersion()
    void status.dataUpdatedAt
    if (status.status !== "success" || status.isPlaceholderData) return null
    const data = untrackedQueryData(status)
    return data?.connected && !data.reauthorizationRequired
      ? (data.connection ?? null)
      : null
  })
  const [kind, setKind] = createSignal<
    PersonalPullRequestKind | "conversations" | "archived"
  >("review-requested")
  const [page, setPage] = createSignal(1)
  const [opening, setOpening] = createSignal<number | string | null>(null)
  const [openError, setOpenError] = createSignal(false)
  const [archiveError, setArchiveError] = createSignal(false)
  const [archiving, setArchiving] = createSignal(false)
  const [deleted, setDeleted] = createSignal<{
    pr: PersonalPullRequest
    uid: string
    version: number
    actor: number
    connectionId: string | undefined
  } | null>(null)
  createEffect(
    () =>
      [
        user()?.uid,
        accountScopedStateVersion(),
        connection()?.id,
        connection()?.githubUserId,
      ] as const,
    (identity, previous) => {
      if (!previous || identity.every((value, i) => value === previous[i]))
        return
      setPage(1)
      setOpenError(false)
      setArchiveError(false)
      setDeleted(null)
    }
  )
  const deletedCurrent = () => {
    const saved = deleted()
    return saved &&
      saved.uid === user()?.uid &&
      saved.version === accountScopedStateVersion() &&
      saved.actor === connection()?.githubUserId &&
      saved.connectionId === connection()?.id &&
      graph().status === "main"
      ? saved
      : null
  }
  const query = useQuery(() => {
    const uid = user()?.uid ?? ""
    const version = accountScopedStateVersion()
    const actor = connection()?.githubUserId
    const connectionId = connection()?.id
    const selectedKind = kind()
    const selectedPage = page()
    return {
      queryKey: [
        "personal-github-prs",
        uid,
        version,
        connectionId,
        actor,
        selectedKind,
        selectedPage,
      ],
      queryFn: async () => ({
        uid,
        version,
        connectionId,
        actor,
        kind: selectedKind,
        page: selectedPage,
        data: await (selectedKind === "conversations" ||
        selectedKind === "archived"
          ? listPersonalPRConversations(
              uid,
              selectedPage,
              selectedKind === "archived"
            )
          : listPersonalPullRequests(uid, selectedKind, selectedPage)),
      }),
      enabled: !!uid && !!actor && graph().status === "main",
      retry: false,
      staleTime: 30_000,
    }
  })
  const result = () => {
    // Query payloads are read untracked to avoid detaching the chat boundary;
    // also track every key field so equal cache timestamps cannot keep an old
    // account or page on screen after a switch.
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const connectionId = connection()?.id
    const actor = connection()?.githubUserId
    const selectedKind = kind()
    const selectedPage = page()
    const cached =
      query.status === "success" ? untrackedQueryData(query) : undefined
    if (
      !cached ||
      cached.uid !== uid ||
      cached.version !== version ||
      cached.connectionId !== connectionId ||
      cached.actor !== actor ||
      cached.kind !== selectedKind ||
      cached.page !== selectedPage
    )
      return undefined
    return cached.data
  }
  const selectKind = (
    next: PersonalPullRequestKind | "conversations" | "archived"
  ) => {
    setPage(1)
    setKind(next)
    setOpenError(false)
    setArchiveError(false)
    setDeleted(null)
  }
  const toggleArchive = async (pr: PersonalPullRequest) => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const selectedKind = kind()
    if (
      !uid ||
      typeof pr.id !== "string" ||
      archiving() ||
      graph().status !== "main"
    )
      return
    setArchiving(true)
    setArchiveError(false)
    try {
      await threads.updateThread(
        pr.id,
        selectedKind === "archived"
          ? { status: "active" }
          : { status: "archived", pinned: false }
      )
      if (user()?.uid === uid && accountScopedStateVersion() === version) {
        if (page() > 1 && (result()?.items.length ?? 0) <= 1) setPage(1)
        await queryClient.invalidateQueries({
          queryKey: ["personal-github-prs", uid],
        })
      }
    } catch {
      if (user()?.uid === uid && accountScopedStateVersion() === version)
        setArchiveError(true)
    } finally {
      setArchiving(false)
    }
  }
  const open = async (pr: PersonalPullRequest, startNew = false) => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const actor = connection()?.githubUserId
    const connectionId = connection()?.id
    const selectedKind = kind()
    const selectedPage = page()
    if (!uid || !actor || graph().status !== "main" || opening() !== null)
      return
    if (startNew && deletedCurrent()?.pr !== pr) return
    if (!startNew) setDeleted(null)
    setOpening(pr.id)
    setOpenError(false)
    try {
      const opened = await openPersonalPullRequest(uid, pr, startNew)
      if (startNew) setDeleted(null)
      if (
        user()?.uid !== uid ||
        accountScopedStateVersion() !== version ||
        graph().status !== "main" ||
        kind() !== selectedKind ||
        page() !== selectedPage ||
        connection()?.id !== connectionId ||
        connection()?.githubUserId !== actor ||
        opened.actor.id !== actor
      )
        return
      setDeleted(null)
      surfaces.openThread(opened.threadId)
    } catch (err) {
      if (
        user()?.uid === uid &&
        accountScopedStateVersion() === version &&
        kind() === selectedKind &&
        page() === selectedPage &&
        connection()?.id === connectionId &&
        connection()?.githubUserId === actor &&
        graph().status === "main"
      ) {
        if (!startNew && err instanceof GitHubPRConversationDeletedError) {
          setDeleted({ pr, uid, version, actor, connectionId })
        } else {
          setOpenError(true)
        }
      }
    } finally {
      setOpening(null)
    }
  }
  return (
    <section class="personal-prs" aria-labelledby="personal-prs-title">
      <div class="personal-prs-heading">
        <div>
          <h2 id="personal-prs-title">
            <T>Pull requests</T>
          </h2>
          <p>
            <T>
              Review and discuss your GitHub pull requests in Personal Space.
            </T>
          </p>
        </div>
      </div>
      <Show
        when={graph().status === "main"}
        fallback={
          <p class="personal-prs-message">
            <T>Switch to Personal Space to see your pull requests.</T>
          </p>
        }
      >
        <Show
          when={connection()}
          fallback={
            <p class="personal-prs-message">
              <T>
                Check your GitHub connection above to see your pull requests.
              </T>
            </p>
          }
        >
          <Show when={connection()?.githubLogin}>
            {(login) => (
              <p class="personal-prs-message">
                {t(msg("Connected as {{login}}"), { login: login() })}
              </p>
            )}
          </Show>
          <div
            class="personal-prs-tabs"
            role="group"
            aria-label={t(msg("Pull request list"))}
          >
            <button
              type="button"
              aria-pressed={kind() === "review-requested" ? "true" : "false"}
              onClick={() => selectKind("review-requested")}
            >
              <T>Needs your review</T>
            </button>
            <button
              type="button"
              aria-pressed={kind() === "authored" ? "true" : "false"}
              onClick={() => selectKind("authored")}
            >
              <T>Your pull requests</T>
            </button>
            <button
              type="button"
              aria-pressed={kind() === "conversations" ? "true" : "false"}
              onClick={() => selectKind("conversations")}
            >
              <T>Conversations</T>
            </button>
            <button
              type="button"
              aria-pressed={kind() === "archived" ? "true" : "false"}
              onClick={() => selectKind("archived")}
            >
              <T>Archived</T>
            </button>
          </div>
          <Show when={kind() === "conversations"}>
            <p class="personal-prs-message">
              <T>
                PR conversations you've opened in Ditto, with current GitHub
                access checked.
              </T>
            </p>
          </Show>
          <Show
            when={!query.isPending && (query.isError || !!result())}
            fallback={
              <p class="personal-prs-message" role="status">
                <T>Loading pull requests…</T>
              </p>
            }
          >
            <Show
              when={!query.isError}
              fallback={
                <div class="personal-prs-message" role="alert">
                  <T>Couldn't load pull requests.</T>{" "}
                  <Button
                    variant="outline"
                    onClick={() => void query.refetch()}
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              }
            >
              <Show
                when={(result()?.items.length ?? 0) > 0}
                fallback={
                  <p class="personal-prs-message">
                    <Show
                      when={kind() === "conversations" || kind() === "archived"}
                      fallback={
                        <T>
                          No open pull requests in this list. Only repositories
                          accessible to your GitHub connection appear here.
                        </T>
                      }
                    >
                      <T>No available conversations on this page.</T>
                    </Show>
                  </p>
                }
              >
                <ul class="personal-prs-list">
                  <For each={result()?.items}>
                    {(pr) => (
                      <li>
                        <button
                          type="button"
                          class="personal-prs-row"
                          disabled={opening() !== null}
                          onClick={() => void open(pr)}
                        >
                          <span class="personal-prs-title">{pr.title}</span>
                          <span class="personal-prs-meta">
                            {pr.repository} #{pr.number}
                            <Show when={pr.state}>
                              {" · "}
                              <Show
                                when={pr.state === "merged"}
                                fallback={
                                  <Show
                                    when={pr.state === "closed"}
                                    fallback={<T>Open</T>}
                                  >
                                    <T>Closed</T>
                                  </Show>
                                }
                              >
                                <T>Merged</T>
                              </Show>
                            </Show>
                          </span>
                        </button>
                        <Show
                          when={
                            (kind() === "conversations" ||
                              kind() === "archived") &&
                            typeof pr.id === "string"
                          }
                        >
                          <Button
                            variant="outline"
                            disabled={archiving()}
                            onClick={() => void toggleArchive(pr)}
                            aria-label={
                              kind() === "archived"
                                ? t(msg("Restore {{title}}"), {
                                    title: pr.title,
                                  })
                                : t(msg("Archive {{title}}"), {
                                    title: pr.title,
                                  })
                            }
                          >
                            <Show
                              when={kind() === "archived"}
                              fallback={<T>Archive</T>}
                            >
                              <T>Restore</T>
                            </Show>
                          </Button>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={result()?.incomplete}>
                <p class="personal-prs-message">
                  <Show
                    when={kind() === "conversations" || kind() === "archived"}
                    fallback={
                      <T>
                        GitHub couldn't complete this search. Some pull requests
                        may be missing.
                      </T>
                    }
                  >
                    <T>
                      Some conversations couldn't be checked. They may be
                      temporarily unavailable or you may no longer have access.
                    </T>
                  </Show>
                </p>
              </Show>
              <Show when={page() > 1 || result()?.hasMore}>
                <div class="personal-prs-pagination">
                  <Button
                    variant="outline"
                    disabled={page() <= 1}
                    onClick={() => {
                      setOpenError(false)
                      setDeleted(null)
                      setPage(page() - 1)
                    }}
                  >
                    <T>Previous</T>
                  </Button>
                  <span>{page()}</span>
                  <Button
                    variant="outline"
                    disabled={!result()?.hasMore}
                    onClick={() => {
                      setOpenError(false)
                      setDeleted(null)
                      setPage(page() + 1)
                    }}
                  >
                    <T>Next</T>
                  </Button>
                </div>
              </Show>
            </Show>
          </Show>
          <Show when={opening() !== null}>
            <p class="personal-prs-message" role="status">
              <T>Opening conversation…</T>
            </p>
          </Show>
          <Show when={openError()}>
            <p class="personal-prs-message" role="alert">
              <T>
                Couldn't open this pull request. Check your GitHub access and
                try again.
              </T>
            </p>
          </Show>
          <Show when={archiveError()}>
            <p class="personal-prs-message" role="alert">
              <T>Couldn't update this conversation. Try again.</T>
            </p>
          </Show>
          <Show when={deletedCurrent()}>
            {(saved) => (
              <div class="personal-prs-message" role="status">
                <p>
                  <T>
                    This conversation was deleted. A new conversation won't
                    restore deleted history.
                  </T>
                </p>
                <Button
                  variant="outline"
                  disabled={opening() !== null}
                  onClick={() => void open(saved().pr, true)}
                >
                  <T>Start a new conversation</T>
                </Button>
              </div>
            )}
          </Show>
        </Show>
      </Show>
    </section>
  )
}
