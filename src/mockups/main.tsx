import type { JSX } from "solid-js"
import { render } from "solid-js/web"
import { MemoryRouter, Route } from "@solidjs/router"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { AuthProvider } from "@/hooks/useAuth"
import { ThemeProvider } from "@/components/theme-provider"
import { AppTranslationProvider } from "@/i18n"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { FontSizeProvider } from "@/hooks/useFontSize"
import { GraphParamProvider } from "@/hooks/activeGraphParam"
import { ModalProvider } from "@/hooks/useModal"
import { ImageViewerProvider } from "@/hooks/useImageViewer"
import { SettingsSidebarProvider } from "@/hooks/useSettingsSidebar"
import { readStoredAppearance, writeStoredAppearance } from "@/lib/appearance"
import { BookmarkProvider } from "@/contexts/BookmarkContext"
import { ChatSocketProvider } from "@/contexts/ChatSocketContext"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { LiveModeProvider } from "@/contexts/LiveModeContext"
import { AIDataConsentProvider } from "@/hooks/useAIDataConsent"
import { ConversationProvider } from "@/hooks/useConversationHistory"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { MemoryNodeViewerProvider } from "@/hooks/useMemoryNodeViewer"
import { ThreadProvider } from "@/hooks/useThreads"
import { MockupShell } from "./Shell"
import "@/styles/global.css"
import "@/components/v2/v2.css"
import "@/components/v2/V2StudioTheme.css"
import "./mockups.css"

// The same provider stack as the catalog frame, so real components render
// with local simulator data and never reach a live account.
// ?theme=light|dark changes only the theme of whatever appearance is stored.
const theme = new URL(location.href).searchParams.get("theme")
if (theme === "light" || theme === "dark") {
  writeStoredAppearance({ ...readStoredAppearance(), theme })
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 60000, refetchOnWindowFocus: false },
  },
})

// FullApp's chat contexts, so chat components (message parts, cards) mount
// exactly as they do in the app.
const ChatProviders = (props: { children: JSX.Element }) => (
  <ThreadProvider>
    <ConversationProvider>
      <AIDataConsentProvider>
        <ChatSocketProvider>
          <LiveModeProvider>
            <ComposeProvider>
              <ReadAloudProvider>
                <MemoryNodeViewerProvider>
                  <ModalProvider registry={{}}>
                    <BookmarkProvider>{props.children}</BookmarkProvider>
                  </ModalProvider>
                </MemoryNodeViewerProvider>
              </ReadAloudProvider>
            </ComposeProvider>
          </LiveModeProvider>
        </ChatSocketProvider>
      </AIDataConsentProvider>
    </ConversationProvider>
  </ThreadProvider>
)

const root = document.getElementById("root")!

if (import.meta.env.VITE_SIMULATOR !== "true") {
  root.textContent = "Mockups need the simulator build: bun run mockups"
} else {
  render(
    () => (
      <MemoryRouter>
        <Route
          path="*"
          component={() => (
            <AppTranslationProvider>
              <AuthProvider>
                <QueryClientProvider client={queryClient}>
                  <ThemeProvider>
                    <FontSizeProvider>
                      <ConfirmationDialogProvider>
                        <GraphParamProvider>
                          <ImageViewerProvider>
                            <SettingsSidebarProvider>
                              <ChatProviders>
                                <MockupShell />
                              </ChatProviders>
                            </SettingsSidebarProvider>
                          </ImageViewerProvider>
                        </GraphParamProvider>
                      </ConfirmationDialogProvider>
                    </FontSizeProvider>
                  </ThemeProvider>
                </QueryClientProvider>
              </AuthProvider>
            </AppTranslationProvider>
          )}
        />
      </MemoryRouter>
    ),
    root
  )
}
