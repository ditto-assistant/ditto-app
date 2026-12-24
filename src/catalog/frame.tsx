import { catalogIconVariant } from "./catalogSelection"
import { configurePassivePreview } from "./passivePreview"
import { Errored, Loading, onCleanup } from "solid-js"
import { render } from "@solidjs/web"
import { createRouter, memoryHistory } from "@solidjs/router"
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
import { markStudioShell } from "@/lib/studioShellMark"
import { DEFAULT_APPEARANCE, writeStoredAppearance } from "@/lib/appearance"
import AssetIcon from "./AssetIcon"
import { fontAlphabet, fontSample } from "./fontSamples"
import ElementFixtures, {
  fixtureIds as elementFixtureIds,
} from "./ElementFixtures"
import ScreenFixtures, {
  fixtureIds as screenFixtureIds,
} from "./ScreenFixtures"
import elements from "./elements.json"
import assets from "./assets.json"
import elementIconAssets from "./element-icon-assets.json"
import { elementIconSource } from "./elementIconSource"
import "@/styles/global.css"
import "@/components/shell/app.css"
import "@/components/shell/StudioTheme.css"
import "./frame.css"

configurePassivePreview()
const params = new URL(location.href).searchParams
const id = params.get("id") || ""
const kind = params.get("kind") || "elements"
const theme = params.get("theme") === "light" ? "light" : "dark"
const asset = assets.find((a) => a.id === id)
const element = elements.find((e) => e.id === id)
const localURL = (url: string) => url.replace(/^http:\/\/localhost:3000/, "")
type CatalogAsset = (typeof assets)[number] | (typeof elementIconAssets)[number]
let elementFixture: Record<string, unknown> = {}
try {
  elementFixture = JSON.parse(
    (element as { fixture?: string } | undefined)?.fixture || "{}"
  )
} catch {
  // An invalid optional fixture cannot select a different component.
}
function resolveElementIcon(): CatalogAsset | undefined {
  if (element?.kind !== "icon") return undefined
  const source = elementIconSource(element)
  return [...elementIconAssets, ...assets].find(
    (item) => item.source === source
  )
}
const elementIcon = resolveElementIcon()
const elementIconVariant = catalogIconVariant(
  elementFixture,
  elementIcon?.variants
)
if (import.meta.env.VITE_SIMULATOR === "true") {
  writeStoredAppearance({ ...DEFAULT_APPEARANCE, theme })
}
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 60000, refetchOnWindowFocus: false },
  },
})
const error = () => (
  <div class="catalog-context" data-catalog-error>
    Context required
  </div>
)
function Asset(
  props: { item?: CatalogAsset; variant?: string; size?: number } = {}
) {
  const currentAsset = props.item ?? asset
  if (!currentAsset) return error()
  const src =
    import.meta.env.PROD && !currentAsset.url.startsWith("data:")
      ? `/catalog-media/${currentAsset.id}.${currentAsset.source.split(".").pop()}`
      : localURL(currentAsset.url)
  if (currentAsset.type === "icon")
    return (
      <div class="catalog-asset">
        <AssetIcon
          source={currentAsset.source}
          size={props.size ?? 64}
          variant={props.variant ?? currentAsset.variants?.[0]}
        />
      </div>
    )
  if (currentAsset.type === "font")
    return (
      <div class="catalog-font">
        <style>{`@font-face{font-family:CatalogAsset;src:url(${JSON.stringify(src)})}`}</style>
        <div style={{ "font-family": "CatalogAsset", "font-size": "72px" }}>
          {fontSample(currentAsset.source)}
        </div>
        <div style={{ "font-family": "CatalogAsset", "font-size": "24px" }}>
          {fontAlphabet(currentAsset.source)}
        </div>
      </div>
    )
  if (currentAsset.type === "audio") return <audio controls src={src} />
  if (currentAsset.type === "video") return <video controls src={src} />
  return (
    <div class="catalog-asset">
      <img src={src} alt={currentAsset.label} />
    </div>
  )
}
function Content() {
  if (kind === "assets") return <Asset />
  if (screenFixtureIds.includes(id)) return <ScreenFixtures id={id} />
  if (elementFixtureIds.includes(id)) return <ElementFixtures id={id} />
  if (element?.kind === "icon" && elementIcon) {
    return <Asset item={elementIcon} variant={elementIconVariant} size={48} />
  }
  return error()
}
function Frame() {
  onCleanup(markStudioShell())
  return (
    <Errored fallback={error}>
      <Loading fallback={<div class="catalog-context">Loading</div>}>
        <div
          class="product-shell studio-shell catalog-element-root"
          data-catalog-ready
        >
          <Content />
        </div>
      </Loading>
    </Errored>
  )
}
const FrameRouter = createRouter({
  routes: [
    {
      path: "*",
      component: () => (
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
                            <Frame />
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
      ),
    },
  ],
  history: memoryHistory("/"),
})

const target = document.getElementById("root")!
if (import.meta.env.VITE_SIMULATOR !== "true") {
  const error = document.createElement("div")
  error.dataset.catalogError = ""
  error.textContent = "Catalog simulator required"
  target.replaceChildren(error)
} else render(() => <FrameRouter />, target)
