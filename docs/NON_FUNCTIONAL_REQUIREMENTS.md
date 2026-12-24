# Episodic non-functional requirements

Draft for review, 2026-12-22. It adapts the requirements of the party game template and AnalyzeForever to this project and adds new ones. Shared requirements keep their IDs, so gaps in the numbering are requirements that do not apply (see [Left out](#left-out)).

- **Scope:** the Expo app on iPhone, iPad, Android and the web; the feedback, push and calendar Workers; the Supabase project; the website.
- **Origin:** *Template* and *AnalyzeForever* name the source, reworded where needed. *New* means it was written for this project.
- **Status** is from a code read, the checks, the live web app and a local run of the changed app, all on 2026-12-22: *Met*, *Partly*, *Gap* or *Not checked*. Update it when the work is done.
- **The library comes first.** Requirements for keeping the library, privacy and security are firm. Speed and size targets are guides.
- Targets marked † are proposed starting values that need the owner's agreement.

## The library is safe

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-REL-1 | Merges agree | The same records give the same library on every device, in any order | Merge tests | Template | Met: `merge.test.ts`, `cloud.test.ts` |
| NFR-REL-4 | Changes survive | A change is in the local database before the screen shows it as done; closing the app right after loses nothing | Mark an episode, kill the app, reopen | Template | Not checked |
| NFR-REL-5 | Interrupted upgrades | A database upgrade that stops halfway continues or starts over at the next launch | Test that stops `migrateDb` before each step and runs it again | New | Met: `migrations.test.ts` stops an upgrade before every statement; libraries that an earlier release left stuck open again |
| NFR-REL-10 | Upgrades from every version | Upgrading from each earlier database version keeps the library | Test with a database of each version | New | Met: `migrations.test.ts` upgrades from each version with a title in the library |
| NFR-REL-11 | Browser keeps the library | The web app asks the browser for persistent storage and tells people without cloud sync to keep a backup | `navigator.storage.persisted()` | New | Partly: asked after the first change, and Settings → Export data has the reminder. Whether a browser agrees is up to the browser; the test browser had not |
| NFR-REL-12 | Backups round-trip | A backup restores the same titles, episodes, ratings and dates; damaged entries are skipped and counted | Backup tests | New | Met: `backup.test.ts`; the import screen shows the skipped count |
| NFR-REL-3 | Sync recovers | After a lost connection, sync catches up within 2 minutes without duplicates or lost changes | Two browser profiles, one offline for a while | Template | Partly: built to retry every minute; not tried end to end for this document |
| NFR-REL-7 | Bad input | Backups, nearby messages and Worker requests are validated; bad input changes nothing | Tests with malformed input | Template | Partly: these are checked; TMDB, TVmaze and Wikidata answers are not |

## Accurate information

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-DATA-1 | Right local day | Every screen, reminder and calendar uses the same rule for the day an episode airs | `airtime.test.ts`; one US evening show viewed from Europe | New | Met in code and tests |
| NFR-DATA-3 | Missing is not zero | Unknown dates, runtimes and ratings read as unknown, never as 0 or a guess | Open a title with missing data on each screen | AnalyzeForever | Not checked |
| NFR-DATA-4 | Fresh information | Tracked titles refresh when older than 12 hours; if refreshing keeps failing, the app says how old the information is | Go offline for a day, open Upcoming | AnalyzeForever | Partly: refreshes; failures are silent in `bootstrap.tsx` |
| NFR-DATA-2 | Guesses are labelled | Uncertain import matches are listed to check before anything is added | Import a file with movies without a year | AnalyzeForever | Met in code |

## Outside services

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-EXT-1 | Rate limits | Each service's limit is respected; after a 429 the app waits, retries at most 3 times, then says so | Simulate 429s | AnalyzeForever | Met in code for TMDB and TVmaze |
| NFR-EXT-2 | Stalled requests | Every outgoing request ends within 15 s† and offers a retry | Block a request | AnalyzeForever | Met in code: 15 s, or 30 s for sign-in, sync and sending a report; the Workers give up after 10 s. `code-rules.mjs` refuses a plain `fetch` in the app |
| NFR-EXT-3 | Optional services can fail | Without TVmaze, Wikidata, Supabase or our Workers, the library, search and reminders on phones still work | Block each in turn | AnalyzeForever | Met in code |
| NFR-EXT-4 | Works offline | With no connection, the installed phone apps open and show Up next, Upcoming and the library, and accept changes | Airplane mode | Template | Not checked. The web app needs a connection to load, because its service worker only handles notifications |

## Performance and capacity

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-PERF-3 | First load on the web | Usable in ≤ 3 s on a mid-range phone; JavaScript ≤ 400 KB gzip† as a guide | Size report in the quality gate; browser performance panel | Template (300 KB) | Partly: 491 KB gzip for the first page, down from 613, plus about 1 to 58 KB per screen. What is left is mostly React, the router and Supabase. Time on a phone not measured |
| NFR-PERF-8 | Phone launch | The library is visible ≤ 2 s† after a cold start | Stopwatch on real phones | New | Not checked |
| NFR-PERF-9 | Repeat visits | Files with a hash in their name are cached for a year | Response headers | New | Met in the local production build; check the live headers after the deploy |
| NFR-PERF-4 | Smooth lists | Library and search scroll without visible stutter on a mid-range phone; animations honour the system's reduced-motion setting | Real phone, both settings | Template | Not checked; no code handles reduced motion |
| NFR-CAP-1 | Large libraries | All targets hold with 1,000 titles and 15,000 watched episodes† | Import a generated library | Template | Not checked; an 11,000-episode import has worked |
| NFR-CAP-4 | Stored data per account | `sync_push` and the calendar refuse unreasonable sizes with a clear error | Push an oversized library | Template | Partly: calendars are capped at 2 MB; synced rows and text lengths are not |
| NFR-CAP-6 | Free plan limits | Known limits (50 requests per Worker run, 30 account emails an hour, 100 a day at Resend) are written down and reviewed before a launch | Review before launch | New | Partly: written down; nothing warns when one is close |

## Security and privacy

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-SEC-1 | Only your own data | An account can read and change only its own rows, and only with Plus | Tests as a second user, a free user and signed out, against a local Supabase | Template | Partly: row level security is on every table; there are no tests |
| NFR-SEC-3 | Tokens | Links that grant access hold ≥ 122 random bits and can be replaced; sign-in uses PKCE; phones keep the session in the system keychain | Code review | Template | Met in code: the session is in the keychain on iOS and encrypted with the Keystore on Android (`session-storage.ts`, tested). Not tried on a device |
| NFR-SEC-5 | Secrets | Only in ignored files or in Cloudflare, Supabase and EAS secrets | Secret scan locally and in CI | Template | Met: `npm run check` scans the files, and every pull request does too; a scan of the full Git history on 2026-12-22 found none |
| NFR-SEC-6 | Personal data | The privacy policy matches what the app does. No trackers in the phone apps. The free library never leaves the device unless its owner moves it | Compare the policy with the network traffic before each release | Template | Met on paper: the policy covers Android, Slack and Claude. Compare it with real traffic before a release |
| NFR-SEC-7 | Spam limits | Every public endpoint that writes is limited per address: 5 reports, 5 Apple revocations and 30 schedule changes a minute | Worker tests | Template | Met in code |
| NFR-SEC-12 | Protected report form | `POST /feedback` refuses a report without proof that it comes from the app or a person: a CAPTCHA (Turnstile) on the web and an equal check in the phone apps, verified by the Worker. No client can skip it by claiming to be another platform. Reports that start Claude are also capped per day, whatever address they come from | Send a report with no token, a wrong one and a used one: each gets a 403, and nothing reaches Slack | AnalyzeForever, adapted | Built 2026-12-24: Turnstile on the web form, which the phone apps open too, and at most 20 reports a day start Claude. Worker tests cover missing, wrong and used tokens. Not tried on a phone |
| NFR-SEC-8 | Content security policy | The web app and website may only reach the hosts they need | Response headers | AnalyzeForever | Met: checked on the live sites |
| NFR-SEC-9 | Outside text | Text from services, imports and people is never rendered as HTML | Search check in the quality gate | AnalyzeForever | Met: `code-rules.mjs` checks it |
| NFR-SEC-10 | Vulnerable packages | No known high or critical vulnerability in code that ships to people or runs on a server; build-tool findings are reviewed monthly† | `npm audit` | New | Partly: the critical one is gone and the Workers and website report none. One high ships: `decode-uri-component` through `expo-router`, where a crafted link can freeze the tab of the person who opens it; the fix comes with Expo SDK 58. The rest are build tools (`plist`, `minimatch` and packages that use them) |
| NFR-SEC-11 | Account deletion | Deleting an account removes everything stored with it, including the Apple link | Delete a test account per sign-in method | New | Partly: tables cascade; Apple revocation has not run against Apple |

## Usability and accessibility

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-UX-1 | Screen sizes | 360 px phones to 1920 px desktops, and iPad in both directions; no sideways scrolling | Emulate 360, 768, 1440 and 1920 px | Template | Partly: twelve screens fit at 360 px and the show page at 1440 px; other sizes and iPad not checked |
| NFR-UX-2 | Accessibility | WCAG 2.2 AA contrast; the web app works by keyboard; VoiceOver and TalkBack can use every screen; state is never shown by colour alone | axe scan, keyboard pass, one screen reader pass per platform | Template | Partly: all theme colours pass 4.5:1 and images are named or marked as decoration; no keyboard or screen reader pass |
| NFR-UX-6 | Touch targets | ≥ 44×44 pt including the invisible press area (48×48 dp on Android) | Measure in the browser | Template | Met on the twelve screens measured in the browser at 360 px; not measured on phones |
| NFR-UX-12 | Large text | Every screen stays usable at the largest standard text size on iOS and Android | Change the system text size | New | Not checked |
| NFR-UX-3 | Design system | Colours, spacing and type come from `theme.ts` and `ui.tsx`, in light and dark mode | Visual review in both | Template | Partly: tokens exist; no written design guide |
| NFR-UX-4 | Onboarding | A new person tracks a first show within 2 minutes, without an account | Watch one new person | Template | Not checked |
| NFR-UX-5 | Dialogs | Every dialog closes with its button, Escape and a click outside | Manual check | Template | Met in code for the web dialog |
| NFR-UX-7 | Favicon | Legible on light and dark tabs | Look at both | Template | Not checked |
| NFR-L10N-5 | Dates and numbers | Text is English; dates, times and numbers follow the device's locale | Formatter tests in two locales | Template | Partly: times follow the device's clock style too; no tests |

## Maintainability

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-MNT-1 | Type safety | `strict` with `noUncheckedIndexedAccess` | `tsc` for the app and Workers | Template | Partly: `strict` passes; the second option gives 93 errors in the app and 3 in the Workers |
| NFR-MNT-2 | Pure core | Code in `src/core` does no network or storage access, and takes the time as an input | Search check in the quality gate | Template | Met: `code-rules.mjs` checks network, storage and imports, but not the time |
| NFR-MNT-5 | Decisions written down | Every trade-off gets a dated line in `DECISIONS.md` | Review before each release | Template | Gap: reasons are spread over the README and comments |
| NFR-MNT-6 | Dependencies | Exact versions in the lockfiles; installs use `npm ci` | `npm ci` on a clean clone | Template | Met: the README and CI use `npm ci` |

## Environment and hosting

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-ENV-1 | Toolchain | Setup in ≤ 15 minutes; Node pinned in `.nvmrc` and `engines` | Clean machine | Template | Partly: Node is pinned; setup time on a clean machine not measured |
| NFR-ENV-3 | Same runtime as production | Worker tests run in Cloudflare's runtime | Worker tests | Template | Gap: they run in Node with stand-ins, so D1 is untested |
| NFR-ENV-5 | Platforms | Latest two versions of Chrome, Safari, Firefox and Edge; latest two major versions of iOS and Android† | Smoke test on each | Template | Partly: only Chromium has been checked, according to the README; nothing has run on Android hardware |
| NFR-ENV-7 | Hosting | All addresses use custom domains with valid certificates; `workers_dev` is off | Open each after a deploy | Template | Met: all five Workers use custom domains and have `workers_dev` off |
| NFR-ENV-9 | Database changes and deploys | Code that needs a database change cannot go live before the change | The build compares applied and expected migrations | New | Gap: depends on remembering the order |

## Diagnostics and user reports

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-OBS-1 | Structured logs | One JSON line per event; no tokens, addresses or personal text | Read the logs | Template | Met in code |
| NFR-OBS-3 | Errors | An uncaught error shows a message, a code and a way to recover, in a release build | Throw a test error in a release build | Template | Met: checked in the production web build by removing a screen's file; not on phones |
| NFR-OBS-4 | Health and alerts | Each Worker has `/health`, and an outage reaches the owner within 10 minutes† | Break a dependency on purpose | Template | Partly: push and calendar answer `ok` live; whether anything watches them is not known |
| NFR-OBS-5 | Crash reports | Crashes in released phone apps are visible to the owner, without personal data | Crash a test build | New | Partly: Apple and Google collect some; nothing of our own |
| NFR-REP-1 | Report where it happens | "Report a problem" is also on show and movie pages, and carries the title, screen and app version | Send one and reproduce it from the report alone | AnalyzeForever | Built and live for the web app; the phone apps hide it until `EXPO_PUBLIC_API_URL` is set in EAS |
| NFR-REP-2 | Reports are not lost | A report that cannot be sent stays on the device and can be sent again | Send while offline | AnalyzeForever | Met: the text is kept until it is sent, also after closing the form |
| NFR-REP-6 | A person decides | Reports go to a private Slack channel, where a bot has Claude look into them; nothing changes the app without a reviewed pull request | Review access | AnalyzeForever | Partly: the bot is live and investigates reports; fixes are not set up. Since 2026-12-24 `main` only takes pull requests whose check passes, but no reviewer is required, so not merging its own work is an instruction to Claude, not a lock (`SLACK_REPORTS.md`) |

## Agent access (when the MCP server ships)

The MCP server is still a draft, [pull request 27](https://github.com/aronbodogai/episodic/pull/27). These apply before it is merged; its status comes from its description only.

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-MCP-3 | Same limits as the app | An agent sees only its user's data, read-only, enforced by the database | Tests with an agent token | Template | Built; not tried against the real Supabase sign-in |
| NFR-MCP-6 | Latency | Tool calls p95 ≤ 1 s† | Timed run | Template | Not checked |
| NFR-MCP-7 | Rate limit | ≤ 60 calls per minute per account† | Test that exceeds it | Template | Not mentioned in the pull request |

## Licences

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-LIC-3 | Data sources | TMDB, JustWatch and TVmaze are credited as their terms ask; a TMDB commercial licence is in place before charging for Plus | Review before each release | AnalyzeForever | Met for a free app |
| NFR-LIC-4 | Library licences | Every shipped package allows redistribution and is listed in `THIRD_PARTY.md` | Script in the quality gate | Template | Met: `docs/THIRD_PARTY.md`, checked by `npm run check` |

## Quality gate and definition of done

| ID | Requirement | Target | Check | Origin | Status |
| --- | --- | --- | --- | --- | --- |
| NFR-DONE-4 | One quality gate | `npm run check` runs everything at once in ≤ 3 minutes, locally and on every pull request | CI status on the pull request | Template | Built: about 15 s on the development computer, and CI runs it on pull requests. |
| NFR-DONE-1 | Credentials checked | A script reports missing values and secrets, never their contents | Script output | Template | Partly: the web build and `/health` report missing values; nothing covers EAS |
| NFR-DONE-2 | Tried in the real app | Changes to screens are tried in the web app at phone and desktop width; native features on a real device | Note in the pull request | Template | New |
| NFR-DONE-5 | Main flow tested | A browser test adds a show, marks an episode, exports, clears and imports | Test in the gate | Template | Gap: the local mocks exist, no automatic test |

`npm run check` covers: typecheck, lint and tests of the app; typecheck and tests of the Workers; website tests; web build with a size report; the search checks; the licence list; and the secret scan.

GitHub enforces it: `main` only takes pull requests that are up to date and whose `check` job passes, also from the owner.

## Smoke test

1. Open the app as a guest, add a show and mark an episode as watched.
2. Close and reopen the app: the change is still there.
3. Check Upcoming, turn on a reminder and send a test notification.
4. Export a backup and import it in another browser or device.
5. With a Plus account on two devices, change something on one and see it on the other.
6. Turn off the connection: the library still shows on a phone, and changes sync later.
7. Send a problem report and check that it arrives.

## Left out

- **From the party game template:** rooms, seats, TVs, timers, bots, narration, the animated walkthrough, translations, seeded randomness and offline LAN play. There is no multiplayer game here, and the app is in English only.
- **From AnalyzeForever:** Warcraft Logs access, the 3D replay and game data.
