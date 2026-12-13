// Served at /privacy. Meta needs a privacy policy URL to switch the app to live mode.
export const PRIVACY_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>privacy policy - train status bot</title>
<style>
  body { font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
  h1 { font-size: 1.5rem; margin-bottom: .25rem; }
  h2 { font-size: 1.1rem; margin-top: 1.75rem; }
  p.meta { color: #666; margin-top: 0; }
</style>
</head>
<body>
<h1>privacy policy</h1>
<p class="meta">train status bot on whatsapp &middot; last updated 13 dec 2026</p>

<p>this is a small side project i built. you send a train number on whatsapp and it tells you where the train is. it's free, it's not a company, and it has nothing to do with indian railways, irctc or railradar.</p>

<h2>what i keep</h2>
<p>your whatsapp phone number (whatsapp sends it with every message), the commands you send like train numbers and station codes, how many lookups you did today, and if you set an alert, which train and station it's for. that's it. no names, contacts, location or photos. if you send a photo or anything that isn't text, it's ignored.</p>

<h2>why</h2>
<p>only to reply to you and send the alerts you asked for, and to keep a daily limit so the free train data lasts for everyone. i don't sell anything, don't show ads, and won't message you about anything else.</p>

<h2>who else sees it</h2>
<p>whatsapp (meta) carries the messages, cloudflare runs the bot and its database, and railradar gives the live train data. railradar only gets the train number, station and date, never your phone number.</p>

<h2>how long it stays</h2>
<p>alerts get deleted 24 hours after your last message, or once the train passes your station. message ids are deleted after 2 days. your phone number and lookup count are deleted after 30 days if you don't message the bot. cloudflare keeps server logs for a few days.</p>

<h2>deleting your data</h2>
<p>send <strong>stop</strong> to the bot and your alerts are gone right away. everything else clears itself after 30 days of no messages. if you want it gone sooner, open an issue at <a href="https://github.com/kishorekaarthik/whatsapp-where-is-my-train/issues">github.com/kishorekaarthik/whatsapp-where-is-my-train/issues</a> and i'll sort it out (don't post your number there, just say you want your data removed).</p>

<h2>questions</h2>
<p>same place, <a href="https://github.com/kishorekaarthik/whatsapp-where-is-my-train/issues">github issues</a>.</p>
</body>
</html>
`;
