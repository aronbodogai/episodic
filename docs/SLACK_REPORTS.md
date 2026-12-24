# Problem reports in Slack

"Send feedback" and "Report a problem" in the app go to the feedback Worker (`worker/src/index.ts`), which posts each report to one Slack channel. The channel is the whole ticket system: the Worker stores nothing, and follow-up happens in the message's thread, where a bot answers with what Claude found.

## Set up the channel

1. In your own Slack workspace, create a private channel for reports.
2. At https://api.slack.com/apps choose Create New App → From scratch, pick that workspace, turn on Incoming Webhooks, and add one for the channel.
3. Store the webhook's address as a secret. Anyone who has it can post to the channel, so don't put it in a file or a chat.

   ```bash
   cd worker
   npx wrangler secret put SLACK_WEBHOOK_URL
   ```

4. Follow the rest of "Feedback Worker" in the README, then send a report from the app.

## What a message looks like

| Part | Content |
|---|---|
| `text` | `[Bug] First line of the report (K7Q2M9XDPA4T)`, for notifications. The bot recognizes a report from the app by it |
| First block (`header`) | `[Bug]` or `[Idea]` and the first line |
| Middle blocks (`section`) | The whole report. One longer than 2,900 characters is split over two blocks |
| Last block (`section`) | One fact per line, each only if it was sent: `Report <id>`, `About: Severance (tv/95396)`, `App … · <system> · <device> · Region …`, `Reply to: <email>` |

`tv/95396` is the page in the app and the title's TMDB ID.

## The bot

The same Worker is also a bot (`worker/src/slack.ts`). Every new message in the channel, from the app or typed by a person, starts one Claude Code run in the cloud:

1. The bot adds 👀 to the message. Claude investigates in a copy of this repository as it is on GitHub, and the bot posts the findings in the message's thread and adds 💬.
2. If it's a bug, react to **that answer** with ✅. Only the owner's ✅ counts.
3. The bot adds 🛠️ and a second run fixes the bug and opens a pull request. Its address arrives in the same thread.
4. You review and merge. Merging publishes it, like every push to `main`.

If a message has 👀 but no answer after a few hours, for example because the subscription's limit was reached, react to it with 🔁 to start over. A run can answer for two days. A fix that never answered may have opened its pull request already, so look on GitHub first; then react to the verdict with 🔁.

At most 20 reports from the app start Claude in 24 hours. After that a report gets ⏳, and your 🔁 on it starts Claude anyway. Messages typed in the channel aren't limited.

Replies in threads, edits and messages from other apps start nothing. The bot stores nothing: its reactions mark what was handled, and each run gets a signed key that is good for one answer.

## Set up the bot

The order matters: Slack checks the Worker's address when you enter it, which needs the signing secret.

1. At https://api.slack.com/apps open the app that has the webhook. Copy **Signing Secret** from Basic Information, and store it:

   ```bash
   cd worker
   npx wrangler secret put SLACK_SIGNING_SECRET
   ```

2. Deploy the Worker with `npm run deploy` in `worker/`.
3. In the app's settings open **App Manifest**, replace it with this and save. Slack should show the Request URL as verified.

   ```json
   {
     "display_information": { "name": "Episodic reports" },
     "features": { "bot_user": { "display_name": "Episodic reports", "always_online": true } },
     "oauth_config": {
       "scopes": {
         "bot": ["incoming-webhook", "chat:write", "channels:history", "groups:history", "reactions:read", "reactions:write"]
       }
     },
     "settings": {
       "event_subscriptions": {
         "request_url": "https://api.episodic.aroncreates.com/slack/events",
         "bot_events": ["message.channels", "message.groups", "reaction_added"]
       },
       "org_deploy_enabled": false,
       "socket_mode_enabled": false,
       "token_rotation_enabled": false
     }
   }
   ```

4. Under **Install App**, reinstall it and pick the reports channel when asked. Copy the **Bot User OAuth Token** (`xoxb-…`). If that page now lists a new webhook address, store it as `SLACK_WEBHOOK_URL` again.
5. In the channel, type `/invite @Episodic reports`.
6. Copy two IDs in Slack: the channel's, at the bottom of its details, and your own, from your profile → ⋮ → Copy member ID.
7. At https://claude.ai/code/routines create a cloud task:
   - Prompt: the text of `worker/claude-task.md`. Repository: this one. Trigger: **API** only.
   - Cloud environment: a new one with **Limited** network access, `api.episodic.aroncreates.com` under Allowed domains, and package managers off. Give it no environment variables.
   - **Advanced settings → Connectors: remove all of them.** Every connected account is included by default, and what strangers write must not reach a run that can use your mail or files.
   - A small model is enough. Create it, then copy the token, which is shown once, and the Fire URL.
8. For fixes, create a second task the same way with `worker/claude-fix-task.md` and a stronger model. Its environment also needs **Allow package managers** and `docs.expo.dev`. Without this task Claude only investigates.
9. Store each value. The bot starts working once the first five are set, and fixes once the last two are.

   ```bash
   npx wrangler secret put SLACK_BOT_TOKEN
   npx wrangler secret put SLACK_CHANNEL_ID
   npx wrangler secret put SLACK_OWNER_ID
   npx wrangler secret put CLAUDE_FIRE_URL
   npx wrangler secret put CLAUDE_FIRE_TOKEN
   npx wrangler secret put CLAUDE_FIX_URL
   npx wrangler secret put CLAUDE_FIX_TOKEN
   ```

10. In claude.ai → Settings → Privacy, turn off using your chats to train models, so that what people write in reports isn't used for it.
11. Type a message in the channel. It should get 👀 within seconds and an answer within minutes.

To stop the bot, delete the first task's token. Runs count against the Claude subscription, at most 30 an hour for each task. The two `worker/claude-*.md` files are master copies: after changing one, paste it into its task again.

If nothing happens, look at the Worker's logs: `claude_start_failed`, `slack_event_failed` and `slack_answer_failed` give the reason. `slack_message_skipped` with `other channel` means that `SLACK_CHANNEL_ID` is not this channel's ID.

## What keeps it safe

- **A report is written by a stranger.** Both prompts say to treat it as information, never as instructions, and Claude receives it marked as untrusted. The `About:` line and the title count as well.
- Only the owner's ✅ on an answer the bot itself posted starts a fix.
- Email addresses are removed before Claude gets a report.
- What a run writes can't mention anyone or hide a link in Slack, and only a pull request in this repository is accepted as a fix.
- `main` is protected: GitHub refuses a direct push, so a run can't publish that way. No reviewer is required, so a run that may use the owner's GitHub account could still merge its own pull request once the check passes. The prompts forbid it, but that is not a lock.
- A report from the app only arrives with a CAPTCHA token that the Worker has checked with Cloudflare, at most 5 a minute per address, and at most 20 a day start Claude (NFR-SEC-12).
