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
      enabled: true,
    },
    FirebaseAuthentication: {
      skipNativeAuth: false,
      providers: ["google.com", "github.com"],
    },
  },
}

export default config
