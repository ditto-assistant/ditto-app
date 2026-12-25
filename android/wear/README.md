# Ditto for Wear OS

A small native app for Pixel Watch and other Wear OS 3+ watches. Tap, talk, and
Ditto answers on screen and out loud, in the same Main thread as the phone app.
Wear OS has no WebView, so this can't reuse the Capacitor UI.

It is a separate Gradle build. It needs the Android SDK, but not `node_modules`
or `cap sync`.

```bash
cd android
./gradlew -p wear assembleDebug       # wear/build/outputs/apk/debug/ditto-wear-debug.apk
./gradlew -p wear testDebugUnitTest   # also renders every screen into wear/build/screens/
```

## Install on a watch

1. On the watch, open **Settings > System > About > Versions** and tap **Build
   number** seven times.
2. In **Settings > Developer options**, turn on **Wireless debugging**, then
   choose **Pair new device**.
3. Run `adb pair <ip:port>` with the code shown, `adb connect <ip:port>` with the
   address on the Wireless debugging screen, then
   `adb install -r wear/build/outputs/apk/debug/ditto-wear-debug.apk`.

## Google sign-in needs a registered certificate

Google refuses sign-in unless the package name and signing certificate are
registered together in Firebase. A debug build is signed with your machine's own
key, so print its SHA-1 and look for it among the `certificate_hash` values in
`../app/google-services.json`:

```bash
keytool -list -v -keystore ~/.android/debug.keystore -storepass android | grep SHA1
```

- Listed under another package, such as `com.heyditto.assistant`: build a test
  copy with `-PDITTO_WEAR_APP_ID=com.heyditto.assistant`.
- Not listed: add it in the Firebase console under **Project settings > Your
  apps > ai.omniaura.ditto > Add fingerprint**.

## How it works

- `DittoClient` posts to `/api/v5/agents/main/chat/messages`, then reads the
  reply from `/api/v5/agents/chat/turns/{id}/events`, resuming after a dropped
  connection.
- Speech to text and text to speech use the watch's own services.
- `AskTileService` and `AskComplicationService` open the app already listening.
- Firebase settings are read from `../app/google-services.json`. The version
  comes from `package.json`, with a `versionCode` one billion above the phone's.
- Point a build at another backend with
  `-PDITTO_WEAR_API_BASE=https://pr-N-api.heyditto.ai`.

## Before a Play release

- An in-app way to report a response, which Play requires for AI answers.
- Sign-in for accounts that don't use Google.
- Signing, R8, and a watch track in the release workflow.
