/**
 * Stripped-down App.tsx for simulator/embedding mode.
 * Memory routing only; no PWA, RegionGate, service worker, or analytics.
 * Used for:
 *   1. Landing page Solid island
 *   2. Standalone simulator dev mode
 */

import "./simulator-global.css"
import { SharedAgentsSync } from "@/hooks/useAgentShares"
import { createRouter, memoryHistory } from "@solidjs/router"
import { UserCheck } from "lucide-solid"
import { Component, getOwner, lazy, Loading, onSettled } from "solid-js"
import { AppToaster } from "@/components/ui/AppToaster"
import { Portal } from "@solidjs/web"
import LiveMode from "@/components/LiveMode"
import { LiveModeDock } from "@/components/live/LiveModeDock"
import { AppTranslationProvider } from "@/i18n"
import ComposeModal from "@/components/modals/ComposeModal"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import Modal from "@/components/modals/Modal"
import SubjectModal from "@/components/modals/SubjectModal"
import PersonalitySkeleton from "@/components/modals/skeletons/PersonalitySkeleton"
import AppSkeleton from "@/components/skeletons/AppSkeleton"
import { ThemeProvider } from "@/components/theme-provider"
import { BookmarkProvider } from "@/contexts/BookmarkContext"
import { ChatSocketProvider } from "@/contexts/ChatSocketContext"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { LiveModeProvider } from "@/contexts/LiveModeContext"
import { AuthProvider } from "@/hooks/useAuth"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { FontSizeProvider } from "@/hooks/useFontSize"
import {
  ImageViewerProvider,
  MediaViewerModalScope,
} from "@/hooks/useImageViewer"
import {
  MemoryLinkHandler,
  MemoryNodeViewerProvider,
} from "@/hooks/useMemoryNodeViewer"
import { ModalId, ModalProvider, ModalRegistry } from "@/hooks/useModal"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { SettingsSidebarProvider } from "@/hooks/useSettingsSidebar"
import { ThreadProvider, useThreads } from "@/hooks/useThreads"
import { NewThreadModal } from "@/components/threads/NewThreadModal"
import { LazyShow } from "@/lib/LazyShow"
import Layout from "@/components/ui/Layout"
import { ConversationProvider } from "@/hooks/useConversationHistory"
import { PersistQueryClientProvider } from "@tanstack/solid-query-persist-client"
import { persistOptions, queryClient } from "@/lib/queryClient"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { SimulatorGateProvider } from "./SimulatorGateDialog"
import { installSimulatorControls } from "./simulatorControls"
import { installSimulatorScrollProbe } from "./simulatorScrollProbe"
import { installSimulatorSnapshotController } from "./snapshotController"

const HomeScreen = lazy(() => import("@/components/HomeScreen"))
const StudioPrototype = lazy(() => import("@/simulator/studio/StudioPrototype"))

function applySnapshotThemeOverride() {
  if (typeof window === "undefined") return
  const params = new URL(window.location.href).searchParams
  const theme = params.get("snapshotTheme")
  if (theme === "light" || theme === "dark") {
    localStorage.setItem("ditto-ui-theme", theme)
  }
}

// Minimal modal registry (same as App.tsx but without complex skeletons)
const modalRegistry: ModalRegistry = {
  [ModalId.imageViewer]: {
    component: () => (
      <MediaViewerModalScope>
        <LazyShow
          load={() => import("@/components/modals/ImageViewer")}
          fallback={null}
        >
          {(ImageViewer) => <ImageViewer />}
        </LazyShow>
      </MediaViewerModalScope>
    ),
  },
  [ModalId.memoryNodeViewer]: {
    component: () => <MemoryNodeModal />,
  },
  [ModalId.subjectViewer]: {
    component: () => <SubjectModal />,
  },
  [ModalId.personalityAssessments]: {
    component: () => (
      <LazyShow
        load={() =>
          import("@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay")
        }
        fallback={
          <Modal
            id={ModalId.personalityAssessments}
            title="Ditto's Personality"
            icon={<UserCheck class="h-5 w-5 text-purple-500" />}
          >
            <PersonalitySkeleton />
          </Modal>
        }
      >
        {(PersonalityOverlay) => <PersonalityOverlay />}
      </LazyShow>
    ),
  },
  [ModalId.artifacts]: {
    component: () => (
      <LazyShow
        load={() => import("@/components/ArtifactsModal")}
        fallback={null}
      >
        {(ArtifactsModal) => <ArtifactsModal />}
      </LazyShow>
    ),
  },
  [ModalId.newThread]: {
    component: () => <NewThreadModal />,
  },
}

interface SimulatorEntryProps {
  class?: string
}

const SimulatorEntry: Component<SimulatorEntryProps> = (props) => {
  const SimulatorRouter = createRouter({
    routes: [
      {
        path: "*",
        component: () => (
          <PersistQueryClientProvider
            client={queryClient}
            persistOptions={persistOptions}
          >
            <AppTranslationProvider>
              <AuthProvider>
                <ImageViewerProvider>
                  <ThemeProvider>
                    <FontSizeProvider>
                      <ConfirmationDialogProvider>
                        <SettingsSidebarProvider>
                          <SharedAgentsSync />
                          <ThreadProvider>
                            <ConversationProvider>
                              <ChatSocketProvider>
                                <LiveModeProvider>
                                  <ComposeProvider>
                                    <ReadAloudProvider>
                                      <MemoryNodeViewerProvider>
                                        <ModalProvider
                                          registry={modalRegistry}
                                          contentProvider={BookmarkProvider}
                                        >
                                          <SimulatorGateProvider>
                                            <SimulatorController />
                                            <MemoryLinkHandler />
                                            <ComposeModal />
                                            <Loading fallback={<AppSkeleton />}>
                                              <Layout class="main-layout simulator-layout">
                                                {window.location.pathname ===
                                                "/studio-prototype" ? (
                                                  <StudioPrototype />
                                                ) : (
                                                  <HomeScreen />
                                                )}
                                              </Layout>
                                            </Loading>
                                            <Portal
                                              mount={getInteractiveOverlayRoot()}
                                            >
                                              <AppToaster offset={50} />
                                            </Portal>
                                          </SimulatorGateProvider>
                                        </ModalProvider>
                                      </MemoryNodeViewerProvider>
                                    </ReadAloudProvider>
                                  </ComposeProvider>
                                  <LiveMode />
                                  <LiveModeDock />
                                </LiveModeProvider>
                              </ChatSocketProvider>
                            </ConversationProvider>
                          </ThreadProvider>
                        </SettingsSidebarProvider>
                      </ConfirmationDialogProvider>
                    </FontSizeProvider>
                  </ThemeProvider>
                </ImageViewerProvider>
              </AuthProvider>
            </AppTranslationProvider>
          </PersistQueryClientProvider>
        ),
      },
    ],
    history: memoryHistory("/"),
  })

  applySnapshotThemeOverride()

  onSettled(() => {
    installSimulatorScrollProbe()
  })

  return (
    <div class={props.class ?? "w-full h-full"}>
      <Loading fallback={<AppSkeleton />}>
        <SimulatorRouter />
      </Loading>
    </div>
  )
}

export default SimulatorEntry

function SimulatorController() {
  const threads = useThreads()
  // Review views mount under this component's owner (inside the app's
  // providers), not the onSettled owner, which cannot create roots.
  const owner = getOwner()

  onSettled(() => {
    installSimulatorControls(threads, queryClient)
    installSimulatorSnapshotController(threads, owner)
  })

  return null
}

// Re-export render for standalone iframe usage (solid-js is bundled in)
export { render } from "@solidjs/web"
