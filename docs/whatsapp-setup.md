# WhatsApp Cloud API setup

This guide connects the bot to WhatsApp through Meta's official Cloud API. Meta's
own pages change their layout often. If a button has moved, search the page for
its name.

You will collect five values:

| Value | Where it goes |
|---|---|
| Phone Number ID | `WHATSAPP_PHONE_NUMBER_ID` secret |
| Permanent access token | `WHATSAPP_TOKEN` secret |
| App Secret | `WHATSAPP_APP_SECRET` secret |
| Verify token (you make it up) | `WHATSAPP_VERIFY_TOKEN` secret |
| Your own WhatsApp number | `ALERT_ALLOWLIST` secret |

## 1. Create the Meta app

1. Go to https://developers.facebook.com/apps and click **Create app**.
2. For the use case, choose **Other**, then app type **Business**.
3. Give it a name (e.g. "Train Status Bot") and link it to a Business portfolio.
   If you don't have one, create it when asked.
4. On the app dashboard, find **WhatsApp** and click **Set up**.

## 2. Test number and recipients

1. Open **WhatsApp > API Setup**.
2. Meta gives you a free **test phone number**. Copy its **Phone number ID**.
3. Under **To**, add up to 5 recipient numbers (your own first) and verify each
   one with the code WhatsApp sends.

Until you add a real number (step 7), only these 5 numbers can talk to the bot.

## 3. Permanent access token

The token shown on the API Setup page expires after 24 hours. Make one that
doesn't expire:

1. Go to https://business.facebook.com/settings, then **Users > System users**.
   Click **Add** and create an **Admin** system user.
2. Click **Assign assets**, pick your app, and give it **Full control**.
3. Click **Generate new token**, pick your app, set expiry to **Never**, and tick:
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`
4. Copy the token. Meta only shows it once.

## 4. App Secret and verify token

1. In the app dashboard, go to **App settings > Basic** and click **Show** next to
   **App secret**. Copy it. The bot uses it to check that webhook calls really
   come from Meta.
2. Make up a verify token, any random string, e.g. the output of
   `node -e "console.log(crypto.randomUUID())"`.

## 5. Deploy the Worker

Follow **Deploy** in the README. When you get to `wrangler secret put`, paste the
values from steps 2–4. For `ALERT_ALLOWLIST`, enter your own number in
international form without `+` (e.g. `919876543210`). It's a secret so your
number stays out of the public repo.

Your webhook URL is `https://train-status-bot.<your-subdomain>.workers.dev/webhook`.

## 6. Connect the webhook

1. In the app dashboard, open **WhatsApp > Configuration**.
2. Under **Webhook**, click **Edit**:
   - **Callback URL**: your webhook URL from step 5
   - **Verify token**: the same string you made up in step 4
3. Click **Verify and save**. Meta calls the Worker, and the Worker answers if
   the token matches.
4. Under **Webhook fields**, click **Manage** and **Subscribe** to `messages`.

Test it by sending `12627` from one of your verified recipient numbers to the test
number. You should get a status reply within a few seconds. If nothing comes, run
`npx wrangler tail` while you send the message and check the logs.

## 7. Later: a real number for real users

- You need a phone number (SIM) that is **not** already registered on WhatsApp.
- In **WhatsApp > API Setup**, click **Add phone number**, verify it by SMS or
  call, and set a display name. Meta reviews the display name.
- Update the `WHATSAPP_PHONE_NUMBER_ID` secret to the new number's ID.
- Users message first, so replies stay in WhatsApp's free service window. The bot
  never sends paid template messages.

## Before sharing the bot widely

- **RailRadar terms:** the free plan is described as "personal projects.
  Non-commercial use." Email contact@railradar.in to confirm a free public bot is
  fine.
- **Rotate the RailRadar key** on the RailRadar dashboard, then run
  `npx wrangler secret put RAILRADAR_API_KEY` with the new one.
