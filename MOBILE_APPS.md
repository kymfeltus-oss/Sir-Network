# iOS and Android apps

The apps are Capacitor shells around the live site, `https://www.sirwilliamnetwork.live`. A normal website deploy updates
both apps. A new store build is needed only after changing `capacitor.config.ts`, `ios/`, `android/`, a plugin, an icon or
the offline page.

| | |
|---|---|
| App ID (iOS bundle ID and Android package) | `live.sirwilliamnetwork.app` (permanent once published) |
| Settings | `capacitor.config.ts` |
| Offline page | `capacitor-www/offline.html` |
| Icons and splash screens | `node scripts/generate-app-icons.mjs` |

The apps add `SirNetworkApp/1.0` to their User-Agent. The server uses it to hide purchases (`lib/native-shell.ts`), so do not
remove it.

## Before every build

On the computer that builds the app, with Node 24 or newer:

```
npm ci
npx cap sync
```

## iOS (needs a Mac)

1. Install Xcode from the Mac App Store and CocoaPods (`brew install cocoapods`).
2. Get the code, then run `npm ci` and `npx cap sync ios`. This runs `pod install`, which completes `App.xcworkspace`.
3. Open the **workspace**, not the project: `open ios/App/App.xcworkspace`.
4. Select the **App** target, then **Signing & Capabilities**, and choose your team. "Associated Domains" is already there; it
   needs a paid Apple Developer account.
5. Run it on a real iPhone. The camera does not work in the simulator.
6. In App Store Connect, create the app with bundle ID `live.sirwilliamnetwork.app`.
7. In Xcode, choose **Any iOS Device** as the destination, then **Product > Archive**, then **Distribute App > App Store Connect**.
8. For the next upload, raise **Build** (and **Version** for a new release) under **General**.

## Android (Windows or Mac)

1. Install Android Studio. It includes the Java it needs, and offers to install the Android 37 SDK when the project opens.
2. Run `npm ci` and `npx cap sync android`.
3. Open the `android/` folder in Android Studio (or run `npx cap open android`) and wait for the Gradle sync.
4. Run it on a real phone.
5. **Build > Generate Signed App Bundle or APK > Android App Bundle**. Create a keystore the first time. Keep the file and its
   passwords safe, and never commit them: every update must be signed with it.
6. Upload `android/app/release/app-release.aab` to the Play Console, first to a testing track.
7. For the next upload, raise `versionCode` (and `versionName`) in `android/app/build.gradle`.

## Links that open the app

Links to `/live`, `/live/stream`, `/live/join`, `/live/hub` and `/social` open in the app once these two files hold real values.
Until then they open in the browser as usual. Other pages always stay in the browser, including Society and the wallet, where
payments return. Edit the file, then deploy the site.

| File | Replace | Where to find it |
|---|---|---|
| `public/.well-known/apple-app-site-association` | `PASTE_APPLE_TEAM_ID_HERE` (keep the `.live.sirwilliamnetwork.app` after it) | developer.apple.com > Membership details > Team ID |
| `public/.well-known/assetlinks.json` | `PASTE_ANDROID_SHA256_FINGERPRINT_HERE` | Play Console > App integrity > App signing > **App signing key** SHA-256. Not the upload key |

Apple and Android may take a day to notice the change. Reinstall the app to test it.

## Test on a real phone before submitting

- Society, Wallet and the gift drawer show no prices or purchase buttons.
- Broadcast from the camera for longer than the phone's screen timeout: the screen stays on. Check the picture and sound.
- Turn on airplane mode and open the app: the offline page appears, and "Try again" works after reconnecting.
- Photo upload, sign-in, links to other sites, and the Android back button.
