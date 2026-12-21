# 10. Store release kit

Everything the App Store Connect and Play Console forms ask for, worked out from what the app actually does, so the
first submission is configuration once the accounts exist (Gate A, doc 08). Confidence tags as in the README.

## What the app collects (audited in code, 2026-12-21) [Certain]

| Data | Where in code | Why | Linked to the user | Tracking |
| --- | --- | --- | --- | --- |
| Name, email | `features/auth` (sign up, sign in) | Account, quotation requests, staff replies | Yes | No |
| Phone number (optional) | quote request / chat lead | So the team can call back | Yes | No |
| Trip details (places, dates, travellers, children's ages) | planner, `SendSheet` | To quote and book the trip | Yes | No |
| Messages to the team | trip screen, chat | The quotation conversation | Yes | No |
| Push token | `lib/push.ts` (expo-notifications) | Notify about quote replies | Yes | No |
| Payment | Hosted Razorpay page in the browser (`expo-web-browser`) | Paying for a trip | The app never sees card data | No |

Not collected: location (the "Location" control is a hotel-zone choice, not GPS), contacts, photos, camera,
microphone, advertising id, health, crash logs (no Sentry yet; add it to both forms if it is added). No third-party
analytics SDK. So **no App Tracking Transparency prompt** and "No" to tracking everywhere.

Permissions requested at runtime: **notifications**, asked when the traveller sends their first request, not
at launch; and, **for staff accounts only**, Face ID on iPhone (Android biometrics are an install-time permission,
no prompt). Biometric checks run on the phone through the OS; the app never receives or stores biometric data, so
nothing is declared for it in either form.

## Apple: App Privacy ("nutrition label")

* Contact Info: **Name**, **Email Address**, **Phone Number**: App Functionality; linked to identity; not tracking.
* User Content: **Customer Support** (messages) and **Other User Content** (trip details): App Functionality; linked;
  not tracking.
* Identifiers: **User ID** (account id): App Functionality; linked; not tracking.
* **Device ID: not collected.** The Expo push token is a service token, which Apple counts under App Functionality
  only if it identifies the device across apps; it does not [Likely]. If the reviewer disagrees, add "Device ID, App
  Functionality, linked, not tracking".
* Purchases: **not collected** (payments are on Razorpay's page; Retro keeps the order reference only) [Likely].

## Google Play: Data safety

* Data collected: Personal info (Name, Email, Phone), Messages (Other in-app messages), App info (Other user-generated
  content: trip details), Device or other IDs (push token).
* Shared with third parties: **No** (Razorpay is a processor acting on Retro's behalf, which Play does not count as
  sharing) [Likely].
* Processed ephemerally: No. Encrypted in transit: **Yes**. Users can request deletion: **Yes**, in the app (More,
  Delete account) and at `https://retroholidays.in/data-deletion`.
* Account creation: email/password and Google; account deletion in-app: **Yes** (required by both stores; built,
  backend B3).

## Listing text

**Name:** Retro Holidays: Trip Planner (30 characters max on iOS: 29 used)

**Subtitle (iOS, 30):** Tailor-made holidays, priced live

**Short description (Play, 80):** Plan your holiday, see a live price and day-by-day plan, and book with our team.

**Full description:**

> Plan a holiday the way a good travel agent would, and see the price as you go.
>
> Pick your destinations on the map or search for them, say who is travelling and how you like to travel, and Retro
> Holidays builds a day-by-day plan: where you stay, how you get between places, what you see each day, and what it
> costs. Change the nights, the hotel level or the pace and the price updates instantly. Stay in one place for a week
> and we suggest day trips nearby; add another stop and we work out the best order.
>
> When it looks right, send it to our team. A real person checks every rate against live availability, answers your
> questions in the app, and sends you the final quotation. Accept it, ask for changes, and pay securely when you are
> ready. You will get a notification each time we reply.
>
> * Destinations across India, Asia, Europe, the Middle East and Africa
> * Live price and day-by-day itinerary for any combination of places
> * Day trips, outings and hotel levels you can switch on and off
> * Message the team, compare quotation versions, pay securely
> * Or just chat to us on WhatsApp
>
> Retro Holidays, Kolkata. Tailor-made holidays since [year].

**Keywords (iOS, 100):** holiday,trip planner,itinerary,tour package,travel agent,india tour,kashmir,kerala,ladakh,goa

**Category:** Travel (both stores). **Age rating:** 4+ / Everyone (no user-generated public content, no web browsing
beyond our own pages and the payment page).

**URLs:** support `https://retroholidays.in/contact`, privacy `https://retroholidays.in/privacy`, data deletion
`https://retroholidays.in/data-deletion`, terms `https://retroholidays.in/terms`. All exist on the site [Certain].

## Review notes (paste into App Review Information)

> The app plans and prices tailor-made holidays with our own engine and sends the request to our travel team. Browsing,
> planning and pricing work without an account. To see the quotation conversation, sign in with the demo traveller
> account below; a sample quotation is waiting under My trips.
>
> Staff mode: users flagged as staff by our server see a Staff tab to answer travellers. It is not hidden
> functionality for regular users; to review it, sign in with the demo staff account below. Staff mode blocks
> screenshots and asks for Face ID or the passcode after two minutes away, because it shows travellers' details.
>
> Payments go to Razorpay's hosted page in the browser for a specific holiday the user has accepted (a real-world
> service, so In-App Purchase does not apply, guideline 3.1.3(e)).

Demo accounts to create on the production backend before submitting: `review-traveller@retroholidays.in` with one
sent quotation, and `review-staff@retroholidays.in` with staff rights. [Guessing on whether Apple asks for both; it
usually asks for any role-gated feature.]

## Screenshots

iPhone 6.9" (1320×2868) and 6.5" (1284×2778); Android phone (1080×1920 or larger) and the 1024×500 feature graphic.
Screens, in order: the map with a route; the live quote with "Your route"; the day-by-day plan with a day trip; the
quotation conversation; the trip summary before paying. Take them from a preview build on a real phone (Expo Go is
not accepted for screenshots of store builds only because of the status bar; any real-device capture is fine).

## Gate A steps, in order

1. Create the EAS project: `cd mobile && npx eas init` (prints the project id), then set it:
   `npx eas env:create --name EAS_PROJECT_ID --value <id> --environment production`.
2. Firebase project, Android app `in.retroholidays.app`, upload the FCM v1 service account to EAS:
   `npx eas credentials` (Android, Push Notifications).
3. Apple: App Store Connect app record (bundle `in.retroholidays.app`), then `npx eas credentials` creates the
   distribution certificate, provisioning profile and APNs key.
4. Turn on Sign in with Apple on the backend (guideline 4.8 requires it because Google sign-in is offered; the app
   shows the button only once this is set): `npx wrangler secret put APPLE_BUNDLE_ID --config workers/api/wrangler.toml`
   with `in.retroholidays.app`, and enable the Sign in with Apple capability on the App ID.
5. Fill `submit.production` in `mobile/eas.json` (`ascAppId`, `appleTeamId`); put the Play service-account JSON at
   `mobile/secrets/play-service-account.json` (git-ignored).
6. Build and submit: `npx eas build --profile production --platform all`, then
   `npx eas submit --profile production --platform all`.
7. iOS goes to TestFlight; Android to the Play internal track (draft). Personal Play accounts need 12 testers for 14
   days before production; a company account does not (doc 08).

## Checked here without accounts

* The Android release build compiles from a clean `expo prebuild` with the production config (see the README status
  table for the date and the APK size).
* iOS cannot be compiled without macOS and Xcode; the iOS config is validated by `expo prebuild` and
  `expo config --type public` only.
