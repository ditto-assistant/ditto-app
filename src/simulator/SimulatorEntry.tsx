/**
 * Stripped-down App.tsx for simulator/embedding mode.
 * No Router, no PWA, no RegionGate, no service worker, no analytics.
 * Used for:
 *   1. Landing page Solid island
 *   2. Standalone simulator dev mode
 */

import "./simulator-global.css"
import { MemoryRouter, Route } from "@solidjs/router"
import { Settings as SettingsIcon, UserCheck } from "lucide-solid"
import { Component, lazy, onMount, Suspense } from "solid-js"
import { Toaster } from "sonner-solid"
import { Portal } from "solid-js/web"
import LiveMode from "@/components/LiveMode"
import ComposeModal from "@/components/modals/ComposeModal"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import Modal from "@/components/modals/Modal"
import SubjectModal from "@/components/modals/SubjectModal"
import PersonalitySkeleton from "@/components/modals/skeletons/PersonalitySkeleton"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import TokenModal from "@/components/modals/TokenModal"
import AppSkeleton from "@/components/skeletons/AppSkeleton"
import { ThemeProvider } from "@/components/theme-provider"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import { BookmarkProvider } from "@/contexts/BookmarkContext"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { LiveModeProvider } from "@/contexts/LiveModeContext"
import { AuthProvider } from "@/hooks/useAuth"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { FontSizeProvider } from "@/hooks/useFontSize"
import { ImageViewerProvider } from "@/hooks/useImageViewer"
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
      <LazyShow
        load={() => import("@/components/modals/ImageViewer")}
        fallback={null}
      >
        {(ImageViewer) => <ImageViewer />}
      </LazyShow>
    ),
  },
  [ModalId.settings]: {
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/Settings")}
        fallback={
          <Modal
            id={ModalId.settings}
            title="Settings"
            icon={<SettingsIcon class="h-5 w-5 text-primary" />}
            fixedCentered={true}
            initialSize={{ width: 1300, height: 850 }}
            sidebarTabs={true}
          >
            <SettingsSkeleton />
          </Modal>
        }
      >
        {(Settings) => <Settings />}
      </LazyShow>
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
  [ModalId.whatsNew]: {
    component: () => <WhatsNew />,
  },
  [ModalId.tokenCheckout]: {
    component: () => <TokenModal />,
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
  applySnapshotThemeOverride()

  onMount(() => {
    installSimulatorScrollProbe()
  })

  return (
    <div class={props.class ?? "w-full h-full"}>
      <MemoryRouter>
        <Route
          path="*"
          component={() => (
            <PersistQueryClientProvider
              client={queryClient}
              persistOptions={persistOptions}
            >
              <AuthProvider>
                <ImageViewerProvider>
                  <ThemeProvider>
                    <FontSizeProvider>
                      <ConfirmationDialogProvider>
                        <SettingsSidebarProvider>
                          <ThreadProvider>
                            <ConversationProvider>
                              <LiveModeProvider>
                                <ComposeProvider>
                                  <ReadAloudProvider>
                                    <MemoryNodeViewerProvider>
                                      <ModalProvider registry={modalRegistry}>
                                        <BookmarkProvider>
                                          <SimulatorGateProvider>
                                            <SimulatorController />
                                            <MemoryLinkHandler />
                                            <ComposeModal />
                                            <Suspense
                                              fallback={<AppSkeleton />}
                                            >
                                              <Layout class="main-layout simulator-layout">
                                                <HomeScreen />
                                              </Layout>
                                            </Suspense>
                                            <Portal
                                              mount={getInteractiveOverlayRoot()}
                                            >
                                              <Toaster
                                                position="top-center"
                                                closeButton
                                                richColors
                                                offset={50}
                                              />
                                            </Portal>
                                          </SimulatorGateProvider>
                                        </BookmarkProvider>
                                      </ModalProvider>
                                    </MemoryNodeViewerProvider>
                                  </ReadAloudProvider>
                                </ComposeProvider>
                                <LiveMode />
                              </LiveModeProvider>
                            </ConversationProvider>
                          </ThreadProvider>
                        </SettingsSidebarProvider>
                      </ConfirmationDialogProvider>
                    </FontSizeProvider>
                  </ThemeProvider>
                </ImageViewerProvider>
              </AuthProvider>
            </PersistQueryClientProvider>
          )}
        />
      </MemoryRouter>
    </div>
  )
}

export default SimulatorEntry

function SimulatorController() {
  const threads = useThreads()

  onMount(() => {
    installSimulatorControls(threads, queryClient)
    installSimulatorSnapshotController(threads)
  })

  return null
}

// Re-export render for standalone iframe usage (solid-js is bundled in)
export { render } from "solid-js/web"
