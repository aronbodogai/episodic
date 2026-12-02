# Episodic

Track shows and movies, get a morning digest when new episodes and releases land, and keep your library on your own devices.

An app for iPhone, iPad and Android, plus a web version, built with Expo SDK 57 (React Native, TypeScript, Expo Router). Show and movie data comes from [TMDB](https://www.themoviedb.org), and episode air times from [TVmaze](https://www.tvmaze.com).

## How it fits together

| Piece | Where | What it does |
|---|---|---|
| App | `src/` | Everything for the Free plan: library, reminders, nearby sync, import and export |
| Library | SQLite on the device | Tracked titles and watched episodes. Never leaves the device on the Free plan |
| TMDB | Called straight from the app | Search, show and movie pages, movie collections and franchises (add a whole series at once; franchises are TMDB keywords, so they span shows and movies), air dates, release dates, streaming services |
| TVmaze | Called straight from the app | Exact episode air times, so episodes land on the right local day (see Air times) |
| Reminders | Local notifications | One digest per day, planned on the device from cached air dates |
| Nearby sync | `expo-nearby-connections` | iPhone and iPad sync over Bluetooth or peer-to-peer Wi-Fi (Apple Multipeer Connectivity) |
| Feedback | `worker/` (Cloudflare Worker) | Turns in-app reports into GitHub issues, serves a rotatable TMDB token, and revokes Sign in with Apple when an account is deleted |
| Accounts and Plus | `supabase/` | Optional accounts: email and password, Google, or Sign in with Apple, and passkeys in the web app. Free accounts are one auth row; library tables are Plus-only. Account emails go out through Resend |
| Website | `site/` (Cloudflare static files) | episodic.aroncreates.com: home page, privacy policy, support, and the page sign-in links land on |
| Web app | `dist/` from `npm run build:web`, hosted by `site/app.wrangler.jsonc` | app.episodic.aroncreates.com: the same app in a browser, with its library stored in that browser |
| Web reminders | `worker/src/push.ts` (Cloudflare Worker and D1) | push.episodic.aroncreates.com: delivers the web app's reminders, which the browser encrypts before upload |
| MCP server | `worker/src/mcp.ts` (Cloudflare Worker) | mcp.episodic.aroncreates.com/mcp: lets AI agents search TMDB and, once the person approves them, read their library (see MCP server) |

### Free and Plus

- **Guest:** nothing stored in Supabase.
- **Free account:** one row in `auth.users`. The app never refreshes the session in the background, because every refresh counts as a monthly active user.
- **Plus:** cloud sync, which also gives the web app the same library, plus the calendar feed and alerts (all below). There's no payment yet: Plus is switched on by hand in Supabase. The database refuses library reads and writes unless an active entitlement exists (`public.is_plus()`).

The app hides Plus (the Plans screen, PLUS badges and the calendar feed) unless `EXPO_PUBLIC_PLUS=1`, so App Store builds don't advertise something they can't sell. Accounts that have Plus always see cloud sync.

Charging for Plus makes the app commercial under TMDB's terms. Get a TMDB commercial license before launching it.

### Sync rules

Nearby sync, backup import and cloud sync use the same merge in `src/core/merge.ts`:

- Every record has an `updatedAt`. The newest one wins, and ties are broken on content so both devices reach the same result.
- Removing a title or unwatching an episode leaves a tombstone, so an old device can't bring it back.
- Nearby sync sends the whole library as a backup file in chunks. Libraries are small (a few hundred KB), so there are no deltas yet.
- Both people confirm a 4-digit code before either library is sent or taken in. Each device sends the SHA-256 of its random number before the number itself, so a device in the middle can't make the codes on two real devices match.
- A time more than a day ahead counts as now, in backups, nearby sync and `sync_push()`. Otherwise a broken clock or a crafted backup would beat every later edit.

### Cloud sync (Plus)

The library still lives on each device. A Plus account also keeps a copy in Supabase (`public.tracked` and `public.watched_episodes`) that every device signed in to it syncs with: the iPhone and Android apps and the web app.

- Every local change marks the record unsynced (`synced = 0` in SQLite). A sync round (`src/services/cloud-sync.ts`) pushes those records with `public.sync_push()`, which keeps a record only if it isn't older than what the server has. It then pulls everything the server changed since the last pull (`synced_at`, the server's clock, re-reading 5 minutes back to catch late writes), and keeps whichever version is newer with the merge rules above (`src/core/cloud.ts`).
- Records that came from the cloud never overwrite a change made on the device while the round was running.
- `src/components/cloud-sync.tsx` runs a round on launch, when the app comes back to the foreground, 2 seconds after each change, and every minute while the app is open. Settings → Sync shows the status and has Sync now.
- Signing in to a Plus account on a device merges that device's library into the account's. Signing out stops syncing and keeps the library on the device.
- Plus accounts refresh their session to sync, so each one counts as a monthly active user. Free accounts still never refresh in the background.

Turn Plus on for an account in the Supabase SQL editor:

```sql
insert into public.entitlements (user_id, plan, expires_at, source)
select id, 'plus', '2100-01-01', 'manual' from auth.users where email = 'someone@example.com'
on conflict (user_id) do update set expires_at = excluded.expires_at, source = 'manual';
```

To switch it off, delete that row. The app notices on the next sync, or when someone opens Settings → Sync.

