import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Every call names the signed-in Ditto uid; the main process keeps each
// account's local data in its own directory.
const call = (method: string, uid: string, ...args: unknown[]) =>
  ipcRenderer.invoke("desktop:capabilities", method, uid, ...args)

export const capabilitiesBridge = {
  memoryStatus: (uid: string) => call("memory.status", uid),
  memoryScan: (uid: string) => call("memory.scan", uid),
  memoryAddCodingChats: (uid: string) => call("memory.add-coding-chats", uid),
  memoryRemoveCodingChats: (uid: string) =>
    call("memory.remove-coding-chats", uid),
  memorySearch: (uid: string, query: string) =>
    call("memory.search", uid, query),
  memoryChooseRoot: (uid: string) => call("memory.choose-root", uid),
  memoryRemoveRoot: (uid: string, root: string) =>
    call("memory.remove-root", uid, root),
  memoryExport: (uid: string) => call("memory.export", uid),
  piStatus: (uid: string) => call("pi.status", uid),
  piChooseWorkspace: (uid: string) => call("pi.choose-workspace", uid),
  piDefaultWorkspace: (uid: string) => call("pi.default-workspace", uid),
  piRun: (uid: string, prompt: string, sessionId?: string) =>
    call("pi.run", uid, prompt, sessionId),
  piCancel: (uid: string) => call("pi.cancel", uid),
  piLogin: (uid: string) => call("pi.login", uid),
  enginesStatus: (uid: string) => call("engines.status", uid),
  enginesUpdate: (uid: string, provider: string) =>
    call("engines.update", uid, provider),
  enginesLogin: (uid: string, provider: string) =>
    call("engines.login", uid, provider),
  terminalOpen: (uid: string, key: string, cols: number, rows: number) =>
    call("terminal.open", uid, key, cols, rows),
  terminalWrite: (uid: string, key: string, data: string) =>
    call("terminal.write", uid, key, data),
  terminalResize: (uid: string, key: string, cols: number, rows: number) =>
    call("terminal.resize", uid, key, cols, rows),
  terminalClose: (uid: string, key: string) => call("terminal.close", uid, key),
  browserStatus: (uid: string) => call("browser.status", uid),
  browserShow: (
    uid: string,
    bounds: { x: number; y: number; width: number; height: number }
  ) => call("browser.show", uid, bounds),
  browserHide: (uid: string) => call("browser.hide", uid),
  browserNavigate: (uid: string, url: string) =>
    call("browser.navigate", uid, url),
  browserBack: (uid: string) => call("browser.back", uid),
  browserForward: (uid: string) => call("browser.forward", uid),
  browserReload: (uid: string) => call("browser.reload", uid),
  omnisynthStatus: (uid: string) => call("omnisynth.status", uid),
  omnisynthSetAccess: (uid: string, enabled: boolean) =>
    call("omnisynth.set-access", uid, enabled),
  omnisynthLaunch: (uid: string) => call("omnisynth.launch", uid),
  omnisynthSetChatAccess: (uid: string, enabled: boolean) =>
    call("omnisynth.set-chat-access", uid, enabled),
  omnisynthRelayLink: (uid: string, token: string, apiBase: string) =>
    call("omnisynth.link", uid, token, apiBase),
  omnisynthRelayUnlink: (uid: string) => call("omnisynth.unlink", uid),
  obsidianStatus: (uid: string) => call("obsidian.status", uid),
  obsidianSetEnabled: (
    uid: string,
    enabled: boolean,
    mode?: "auto" | "cli" | "filesystem"
  ) => call("obsidian.set-enabled", uid, enabled, mode),
  obsidianInstallCli: (uid: string) => call("obsidian.install-cli", uid),
  obsidianChooseVault: (uid: string) => call("obsidian.choose-vault", uid),
  obsidianRemoveVault: (uid: string, vaultId: string) =>
    call("obsidian.remove-vault", uid, vaultId),
  obsidianRelayLink: (uid: string, token: string, apiBase: string) =>
    call("obsidian.link", uid, token, apiBase),
  obsidianRelayUnlink: (uid: string) => call("obsidian.unlink", uid),
  localHarnessStatus: (uid: string, opts?: { probeEndpoints?: boolean }) =>
    call("localHarness.status", uid, opts),
  localHarnessSetEnabled: (
    uid: string,
    patch: {
      remoteAccess?: boolean
      modelAccess?: boolean
      embedder?: "auto" | "ollama" | "openai-compatible" | "hash"
      ollamaBaseUrl?: string
      openaiCompatBaseUrl?: string
      embedModel?: string
      defaultModel?: string
    }
  ) => call("localHarness.set-enabled", uid, patch),
  localHarnessSearch: (
    uid: string,
    request: {
      query: string
      limit?: number
      sessionId?: string
      variant?: "v1" | "v2"
      includeSubjects?: boolean
      maxSnippetChars?: number
    }
  ) => call("localHarness.search", uid, request),
  localHarnessRun: (
    uid: string,
    request: {
      prompt: string
      systemPrompt?: string
      provider?: "ollama" | "openai-compatible"
      baseUrl?: string
      model?: string
      maxTurns?: number
      maxTokens?: number
      temperature?: number
      saveMemory?: boolean
      includeMemoryTools?: boolean
      useMemoryContext?: boolean
      sessionId?: string
    }
  ) => call("localHarness.run", uid, request),
  localHarnessRelayLink: (uid: string, token: string, apiBase: string) =>
    call("localHarness.link", uid, token, apiBase),
  localHarnessRelayUnlink: (uid: string) => call("localHarness.unlink", uid),
  localChatEnv: (uid: string) => call("localChat.env", uid),
  localChatHistory: (uid: string, sessionId?: string) =>
    call("localChat.history", uid, sessionId),
  localChatPast: (uid: string, sessionId?: string) =>
    call("localChat.past", uid, sessionId),
  localChatSend: (
    uid: string,
    request: {
      sessionId?: string
      prompt: string
      engineId: string
      trialSession?: { baseUrl: string; apiKey: string; model: string }
    }
  ) => call("localChat.send", uid, request),
  localChatSetExcerpts: (
    uid: string,
    request: { engineId: string; allowed: boolean }
  ) => call("localChat.set-excerpts", uid, request),
  localChatCancel: (uid: string, sessionId?: string) =>
    call("localChat.cancel", uid, sessionId),
  localChatSaveMemory: (
    uid: string,
    note: { sessionId?: string; prompt: string; response?: string }
  ) => call("localChat.save-memory", uid, note),
  localModelsStatus: (uid: string) => call("localModels.status", uid),
  localModelsCheckUpdates: (uid: string, opts?: { force?: boolean }) =>
    call("localModels.check-updates", uid, opts),
  localModelsSetCatalogUrl: (uid: string, url: string) =>
    call("localModels.set-catalog-url", uid, url),
  localModelsDownload: (
    uid: string,
    modelId: string,
    opts?: { activate?: boolean }
  ) => call("localModels.download", uid, modelId, opts),
  localModelsCancelDownload: (uid: string, modelId: string) =>
    call("localModels.cancel-download", uid, modelId),
  localModelsActivate: (uid: string, modelId: string, revision?: string) =>
    call("localModels.activate", uid, modelId, revision),
  localModelsRollback: (uid: string, modelId: string) =>
    call("localModels.rollback", uid, modelId),
  localModelsDelete: (uid: string, modelId: string, revision?: string) =>
    call("localModels.delete", uid, modelId, revision),
  localModelsRuntimeStatus: (
    uid: string,
    opts?: { probe?: boolean; externalBaseUrl?: string }
  ) => call("localModels.runtime-status", uid, opts),
  localModelsRuntimeStart: (
    uid: string,
    opts?: { modelId?: string; engine?: string; port?: number }
  ) => call("localModels.runtime-start", uid, opts),
  localModelsRuntimeStop: (uid: string) =>
    call("localModels.runtime-stop", uid),
  sovereignLocalAnswer: (
    uid: string,
    request: {
      runId?: string
      question: string
      thread?: string
      approvedSearch?: string
      history?: { question: string; answer: string }[]
      passages?: string[]
      artifacts?: Record<string, string>
      images?: string[]
      model?: string
      baseUrl?: string
      stream?: boolean
      systemPrompt?: string
      allowWebSearch?: boolean
    }
  ) => call("sovereignLocal.answer", uid, request),
  sovereignLocalCancel: (uid: string, runId?: string) =>
    call("sovereignLocal.cancel", uid, runId),
  sovereignLocalRetrievalStatus: (uid: string) =>
    call("sovereignLocal.retrieval-status", uid),
  sovereignLocalRankPassages: (
    uid: string,
    request: { query: string; passages: string[]; limit?: number }
  ) => call("sovereignLocal.rank-passages", uid, request),
  sovereignLocalPackContext: (
    uid: string,
    request: { query: string; passages: string[]; budgetTokens?: number }
  ) => call("sovereignLocal.pack-context", uid, request),
  videoStudioStatus: (uid: string) => call("videoStudio.status", uid),
  videoStudioSetEnabled: (uid: string, enabled: boolean) =>
    call("videoStudio.set-enabled", uid, enabled),
  videoStudioChooseRepo: (uid: string) => call("videoStudio.choose-repo", uid),
  videoStudioRemoveRepo: (uid: string, key: string) =>
    call("videoStudio.remove-repo", uid, key),
  videoStudioProjects: (uid: string) => call("videoStudio.projects", uid),
  videoStudioReadCut: (uid: string, repo: string, slug: string) =>
    call("videoStudio.read-cut", uid, repo, slug),
  videoStudioQa: (uid: string, repo: string, slug: string) =>
    call("videoStudio.qa", uid, repo, slug),
  videoStudioDeliver: (
    uid: string,
    repo: string,
    slug: string,
    title: string
  ) => call("videoStudio.deliver", uid, repo, slug, title),
  videoStudioAgentStatus: (uid: string) =>
    call("videoStudio.agent-status", uid),
  videoStudioSetAgentSettings: (uid: string, patch: Record<string, unknown>) =>
    call("videoStudio.set-agent-settings", uid, patch),
  videoStudioRunLocal: (uid: string, storyboard: unknown) =>
    call("videoStudio.run-local", uid, storyboard),
  videoStudioCancelLocal: (uid: string, episodeId: string) =>
    call("videoStudio.cancel-local", uid, episodeId),
  t3Status: (uid: string) => call("t3.status", uid),
  t3ListThreads: (uid: string) => call("t3.threads", uid),
  t3StartThread: (
    uid: string,
    request: {
      message: string
      title?: string
      worktree?: string
      branch?: string
    }
  ) => call("t3.start", uid, request),
  t3SendThread: (uid: string, request: { threadId: string; message: string }) =>
    call("t3.send", uid, request),
  t3ShowThread: (
    uid: string,
    request: { threadId: string; messages?: number }
  ) => call("t3.show", uid, request),
  onEvent(callback: (event: unknown) => void) {
    const listener = (_event: IpcRendererEvent, value: unknown) =>
      callback(value)
    ipcRenderer.on("desktop:capability-event", listener)
    return () =>
      ipcRenderer.removeListener("desktop:capability-event", listener)
  },
}
