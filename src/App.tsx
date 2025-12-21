import { ReactQueryDevtools } from "@tanstack/react-query-devtools"
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client"
import React, { lazy, Suspense } from "react"
import { createPortal } from "react-dom"
import {
  createBrowserRouter,
  createRoutesFromElements,
  Route,
  RouterProvider,
} from "react-router"
import { RouterErrorBoundary } from "@/components/RouterErrorBoundary"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import { Toaster } from "@/components/ui/sonner"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { MemorySyncProvider } from "@/contexts/MemorySyncContext"
import AuthenticatedRoute from "@/hooks/AuthenticatedRoute"
import { AuthProvider } from "@/hooks/useAuth"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { FontSizeProvider } from "@/hooks/useFontSize"
import { ImageViewerProvider } from "@/hooks/useImageViewer"
import useLazyLoadErrorHandler from "@/hooks/useLazyLoadErrorHandler"
import { MemoryCountProvider } from "@/hooks/useMemoryCount"
import { MemoryNetworkProvider } from "@/hooks/useMemoryNetwork"
import { MemoryNodeViewerProvider } from "@/hooks/useMemoryNodeViewer"
import { ModalProvider, ModalRegistry } from "@/hooks/useModal"
import { ModelPreferencesProvider } from "@/hooks/useModelPreferences"
import { PromptStorageProvider } from "@/hooks/usePromptStorage"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { ServicesProvider } from "@/hooks/useServices"
import { getPlatformInfo } from "@/lib/platform"
import { persistOptions, queryClient } from "@/lib/queryClient"
import { initUpdateService } from "@/lib/updateService"
import Layout from "./components/ui/Layout"
import { ConversationProvider } from "./hooks/useConversationHistory"

initUpdateService()

const AppErrorBoundary = ({ children }: { children: React.ReactNode }) => {
  const { ErrorBoundaryWrapper, isOutdated } = useLazyLoadErrorHandler()
  if (isOutdated) {
    return <UpdateNotification />
  }
  return <ErrorBoundaryWrapper>{children}</ErrorBoundaryWrapper>
}

const loadE = <T extends React.ComponentType>(
  importFn: () => Promise<{ default: T }>
) => {
  return lazy(async () => {
    try {
      return await importFn()
    } catch (error) {
      console.error("Failed to load component:", error)
      throw error
    }
  })
}

const Login = loadE(() => import("@/components/Login"))
const FeedbackModal = loadE(() => import("@/components/modals/FeedbackModal"))
const ImageViewer = loadE(() => import("@/components/modals/ImageViewer"))
const HomeScreen = loadE(() => import("@/components/HomeScreen"))
const Settings = loadE(() => import("@/components/modals/Settings"))
const TokenModal = loadE(() => import("@/components/modals/TokenModal"))
const MemoriesDashboardOverlay = loadE(
  () => import("@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay")
)
const MemoryNetworkModal = loadE(
  () => import("@/components/modals/MemoryNetwork")
)
const MemoryNodeModal = loadE(
  () => import("@/components/modals/MemoryNodeModal")
)
const PersonalityAssessmentOverlay = loadE(
  () =>
    import(
      "@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay"
    )
)
const ComposeModal = loadE(() => import("@/components/modals/ComposeModal"))
// const TestWhatsNew = loadE(() => import("@/components/WhatsNew/TestWhatsNew"))
const router = createBrowserRouter(
  createRoutesFromElements(
    <Route path="/" errorElement={<RouterErrorBoundary />}>
      <Route element={<Layout className="login-layout" />}>
        <Route path="login" Component={Login} />
      </Route>

      <Route
        element={
          <Suspense fallback={<FullScreenSpinner />}>
            <AuthenticatedRoute>
              <Layout className="main-layout" />
            </AuthenticatedRoute>
          </Suspense>
        }
      >
        <Route index Component={HomeScreen} />
        {/* <Route path="test">
          <Route path="whatsnew" Component={TestWhatsNew} />
        </Route> */}
      </Route>
    </Route>
  )
)

const modalRegistry: ModalRegistry = {
  feedback: {
    component: <FeedbackModal />,
  },
  imageViewer: {
    component: <ImageViewer />,
  },
  settings: {
    component: <Settings />,
  },
  memories: {
    component: <MemoriesDashboardOverlay />,
  },
  memoryNetwork: {
    component: <MemoryNetworkModal />,
  },
  memoryNodeViewer: {
    component: <MemoryNodeModal />,
  },
  personalityAssessments: {
    component: <PersonalityAssessmentOverlay />,
  },
  whatsNew: {
    component: <WhatsNew />,
  },
  tokenCheckout: {
    component: <TokenModal />,
  },
} as const

// Component to handle dynamic toast offset based on PWA vs web
const ToasterWrapper = () => {
  const { isPWA } = getPlatformInfo()

  // PWA needs more offset to account for different top bar behavior
  // Web uses 80px, PWA needs more space (120px for Android PWA)
  const offset = isPWA ? 120 : 80

  return createPortal(
    <Toaster position="top-center" closeButton richColors offset={offset} />,
    document.getElementById("toast-root")!
  )
}

function App() {
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      <AuthProvider>
        <MemoryCountProvider>
          <ModelPreferencesProvider>
            <ImageViewerProvider>
              <MemoryNetworkProvider>
                <ConfirmationDialogProvider>
                  <MemoryNodeViewerProvider>
                    <ConversationProvider>
                      <ServicesProvider>
                        <PromptStorageProvider>
                          <ComposeProvider>
                            <MemorySyncProvider>
                              <ReadAloudProvider>
                                <ThemeProvider
                                  defaultTheme="system"
                                  storageKey="ditto-ui-theme"
                                >
                                  <FontSizeProvider>
                                    <ComposeModal />
                                    <ModalProvider registry={modalRegistry}>
                                      <AppErrorBoundary>
                                        <RouterProvider router={router} />
                                      </AppErrorBoundary>
                                      <UpdateNotification />

                                      <ToasterWrapper />
                                      {/* <ReactQueryDevtools
                                          buttonPosition="top-left"
                                          initialIsOpen={false}
                                        /> */}
                                    </ModalProvider>
                                  </FontSizeProvider>
                                </ThemeProvider>
                              </ReadAloudProvider>
                            </MemorySyncProvider>
                          </ComposeProvider>
                        </PromptStorageProvider>
                      </ServicesProvider>
                    </ConversationProvider>
                  </MemoryNodeViewerProvider>
                </ConfirmationDialogProvider>
              </MemoryNetworkProvider>
            </ImageViewerProvider>
          </ModelPreferencesProvider>
        </MemoryCountProvider>
      </AuthProvider>
    </PersistQueryClientProvider>
  )
}

export default App
