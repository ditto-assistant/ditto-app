import { useLocation, useNavigate } from "@solidjs/router"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  untrack,
} from "solid-js"
import { EVERYWHERE } from "../../desktop/launcher/scopes"
import {
  EMAIL_APP,
  type LauncherAgent,
  type LauncherAppEvent,
  type LauncherPrompt,
  type LauncherResult,
} from "../../desktop/launcher/model"
import type { ChatAgent } from "@/api/chatAgents"
import { pickMessageField } from "@/api/messageField"
import {
  isCodingClient,
  isFirstPartySidebarApp,
  isMainAgentActiveThread,
  isMCPContainer,
  isPaneAgent,
  mainThreadIdOf,
  useAgentPaneDirectory,
} from "@/components/shell/agentPane"
import {
  isMainThread,
  synthesizeAgentMainThread,
} from "@/components/threads/agentFolders"
import { useOptionalLiveMode } from "@/contexts/LiveModeContext"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useRecentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useAuth } from "@/hooks/useAuth"
import { useDictationSafekeeper } from "@/hooks/useDictationSafekeeper"
import {
  agentTasksView,
  filesMemoryView,
  filesRouteState,
} from "@/hooks/useHomeScreen"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useRealtimeDictation } from "@/hooks/useRealtimeDictation"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { withoutDittoCode } from "@/components/shell/dittoCodeFilter"
import { isShellPath } from "@/lib/liveDestinations"
import { submitWhenComposerReady } from "@/lib/livePromptEvents"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { queryData } from "@/lib/queryData"
import { activeGraphIsStudent } from "@/lib/studentPrivateThread"
import {
  afterPendingSurfaceLeave,
  deferSurfaceLeave,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { buildViewPath } from "@/lib/viewRoutes"
import { useLauncherChats } from "./launcherChats"
import { useLauncherFaces } from "./launcherFaces"
import {
  launcherId,
  type LauncherSpace,
  parseLauncherId,
  scopesOf,
  useLauncherSpaces,
} from "./launcherSpaces"

const RESULTS_EACH = 5
/** Sign-in and the directory may still be loading when Ditto was closed. */
const READY_MS = 20_000
const OPEN_MS = 5_000
/** Drawing a face takes a moment, and all of them are sent at once. */
const FACES_ELSEWHERE = 60

/** Resolves true once `check` holds, or false after `limitMs`. */
async function until(check: () => boolean, limitMs: number): Promise<boolean> {
  const deadline = Date.now() + limitMs
  while (!untrack(check)) {
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  return true
}

/**
 * Answers for the Mac launcher bar from the signed-in window. The bar has no
 * account of its own, so this publishes the agents it lists, runs its searches
 * and dictation, and sends its prompts through the same composer path as a
 * typed message.
 */
export default function DesktopLauncherController() {
  const api = window.dittoDesktop?.launcher
  if (!api) return null

  const t = useT()
  const auth = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const activeGraph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const pane = useAgentPaneDirectory()
  const live = useOptionalLiveMode()
  const { viewArtifact } = useArtifactViewer()
  const consent = useAIDataConsent()
  const chatApps = useLauncherChats()
  const spaces = useLauncherSpaces()

  const [query, setQuery] = createSignal("")
  const chats = useThreadSearch(query)
  const files = useRecentArtifactsInfinite({
    enabled: () => query().length >= 2,
    query,
    pageSize: () => RESULTS_EACH,
  })

  /**
   * Agents a prompt can go to. A student Space keeps private threads that only
   * the sidebar creates, so the bar offers none there.
   */
  const agents = createMemo((): ChatAgent[] => {
    if (!auth.user()?.uid || activeGraphIsStudent(activeGraph())) return []
    const byId = new Map<string, ChatAgent>()
    const main = pane.primary()
    if (main) byId.set(main.id, main)
    // The directory pages, so a search can find an agent it has not loaded.
    for (const agent of [...pane.others(), ...chats.agents()]) {
      if (byId.has(agent.id) || agent.kind === "main") continue
      if (!isPaneAgent(agent) || isCodingClient(agent)) continue
      if (isMCPContainer(agent) || isFirstPartySidebarApp(agent)) continue
      byId.set(agent.id, agent)
    }
    return [...byId.values()]
  })
  const elsewhere = createMemo(() =>
    [...spaces.elsewhere()].sort(
      (a, b) =>
        (b.agent.lastActivityAt?.getTime() ?? 0) -
        (a.agent.lastActivityAt?.getTime() ?? 0)
    )
  )
  const faceOf = useLauncherFaces(() => [
    ...agents(),
    ...elsewhere()
      .slice(0, FACES_ELSEWHERE)
      .map(({ agent }) => agent),
  ])
  const nameOf = (agent: ChatAgent) =>
    agent.kind === "main"
      ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
      : agent.name

  const detailOf = (agent: ChatAgent): string => {
    const last = agent.lastMessage
    if (last?.text.trim())
      return last.fromSelf
        ? t(msg("You: {{text}}"), { text: last.text })
        : last.text
    const { description } = agent.metadata
    return typeof description === "string" ? description : ""
  }

  /** The main agent goes by "main" even before it has a row of its own. */
  const idOf = (agent: ChatAgent, kgID: string, uid: string) =>
    launcherId(agent.kind === "main" ? "main" : agent.id, kgID, uid)

  const published = createMemo((): string => {
    const uid = auth.user()?.uid
    if (!uid) return "null"
    const several = spaces.accounts().length > 1
    const row = (
      agent: ChatAgent,
      name: string,
      { space, kgID }: { space: LauncherSpace | undefined; kgID: string },
      here: boolean
    ): LauncherAgent => ({
      id: idOf(agent, kgID, several ? (space?.account.uid ?? uid) : ""),
      name,
      detail: detailOf(agent).replace(/\s+/g, " ").slice(0, 160),
      // Only the open Space's: the bar asks the main agent unless told.
      main: here && agent.kind === "main",
      needsYou: agent.pendingApprovals ?? 0,
      unread: agent.unreadMessages ?? 0,
      lastActivityAt: agent.lastActivityAt?.getTime() ?? 0,
      face: faceOf(agent),
      // With one Space there is nothing to tell apart.
      space: spaces.spaces().length > 1 ? (space?.label ?? "") : "",
      elsewhere: !here,
      account: several ? (space?.account.name ?? "") : "",
      // While accounts are switched, the Space may still be the other one's.
      scopes: space ? scopesOf(space) : several ? [] : [EVERYWHERE],
    })
    const { kgID } = activeGraph()
    const others = elsewhere()
    const labels = agentDisplayLabels(agents(), nameOf)
    const here = { space: spaces.spaceOf(kgID), kgID }
    const bySpace = Map.groupBy(others, ({ space }) => space)
    const labelsElsewhere = new Map(
      [...bySpace].map(([space, found]) => [
        space,
        agentDisplayLabels(
          found.map(({ agent }) => agent),
          nameOf
        ),
      ])
    )
    const rows = [
      ...agents().map((agent) =>
        row(agent, labels.get(agent.id) ?? nameOf(agent), here, true)
      ),
      ...others.map(({ agent, space }) =>
        row(
          agent,
          labelsElsewhere.get(space)?.get(agent.id) ?? nameOf(agent),
          { space, kgID: space.kgID },
          false
        )
      ),
    ]
    return JSON.stringify({ agents: rows, scopes: spaces.scopes() })
  })
  createEffect(published, (snapshot) => {
    void api.publish(JSON.parse(snapshot))
  })

  const foundChats = () => {
    const term = query().toLowerCase()
    if (!term || chats.settledQuery().toLowerCase() !== term) return []
    return withoutDittoCode(chats.sessions(), chats.agents()).sessions.filter(
      (session) => !isMainThread(session)
    )
  }
  const results = createMemo((): string => {
    const labels = new Map(agents().map((agent) => [agent.id, nameOf(agent)]))
    const rows: LauncherResult[] = foundChats()
      .slice(0, RESULTS_EACH)
      .map((session) => ({
        id: session.id,
        kind: "chat",
        title: session.title,
        detail: labels.get(session.agentId ?? "") ?? "",
      }))
    const pages =
      query().length >= 2 && !files.isPending ? queryData(files)?.pages : []
    for (const file of (pages ?? [])
      .flatMap((page) => page.items)
      .slice(0, RESULTS_EACH))
      rows.push({
        // The viewer needs both halves to find the file.
        id: JSON.stringify([file.id, file.agentId]),
        kind: "file",
        title: file.title || file.path,
        detail: labels.get(file.agentId) ?? "",
      })
    return JSON.stringify({ query: query(), rows })
  })
  createEffect(results, (value) => {
    const found = JSON.parse(value) as { query: string; rows: LauncherResult[] }
    if (found.query) void api.results(found.query, found.rows)
  })

  /** Off the chat shell (Rewards, say), opening a chat has to route back. */
  const showShell = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (isShellPath(location.pathname)) return
    navigate(
      buildViewPath({
        surface: surfaces.surface(),
        threadId: threads.activeThreadId(),
        settingsTab: surfaces.settingsTab(),
        memoriesTab: surfaces.memoriesTab(),
        filesCategory: filesRouteState().category,
        filesMemoryView: filesMemoryView(),
        agentTasksView: agentTasksView(),
      })
    )
  }

  const openAgent = (agent: ChatAgent) => {
    runAfterSurfaceLeave(() => {
      if (agent.kind === "main") surfaces.openMainAgent()
      else {
        threads.registerThreadMetadata(synthesizeAgentMainThread(agent), [
          agent,
        ])
        surfaces.openThread(mainThreadIdOf(agent))
      }
      void showShell()
    })
  }

  /** The composer on screen belongs to this agent's own conversation. */
  const isOpen = (agent: ChatAgent): boolean => {
    if (!isShellPath(location.pathname)) return false
    const active = threads.activeThreadId()
    if (surfaces.surface() === "new-chat")
      return agent.kind === "main" && !!pendingAgentThread()?.main
    if (surfaces.surface() !== "chat") return false
    return agent.kind === "main"
      ? isMainAgentActiveThread(agent, active)
      : active === mainThreadIdOf(agent)
  }

  const findAgent = (id: string | null) =>
    agents().find((agent) =>
      id && id !== "main" ? agent.id === id : agent.kind === "main"
    )

  /** True once this account is the open one. */
  const enterAccount = async (uid: string): Promise<boolean> => {
    const entered = () => auth.user()?.uid === uid
    if (untrack(entered)) return true
    const account = untrack(() =>
      spaces.accounts().find((one) => one.uid === uid)
    )
    if (!account) return false
    const enter = () => auth.switchAccount(account.id)
    // An unsaved edit asks first, and may hold the switch back. An answer that
    // comes after this gave up must not switch accounts any more.
    let waiting = true
    let entering = false
    let fail = () => {}
    const failed = new Promise<false>((resolve) => {
      fail = () => resolve(false)
    })
    const held = deferSurfaceLeave(() => {
      if (!waiting) return
      entering = true
      void enter().catch(fail)
    })
    if (held) {
      if (!afterPendingSurfaceLeave(() => {}, fail, fail)) fail()
    } else {
      try {
        await enter()
      } catch {
        return false
      }
    }
    let opened = await Promise.race([until(entered, OPEN_MS), failed])
    waiting = false
    // Allowed just before the end, it still gets its time to switch.
    if (!opened && entering)
      opened = await Promise.race([until(entered, OPEN_MS), failed])
    if (!opened) return false
    // The Space of the account that was left has to be gone first.
    await new Promise((resolve) => setTimeout(resolve, 40))
    return true
  }

  /** True once this Space is the open one. */
  const enterSpace = async (kgID: string): Promise<boolean> => {
    const entered = () => activeGraph().ready && activeGraph().kgID === kgID
    if (untrack(entered)) return true
    if (!(await until(() => !!spaces.spaceOf(kgID), READY_MS))) return false
    setActiveGraphAlias(untrack(() => spaces.spaceOf(kgID)!.alias))
    // An unsaved edit can hold this back, as it can the switch of a chat.
    if (!(await until(entered, OPEN_MS))) return false
    // Leaving a Space closes its chat, which reads as its main agent's being
    // open. Let that settle, so only the chat opened next counts as open.
    await new Promise((resolve) => setTimeout(resolve, 40))
    return true
  }

  /** The agent, with its Space open, or null when it can't be reached. */
  const reach = async (id: string | null): Promise<ChatAgent | null> => {
    const target = id === null ? null : parseLauncherId(id)
    if (target?.uid && !(await enterAccount(target.uid))) return null
    if (target && !(await enterSpace(target.kgID))) return null
    const agentId = target?.agentId ?? null
    if (!(await until(() => !!findAgent(agentId), READY_MS))) return null
    return untrack(() => findAgent(agentId)!)
  }

  /** Null when it was sent, otherwise what to tell the person. */
  const sendPrompt = async (prompt: LauncherPrompt): Promise<string | null> => {
    if (!(await until(() => !!auth.user()?.uid, READY_MS)))
      return t(msg("Sign in to Ditto, then send this again."))
    const { chat } = prompt
    if (chat && chat.app.id !== EMAIL_APP) return chatApps.send(prompt)
    const text = chat
      ? t(
          msg(
            "Write an email to {{address}} and show it to me before you send it. Include any files attached here. It should say:\n\n{{text}}"
          ),
          { address: chat.title, text: prompt.text }
        )
      : prompt.text
    const agent = await reach(prompt.agentId)
    if (!agent)
      return t(msg("Ditto couldn’t open that chat, so this wasn’t sent."))
    const { kgID } = untrack(activeGraph)
    const uid = untrack(() => auth.user()?.uid)
    openAgent(agent)
    // An unsaved edit can hold the switch back. Sending then would put the
    // message in whichever chat is still open.
    if (
      !(await until(
        () =>
          auth.user()?.uid === uid &&
          activeGraph().kgID === kgID &&
          isOpen(agent),
        OPEN_MS
      ))
    )
      return t(msg("Ditto couldn’t open that chat, so this wasn’t sent."))
    const receipt = await submitWhenComposerReady(
      {
        text,
        threadId: untrack(threads.activeThreadId) ?? undefined,
        source: "launcher",
        attachments: prompt.files.map(
          (file) =>
            new File([new Uint8Array(file.bytes)], file.name, {
              type: file.type,
            })
        ),
      },
      { timeoutMs: OPEN_MS }
    )
    return ["started", "queued", "completed"].includes(receipt.status)
      ? null
      : t(msg("That didn’t send. Your message is still here."))
  }

  const { createSafekeeper, ownerUid } = useDictationSafekeeper()
  const dictation = useRealtimeDictation({
    onLiveText: (text) => void api.dictation({ phase: "text", text }),
    createSafekeeper,
    ownerUid,
  })
  createEffect(
    () => [dictation.status(), dictation.error()] as const,
    ([status, error]) => {
      if (status === "streaming" || status === "fallback-recording")
        void api.dictation({ phase: "listening", text: "" })
      if (status === "error")
        void api.dictation({ phase: "error", text: error ?? "" })
    }
  )
  const dictate = async (action: "start" | "stop" | "cancel") => {
    if (action === "cancel") {
      dictation.cancel()
      return
    }
    if (action === "stop") {
      const text = (await dictation.stop()) ?? dictation.acceptTranscript()
      if (text === null) {
        void api.dictation({
          phase: "error",
          text: t(msg("Couldn’t turn that into text. Try again.")),
        })
        return
      }
      const recording = dictation.detachRecording()
      try {
        await api.dictation({ phase: "done", text })
        recording.discard()
      } catch {
        recording.keep()
      }
      return
    }
    if (!(await until(() => !!auth.user()?.uid, READY_MS))) {
      void api.dictation({
        phase: "error",
        text: t(msg("Sign in to Ditto to use voice.")),
      })
      return
    }
    if (!untrack(consent.hasAccepted)) {
      // The question is asked in this window, which the bar is in front of.
      void consent.ensureAIDataConsent("voice_transcription")
      void api.dictation({
        phase: "error",
        text: t(msg("Allow voice in the Ditto window, then try again.")),
      })
      return
    }
    await dictation.start("")
  }

  const handle = async (event: LauncherAppEvent): Promise<void> => {
    switch (event.type) {
      case "prompt": {
        const problem = await sendPrompt(event.prompt).catch(() =>
          event.prompt.chat
            ? t(
                msg(
                  "Ditto couldn’t confirm this was sent. Check the chat before retrying."
                )
              )
            : t(msg("That didn’t send. Your message is still here."))
        )
        await api.promptDone(event.id, problem === null, problem ?? undefined)
        return
      }
      case "open-agent": {
        if (!(await until(() => !!auth.user()?.uid, READY_MS))) return
        const agent = await reach(event.agentId)
        if (agent) openAgent(agent)
        return
      }
      case "open-result": {
        if (event.kind === "file") {
          const [id, agentId] = JSON.parse(event.id) as [string, string]
          viewArtifact(id, agentId)
          await showShell()
          return
        }
        const found = untrack(() => ({
          session: chats.sessions().find((row) => row.id === event.id),
          agents: chats.agents(),
        }))
        runAfterSurfaceLeave(() => {
          if (found.session)
            threads.registerThreadMetadata(found.session, found.agents)
          surfaces.openThread(event.id)
          void showShell()
        })
        return
      }
      case "command": {
        await until(() => !!auth.user()?.uid, READY_MS)
        // Asked for in a scope, so it starts there or not at all.
        if (event.agentId && !(await reach(event.agentId))) return
        if (event.command === "live") {
          if (live && !untrack(live.isActive)) await live.startLiveMode()
          return
        }
        runAfterSurfaceLeave(() => {
          if (event.command === "settings") surfaces.openSettings()
          else if (event.command === "launcher-settings")
            surfaces.openSettings("launcher")
          else surfaces.openNewChat()
          void showShell()
        })
        return
      }
      case "shown":
        await spaces.refresh()
        return
      case "search":
        setQuery(event.query.trim())
        return
      case "chats":
        chatApps.find(event.query.trim(), event.appId)
        return
      case "chats-done":
        chatApps.done()
        return
      case "dictation":
        await dictate(event.action)
        return
      case "pick-field": {
        // Signed out, or the server can't say: the bar decides without it.
        const uid = untrack(() => auth.user()?.uid)
        const index = uid
          ? await pickMessageField(uid, event.app, event.fields).catch(
              () => undefined
            )
          : undefined
        await api.fieldPicked?.(event.id, index)
      }
    }
  }

  onSettled(() => {
    const stop = api.onEvent((event) => void handle(event))
    void api.ready()
    return stop
  })
  onCleanup(() => void api.publish(null))
  return null
}
