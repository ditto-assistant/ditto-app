import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Loading,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { ExternalLink, HardDrive } from "@/components/shell/AppIcons"
import {
  FLAG_DESKTOP_FILES,
  FLAG_DITTO_EDGE,
  FLAG_DITTO_MAC_COMPUTE,
  FLAG_LOCAL_COMPUTERS,
  FLAG_OBSIDIAN,
  FLAG_VIDEO_STUDIO,
} from "@/api/features"
import {
  createVideoStudioStatus,
  videoStudioBridge,
} from "@/components/desktop/videoStudio/videoStudioStatus"
import {
  LocalComputersRow,
  LocalComputersSection,
} from "@/components/modals/Settings/LocalComputersSection"
import SettingsDrawer from "@/components/shell/SettingsDrawer"
import {
  SettingsActionRow,
  SettingsEmpty,
  SettingsGroup,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch as ToggleSwitch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { requestCode } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { desktopIdentity, unwrapIdentity } from "@/lib/desktopIdentity"
import {
  closeDockedBrowser,
  dockedBrowserPending,
  openDockedBrowser,
  setDockedBrowserPending,
} from "@/lib/dockedBrowserState"
import { isLocalComputerSettingsVisible } from "@/lib/localComputerSettings"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { toast } from "@/lib/toast"
import type {
  DesktopEdgeNodeStatus,
  DesktopEgressTunnelStatus,
  DesktopIdentityStatus,
  DesktopLocalBrowserDockStatus,
  DesktopLocalBrowserLauncherStatus,
  DesktopLocalBrowserStatus,
  DesktopLocalStatus,
  DesktopMacRunnerStatus,
  DesktopRemoteStatus,
} from "@/types/desktop"
import type {
  DesktopEngine,
  DesktopFilesStatus,
  DesktopMemoryStatus,
  DesktopObsidianStatus,
  DesktopOmniSynthStatus,
  DesktopPiStatus,
} from "@/types/desktopCapabilities"

// Desktop-only panels; each loads only on Ditto Desktop when its drawer opens.
const DesktopLocalTasks = lazy(
  () => import("@/components/desktop/DesktopLocalTasks")
)
const DesktopLocalMemoryPanel = lazy(() =>
  import("@/components/desktop/DesktopCapabilities").then((m) => ({
    default: m.DesktopLocalMemoryPanel,
  }))
)
const DesktopWorkspaceTasksPanel = lazy(() =>
  import("@/components/desktop/DesktopCapabilities").then((m) => ({
    default: m.DesktopWorkspaceTasksPanel,
  }))
)
const DesktopCodingEnginesPanel = lazy(() =>
  import("@/components/desktop/DesktopCapabilities").then((m) => ({
    default: m.DesktopCodingEnginesPanel,
  }))
)
const DesktopOmniSynthPanel = lazy(() =>
  import("@/components/desktop/DesktopCapabilities").then((m) => ({
    default: m.DesktopOmniSynthPanel,
  }))
)
const DesktopDevicesPanel = lazy(
  () => import("@/components/desktop/DesktopDevicesPanel")
)
const DesktopEgressTunnel = lazy(
  () => import("@/components/desktop/DesktopEgressTunnel")
)
const DesktopEdgeNode = lazy(
  () => import("@/components/desktop/DesktopEdgeNode")
)
const DesktopMacRunner = lazy(
  () => import("@/components/desktop/DesktopMacRunner")
)
const DesktopFilesPanel = lazy(
  () => import("@/components/desktop/DesktopFilesPanel")
)
const DesktopObsidianPanel = lazy(
  () => import("@/components/desktop/DesktopObsidianPanel")
)
const DesktopComputerPermissions = lazy(
  () => import("@/components/desktop/DesktopComputerPermissions")
)
const DesktopComputerSafety = lazy(
  () => import("@/components/desktop/DesktopComputerSafety")
)
const VideoStudioPanel = lazy(
  () => import("@/components/desktop/videoStudio/VideoStudioPanel")
)
const VideoStudioSetupPanel = lazy(
  () => import("@/components/desktop/videoStudio/VideoStudioSetupPanel")
)
const DesktopBrowserCompanion = lazy(
  () => import("@/components/desktop/DesktopBrowserCompanion")
)
const BrowserSettingsSection = lazy(
  () => import("@/components/modals/Settings/BrowserSettingsSection")
)
const DesktopSessionStart = lazy(
  () => import("@/components/desktop/DesktopSessionStart")
)

type LocalComputerDrawer =
  | "engines"
  | "memory"
  | "files"
  | "workspace"
  | "browser"
  | "devices"
  | "bridges"
  | "network"
  | "video-setup"
  | "video-studio"

/**
 * Desktop-only "On this computer" Settings cockpit.
 *
 * A list with one row per area: its name, its current state and, where it
 * matters, one control (the sessions switch, STOP). Every detail opens in a
 * side drawer. Add an area as a row here, never as controls on the page.
 */
const LocalComputerTabContent: Component<{ onOpenImport?: () => void }> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  const uid = () => user()?.uid
  const desktop = () =>
    typeof window !== "undefined" ? window.dittoDesktop : undefined
  const identityApi = () => desktopIdentity()

  const filesFlag = useFeature(FLAG_DESKTOP_FILES)
  const obsidianFlag = useFeature(FLAG_OBSIDIAN)
  const edgeFlag = useFeature(FLAG_DITTO_EDGE)
  const macComputeFlag = useFeature(FLAG_DITTO_MAC_COMPUTE)
  const localComputersFlag = useFeature(FLAG_LOCAL_COMPUTERS)
  const videoStudioFlag = useFeature(FLAG_VIDEO_STUDIO)
  const videoStudio = createVideoStudioStatus()

  const [openDrawer, setOpenDrawer] = createSignal<LocalComputerDrawer | null>(
    null
  )
  const [localStatus, setLocalStatus] = createSignal<DesktopLocalStatus>()
  const [engines, setEngines] = createSignal<DesktopEngine[]>([])
  const [memory, setMemory] = createSignal<DesktopMemoryStatus>()
  const [pi, setPi] = createSignal<DesktopPiStatus>()
  const [piChecked, setPiChecked] = createSignal(false)
  const [identity, setIdentity] = createSignal<DesktopIdentityStatus>()
  const [remote, setRemote] = createSignal<DesktopRemoteStatus>()
  const [omnisynth, setOmnisynth] = createSignal<DesktopOmniSynthStatus>()
  const [obsidian, setObsidian] = createSignal<DesktopObsidianStatus>()
  const [files, setFiles] = createSignal<DesktopFilesStatus>()
  const [egress, setEgress] = createSignal<DesktopEgressTunnelStatus>()
  const [edge, setEdge] = createSignal<DesktopEdgeNodeStatus>()
  const [macRunner, setMacRunner] = createSignal<DesktopMacRunnerStatus>()
  const [localBrowserStatus, setLocalBrowserStatus] =
    createSignal<DesktopLocalBrowserStatus>()
  const [localBrowserDockStatus, setLocalBrowserDockStatus] =
    createSignal<DesktopLocalBrowserDockStatus>()
  const [localBrowserBusy, setLocalBrowserBusy] = createSignal(false)
  const [browserLauncherStatus, setBrowserLauncherStatus] =
    createSignal<DesktopLocalBrowserLauncherStatus>()
  const [browserLauncherBusy, setBrowserLauncherBusy] = createSignal(false)

  const dockBrowserEnabled = createMemo(
    () =>
      localBrowserDockStatus()?.dockEnabled ??
      localBrowserStatus()?.dockEnabled ??
      false
  )
  const isDesktopViewport = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const canMountDockedBrowser = createMemo(
    () =>
      localComputersFlag() &&
      isDesktopViewport() &&
      Boolean(desktop()?.localBrowser?.dockOpen)
  )
  const isLocalBrowserBusy = createMemo(() => {
    const mode = localBrowserDockStatus()?.mode
    return (
      localBrowserBusy() ||
      dockedBrowserPending() ||
      mode === "docking" ||
      mode === "undocking"
    )
  })

  const applyDockStatusSnapshot = (next: DesktopLocalBrowserDockStatus) => {
    // While a docked launch is pending, a stale "idle" snapshot from an earlier
    // refresh or pre-launch event must not overwrite status or clear pending.
    if (dockedBrowserPending() && next.mode === "idle") {
      return
    }
    setLocalBrowserDockStatus(next)
    if (next.mode !== "docking" && next.mode !== "undocking") {
      setDockedBrowserPending(false)
    }
  }

  const refreshLocalBrowser = async () => {
    const browserApi = desktop()?.localBrowser
    if (!browserApi) return
    await Promise.allSettled([
      Promise.resolve(browserApi.status()).then((res) => {
        if (res?.ok) {
          setLocalBrowserStatus(res.value)
        }
      }),
      browserApi.dockStatus
        ? Promise.resolve(browserApi.dockStatus()).then((res) => {
            if (res?.ok) {
              applyDockStatusSnapshot(res.value)
            }
          })
        : Promise.resolve(),
    ])
  }

  const handleToggleDockBrowser = async (nextEnabled: boolean) => {
    const browserApi = desktop()?.localBrowser
    if (!browserApi?.setDockEnabled || isLocalBrowserBusy()) return
    setLocalBrowserBusy(true)
    try {
      const res = await browserApi.setDockEnabled(nextEnabled)
      if (res?.ok) {
        setLocalBrowserDockStatus(res.value)
        if (!nextEnabled) {
          closeDockedBrowser()
        }
      } else {
        toast.error(
          res?.error || t(msg("Could not update docked browser setting."))
        )
        void refreshLocalBrowser()
      }
    } catch {
      toast.error(t(msg("Could not update docked browser setting.")))
      void refreshLocalBrowser()
    } finally {
      setLocalBrowserBusy(false)
    }
  }

  const refreshBrowserLauncher = async () => {
    const browserApi = desktop()?.localBrowser
    if (!browserApi?.launcherStatus || !localComputersFlag() || !uid()) {
      return undefined
    }
    const result = await browserApi.launcherStatus().catch(() => undefined)
    if (result?.ok) setBrowserLauncherStatus(result.value)
    return result
  }

  const handleInstallBrowserLauncher = async () => {
    const browserApi = desktop()?.localBrowser
    if (
      !browserApi?.installLauncher ||
      !localComputersFlag() ||
      !uid() ||
      browserLauncherBusy()
    )
      return
    const wasInstalled = browserLauncherStatus()?.installed === true
    setBrowserLauncherBusy(true)
    try {
      const res = await browserApi.installLauncher()
      if (res?.ok) {
        setBrowserLauncherStatus(res.value)
        toast.success(
          wasInstalled
            ? t(msg("Updated Ditto Browser in Applications."))
            : t(msg("Added Ditto Browser to Applications."))
        )
      } else {
        toast.error(
          res?.error || t(msg("Could not add Ditto Browser to Applications."))
        )
        void refreshBrowserLauncher()
      }
    } catch {
      toast.error(t(msg("Could not add Ditto Browser to Applications.")))
      void refreshBrowserLauncher()
    } finally {
      setBrowserLauncherBusy(false)
    }
  }

  const handleUninstallBrowserLauncher = async () => {
    const browserApi = desktop()?.localBrowser
    if (
      !browserApi?.uninstallLauncher ||
      !localComputersFlag() ||
      !uid() ||
      browserLauncherBusy()
    )
      return
    setBrowserLauncherBusy(true)
    try {
      const res = await browserApi.uninstallLauncher()
      if (res?.ok) {
        setBrowserLauncherStatus(res.value)
        toast.success(t(msg("Removed Ditto Browser from Applications.")))
      } else {
        toast.error(
          res?.error ||
            t(msg("Could not remove Ditto Browser from Applications."))
        )
        void refreshBrowserLauncher()
      }
    } catch {
      toast.error(t(msg("Could not remove Ditto Browser from Applications.")))
      void refreshBrowserLauncher()
    } finally {
      setBrowserLauncherBusy(false)
    }
  }

  const handleLaunchLocalBrowser = async () => {
    const browserApi = desktop()?.localBrowser
    if (!browserApi || isLocalBrowserBusy()) return
    if (dockBrowserEnabled() && canMountDockedBrowser()) {
      setDockedBrowserPending(true)
      setOpenDrawer(null)
      openDockedBrowser()
      return
    }
    setLocalBrowserBusy(true)
    try {
      const res = await browserApi.launch({ appMode: false })
      if (res?.ok) {
        setLocalBrowserStatus(res.value)
      } else {
        toast.error(res?.error || t(msg("Could not open Ditto Browser.")))
        void refreshLocalBrowser()
      }
    } catch {
      toast.error(t(msg("Could not open Ditto Browser.")))
      void refreshLocalBrowser()
    } finally {
      setLocalBrowserBusy(false)
    }
  }

  const handleUndockLocalBrowser = async () => {
    const browserApi = desktop()?.localBrowser
    if (!browserApi?.dockUndock || isLocalBrowserBusy()) return
    setLocalBrowserBusy(true)
    try {
      const res = await browserApi.dockUndock({ persistPreference: false })
      if (res?.ok) {
        setLocalBrowserDockStatus(res.value)
        closeDockedBrowser()
      } else {
        toast.error(res?.error || t(msg("Could not undock Ditto Browser.")))
        void refreshLocalBrowser()
      }
    } catch {
      toast.error(t(msg("Could not undock Ditto Browser.")))
      void refreshLocalBrowser()
    } finally {
      setLocalBrowserBusy(false)
    }
  }

  const handleCloseLocalBrowser = async () => {
    const browserApi = desktop()?.localBrowser
    if (!browserApi || isLocalBrowserBusy()) return
    setLocalBrowserBusy(true)
    try {
      const res = await browserApi.close()
      if (res?.ok) {
        setLocalBrowserStatus(res.value)
        closeDockedBrowser()
      } else {
        toast.error(res?.error || t(msg("Could not close Ditto Browser.")))
        void refreshLocalBrowser()
      }
    } catch {
      toast.error(t(msg("Could not close Ditto Browser.")))
      void refreshLocalBrowser()
    } finally {
      setLocalBrowserBusy(false)
    }
  }

  const refreshLocal = async () => {
    const localApi = desktop()?.local
    if (!localApi) return
    const result = await localApi.status().catch(() => undefined)
    if (result?.ok) setLocalStatus(result.value)
  }

  const refreshCapabilities = async (account: string) => {
    const capApi = desktop()?.capabilities
    if (!capApi) return
    const [memRes, piRes, engRes, omniRes, obsRes, filesRes] =
      await Promise.allSettled([
        capApi.memoryStatus(account),
        capApi.piStatus(account),
        capApi.enginesStatus(account),
        capApi.omnisynthStatus(account),
        capApi.obsidianStatus ? capApi.obsidianStatus(account) : undefined,
        capApi.filesStatus ? capApi.filesStatus(account) : undefined,
      ])
    if (uid() !== account) return
    if (memRes.status === "fulfilled" && memRes.value?.ok) {
      setMemory(memRes.value.value)
    }
    if (piRes.status === "fulfilled" && piRes.value?.ok) {
      setPi(piRes.value.value)
    }
    setPiChecked(true)
    if (engRes.status === "fulfilled" && engRes.value?.ok) {
      setEngines(engRes.value.value.engines)
    }
    if (omniRes.status === "fulfilled" && omniRes.value?.ok) {
      setOmnisynth(omniRes.value.value)
    }
    if (obsRes.status === "fulfilled" && obsRes.value?.ok) {
      setObsidian(obsRes.value.value)
    }
    if (filesRes.status === "fulfilled" && filesRes.value?.ok) {
      setFiles(filesRes.value.value)
    }
  }

  const refreshIdentity = async () => {
    const idApi = identityApi()
    if (!idApi) return
    const [statusRes, remoteRes] = await Promise.allSettled([
      unwrapIdentity(idApi.status()),
      unwrapIdentity(idApi.remoteStatus()),
    ])
    if (statusRes.status === "fulfilled") setIdentity(statusRes.value)
    if (remoteRes.status === "fulfilled") setRemote(remoteRes.value)
  }

  const refreshNetwork = async () => {
    const egressApi = desktop()?.egressTunnel
    const edgeApi = desktop()?.edgeNode
    const macRunnerApi = desktop()?.macRunner
    const [egressRes, edgeRes, macRunnerRes] = await Promise.allSettled([
      egressApi?.status(),
      edgeApi?.status(),
      macRunnerApi?.status(),
    ])
    if (egressRes.status === "fulfilled" && egressRes.value?.ok) {
      setEgress(egressRes.value.value)
    }
    if (edgeRes.status === "fulfilled" && edgeRes.value?.ok) {
      setEdge(edgeRes.value.value)
    }
    if (macRunnerRes.status === "fulfilled" && macRunnerRes.value?.ok) {
      setMacRunner(macRunnerRes.value.value)
    }
  }

  // Account-scoped desktop state resets cleanly when the signed-in uid changes.
  createEffect(uid, (account) => {
    setMemory(undefined)
    setPi(undefined)
    setPiChecked(false)
    setEngines([])
    setOmnisynth(undefined)
    setObsidian(undefined)
    setFiles(undefined)
    setOpenDrawer(null)
    if (!account) return
    void refreshCapabilities(account)
  })

  onSettled(() => {
    const d = desktop()
    if (!d) return
    void refreshLocal()
    void refreshIdentity()
    void refreshNetwork()
    void refreshLocalBrowser()

    const cleanups: (() => void)[] = []
    if (d.local) {
      cleanups.push(
        d.local.onEvent(() => {
          void refreshLocal()
        })
      )
    }
    if (d.capabilities) {
      let refreshTimer: ReturnType<typeof setTimeout> | undefined
      cleanups.push(() => {
        if (refreshTimer !== undefined) clearTimeout(refreshTimer)
      })
      cleanups.push(
        d.capabilities.onEvent((event) => {
          const account = uid()
          if (!account) return
          if (
            event.scope === "memory" ||
            event.scope === "pi" ||
            event.scope === "engines" ||
            event.scope === "omnisynth" ||
            event.scope === "obsidian" ||
            event.scope === "files"
          ) {
            if (refreshTimer !== undefined) clearTimeout(refreshTimer)
            refreshTimer = setTimeout(() => {
              refreshTimer = undefined
              if (uid() === account) void refreshCapabilities(account)
            }, 250)
          }
        })
      )
    }
    const idApi = identityApi()
    if (idApi) {
      cleanups.push(
        idApi.onEvent((event) => {
          if (event.type === "status") setIdentity(event.status)
          else if (event.type === "remote") setRemote(event.status)
        })
      )
    }
    if (d.egressTunnel) {
      cleanups.push(d.egressTunnel.onStatus((next) => setEgress(next)))
    }
    if (d.edgeNode) {
      cleanups.push(d.edgeNode.onStatus((next) => setEdge(next)))
    }
    if (d.macRunner) {
      cleanups.push(d.macRunner.onStatus((next) => setMacRunner(next)))
    }
    if (d.localBrowser) {
      cleanups.push(
        d.localBrowser.onStatus((next) => setLocalBrowserStatus(next))
      )
      if (d.localBrowser.onDockStatus) {
        cleanups.push(
          d.localBrowser.onDockStatus((next) => {
            applyDockStatusSnapshot(next)
          })
        )
      }
    }

    return () => {
      for (const dispose of cleanups) dispose()
    }
  })

  const projectEngineSummary = createMemo(() => {
    const parts: string[] = []
    const workspace = localStatus()?.workspace
    parts.push(workspace || t(msg("No project folder selected")))
    const installed = engines().filter((engine) => engine.installed)
    if (installed.length > 0) {
      parts.push(
        t(msg("{{count}} coding tools installed"), {
          count: installed.length,
        })
      )
    } else if (localStatus()?.providers) {
      const available = localStatus()!.providers.filter((p) => p.available)
      if (available.length > 0) {
        parts.push(available.map((p) => p.name).join(", "))
      }
    }
    return parts.join(" · ")
  })

  const indexedItemCount = createMemo(() =>
    Object.values(memory()?.stats ?? {}).reduce(
      (sum, value) => sum + (Number(value) || 0),
      0
    )
  )

  const memorySummary = createMemo(() => {
    const current = memory()
    if (!current) {
      return t(
        msg(
          "Index local folders and coding-agent history on this computer for this account."
        )
      )
    }
    const parts = [
      t(msg("{{count}} indexed items"), { count: indexedItemCount() }),
      t(msg("{{count}} folders"), { count: current.roots.length }),
    ]
    if (current.scanning) parts.push(t(msg("Scanning…")))
    else if (current.memoryEngine) parts.push(t(msg("Memory engine on")))
    return parts.join(" · ")
  })

  const workspaceSummary = createMemo(() => {
    const current = pi()
    if (!current) {
      return t(
        msg(
          "Sandboxed Ditto Code tasks backed by local memory, with on-demand terminal and browser."
        )
      )
    }
    const parts: string[] = []
    if (current.workspace) parts.push(current.workspace)
    parts.push(
      current.model.ready ? current.model.model : t(msg("Model setup required"))
    )
    if (current.active != null) parts.push(t(msg("Task running")))
    return parts.join(" · ")
  })

  const devicesSummary = createMemo(() => {
    const id = identity()
    if (!id) {
      return t(
        msg(
          "Link this computer, pair other devices, Remote Control, and private tailnet."
        )
      )
    }
    const parts = [
      id.linked ? t(msg("Linked")) : t(msg("Not linked")),
      remote()?.running
        ? t(msg("Remote Control running"))
        : t(msg("Remote Control off")),
    ]
    if (id.tailnet.enrolled) parts.push(t(msg("Shared on tailnet")))
    return parts.join(" · ")
  })

  const showObsidian = createMemo(
    () =>
      Boolean(desktop()?.capabilities?.obsidianStatus) &&
      (obsidianFlag() || obsidian()?.enabled === true)
  )

  // Still shown without the flag while a folder is granted, so it can be removed.
  const showFiles = createMemo(
    () =>
      Boolean(desktop()?.capabilities?.filesStatus) &&
      (filesFlag() || (files()?.folders.length ?? 0) > 0)
  )

  const filesSummary = createMemo(() => {
    const folders = files()?.folders ?? []
    return folders.length > 0
      ? folders.map((folder) => folder.name).join(", ")
      : t(msg("Choose folders Ditto may read in your chats."))
  })

  const bridgesSummary = createMemo(() => {
    const parts: string[] = []
    const obs = obsidian()
    if (showObsidian() && obs) {
      parts.push(
        obs.enabled
          ? t(msg("Obsidian on ({{count}} vaults)"), {
              count: obs.vaults.length,
            })
          : t(msg("Obsidian off"))
      )
    }
    const omni = omnisynth()
    if (omni) {
      parts.push(
        omni.access || omni.chatAccess
          ? t(msg("OmniSynth on"))
          : t(msg("OmniSynth off"))
      )
    }
    return (
      parts.join(" · ") ||
      t(msg("Connect local desktop apps like Obsidian and OmniSynth."))
    )
  })

  const showEdge = createMemo(
    () =>
      Boolean(desktop()?.edgeNode) && (edgeFlag() || edge()?.enabled === true)
  )

  const showMacCompute = createMemo(
    () =>
      Boolean(desktop()?.macRunner) &&
      (macComputeFlag() ||
        macRunner()?.installed === true ||
        macRunner()?.enabled === true)
  )

  const showNetworkRow = createMemo(
    () => Boolean(desktop()?.egressTunnel) || showEdge() || showMacCompute()
  )

  const networkSummary = createMemo(() => {
    const parts: string[] = []
    const currentEgress = egress()
    if (desktop()?.egressTunnel && currentEgress) {
      parts.push(
        currentEgress.enabled
          ? t(msg("Cloud browser routing on"))
          : t(msg("Cloud browser routing off"))
      )
    }
    const currentEdge = edge()
    if (showEdge() && currentEdge) {
      parts.push(
        currentEdge.enabled ? t(msg("Ditto Edge on")) : t(msg("Ditto Edge off"))
      )
    }
    const currentMacRunner = macRunner()
    if (showMacCompute() && currentMacRunner) {
      parts.push(
        currentMacRunner.running
          ? currentMacRunner.paused
            ? t(msg("Mac Compute paused"))
            : t(msg("Mac Compute running"))
          : t(msg("Mac Compute off"))
      )
    }
    return (
      parts.join(" · ") ||
      t(
        msg(
          "Manage home-network cloud browser routing and optional shadow-test network contribution."
        )
      )
    )
  })

  const showLocalBrowserRow = createMemo(
    () => localComputersFlag() && Boolean(desktop()?.localBrowser)
  )

  const localBrowserSummary = createMemo(() => {
    const current = localBrowserStatus()
    if (!current) {
      return t(
        msg(
          "Isolated Ditto Chrome profile with one-click import from Chrome, Brave, Arc, or Edge."
        )
      )
    }
    if (
      !current.running &&
      (current.state === "missing_browser" ||
        (!current.chromeInstalled && !current.binaryPath))
    ) {
      return t(msg("Chrome not installed"))
    }
    if (!current.running && current.state === "crashed") {
      const parts = [
        current.browserName || t(msg("Chrome")),
        current.error || t(msg("Crashed")),
      ]
      return parts.join(" · ")
    }
    const parts = [
      current.browserName || t(msg("Chrome")),
      current.running
        ? localBrowserDockStatus()?.docked
          ? t(msg("Running (Docked)"))
          : t(msg("Running"))
        : t(msg("Ready")),
    ]
    return parts.join(" · ")
  })

  // Tools get installed in Terminal while Settings is open: read again
  // whenever the setup drawer opens.
  createEffect(openDrawer, (drawer) => {
    if (drawer === "video-setup" || drawer === "video-studio")
      void videoStudio.refresh()
  })

  // Refresh Ditto Browser.app status whenever the Local browser drawer is open
  // with local_computers active and a signed-in user; retry briefly if the
  // relay controller has not yet completed its initial setAvailable(true) IPC.
  createEffect(
    () =>
      openDrawer() === "browser" && localComputersFlag() && uid()
        ? uid()
        : null,
    (activeUid) => {
      if (!activeUid) return
      let cancelled = false
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      const attempt = async (retriesLeft: number) => {
        const res = await refreshBrowserLauncher()
        if (cancelled) return
        if (
          res &&
          !res.ok &&
          res.code === "feature_disabled" &&
          retriesLeft > 0
        ) {
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            if (!cancelled) void attempt(retriesLeft - 1)
          }, 250)
        }
      }
      void attempt(4)
      return () => {
        cancelled = true
        if (retryTimer !== undefined) clearTimeout(retryTimer)
      }
    }
  )

  // Kept visible while it is on so revoking the flag never strands jobs.
  const showVideoStudio = createMemo(
    () =>
      Boolean(videoStudioBridge()) &&
      (videoStudioFlag() || videoStudio.status()?.enabled === true)
  )

  const videoStudioSummary = createMemo(() => {
    const current = videoStudio.status()
    if (!current) {
      return t(
        msg("Make narrated demo videos of your apps, recorded on this Mac.")
      )
    }
    const parts = [current.enabled ? t(msg("On")) : t(msg("Off"))]
    const count = (value: number, one: string, many: string) => {
      if (value > 0)
        parts.push(value === 1 ? t(one) : t(many, { count: value }))
    }
    count(current.repos.length, msg("1 checkout"), msg("{{count}} checkouts"))
    count(
      current.dependencies?.filter((dep) => !dep.installed).length ?? 0,
      msg("1 tool to install"),
      msg("{{count}} tools to install")
    )
    count(
      current.runningJobs,
      msg("1 job running"),
      msg("{{count}} jobs running")
    )
    return parts.join(" · ")
  })

  const drawerMeta = createMemo(() => {
    switch (openDrawer()) {
      case "video-studio":
        return {
          title: t(msg("Studio")),
          description: t(
            msg(
              "Brief Ditto on a video, follow the work on this Mac, then review the cut and deliver it."
            )
          ),
        }
      case "video-setup":
        return {
          title: t(msg("Video Studio setup")),
          description: t(
            msg(
              "Turn Video Studio on, choose the checkouts agents may record from, and install the local tools it needs."
            )
          ),
        }
      case "browser":
        return {
          title: t(msg("Local browser")),
          description: t(
            msg(
              "Launch Ditto's isolated Chrome profile and import cookies, bookmarks, history, passwords, and extensions locally."
            )
          ),
        }
      case "engines":
        return {
          title: t(msg("Projects and coding tools")),
          description: t(
            msg(
              "Choose a local project folder, run installed coding engines, and manage sign-ins or updates."
            )
          ),
        }
      case "memory":
        return {
          title: t(msg("Local memory")),
          description: t(
            msg(
              "Manage watched folders, scan or export your local index, and search indexed items."
            )
          ),
        }
      case "files":
        return {
          title: t(msg("Folders Ditto can read")),
          description: t(
            msg(
              "Ditto can look through these folders when you chat from this computer. It can't change, move or delete anything."
            )
          ),
        }
      case "workspace":
        return {
          title: t(msg("Ditto workspace tasks")),
          description: t(
            msg(
              "Run sandboxed Ditto Code tasks backed by local memory, with on-demand terminal and browser."
            )
          ),
        }
      case "devices":
        return {
          title: t(msg("Remote Control and private network")),
          description: t(
            msg(
              "Link this computer, pair other devices, start Remote Control, and configure private tailnet access."
            )
          ),
        }
      case "bridges":
        return {
          title: t(msg("Local app bridges")),
          description: t(
            msg(
              "Control how Ditto Code and chat agents connect to local apps on this computer."
            )
          ),
        }
      case "network":
        return {
          title: t(msg("Cloud browsing and compute")),
          description: t(
            msg(
              "Manage home-network cloud browser routing and optional shadow-test network contribution."
            )
          ),
        }
      default:
        return { title: "", description: "" }
    }
  })

  const showComputerControl = createMemo(
    () =>
      localComputersFlag() &&
      Boolean(desktop()?.computerPermissions || desktop()?.computerLocalPolicy)
  )

  return (
    <SettingsPage>
      <Show
        when={isLocalComputerSettingsVisible()}
        fallback={
          <Show
            when={localComputersFlag()}
            fallback={
              <SettingsEmpty
                icon={<HardDrive class="h-5 w-5" />}
                title={t(msg("Available in Ditto Desktop"))}
                description={t(
                  msg(
                    "Local projects, coding engines, local memory indexing, and device pairing are configured from the Ditto Desktop app."
                  )
                )}
              />
            }
          >
            <div
              class="settings-stack"
              data-testid="local-computer-remote-manage"
            >
              <LocalComputersSection />
            </div>
          </Show>
        }
      >
        <div
          class="settings-stack local-computer-list"
          data-testid="local-computer-cockpit"
        >
          <Show
            when={
              desktop()?.local ||
              desktop()?.capabilities ||
              desktop()?.sessionStart ||
              showVideoStudio()
            }
          >
            <SettingsGroup
              title={t(msg("Coding"))}
              action={
                <Button variant="ghost" size="sm" onClick={() => requestCode()}>
                  <T>Open Workspace</T>
                </Button>
              }
            >
              <Show when={desktop()?.local || desktop()?.capabilities}>
                <SettingsActionRow
                  title={t(msg("Projects and coding tools"))}
                  description={projectEngineSummary()}
                  ariaLabel={t(msg("Projects and coding tools"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-engines"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("engines")}
                />
              </Show>
              <Show when={desktop()?.sessionStart}>
                <Loading fallback={null}>
                  <DesktopSessionStart />
                </Loading>
              </Show>
              {/* A build without the local runner has nothing to set up. A
                  failed check doesn't say that, so the row stays. */}
              <Show
                when={
                  desktop()?.capabilities &&
                  piChecked() &&
                  pi()?.available !== false
                }
              >
                <SettingsActionRow
                  title={t(msg("Ditto workspace tasks"))}
                  description={workspaceSummary()}
                  ariaLabel={t(msg("Ditto workspace tasks"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-workspace"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("workspace")}
                />
              </Show>
              <Show when={showVideoStudio()}>
                <SettingsActionRow
                  title={t(msg("Video Studio"))}
                  description={videoStudioSummary()}
                  ariaLabel={t(msg("Video Studio"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-video-studio"
                  action={
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="local-computer-open-video-setup"
                      onClick={() => setOpenDrawer("video-setup")}
                    >
                      <T>Set up</T>
                    </Button>
                  }
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("video-studio")}
                />
              </Show>
            </SettingsGroup>
          </Show>

          <Show when={showComputerControl()}>
            <SettingsGroup title={t(msg("Ditto using this Mac"))}>
              <Show when={desktop()?.computerLocalPolicy}>
                <Loading fallback={null}>
                  <DesktopComputerSafety />
                </Loading>
              </Show>
              <Show when={desktop()?.computerPermissions}>
                <Loading fallback={null}>
                  <DesktopComputerPermissions />
                </Loading>
              </Show>
            </SettingsGroup>
          </Show>

          <Show when={desktop()?.capabilities || showLocalBrowserRow()}>
            <SettingsGroup title={t(msg("Memory and apps"))}>
              <Show when={desktop()?.capabilities}>
                <SettingsActionRow
                  title={t(msg("Local memory"))}
                  description={memorySummary()}
                  ariaLabel={t(msg("Local memory"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-memory"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("memory")}
                />
              </Show>
              <Show when={showFiles()}>
                <SettingsActionRow
                  title={t(msg("Folders Ditto can read"))}
                  description={filesSummary()}
                  ariaLabel={t(msg("Folders Ditto can read"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-files"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("files")}
                />
              </Show>
              <Show when={showLocalBrowserRow()}>
                <SettingsActionRow
                  title={t(msg("Local browser"))}
                  description={localBrowserSummary()}
                  ariaLabel={t(msg("Local browser"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-browser"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("browser")}
                />
              </Show>
              <Show when={desktop()?.capabilities}>
                <SettingsActionRow
                  title={t(msg("Local app bridges"))}
                  description={bridgesSummary()}
                  ariaLabel={t(msg("Local app bridges"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-bridges"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("bridges")}
                />
              </Show>
            </SettingsGroup>
          </Show>

          <Show
            when={localComputersFlag() || identityApi() || showNetworkRow()}
          >
            <SettingsGroup title={t(msg("Computers and network"))}>
              <LocalComputersRow />
              <Show when={identityApi()}>
                <SettingsActionRow
                  title={t(msg("Remote Control and private network"))}
                  description={devicesSummary()}
                  ariaLabel={t(msg("Remote Control and private network"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-devices"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("devices")}
                />
              </Show>
              <Show when={showNetworkRow()}>
                <SettingsActionRow
                  title={t(msg("Cloud browsing and compute"))}
                  description={networkSummary()}
                  ariaLabel={t(msg("Cloud browsing and compute"))}
                  ariaHaspopup="dialog"
                  openTestId="local-computer-open-network"
                  trailing="chevron"
                  onActivate={() => setOpenDrawer("network")}
                />
              </Show>
            </SettingsGroup>
          </Show>
        </div>

        <SettingsDrawer
          open={openDrawer() !== null}
          onOpenChange={(open) => {
            if (!open) setOpenDrawer(null)
          }}
          title={drawerMeta().title}
          description={drawerMeta().description}
          wide={openDrawer() === "video-studio"}
          data-testid="local-computer-drawer"
        >
          <Switch>
            <Match when={openDrawer() === "engines"}>
              <Show when={desktop()?.local}>
                <DesktopLocalTasks />
              </Show>
              <Show when={desktop()?.capabilities}>
                <DesktopCodingEnginesPanel />
              </Show>
            </Match>
            <Match when={openDrawer() === "memory"}>
              <Show when={desktop()?.capabilities}>
                <DesktopLocalMemoryPanel />
              </Show>
            </Match>
            <Match when={openDrawer() === "workspace"}>
              <Show when={desktop()?.capabilities}>
                <DesktopWorkspaceTasksPanel />
              </Show>
            </Match>
            <Match when={openDrawer() === "browser"}>
              <Show when={desktop()?.localBrowser}>
                <div
                  class="flex items-start justify-between gap-3 rounded-xl border border-border/70 bg-card/60 p-3.5"
                  data-testid="local-browser-dock-setting"
                >
                  <div class="min-w-0 space-y-0.5">
                    <div class="text-sm font-medium text-foreground">
                      <T>Dock browser inside Ditto</T>
                    </div>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Keep Ditto Browser docked inside the Ditto window with
                        Ditto&apos;s tab strip and toolbar. Turn off to open a
                        standalone Chrome window instead.
                      </T>
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={dockBrowserEnabled()}
                    disabled={
                      isLocalBrowserBusy() ||
                      !desktop()?.localBrowser?.setDockEnabled
                    }
                    aria-label={t(msg("Dock browser inside Ditto"))}
                    onChange={(checked) =>
                      void handleToggleDockBrowser(checked)
                    }
                  />
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isLocalBrowserBusy()}
                    data-testid="local-browser-drawer-launch"
                    onClick={() => void handleLaunchLocalBrowser()}
                  >
                    <ExternalLink
                      class="mr-1.5 h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    <T>Open Ditto Browser</T>
                  </Button>
                  <Show
                    when={
                      localBrowserDockStatus()?.docked &&
                      desktop()?.localBrowser?.dockUndock
                    }
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isLocalBrowserBusy()}
                      data-testid="local-browser-drawer-undock"
                      onClick={() => void handleUndockLocalBrowser()}
                    >
                      <T>Undock window</T>
                    </Button>
                  </Show>
                  <Show when={localBrowserStatus()?.running}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isLocalBrowserBusy()}
                      onClick={() => void handleCloseLocalBrowser()}
                    >
                      <T>Close browser</T>
                    </Button>
                  </Show>
                </div>
                <Show
                  when={
                    localComputersFlag() &&
                    browserLauncherStatus()?.supported &&
                    browserLauncherStatus()?.bundled
                  }
                >
                  <div
                    class="rounded-lg border border-border/70 bg-card/60 p-3"
                    data-testid="local-browser-launcher-card"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="min-w-0">
                        <p class="text-sm font-medium">
                          <T>Ditto Browser.app</T>
                        </p>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Open Ditto&apos;s browser profile from Spotlight,
                            Dock, or Applications.
                          </T>
                        </p>
                      </div>
                      <div class="flex flex-wrap items-center gap-2">
                        <Show
                          when={
                            !browserLauncherStatus()?.installed ||
                            browserLauncherStatus()?.needsUpdate
                          }
                        >
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={browserLauncherBusy()}
                            data-testid="local-browser-launcher-install"
                            onClick={() => void handleInstallBrowserLauncher()}
                          >
                            {browserLauncherStatus()?.installed ? (
                              <T>Update Ditto Browser in Applications</T>
                            ) : (
                              <T>Add Ditto Browser to Applications</T>
                            )}
                          </Button>
                        </Show>
                        <Show when={browserLauncherStatus()?.installed}>
                          <Show when={!browserLauncherStatus()?.needsUpdate}>
                            <span
                              class="inline-flex items-center rounded-full border border-border/70 px-2.5 py-0.5 text-xs text-muted-foreground"
                              data-testid="local-browser-launcher-installed-badge"
                            >
                              <T>In Applications</T>
                            </span>
                          </Show>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={browserLauncherBusy()}
                            data-testid="local-browser-launcher-uninstall"
                            onClick={() =>
                              void handleUninstallBrowserLauncher()
                            }
                          >
                            <T>Remove from Applications</T>
                          </Button>
                        </Show>
                      </div>
                    </div>
                  </div>
                </Show>
                <BrowserSettingsSection
                  onOpenImport={
                    desktop()?.localBrowser?.discoverImportProfiles &&
                    props.onOpenImport
                      ? () => {
                          setOpenDrawer(null)
                          props.onOpenImport?.()
                        }
                      : undefined
                  }
                  browserControlEnabled={Boolean(
                    localBrowserStatus()?.browserControlEnabled
                  )}
                  browserControlBusy={isLocalBrowserBusy()}
                  onToggleBrowserControl={(enabled) => {
                    const lb = desktop()?.localBrowser
                    if (!lb?.setEnabled) return
                    setLocalBrowserBusy(true)
                    void lb
                      .setEnabled(enabled)
                      .then((res) => {
                        if (res.ok && res.value) {
                          setLocalBrowserStatus(res.value)
                        } else if (!res.ok) {
                          toast.error(
                            res.error ||
                              t(msg("Could not update browser control state."))
                          )
                        }
                      })
                      .catch((error: unknown) => {
                        toast.error(
                          error instanceof Error
                            ? error.message
                            : t(msg("Could not update browser control state."))
                        )
                        void lb.status?.().then((statusRes) => {
                          if (statusRes?.ok && statusRes.value) {
                            setLocalBrowserStatus(statusRes.value)
                          }
                        })
                      })
                      .finally(() => setLocalBrowserBusy(false))
                  }}
                />
                <DesktopBrowserCompanion />
              </Show>
            </Match>
            <Match when={openDrawer() === "files"}>
              <Show when={showFiles()}>
                <DesktopFilesPanel />
              </Show>
            </Match>
            <Match when={openDrawer() === "devices"}>
              <Show when={identityApi()}>
                <DesktopDevicesPanel />
              </Show>
            </Match>
            <Match when={openDrawer() === "bridges"}>
              <Show when={showObsidian()}>
                <DesktopObsidianPanel />
              </Show>
              <Show when={desktop()?.capabilities}>
                <DesktopOmniSynthPanel
                  onAccessChange={() => {
                    const account = uid()
                    if (account) void refreshCapabilities(account)
                  }}
                />
              </Show>
            </Match>
            <Match when={openDrawer() === "video-studio"}>
              <Show when={showVideoStudio()}>
                <VideoStudioPanel
                  studio={videoStudio}
                  onOpenSetup={() => setOpenDrawer("video-setup")}
                />
              </Show>
            </Match>
            <Match when={openDrawer() === "video-setup"}>
              <Show when={showVideoStudio()}>
                <VideoStudioSetupPanel studio={videoStudio} />
              </Show>
            </Match>
            <Match when={openDrawer() === "network"}>
              <Show when={desktop()?.egressTunnel}>
                <DesktopEgressTunnel />
              </Show>
              <Show when={showEdge()}>
                <DesktopEdgeNode />
              </Show>
              <Show when={showMacCompute()}>
                <DesktopMacRunner />
              </Show>
            </Match>
          </Switch>
        </SettingsDrawer>
      </Show>
    </SettingsPage>
  )
}

export default LocalComputerTabContent
