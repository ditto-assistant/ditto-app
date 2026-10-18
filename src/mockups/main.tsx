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
import { DEFAULT_APPEARANCE, writeStoredAppearance } from "@/lib/appearance"
import { MockupShell } from "./Shell"
import "@/styles/global.css"
import "@/components/v2/v2.css"
import "@/components/v2/V2StudioTheme.css"
import "./mockups.css"

// The same provider stack as the catalog frame, so real components render
// with local simulator data and never reach a live account.
const theme = new URL(location.href).searchParams.get("theme")
writeStoredAppearance({
  ...DEFAULT_APPEARANCE,
  theme: theme === "light" ? "light" : "dark",
})

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 60000, refetchOnWindowFocus: false },
  },
})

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
                              <ModalProvider registry={{}}>
                                <MockupShell />
                              </ModalProvider>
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
