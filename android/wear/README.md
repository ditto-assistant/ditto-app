# Ditto for Wear OS

A small native app for Pixel Watch and other Wear OS 3+ watches. Turn the crown
to an agent in any of your Spaces, then message it by voice (**Talk**) or call it
(**Live**). Both use the same threads as the phone app. Wear OS has no WebView,
so this can't reuse the Capacitor UI.

It is a separate Gradle build. It needs the Android SDK, but not `node_modules`
or `cap sync`.

```bash
cd android
./gradlew -p wear assembleDebug       # wear/build/outputs/apk/debug/ditto-wear-debug.apk
./gradlew -p wear testDebugUnitTest   # also renders every screen into wear/build/screens/
```

Judge speed on a release build only: Compose runs many times slower in a debug
one. `./gradlew -p wear assembleRelease -PDITTO_WEAR_APP_ID=com.heyditto.assistant`
makes a test copy signed with your debug key. After installing it, run
`adb shell cmd package compile -m speed-profile -f com.heyditto.assistant`, which
the Play Store would otherwise do.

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

- **Talk:** the watch turns speech into text. `DittoClient` posts it to
  `/api/v5/agents/{thread}/chat/messages` and reads the reply from
  `/api/v5/agents/chat/turns/{id}/events`, resuming after a dropped connection.
  `ReadAloud` then plays the backend's read-aloud of that reply, in the voice
  chosen in the Ditto app.
- **Live:** `LiveCall` opens the same `/api/v2/realtime/ws` session as Live Mode
  in the app. `CallService` keeps it running when the wrist drops. If the watch
  has no echo cancellation, the microphone waits while Ditto speaks. When the
  agent on the call wants to message another agent, the server asks the client to
  do it, which `CallActions` handles.
- `HomeViewModel` loads Spaces and agents. `PixelLook` picks each agent's Pixel
  with the same rules as `PixelAvatar.tsx`; `PixelCases.kt` holds answers from
  that file, so change both together.
- `OverviewTileService` is the **Ditto overview** tile: how many decisions and new
  replies are waiting, plus Talk and Live for the last agent on the dial. It
  refreshes at most every five minutes while in view, and whenever the app
  closes. It shows counts only, because a wrist is easy to read over. Tapping the
  count opens the list in the app. Pixel Watch shows tiles where some other
  watches show Wear Widgets.
- `AskTileService` and `AskComplicationService` open the app already listening.
- Firebase settings are read from `../app/google-services.json`. The version
  comes from `package.json`, with a `versionCode` one billion above the phone's.
- Point a build at another backend with
  `-PDITTO_WEAR_API_BASE=https://pr-N-api.heyditto.ai`.

## Releasing

Run the **Wear OS Release** workflow from `main`. It signs a bundle with the
phone app's upload key and can put it on the watch's internal testing track. See
[docs/android-release.md](../../docs/android-release.md#watch-app).

Sign-in is Google only for now. Accounts that use another way to sign in need
pairing with the phone app, because Google does not allow typing a password on a
watch.
