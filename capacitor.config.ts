import type { CapacitorConfig } from "@capacitor/cli"

// Detect platform from Capacitor CLI args (e.g., "cap sync ios").
// iOS currently uses CapacitorHttp to bypass CORS for the capacitor://localhost
// origin on regular API calls. Prompt streaming bypasses this patched fetch via
// the app-local DittoNativeHttpStream plugin because CapacitorHttp buffers POST
// SSE responses.
// Android needs it disabled for proper fetch/streaming behavior.
// IMPORTANT: Always sync platforms separately (cap sync ios && cap sync android).
const isIOSSync = process.argv.some((a) => a.toLowerCase() === "ios")
const isAndroidSync = process.argv.some((a) => a.toLowerCase() === "android")

const config: CapacitorConfig = {
  appId: "ai.omniaura.ditto",
  appName: "Ditto",
  webDir: "build",
  server: {
    // For local development, uncomment the line below and run `bun start`
    // url: "http://localhost:3000",
    androidScheme: "https",
    // Older Ditto workers exclude /api from their cached navigation fallback.
    // Start there to retire them before they can serve the previous app shell.
    appStartPath: isAndroidSync ? "/api/ditto-native-start.html" : undefined,
  },
  ios: {
    // V2 owns the real device inset with env(safe-area-inset-*). Letting
    // UIScrollView adjust the WKWebView as well applies the top inset twice,
    // leaves the native controller showing behind the status bar, and pushes
    // the header down even on phones without a Dynamic Island.
    contentInset: "never",
    allowsLinkPreview: false,
    // UIKit's interactive keyboard dismissal is driven by the WKWebView's
    // scroll-view pan recognizer. The document itself stays viewport-locked in
    // CSS, while chat and list surfaces keep their existing inner scrollers.
    scrollEnabled: true,
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    CapacitorHttp: {
      enabled: isIOSSync,
    },
    SystemBars: {
      // Android: DittoSafeArea.java does it, after MainActivity's own insets.
      insetsHandling: "disable",
    },
    FirebaseAuthentication: {
      // skipNativeAuth: true means the plugin only acquires native credentials
      // (e.g. Google ID token) and returns them — the web Firebase SDK stays
      // in charge of session state, so onAuthStateChanged fires normally.
      skipNativeAuth: true,
      providers: [
        "google.com",
        "github.com",
        "apple.com",
        "twitter.com",
        "microsoft.com",
      ],
    },
    FirebaseMessaging: {
      // Foreground iOS notifications render through Ditto's liquid island. The
      // listener still receives the payload; this suppresses a duplicate system
      // banner while the app is visible.
      presentationOptions: [],
    },
  },
}

export default config
