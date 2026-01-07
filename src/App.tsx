import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Route, Router } from "@solidjs/router"
import { Component, JSX, lazy, Suspense } from "solid-js"
import { Portal } from "solid-js/web"
import { Toaster } from "sonner-solid"
import ComposeModal from "@/components/modals/ComposeModal"
import ImageViewer from "@/components/modals/ImageViewer"
import MemoriesDashboardOverlay from "@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay"
import MemoryNetwork from "@/components/modals/MemoryNetwork"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import PersonalityAssessmentOverlay from "@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay"
import Settings from "@/components/modals/Settings"
import TokenModal from "@/components/modals/TokenModal"
import { RouterErrorBoundary } from "@/components/RouterErrorBoundary"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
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
import { initUpdateService } from "@/lib/updateService"
import Layout from "./components/ui/Layout"
import { ConversationProvider } from "./hooks/useConversationHistory"

initUpdateService()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 minutes
    },
  },
})

const AppErrorBoundary: Component<{ children: JSX.Element }> = (props) => {
  const { ErrorBoundaryWrapper, isOutdated } = useLazyLoadErrorHandler()
  if (isOutdated()) {
    return <UpdateNotification />
  }
  return <ErrorBoundaryWrapper>{props.children}</ErrorBoundaryWrapper>
}

// Lazy load route components only (not modals)
const Login = lazy(() => import("@/components/Login"))
const HomeScreen = lazy(() => import("@/components/HomeScreen"))

const modalRegistry: ModalRegistry = {
  imageViewer: {
    component: () => <ImageViewer />,
  },
  settings: {
    component: () => <Settings />,
  },
  memories: {
    component: () => <MemoriesDashboardOverlay />,
  },
  memoryNetwork: {
    component: () => <MemoryNetwork />,
  },
  memoryNodeViewer: {
    component: () => <MemoryNodeModal />,
  },
  personalityAssessments: {
    component: () => <PersonalityAssessmentOverlay />,
  },
  whatsNew: {
    component: () => <WhatsNew />,
  },
  tokenCheckout: {
    component: () => <TokenModal />,
  },
}

// Component to handle dynamic toast offset based on PWA vs web
const ToasterWrapper = () => {
  const { isPWA } = getPlatformInfo()
  const offset = isPWA ? 120 : 80

  return (
    <Portal mount={document.getElementById("toast-root")!}>
      <Toaster position="top-center" closeButton richColors offset={offset} />
    </Portal>
  )
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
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
                                        <Router>
                                          <Route
                                            path="/"
                                            component={(props) => (
                                              <RouterErrorBoundary>
                                                {props.children}
                                              </RouterErrorBoundary>
                                            )}
                                          >
                                            <Route
                                              path="/login"
                                              component={() => (
                                                <Layout class="login-layout">
                                                  <Suspense
                                                    fallback={
                                                      <FullScreenSpinner />
                                                    }
                                                  >
                                                    <Login />
                                                  </Suspense>
                                                </Layout>
                                              )}
                                            />
                                            <Route
                                              path="/"
                                              component={() => (
                                                <Suspense
                                                  fallback={
                                                    <FullScreenSpinner />
                                                  }
                                                >
                                                  <AuthenticatedRoute>
                                                    <Layout class="main-layout">
                                                      <HomeScreen />
                                                    </Layout>
                                                  </AuthenticatedRoute>
                                                </Suspense>
                                              )}
                                            />
                                          </Route>
                                        </Router>
                                      </AppErrorBoundary>
                                      <UpdateNotification />
                                      <ToasterWrapper />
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
    </QueryClientProvider>
  )
}

export default App