### Calendar feed (Plus)

Upcoming → Add to calendar saves a calendar of the next six months of episodes and releases to the account (`public.publish_calendar`) and offers Apple Calendar, Google Calendar and Outlook, each opening that app's subscribe screen, plus Copy or Share link and Make a new link.

- The calendar comes from the device (`src/services/calendar.ts`), the same entries as the .ics export. Devices where someone tapped Add to calendar update it after each sync, when it changed.
- The `episodic-calendar` Worker (`worker/src/calendar.ts`, calendar.episodic.aroncreates.com) serves `/<token>.ics` to calendar apps, which can't sign in. It asks Supabase (`public.calendar_feed`) with the public key and stores nothing; a link only works while its owner has Plus.
- `EXPO_PUBLIC_CALENDAR_URL` is the Worker's address. It deploys from GitHub like the others (see Deploying), or with `npm run deploy:calendar` in `worker/`.

### Alerts (Plus)

New seasons and shows that ended or were cancelled, sent by the push server (`worker/src/alerts.ts`) to browsers for now. The phone apps get them once they have native push.

- Every 10 minutes the push Worker asks Supabase which shows Plus members follow (`public.alert_shows`), checks up to 30 that weren't checked for a day on TMDB, and compares them with the last look (`show_state` in D1). The first look at a show only records it.
- For changes, it asks for the interested browsers (`public.alert_recipients`), encrypts the alert for each one and queues it with the reminders, which go out every minute. Runs stay under the Workers Free limit of 50 outgoing requests.
- Browsers that allow notifications link themselves to the account after each sync (`linkAlerts` in `src/services/reminders.web.ts`, `public.register_push_target`), and unlink when someone signs out. Settings → Notifications has the two switches (`public.alert_settings`).
- The Worker calls those functions with the public key and a secret, `ALERT_JOB_KEY`, whose SHA-256 is in `private.server_keys`. To change it, put a new secret on the Worker and update the hash.
- `TMDB_READ_TOKEN` is also a Worker secret, the same token as in `.env`.

### MCP server (AI agents)

AI agents such as Claude can use Episodic through an MCP server, `episodic-mcp` (sign-in and routing in `worker/src/mcp.ts`, the tools in `worker/src/mcp-tools.ts`, configured in `worker/mcp.wrangler.jsonc`), at `https://mcp.episodic.aroncreates.com/mcp`. It speaks MCP over Streamable HTTP, statelessly, with the official SDK (`@modelcontextprotocol/server`).

| Tool | What it does | Needs |
|---|---|---|
| `episodic_search_titles` | Search TMDB for shows and movies by name, optionally by type and year | an account |
| `episodic_get_show`, `episodic_get_season`, `episodic_get_movie` | Details, status, seasons, episodes and air dates from TMDB | an account |
| `episodic_search_library` | The person's tracked titles, by name, type or state | Plus |
| `episodic_get_watched_episodes` | Which episodes of a show the person watched, and when | Plus |

