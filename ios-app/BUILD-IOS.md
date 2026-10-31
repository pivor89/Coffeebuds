# Building the CoffeeBuds iOS app

`ios-app/` is a [Capacitor 8](https://capacitorjs.com) shell around the live site. The app opens
**https://coffeebuds.org** in a native WebView, so website deploys reach the app right away without an App Store update.
It adds:

| Native feature | Where |
|---|---|
| Camera / photo-library sheet for profile and meetup photos (`@capacitor/camera`) | `public/app.js` → `nativePhoto()` |
| Push notifications (`@capacitor/push-notifications`) → `POST /api/push/register` | `public/app.js` → `setupPush()`, `server.js`, `src/push.js` |
| Splash screen and app icon from the gold CB monogram, every size | `scripts/make-assets.js` → `ios/App/App/Assets.xcassets` |
| Permission strings (camera, photos, location), no-encryption flag, privacy manifest | `ios/App/App/Info.plist`, `ios/App/App/PrivacyInfo.xcprivacy` |
| Push entitlements (sandbox for Debug, production for Release) | `ios/App/App/App.entitlements`, `App.Release.entitlements` |

The bundle ID is `org.coffeebuds.app` and the display name is **CoffeeBuds**. The app is iPhone only, portrait, iOS 15+.
The site recognises the app through `window.Capacitor` and the `CoffeeBudsApp/1.0` user-agent suffix. It then uses the app's
persistent `cb.app` login, hides the "install the web app" hints, and shows the native pickers.

## Why there's no local build

iOS apps can only be compiled and signed by Xcode on macOS. This repo was set up on Linux, so the project was generated
(`npx cap add ios` with Swift Package Manager, no CocoaPods) but not compiled. You have two ways to build it:

* **Codemagic (no Mac needed):** use `codemagic.yaml` at the repo root.
* **A Mac with Xcode 16+:** `cd ios-app && npm ci && npx cap sync ios && npx cap open ios`, then Product → Archive.

## One-time setup (needs Alex)

1. **Apple Developer Program**: enrol at https://developer.apple.com/programs/ ($99/year).
2. **App ID**: Certificates, Identifiers & Profiles → Identifiers → **+** → App IDs → `org.coffeebuds.app`.
   Turn on **Push Notifications**.
3. **APNs key** (for push): Keys → **+** → enable *Apple Push Notifications service (APNs)* → download the `.p8` file
   (you can download it only once). Note the **Key ID** and your **Team ID** (top-right of the developer site).
   Then in Render → coffeebuds → Environment, add:
   ```
   APNS_KEY_ID=<10-char key id>
   APNS_TEAM_ID=<10-char team id>
   APNS_KEY=<the whole .p8 file, including the BEGIN/END lines; "\n" escapes are fine>
   APNS_BUNDLE_ID=org.coffeebuds.app
   APNS_PRODUCTION=1        # TestFlight and App Store builds use production APNs; leave it unset for Xcode debug builds
   ```
   Until these are set, the server stores device tokens but sends no pushes (`/api/push/register` reports `enabled:false`).
4. **App Store Connect app record**: Apps → **+** → New App → iOS, name *CoffeeBuds*, bundle ID `org.coffeebuds.app`,
   SKU `coffeebuds-ios`. Then paste the listing from `appstore/` (metadata, age rating, App Privacy answers, review notes,
   screenshots).
5. **Codemagic**: sign in with GitHub at https://codemagic.io and add the `Coffeebuds` repo.
   * Team settings → Integrations → Developer Portal → add an **App Store Connect API key** (App Store Connect → Users
     and Access → Integrations → Keys, role *App Manager*). Name it **`CoffeeBuds App Store Connect`**, the name that
     `codemagic.yaml` expects.
   * Set `APP_STORE_APPLE_ID` in `codemagic.yaml` to the app's Apple ID (App Store Connect → App Information).
   * Start the **ios-testflight** workflow. It installs Capacitor, syncs the project, creates or fetches the distribution
     certificate and profile, bumps the build number, builds the `.ipa`, and uploads it to TestFlight.
6. Test on your phone with TestFlight, then submit for review in App Store Connect.

## Regenerating things

* Icons and splash: `cd ios-app && npm run assets` (uses `../assets/icon-source.jpg` and sharp from the root `node_modules`).
* After changing `capacitor.config.json` or plugins, run `npx cap sync ios`. It needs Node 22+; on an older Node use
  `npx -y node@22 node_modules/@capacitor/cli/bin/capacitor sync ios`.
* Version shown in the App Store: `MARKETING_VERSION` in `ios/App/App.xcodeproj/project.pbxproj` (currently 1.0).

## Notes for App Review

* Apple 4.2 (minimum functionality): the app adds native camera and photo capture, push notifications, and a persistent
  login on top of the site, and the whole experience runs inside the app (no browser chrome, no install prompts).
* Apple 5.1.1(v): Profile → Account → **Delete account** (password confirmation) deletes everything right away.
* Apple 1.2: users must accept the Terms and zero-tolerance guidelines at sign-up. Users can report and block from a
  member's profile, from meetups and from photos. Reports go to the admin queue at `/admin`.
