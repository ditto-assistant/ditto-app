# Connect your Telegram bot to an agent

Use a dedicated bot for private, read-only questions. This connection is independent of your personal Telegram account. Connecting a bot needs a plan with paid chat connections. You can disconnect after a plan change.

1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`. Choose a name and username. Keep group privacy enabled. The bot needs no administrator rights. Stop any existing polling service. If a webhook is already configured, disconnect it at the other service first.
2. In Ditto, switch to a Space you own. Under **Settings → Secrets → Add a secret**, select **Telegram bot**. Give it a unique name, paste the full token into the masked field and confirm the vault request. Never put a token into chat, a screenshot or a support ticket. Ditto checks the bot identity with Telegram before saving.
3. Choose **Manage bot**, select an active Ditto agent and optionally enable group help. Check the displayed bot username. **Connect bot** authorizes webhook delivery. Repeat with a separate secret for each bot.
4. In a private Telegram chat with that exact bot, send `/start`. Enter the code from your own chat in Ditto within five minutes and select **Confirm pairing**. Never accept a forwarded code. Only this Telegram account can ask questions.
5. Choose **Send test**. Once the test arrives, ask a question about something in the selected agent's main thread. Only that thread supplies context. Telegram carries your question and answer. Use Ditto for actions and approval decisions.

## Groups

With group help enabled, add the bot as an ordinary member. Start a message with its @username or send `/help@YourBotUsername`. Everyone sees the same help text. Group messages never run an agent or retrieve memories. Ordinary messages are ignored.

## Recovery

- **No code** — unblock the bot, verify its username and retry after five minutes. **Refresh status** checks the webhook. **Reconnect and reset pairing** invalidates the old pairing. Send a fresh private `/start`.
- **No answer** — check the plan, balance, agent and Space access. Only recent, original text messages from the paired account are accepted. A failed delivery may require sending the question again.
- **Change agents or group settings** — disconnect, then connect again with the new choices.
- **Rotate a token** — use BotFather to revoke and replace the token for the same bot. In Secrets choose **Rotate token**, save the replacement and reconnect. A different bot needs its own entry.
- **Remove a bot** — disconnect in Ditto before deleting the secret. Disconnect stops local routing and removes the matching webhook when reachable. If Telegram is unavailable or the secret was already deleted, revoke the old token with BotFather and check webhook settings before reuse.