- **Answers:** Markdown by default; with `response_format: "json"` the same data comes as `structuredContent` with every field. Lists page with `limit` and `offset` (TMDB search with `page`) and say where the next page starts (`has_more`, `next_offset`). No answer goes over 25,000 characters: it returns fewer items instead.
- **Errors** tell the agent what to do next (search for the right id, wait out TMDB's rate limit, reconnect when the sign-in expired). Each upstream call stops after 10 seconds or when the agent cancels. Unexpected errors are logged and shown only as a generic message.
- **Tests:** `worker/test/mcp.test.ts`, including a round trip through the official MCP client. `worker/evals/mcp.xml` has 10 evaluation questions for agents; they haven't been checked against live TMDB yet.

- **Signing in:** agents sign in with Supabase Auth's OAuth 2.1 server (`[auth.oauth_server]` in `supabase/config.toml`). An unauthenticated request gets a 401 pointing at `/.well-known/oauth-protected-resource/mcp`, which names Supabase as the authorization server. Agents register themselves (dynamic client registration), then Supabase sends the person to `episodic.aroncreates.com/oauth/consent`. That page hands them to the web app's consent screen (`src/app/oauth/consent.tsx`), which signs them in if needed and shows the agent's name, where it returns to, and what it can read. Settings → Account → Connected apps lists approved agents and disconnects them.
- **Every request:** the Worker accepts only tokens that carry an OAuth `client_id`, so the app's own sessions don't work here, and asks Supabase (`/auth/v1/user`) whether the token is still good. Library reads go to the Data API with the agent's own token, so row level security applies: only that person's rows, and only with Plus.
- **Read-only:** every tool only reads, and the database enforces it too. `public.check_request` runs before every Data API request and turns away anything but GET and HEAD from a token with a `client_id`, so an agent holding a token can't write to a table or call a function that changes something, even outside this server. It doesn't cover Supabase Storage or Realtime; anything added there later needs the same check in its policies.
- TMDB calls use the Worker's own `TMDB_READ_TOKEN` secret, the same token as the other Workers. Results credit TMDB.
- To try it locally: `npm run dev:mcp` in `worker/`, with `TMDB_READ_TOKEN` in `worker/.dev.vars`. Sign-in needs the real project, because the mock (`scripts/mock-supabase.mjs`) only covers the consent screen's endpoints.

To connect, add `https://mcp.episodic.aroncreates.com/mcp` as a custom connector in Claude (Settings → Connectors), or for Claude Code:

```bash
claude mcp add --transport http episodic https://mcp.episodic.aroncreates.com/mcp
```

One-time setup, in this order:

1. `npx supabase db push`, for `public.check_request`. Do this first: from then on, connected apps can only read.
2. `npx supabase config push`, which turns on the OAuth 2.1 server and dynamic client registration. Check in the dashboard under Authentication → OAuth Server that it's on, with `/oauth/consent` as the authorization path.
3. Deploy the website and the web app (push to `main`), so the consent pages exist.
4. Create the Worker and its secret, then deploy it. It attaches `mcp.episodic.aroncreates.com` itself:

   ```bash
   cd worker
   npx wrangler secret put TMDB_READ_TOKEN --config mcp.wrangler.jsonc
   npm run deploy:mcp
   ```

5. Add `episodic-mcp` to Workers Builds (see Deploying) so `main` deploys it from then on.

### Air times

TMDB only has each episode's date in the original network's time zone, with no time, so a US evening episode would show up a day early in Europe. TVmaze knows the time: each episode's `airstamp` is the moment it airs.

- During the regular refresh (`src/services/refresh.ts`), shows with episodes dated from two days ago on look themselves up on TVmaze by TheTVDB ID, then IMDb ID (TVmaze can't look up TMDB IDs), and fetch the episode list. The TVmaze ID is cached in `show_cache.tvmaze_id`, so later refreshes cost one call. Ended shows and finished seasons cost none.
- An episode takes TVmaze's time only when TVmaze lists the same season and number on the same date, so shows the two number differently keep TMDB's dates. Streaming releases usually have no time on TVmaze (their `airstamp` is a noon UTC placeholder) and keep TMDB's dates too. The times are stored in `episode_cache.air_stamp` (`src/core/airtime.ts`).
- Everywhere the app decides which day an episode airs or whether it has aired (Up next, Upcoming, the show and season pages, Time Machine, reminders, the .ics export and calendar feed), it uses the time's local date, and TMDB's date when there's no time (`airDay`). Upcoming and the show and season pages show the local time, and calendars get timed events.
- TVmaze allows at least 20 calls every 10 seconds per IP address. `src/tvmaze/client.ts` keeps every call under that (`src/core/rate-limit.ts`, counting a lookup's redirect as a second call) and backs off on 429. If TVmaze can't be reached, episodes keep the times cached before.
- `connect-src` in `public/_headers` allows `https://api.tvmaze.com` for the web app.

### Streaming links

TMDB's watch providers name the services but carry none of their title IDs, so the logos under Where to watch get them from Wikidata, looked up by TMDB ID (`src/wikidata/client.ts`, one query per title while the app is open).

- Netflix, HBO Max, Prime Video, Disney+, Apple TV, Hulu and Peacock open the title on the service, which is the service's app on phones. Which Wikidata property and address each uses is in `src/core/watch-links.ts`.
- Amazon's IDs on Wikidata are ASINs from the US store, so they're only used in the US.
- Other services, and titles Wikidata has no ID for, open TMDB's watch page for the region, which links on through JustWatch.
- `connect-src` in `public/_headers` allows `https://query.wikidata.org` for the web app.

### TV Time import

TV Time's data export is a zip of about 70 CSVs. The app opens it on the device (`fflate`, decompressing only the two files it needs) and reads them in `src/core/tvtime.ts`:

- `tracking-prod-records-v2.csv`: every watched episode, and each show's status. Archived shows become Dropped, "watch later" and not-started shows become Planned.
- `tracking-prod-records.csv`: movies (watched, or on the watchlist). They carry only a name, and usually no year.

Shows and episodes carry TheTVDB IDs, which TMDB's `/find` resolves. TMDB numbers about one season in twenty differently, mostly anime split into cours, so `mapSeasonEpisodes` looks up the last watched episode of each season: if TMDB numbers it the same, so is the season. Otherwise it checks the first for a constant offset, and only then looks episodes up one by one. On a real export of 11,000 episodes that's about 1,500 TMDB calls (under a minute) instead of 11,000, and it placed 99.8% of the episodes TMDB links the same as looking each one up. Episodes TMDB doesn't link keep TheTVDB's numbers.

Movies without a year match the most popular title of that name only when it's at least twice as popular as the next one, and the import screen lists those best guesses to check. Episode ratings and reactions aren't imported: TV Time stores them as reaction IDs, not stars.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and add your TMDB "API Read Access Token" from https://www.themoviedb.org/settings/api. Other values are optional.

3. Start the dev server and open the app in Expo Go on your iPhone:

   ```bash
   npx expo start
   ```

   Expo Go is enough for most of the app, including email and Google sign-in. Nearby sync and Sign in with Apple need a development build (see below).

## Phone builds (EAS)

EAS builds the apps in Expo's cloud, so no Mac or Android Studio is needed. The app ID is `com.aroncreates.episodic` on both platforms (`ios.bundleIdentifier` and `android.package` in `app.json`); it can't change once the app is in a store.

Once, with a free Expo account:

```bash
npx eas-cli@latest login
```

```bash
npx eas-cli@latest init
```

`init` creates the EAS project and adds its ID to `app.json`.

`eas.json` has three profiles, each reading the EAS environment of the same name:

- `development`: a development build (`expo-dev-client`). It loads the JavaScript from `npx expo start` on your computer, so it uses your local `.env` and reloads as you edit. The phone and the computer need to be on the same Wi-Fi.
- `preview`: a standalone build for testing (an APK on Android). It bundles the JavaScript in the cloud, where `.env` doesn't exist (it's gitignored), so the `EXPO_PUBLIC_` values have to be EAS environment variables in the `preview` environment first. Only the `EXPO_PUBLIC_` ones: the Google sign-in secret in `.env` is for Supabase and must stay off the phone.
- `production`: store builds, with the build number counted up by EAS. Its variables go in the `production` environment.

## Building for iPhone (no Mac needed)

Apple Developer Program membership ($99/year) is required, even to install development builds on your own phone.

```bash
npx eas-cli@latest build --profile development --platform ios
```

```bash
npx eas-cli@latest build --platform ios
```

```bash
npx eas-cli@latest submit --platform ios
```

## Android

The same code builds for Android. What differs:

- Tabs and icons use Material Symbols (`src/components/app-tabs.tsx`, `src/components/icon.tsx`).
- Reminders go to a "Daily digest" notification channel. Android 13 and later ask for permission the first time someone turns on a reminder.
- Nearby sync uses Google's Nearby Connections, which can't talk to Apple's Multipeer Connectivity. Android devices sync with each other, and iPhone and Android use a backup file. Android asks for Bluetooth and nearby-devices permission (location on Android 12 and older) when sync starts.
- Sign in with Apple is hidden. Google and email work as on iPhone.
- `android.blockedPermissions` in `app.json` removes permissions the app doesn't use (camera, microphone, storage, drawing over other apps), so the Play listing stays short.

No paid account is needed to install builds on your own phone. A development build, installed from the QR code EAS shows when it's done (allow installs from your browser when Android asks):

```bash
npx eas-cli@latest build --profile development --platform android
```

Then run `npx expo start` and open the project from the development build. For a standalone APK that works away from your computer, after adding the EAS variables (see Phone builds):

```bash
npx eas-cli@latest build --profile preview --platform android
```

EAS makes the app's signing key on the first Android build and keeps it. Store builds have to stay signed with it, so don't delete it from the project's credentials.

## Icon and splash

`scripts/brand.mjs` draws the icon (a play button cut into three episodes) and writes every image made from it: the app icon, the splash images, the Android icons, the web favicon and the website's icons. To change the shapes or colors, edit the script and run it:

```bash
node scripts/brand.mjs
```

On iOS the app uses `assets/episodic.icon`, an Icon Composer file. Xcode turns it into the Liquid Glass icon on iOS 26 and flat icons for older versions. To fine-tune the glass, open it in Icon Composer on a Mac; rerunning the script overwrites those changes. Expo Go shows its own icon and splash, so check them in a development or release build.

## Feedback Worker

```bash
cd worker
npm install
npx wrangler r2 bucket create episodic-feedback-screenshots
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put REPORT_SECRET
npx wrangler secret put TMDB_READ_TOKEN
npm run deploy
```

- Set `GITHUB_REPO` in `worker/wrangler.jsonc` to a **private** repo. The token needs write access to that repo's issues only (a fine-grained token).
- `REPORT_SECRET` is any long random string. It signs the report tokens the app uses to check status.
- Put the deployed URL in `EXPO_PUBLIC_API_URL`.
- To show a status in the app, add the `planned` label to an issue, or close it with `fixed` and `fixed-in:1.0.2`.
- Sign in with Apple needs this Worker too, with its own key (see Accounts → Apple).

## Website

`site/` is https://episodic.aroncreates.com: the home page, the privacy policy and support page that App Store Connect asks for, and `/auth/callback`, where Supabase sends sign-in links it can't hand to the app (in Expo Go, for example). It's plain HTML with a small build script (`site/build.mjs`) that wraps each page in `site/src/layout.html`. Cloudflare serves it as static files, which is free and runs no Worker code.

```bash
cd site
npm install
npm run dev
```

That builds into `site/dist` and serves it on http://localhost:8790 with the production headers from `site/src/static/_headers`. Rebuild with `npm run build` after editing. `npm test` checks which message the sign-in page shows.

Before the first deploy, fill in `owner` and `contactEmail` in `site/site.config.mjs`. They're shown in the privacy policy, the support page and the footer, and `npm run deploy` refuses to publish without them. Add `appStoreUrl` once the app is live, and the "Coming soon" labels turn into a download button.

The contact address, `episodic@aroncreates.com`, only receives mail through a Cloudflare Email Routing rule: in the Cloudflare dashboard, open aroncreates.com → Email → Email Routing → Routing rules. The domain has no catch-all, so any other new address bounces until it gets a rule too.

Pushing to `main` deploys it (see Deploying). The first deploy went from this machine:

```bash
npm run deploy
```

That creates the `episodic-site` Worker and attaches `episodic.aroncreates.com` to it. aroncreates.com is in the same Cloudflare account, so Cloudflare adds the DNS record and certificate itself.

- The privacy policy describes what the app does today. Change it, and its date, whenever data handling changes: cloud sync, analytics, or a new service, such as the email provider (Resend is in its table).
- Cloudflare Web Analytics is on for the website and the web app. Cloudflare adds its script to every HTML page, so both `_headers` files allow `https://static.cloudflareinsights.com` in `script-src`, and the script reports to `/cdn-cgi/rum` on the same site. The privacy policy covers it under "Visit statistics". The iPhone and Android apps have no analytics.
- It says sign-in security logs are kept for up to 7 days. Make that true by turning off "Write audit logs to the database" in Supabase under Authentication → Audit Logs. Otherwise Supabase also keeps those records, with IP addresses, in the database indefinitely, even after an account is deleted. The CLI config has no setting for this.
- The app links to the privacy policy and support page from About & credits, through `EXPO_PUBLIC_PRIVACY_URL` and `EXPO_PUBLIC_SUPPORT_URL`.

## Web app

The app also runs in the browser at https://app.episodic.aroncreates.com. Its library lives in that browser, separate from the iPhone app, and backup files move it across. Nearby sync is only in the iPhone and iPad app, and reminders arrive by web push (see below).

```bash
cd site
npm run dev:app
```

That exports the web build into `dist/` (`npm run build:web` in the repo root) and serves it on http://localhost:8791 with the production headers from `public/_headers`. Expo copies `public/` into the export. Pushing to `main` publishes it (see Deploying). To publish from this machine instead:

```bash
npm run deploy:app
```

- Windows 768 px and wider get a desktop layout: the tabs move into a sidebar (`src/components/app-tabs.web.tsx`), and pages stay centered at up to 800 px, which also suits iPad. SF Symbols only exist on Apple platforms, so the web draws its icons with Ionicons (`src/components/icon.web.tsx`).
- The build bakes in the `EXPO_PUBLIC_` values: from `.env` on this machine, from the Worker's build variables in Cloudflare. `npm run build:web:release` refuses to build without the ones the web app needs, or with a TMDB token that TMDB rejects (`scripts/check-web-env.mjs`). Anyone can read them in the page source, including the TMDB token.
- SQLite runs in the browser and needs SharedArrayBuffer, which needs the two Cross-Origin headers in `public/_headers`. The Content-Security-Policy there allows TMDB, TVmaze and the Supabase project: update it if one of them changes, and add the Worker's address once `EXPO_PUBLIC_API_URL` is set.
- Sign-in comes back to `https://app.episodic.aroncreates.com/auth/callback`, which is one of Supabase's redirect URLs.
- Checked in Chromium. Safari hasn't been tried yet.

### Reminders in the browser

A page can't show a notification at a set time while it's closed, so the web app sends its reminders through a second Worker, `episodic-push` (`worker/src/push.ts`, configured in `worker/push.wrangler.jsonc`):

- The app plans digests the same way as the iPhone app (`src/services/reminder-plan.ts`). It encrypts each one for its own push subscription (`src/core/push-crypto.ts`, RFC 8291) and uploads them with `PUT /schedule`. The server stores push addresses, delivery times and ciphertext it can't read in the `episodic-push` D1 database.
- A cron trigger sends what's due every minute, signed with the server's VAPID key. Delivered reminders are deleted, and so are reminders more than 12 hours late and browsers with nothing left to deliver.
- `public/push-sw.js` shows the notification. `public/manifest.webmanifest` makes the web app installable, which iPhone and iPad require before they allow push.
- Settings → Notifications has Send a test, which goes through the whole chain right away.
- `EXPO_PUBLIC_PUSH_URL` points the app at the server, and `connect-src` in `public/_headers` allows it.

One-time setup, already done for push.episodic.aroncreates.com: create the database and put its id in `worker/push.wrangler.jsonc`, then create the tables, deploy, and store a VAPID key (a P-256 private key as a JWK) as a secret.

```bash
cd worker
npx wrangler d1 create episodic-push
npm run migrate:push
npm run deploy:push
```

```bash
node -e "crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']).then((k) => crypto.subtle.exportKey('jwk', k.privateKey)).then((jwk) => process.stdout.write(JSON.stringify(jwk)))" | npx wrangler secret put VAPID_PRIVATE_KEY --config push.wrangler.jsonc
```

A new VAPID key makes every browser subscribe again the next time the web app opens, and reminders stop until then. `npm run dev:push` runs the server locally.

Later table changes are new files in `worker/push-migrations/`. Apply them with `npm run migrate:push` before pushing the code that needs them: the build in Cloudflare doesn't run migrations (see Deploying).

## Accounts (optional, Supabase)

People can sign in with email and password, Google, or Apple. The app asks the project which providers are on (`/auth/v1/settings`) and hides the buttons for the rest, so you can turn them on one at a time.

The project is `episodic` (ref `mtrtdavjczenjkugkplp`, Frankfurt, free plan). Its auth settings live in `supabase/config.toml` and go up with the Supabase CLI (a dev dependency):

```bash
npx supabase login
```

```bash
npx supabase link --project-ref mtrtdavjczenjkugkplp
```

```bash
npx supabase db push
```

```bash
npx supabase config push
```

`config push` shows a diff per service and asks before changing anything. Secrets come from `.env` (gitignored) through `env(...)` in the config.

1. **App keys:** the project URL and publishable key are in `.env`. For EAS builds, add them as EAS environment variables too, because `.env` files are gitignored and don't upload.
2. **URLs** (`[auth]`): the site URL is `https://episodic.aroncreates.com`. Redirect URLs are `episodic://auth/callback`, `https://app.episodic.aroncreates.com/auth/callback` (the web app), `https://episodic.aroncreates.com/auth/callback`, and for development `http://localhost:*/**` (web, any port) and `exp://localhost:*/--/**` (Expo Go). Remove the development ones before launch. Supabase rejects redirect URLs with an IP host, even listed exactly, so in Expo Go the app sends Google's redirect to `exp://localhost:…` instead of the dev machine's address; the browser sheet only checks the `exp` scheme. Email links can't use that trick, so in Expo Go they land on the site URL, where the website tells people what to do next.
3. **Email and password** (`[auth.email]`): confirmation is required, the minimum password length is 8 (the same as the app), and there are 60 seconds between emails.
   - The emails carry the code from `supabase/templates/` (`[auth.email.template.*]`), which the app asks for. The templates say codes expire in an hour, the default. Free projects can only change templates with custom SMTP, so they go together with Resend below.
   - The app also accepts a link in the email, which is what Supabase's default templates send: the link comes back to `/auth/callback`, which finishes sign-up or opens the new-password screen. It only works when the link is opened on the device or browser that asked for it; otherwise the person confirms, then signs in. `/auth/callback` only signs in with a code (PKCE), never with session tokens in a link: anyone could send a link with their own tokens, and the device would then sync its library into their account.
   - Resend sends the emails (`[auth.email.smtp]`), as `Episodic <episodic@aroncreates.com>`, so replies reach the contact address. Supabase's built-in sender only delivers to your own Supabase team's addresses, at 2 emails an hour. One-time setup:
     1. At resend.com, add the domain `aroncreates.com` with the Ireland (`eu-west-1`) region, then add the DNS records its domain page lists in Cloudflare, exactly as shown. They go on `resend._domainkey` and a `send` subdomain, so the root domain's records for Email Routing stay as they are. A name can have only one SPF record, and Resend's is on `send.aroncreates.com`.
     2. Wait until Resend shows the domain as verified. The domain's DMARC policy is `p=reject`, so until Resend can sign for it, mail servers refuse every Episodic email instead of filing it as spam.
     3. Create a Resend API key with sending access to that domain only, and put it in `.env` as `SUPABASE_AUTH_EMAIL_SMTP_PASS`.
     4. `npx supabase config push`. Push only after the steps above: the config turns custom SMTP on.
     5. Sign up with an address outside the Supabase team and check that the code arrives in the inbox.
   - The project allows 30 emails an hour (`email_sent` in `[auth.rate_limit]`), where Supabase starts a new custom SMTP sender, and Resend's free plan stops at 100 a day. Raise both before anything that could bring a rush of sign-ups. Email services dislike sudden spikes, which can hurt delivery.
4. **Google** (`[auth.external.google]`, on):
   - In Google Cloud Console, set up the OAuth consent screen (app name, support email, and only the `openid`, `email` and `profile` scopes). While it's in Testing, only listed test users can sign in.
   - The OAuth client is a **Web application** with `https://mtrtdavjczenjkugkplp.supabase.co/auth/v1/callback` as its authorized redirect URI. Google answers `redirect_uri_mismatch` if that line is missing or different.
   - Its ID and secret are in `.env` as `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`.
   - Sign-in runs in the system browser sheet and comes back through `episodic://auth/callback` (or `/auth/callback` on the web), so the same setup works in Expo Go, development builds, the App Store build and the web. On iPhone, iOS first asks whether Episodic may use "supabase.co" to sign in; that's the standard prompt for browser sign-in. A Supabase custom domain (paid add-on) puts your own domain there and on Google's screen.
5. **Apple** (`[auth.external.apple]`, off): `client_id` is the bundle ID. Turn it on and push once the Worker below has its key. The native flow doesn't need the 6-monthly secret rotation that web sign-in does. Once the iPhone app offers Google, Apple's guideline 4.8 requires an equally prominent privacy-focused login next to it. Sign in with Apple meets that, so turn it on before submitting.
   - Apple requires revoking Sign in with Apple when someone deletes an account that uses it, which also takes Episodic off their Apple ID. Supabase never receives Apple's tokens, so before deleting, the iPhone app has the person sign in with Apple once more and sends the one-time code to the Feedback Worker (`POST /apple/revoke`, `worker/src/apple.ts`). The Worker swaps it for a refresh token and revokes that. Nothing is stored.
   - The web and Android apps can't sign in with Apple, so deleting such an account there can't revoke it. The app deletes the account and says where to remove Episodic from the Apple ID.
   - The Worker signs its requests to Apple with a Sign in with Apple key. In the Apple Developer account, under Certificates, Identifiers & Profiles → Keys, create a key with Sign in with Apple enabled for the `com.aroncreates.episodic` App ID, and download its .p8 file (Apple offers it only once). Put the key's ID and your Team ID in `APPLE_KEY_ID` and `APPLE_TEAM_ID` in `worker/wrangler.jsonc`, store the key, and deploy:

     ```bash
     cd worker
     npx wrangler secret put APPLE_PRIVATE_KEY < AuthKey_XXXXXXXXXX.p8
     npm run deploy
     ```

   - Until the Worker has all of them, `/apple/revoke` answers 503, and deleting an Apple account on an iPhone stops with an error instead of leaving Episodic on the Apple ID. The app shows Sign in with Apple only when `EXPO_PUBLIC_API_URL` is set, so nobody can make an account that the app can't fully delete.
6. **Passkeys** (`[auth.passkey]` and `[auth.webauthn]`, beta): the relying party ID is `episodic.aroncreates.com`, named "Episodic", with `https://app.episodic.aroncreates.com` as the only origin. Every passkey belongs to that ID, so changing it later makes all existing passkeys stop working. The dashboard has the same settings under Authentication → Passkeys.
   - The dashboard fills the origin in from the site URL, `https://episodic.aroncreates.com`, where the app doesn't run. With that origin, Supabase rejects every new passkey ("Error validating origin" in the auth logs) after the browser has already saved it.
   - CLI 2.119's `supabase config diff` doesn't compare these settings, so check them in the dashboard.
   - A signed-in account adds passkeys under Settings → Account → Passkeys (`src/app/passkeys.tsx`). Signing in with one needs no email address: the browser asks which account to use. Passkeys can't create an account; people sign up another way first.
   - The app shows passkeys only when the project reports `passkeys_enabled` and the browser supports them, so they stay hidden until they're turned on here.
   - Only the web app has them for now. The iPhone and Android apps need a native passkey module and a development build, plus the app's identity on the website: `webcredentials:episodic.aroncreates.com` in Associated Domains with `/.well-known/apple-app-site-association`, and `/.well-known/assetlinks.json` for Android, whose `android:apk-key-hash:…` origin also goes in `rp_origins`.
   - Passkeys from the real project don't work on localhost. The mock (`scripts/mock-supabase.mjs`) has passkey endpoints for testing the screens locally: its relying party ID is `localhost` and it doesn't check signatures, so a stub for `navigator.credentials` in the browser can stand in for the system prompt.
7. **OAuth 2.1 server** (`[auth.oauth_server]`, beta): lets AI agents sign in to use the MCP server (see MCP server). The authorization path `/oauth/consent` is added to the site URL, so Supabase sends people to `https://episodic.aroncreates.com/oauth/consent`, which forwards to the web app's consent screen. Dynamic client registration is on, so any app can register; nothing is shared until the person approves it by name. Agent tokens are read-only in the database (`public.check_request`). Supabase lists registered apps under Authentication → OAuth Apps.

## Checks

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm test
```

```bash
cd worker && npm run typecheck && npm test
```

```bash
cd site && npm test
```

## Health checks

Each Worker with code answers `GET /health` (and `HEAD`) for a status page: https://push.episodic.aroncreates.com/health, https://calendar.episodic.aroncreates.com/health, https://mcp.episodic.aroncreates.com/health, and the Feedback Worker's address once it's deployed. The code is in `worker/src/health.ts`.

```json
{ "status": "degraded", "checks": { "tmdb": { "status": "ok", "critical": true, "latencyMs": 84 }, "tvmaze": { "status": "down", "critical": false, "latencyMs": 3001, "error": "timed out after 3000 ms" } }, "version": "…", "time": "2026-11-03T09:00:00.000Z" }
```

- `ok` and `degraded` answer 200, `down` answers 503. Down means a critical check failed and the Worker can't do its main job; degraded means a feature is broken. Alert on the status code, and show `checks` on the page.
- Checks run in parallel with a 3-second timeout each. Errors are short reasons like `answered 401`; details go to the Worker's logs as `health_check_failed`.
- Each isolate reuses its last result for 15 seconds, so polling more often than that doesn't reach Supabase, TMDB or GitHub. Once a minute is plenty.
- `version` is the deployed version id from the `CF_VERSION_METADATA` binding.

| Worker | Critical | Non-critical |
|---|---|---|
| Feedback (`episodic-api`) | required secrets set, TMDB accepts the token | TVmaze, Supabase answers `calendar_feed`, GitHub repository readable, R2 screenshots bucket |
| `episodic-push` | D1 answers, VAPID key parses | queue no more than 15 minutes behind, `ALERT_JOB_KEY` and `TMDB_READ_TOKEN` set, Supabase accepts the job key, TMDB |
| `episodic-calendar` | Supabase answers `calendar_feed` | |
| `episodic-mcp` | Supabase answers, TMDB accepts the token | |

## Deploying

The repository is private on GitHub (`aronbodogai/episodic`). Pushing to `main` deploys the website, the web app and the Workers through Cloudflare Workers Builds. Each one builds only when its own files change, runs its checks first, and stops without deploying if any fail. GitHub shows each build as a check on the commit.

| Worker | Root directory | Build command | Deploy command | Builds when these change |
|---|---|---|---|---|
| `episodic-site` | `site` | `npm test && node build.mjs --strict` | `npx wrangler deploy` | `site/`, except `app.wrangler.jsonc` |
| `episodic-web` | `site` | `npm ci --prefix ..`, then the app's typecheck, lint, tests and `build:web:release`, each through `npm --prefix ..` | `npx wrangler deploy --config app.wrangler.jsonc` | `src/`, `public/`, `assets/`, the root config files, `scripts/check-web-env.mjs`, `site/app.wrangler.jsonc` and `site/package*.json` |
| `episodic-push` | `worker` | `npm run typecheck && npm test` | `npm run deploy:push` | `worker/` except the calendar and feedback files, and `src/core/push-crypto.ts` |
| `episodic-calendar` | `worker` | `npm run typecheck && npm test` | `npm run deploy:calendar` | `worker/src/calendar.ts`, its config and test, and `worker/package*.json`, `tsconfig.json` and `worker-configuration.d.ts` |
| `episodic-mcp` (to set up) | `worker` | `npm run typecheck && npm test` | `npm run deploy:mcp` | `worker/src/mcp.ts`, `worker/src/health.ts`, its config and test, and `worker/package*.json`, `tsconfig.json` and `worker-configuration.d.ts` |

- The settings live in Cloudflare (each Worker → Settings → Build), not in this repository. Change them there, and keep this table in step.
- `episodic-web` gets its `EXPO_PUBLIC_` values from its build variables, the same values as `.env`. `EXPO_PUBLIC_TMDB_READ_TOKEN` is stored there as a secret. It has to be the whole token, about 240 characters, or the build stops.
- A bad deploy can be undone from the Worker's Deployments tab in Cloudflare, or with `npx wrangler rollback`. The next build from `main` replaces the rollback.
- Builds deploy with Cloudflare's "Workers Builds" API token, which can deploy Workers but can't reach D1. Database changes still go by hand, before pushing the code that needs them: `npx supabase db push` for Supabase, and `npm run migrate:push` in `worker/` for the push database.
- Only `main` builds. Other branches deploy nothing.
- The `npm run deploy…` scripts still deploy from this machine, for example while GitHub is down. The next build from `main` replaces what they deployed.

## Local end-to-end run (web)

Runs the real app in a browser against real TMDB data, with feedback going through the local Worker to a fake GitHub, and accounts going to a fake Supabase Auth. Start the servers in separate terminals (or use `.claude/launch.json`):

```bash
node worker/scripts/mock-github.mjs
```

```bash
cd worker && npm run dev -- --port 8787
```

```bash
node scripts/mock-supabase.mjs
```

```bash
node scripts/start-web-e2e.mjs
```

Then open http://localhost:8081. If 8081 is taken, pass another port, for example `node scripts/start-web-e2e.mjs 8082`. `worker/.dev.vars` (gitignored) holds the local test values. To move a report along, change its issue in the fake GitHub:

```bash
curl -X PATCH http://localhost:9999/repos/local/episodic-feedback/issues/1 -d '{"labels":["planned"]}'
```

The fake Supabase keeps users in memory and doesn't send email. To read a sign-up or password code:

```bash
curl http://localhost:54321/_mail
```

"Continue with Google" opens a fake account chooser on the mock instead of Google. Every mock account has Plus, except emails starting with `free`, so two browser profiles signed in to the same address sync through the mock.

What the web build can't cover: nearby sync, notifications, Sign in with Apple, the iPhone browser sheet for Google and the native file share sheet. Menus and confirmations use native alerts on phones and draw their own dialog on the web (`src/components/menu.web.tsx`).

## Before the App Store

- [ ] Give App Store Connect the website's privacy policy URL (https://episodic.aroncreates.com/privacy) and support URL (https://episodic.aroncreates.com/support). Re-read the privacy policy against the final app first, and redeploy the site if it changes.
- [ ] Fill in the App Store privacy labels: feedback counts as customer support data, diagnostics as diagnostics.
- [ ] Sign in with Apple: give the Feedback Worker its key, deploy it and set `EXPO_PUBLIC_API_URL` (see Accounts → Apple). Then delete a test account on an iPhone and check that Episodic leaves the Apple ID's Sign in with Apple list. Revocation is built but hasn't run against Apple yet.
- [ ] Accounts: verify aroncreates.com in Resend and push the config (see Accounts → Email and password), then remove the development redirect URLs in Supabase. Give App Review a demo email account in App Store Connect.
- [ ] Test nearby sync on two real devices. It needs a development build and hasn't run on hardware yet.
- [ ] Look at the icon and splash screen on an iPhone in a development build. The Liquid Glass icon was written by `scripts/brand.mjs`, not exported from Icon Composer, and hasn't been seen on a device yet.

## Before Google Play

- [ ] Create the app in the Google Play Console (one-time $25 developer fee) for `com.aroncreates.episodic`.
- [ ] Fill in Play's Data safety form like the App Store privacy labels, and add Android to the privacy policy: the location permission is only used to find nearby devices for sync on Android 12 and older, and Android backups to Google include the library.
- [ ] Test reminders, Google sign-in and nearby sync on real Android devices. Nothing has run on Android hardware yet.

## Not built yet

- Plus: in-app purchase.
- Shake to report a bug, and a home screen widget.
- Plex sign in. Plex is built (Settings → Plex and Play on Plex on title pages) but hidden unless `EXPO_PUBLIC_PLEX=1`, because connecting a Plex account doesn't work yet. Start from the `fix/plex-csp` branch (pull request 15): it lets the web app reach plex.tv and `*.plex.direct` and follows Seerr's sign in flow.

## Data sources

This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability is provided by JustWatch.

Episode air times come from the [TVmaze API](https://www.tvmaze.com/api), licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The About screen credits TVmaze and links to it, and so does the website footer. Calendar exports and the calendar feed carry TVmaze's times, so their calendar description credits TVmaze too.
