# CRSP customer app (Android): plan

Native Android, **Kotlin + Jetpack Compose** (Kotlin is the language, Compose is Google's native UI toolkit: we use both).
The app talks only to the website's `/api/app/*`; the database stays the one the website and shop already use.

| Phase | What | State |
|---|---|---|
| 1 | Project, theme, API client, sign up (with birthday), email code verification, sign in | built |
| 2 | Home, categories, item options, basket, pickup / delivery order | built |
| 3 | My orders with status, profile, loyalty points, offers | built (offers are sample data) |
| 4 | Real email sending, deploy the API, forgot password, delete account | next |
| 5 | Push notifications (order accepted / ready), birthday offer rule in Admin | later |
| 6 | Release: signing key, app icon polish, privacy policy, Play Store listing | later |

## Real data and sample data
| Real (from the platform) | Sample / not there yet |
|---|---|
| Menu, prices, options, sold-out, popular, shop open/closed, hours | "Birthday treat" offer card |
| Orders (go to the same kitchen queue as website orders) | Verification email in development (code is shown in the app) |
| Loyalty points (after a first paid order) | Push notifications |

## Needed from the owner
1. Email sending: `RESEND_API_KEY` and `MAIL_FROM` on the website (a verified domain at resend.com). Without it nobody can sign up on the live site.
2. The live website address for the release build (`CRSP_API_URL`).
3. `SESSION_SECRET` set on the live site (already required for staff logins).
4. The real birthday offer: what is given, for how many days.
5. A Google Play developer account when we publish.

## Run it
```bash
npm run dev                         # website + API on :3000
```
```bash
cd android && ./gradlew installDebug   # with an emulator running
```
The emulator reaches the computer at `10.0.2.2`. For a real phone on the same Wi-Fi:
`./gradlew installDebug -PCRSP_API_URL=http://<computer-ip>:3000` (debug builds only).
