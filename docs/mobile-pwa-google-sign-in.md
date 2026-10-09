# Google sign-in in the mobile PWA

The Google button uses Firebase's redirect flow when Ditto runs as a mobile
standalone PWA. Mobile browsers can block the popup used by Firebase's web
sign-in flow. Desktop web continues to use a popup, and the native Capacitor
apps continue to use native Google sign-in.

After Google sends the browser back to `/login`, `Login` calls Firebase's
`getRedirectResult()` and runs the same post-sign-in handling used by the popup
flow. The login screen waits for that result before navigating, so it can finish
new-user setup and show the Terms of Service dialog.

## Firebase configuration

On the installed PWA at `assistant.heyditto.ai`, the Firebase `authDomain` is
set to `assistant.heyditto.ai`. The app is served from Firebase Hosting on this
custom domain, so the Firebase auth helper and PWA share an origin. This avoids
third-party storage restrictions in Safari and Chromium browsers.

The Google OAuth client must authorize this redirect URI:

```
https://assistant.heyditto.ai/__/auth/handler
```

Also ensure `assistant.heyditto.ai` remains an authorized Firebase Authentication
domain. Firebase's guidance for redirect sign-in on browsers that block
third-party storage is documented in [redirect best practices](https://firebase.google.com/docs/auth/web/redirect-best-practices).

## Manual acceptance check

- Install Ditto from `https://assistant.heyditto.ai` on iOS Safari and Android Chrome.
- Open the installed app, select **Continue with Google**, and complete Google sign-in.
- Confirm an existing user reaches their requested destination and a new user sees Terms of Service before continuing.
- Confirm desktop web still opens the Google popup and native iOS/Android still use native sign-in.
