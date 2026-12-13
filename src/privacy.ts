// Served at /privacy. Required by Meta to switch the WhatsApp app to Live mode.
export const PRIVACY_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy Policy - WhatsApp Train Status Bot</title>
<style>
  body { font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
  h1 { font-size: 1.6rem; margin-bottom: .25rem; }
  h2 { font-size: 1.15rem; margin-top: 2rem; }
  p.meta { color: #666; margin-top: 0; }
  li { margin: .25rem 0; }
</style>
</head>
<body>
<h1>Privacy Policy</h1>
<p class="meta">WhatsApp Train Status Bot &middot; Last updated 13 December 2026</p>

<p>This bot replies to WhatsApp messages with live Indian train running status. It is a free personal project, not a commercial service, and it is not affiliated with Indian Railways, IRCTC, CRIS or RailRadar.</p>

<h2>What we collect</h2>
<ul>
  <li>Your WhatsApp phone number, which WhatsApp sends with every message.</li>
  <li>The text of the commands you send (train numbers, station codes, dates).</li>
  <li>How many lookups you made today, used to share a limited free data quota fairly.</li>
  <li>If you set an alert: the train, run date and station you asked about.</li>
</ul>
<p>We do not collect your name, contacts, location, photos or any other WhatsApp data. Non-text messages are not stored.</p>

<h2>How we use it</h2>
<ul>
  <li>To reply to your message and to send the late-running alerts you asked for.</li>
  <li>To enforce daily usage limits.</li>
</ul>
<p>We never sell your data, use it for advertising, or message you about anything other than the train you asked about.</p>

<h2>Who else handles it</h2>
<ul>
  <li><strong>Meta (WhatsApp)</strong> delivers messages between you and the bot.</li>
  <li><strong>Cloudflare</strong> hosts the bot and its database.</li>
  <li><strong>RailRadar</strong> provides the live train data. Only train numbers, station codes and dates are sent to RailRadar, never your phone number.</li>
</ul>

<h2>How long we keep it</h2>
<ul>
  <li>Alerts end automatically 24 hours after your last message, or when the train passes your station, and are then deleted.</li>
  <li>Message IDs (used to avoid duplicate replies) are deleted after 2 days.</li>
  <li>Your phone number and lookup count are deleted after 30 days without a message from you.</li>
  <li>Server logs are kept by Cloudflare for a few days.</li>
</ul>

<h2>Data deletion</h2>
<p>Send <strong>stop</strong> to the bot to delete your alerts immediately. Everything else is deleted automatically after 30 days of inactivity. To ask for earlier deletion, open an issue at <a href="https://github.com/kishorekaarthik/whatsapp-where-is-my-train/issues">github.com/kishorekaarthik/whatsapp-where-is-my-train/issues</a> (do not include your phone number publicly; say you would like to be contacted).</p>

<h2>Contact</h2>
<p>Questions about this policy: <a href="https://github.com/kishorekaarthik/whatsapp-where-is-my-train/issues">open an issue on GitHub</a>.</p>
</body>
</html>
`;
