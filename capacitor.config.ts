import type { CapacitorConfig } from "@capacitor/cli"

// Detect platform from Capacitor CLI args (e.g., "cap sync ios").
// iOS needs CapacitorHttp enabled to bypass CORS in WKWebView.
// Android needs it disabled for proper fetch/streaming behavior.
// IMPORTANT: Always sync platforms separately (cap sync ios && cap sync android).
const isIOSSync = process.argv.some((a) => a.toLowerCase() === "ios")

const config: CapacitorConfig = {
  appId: "ai.heyditto.assistant",
  appName: "Ditto",
  webDir: "build",
  server: {
    // For local development, uncomment the line below and run `bun start`
    // url: "http://localhost:3000",
    androidScheme: "https",
  },
  ios: {
    contentInset: "automatic",
    allowsLinkPreview: false,
    scrollEnabled: false,
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    CapacitorHttp: {
      enabled: isIOSSync,
    },
    FirebaseAuthentication: {
      // skipNativeAuth: true means the plugin only acquires native credentials
      // (e.g. Google ID token) and returns them — the web Firebase SDK stays
      // in charge of session state, so onAuthStateChanged fires normally.
      skipNativeAuth: true,
      providers: ["google.com", "github.com", "apple.com", "twitter.com"],
    },
  },
}

export default config
