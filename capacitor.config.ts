import type { CapacitorConfig } from "@capacitor/cli"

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
      enabled: false,
    },
    FirebaseAuthentication: {
      // skipNativeAuth: true means the plugin only acquires native credentials
      // (e.g. Google ID token) and returns them — the web Firebase SDK stays
      // in charge of session state, so onAuthStateChanged fires normally.
      skipNativeAuth: true,
      providers: ["google.com", "github.com"],
    },
  },
}

export default config
