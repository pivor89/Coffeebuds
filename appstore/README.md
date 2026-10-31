# CoffeeBuds — App Store submission kit

Everything App Store Connect asks for, ready to paste. The iOS project itself lives in `../ios-app/`
(see `ios-app/BUILD-IOS.md` for building, signing and TestFlight).

| File | What it is | Where it goes in App Store Connect |
|---|---|---|
| `metadata.md` | Name, subtitle, promo text, description, keywords, category, URLs, copyright | App Information + the version page |
| `age-rating.md` | Answers to the age-rating questionnaire | App Information → Age Rating |
| `app-privacy.md` | "App Privacy" nutrition-label answers (matches `PrivacyInfo.xcprivacy`) | App Privacy |
| `review-notes.md` | Notes and demo sign-in for App Review | Version page → App Review Information |
| `app-icon-1024.png` | 1024×1024 marketing icon, RGB, no alpha (also baked into the Xcode asset catalog) | Uploaded automatically with the build |
| `screenshots/*.png` | 6 captioned iPhone 6.9" screenshots, 1290×2796 | Version page → iPhone 6.9" Display |
| `screenshots/raw/*.png` | The same screens without captions (also valid uploads) | Optional alternative |

Regenerate screenshots after UI changes: `node scripts/appstore-screenshots.js` (local throwaway server + demo data; nothing touches production).

## Submission checklist (in order)
1. Apple Developer Program membership ($99/yr) — enroll at developer.apple.com.
2. Identifiers → App ID `org.coffeebuds.app` with **Push Notifications** enabled.
3. Keys → new APNs key (.p8). Put it on Render as `APNS_KEY` (contents), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC=org.coffeebuds.app`, `APNS_PRODUCTION=1`.
4. App Store Connect → My Apps → **+ New App**: iOS, name *CoffeeBuds*, language English (U.S.), bundle ID `org.coffeebuds.app`, SKU `coffeebuds-ios`, Full Access.
5. Paste `metadata.md`, answer `age-rating.md` and `app-privacy.md`, upload the screenshots.
6. Build and upload via Codemagic (`codemagic.yaml`, workflow *ios-testflight*) or Xcode on a Mac → test in TestFlight.
7. App Review Information: paste `review-notes.md` and the demo password from the private file on the build box (never committed).
8. Pricing: Free (no in-app purchases). Availability: the countries you want.
9. Submit for review.
