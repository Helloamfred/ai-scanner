# AI Scanner: subscription website for trading signals

A full-stack app: **React** (Vite) frontend, **Node.js/Express** API, **PostgreSQL** database.

The website sells access to your signals. People sign up, pay (M-Pesa, crypto or card), then choose
where to receive signals: your **private Telegram channel**, your **Discord server**, or both. The site
adds them automatically, only lets in the person who paid, and removes them when their plan ends.

The signals come from **Trade Desk**, the scanner built into the admin console: it reads Deriv market
data, scores every market against your strategy checklist, and publishes the setups that pass, with
entry, stop loss and three targets, to subscribers, the channels and auto-trading.

There are two kinds of sign-in, on computers and phones alike:

| | Who | Where they land |
|---|---|---|
| **Subscriber** | anyone who signs up at `/signup` or `/login` | sign-up → pay → device lock → channels → **My subscription** (live signal cards, sessions, auto-trading, billing) |
| **Admin** | verified accounts in `ADMIN_EMAILS` (or granted with `npm run admin:grant`) | `/admin/login` → **Admin console** (Trade Desk + subscribers + reviews). No paywall, no device lock. |

The site installs like an app on phones (Android: Chrome menu, then **Install app**; iPhone: Safari Share, then
**Add to Home Screen**). On phones both the subscriber dashboard and the admin console use a bottom tab bar.

## Admin console (Trade Desk)

Open `/admin/login`. The console has a sidebar on computers and bottom tabs on phones:

- **Desk**: market mood (EMA/RSI/MACD on 15m, 1h and 4h), live signals, trading sessions, watchlist, plus subscribers, revenue and reviews at a glance.
- **Signals**: every desk signal with entry, stop, TP1–TP3, live R, and whether it's published. Gold gets its own section.
- **Scanner**: markets to scan, the auto-scan timer, the strategy checklist (write it in plain words; with a Claude key the AI builds the rules), and stops and targets.
- **Fast trader**: Deriv Even/Odd and Multipliers on paper, demo or real money, with session limits. For the admin's own Deriv account.
- **Review**: what wins and loses by setup, market, side and session, why losses happened, and one-tap fixes (with undo).
- **Subscribers**: search and filter everyone; open one to add days, reset their device lock, end a plan, sign them out everywhere, or make them an admin.
- **Reviews**: publish or hide subscriber reviews before they appear on the website.
- **Settings**: publishing mode, Deriv account, Claude key, and the optional MT5 bridge for your own MT5.

**Publishing.** In *Automatic* mode (the default) every signal the scanner creates is published as soon as it's
live: it appears on subscribers' dashboards, posts in the Telegram channel and Discord `#signals`
(`DISCORD_SIGNALS_CHANNEL_ID`), and creates trade requests for subscribers who turned on auto-trading.
When TP1 is hit the desk moves the stop to entry and posts a follow-up under the original message; when the
signal closes, the result (win, loss, breakeven or expired, in R) goes to the public track record.
*I approve each* waits for you to press **Publish to subscribers** on a signal; *Off* publishes nothing.

**Phone and computer at the same time.** The desk's strategy, settings and signal book are saved on the server,
so every admin device sees the same desk. Only one device runs the automatic scan (the green bar says which); the
others follow its signals. Press **Run it here** to move it, and if that device closes, the next open one takes over
within about a minute and a half. **Keep one admin tab open** (a spare laptop or a phone on a charger) so the scanner keeps
running: it scans in the browser, using Deriv's free public market data.

**Secrets.** Your Deriv token, Claude key and MT5 bridge bot token are stored for your admin account only,
encrypted with `ENCRYPTION_KEY`. The Claude key powers "Build rules with AI" and the AI review; without one the
built-in reader and review rules are used.

### Make someone an admin

```bash
# Either list them in .env (they become admin as soon as their email is verified):
ADMIN_EMAILS=you@example.com,partner@example.com
# or grant an existing account:
npm run admin:grant -- you@example.com
npm run admin:grant -- you@example.com --remove
```

Admins can also promote verified users from **Subscribers**. An admin can't remove their own access, and people
listed in `ADMIN_EMAILS` stay admins until you take them out of the list.

## Signal delivery: Telegram and Discord

### How it protects your channel
- **Telegram:** the subscriber presses *Connect Telegram* and our bot opens with a one-time code that
  links their Telegram account to their subscription. The bot then sends a personal join link. That link
  creates a *join request*, and the bot approves it only for the linked account. Anyone else using a
  forwarded link is declined automatically.
- **Discord:** the subscriber signs in with Discord, and the bot adds them to your server with the
  **Subscriber** role that unlocks your signal channels.
- **Plan ends:** every 10 minutes the server removes expired subscribers from the Telegram channel (they
  can rejoin after renewing) and takes away the Discord role.
- One Telegram/Discord account can't be used for two subscriptions, and a subscriber can switch to a
  different account from their subscription page. The old account loses access.

### Set up Telegram (about 5 minutes)
1. Message **@BotFather** → `/newbot`. Copy the token into `TELEGRAM_BOT_TOKEN` and the bot's username into `TELEGRAM_BOT_USERNAME`.
2. Make sure your signals channel or group is **private**.
3. Add the bot as an **administrator** with **Invite users via link** and **Ban users** turned on.
4. Get the chat id (looks like `-1001234567890`): forward a message from the channel to a bot such as
   @userinfobot, or use `https://api.telegram.org/bot<token>/getUpdates` after posting in it. Put it in `TELEGRAM_CHAT_ID`.
5. Set `TELEGRAM_WEBHOOK_SECRET` to a random string (letters, numbers, `_`, `-`).
6. Deploy. On startup the server registers its webhook (`{APP_URL}/api/delivery/telegram/webhook`)
   with Telegram. This needs a public **https** URL.

Keep posting signals in the channel exactly as you do now. The website only controls who gets in.

### Set up Discord (about 10 minutes)
1. At [discord.com/developers](https://discord.com/developers/applications), create an application.
   Copy the **Client ID** and **Client Secret** into `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET`.
2. **OAuth2 → Redirects:** add `{APP_URL}/api/delivery/discord/callback`.
3. **Bot:** create the bot and copy its token into `DISCORD_BOT_TOKEN`. Invite it to your server with the
   **Manage Roles** and **Create Instant Invite** permissions.
4. Create a **Subscriber** role and give it access to your signal channels. Hide those channels from
   `@everyone`. Drag the bot's role **above** Subscriber, or it can't assign it.
5. Turn on Developer Mode in Discord, then right-click to copy the **server id** (`DISCORD_GUILD_ID`) and **role id** (`DISCORD_ROLE_ID`).

## Auto-trading: placing signals on subscribers' accounts

Subscribers connect a broker by its **account ID** on the **Brokers** tab:

| Broker | What they enter | How the trade is placed |
|---|---|---|
| **Deriv** | Account ID (`CR1234567`, demo `VRTC…`) + an API token with Read and Trade | Multipliers contract with stop-loss and take-profit amounts worked out from the signal's prices. Every desk market, synthetic indices included. |
| **Exness, IC Markets, XM, Pepperstone, HFM, Deriv MT5, any MT4/MT5 broker** | Account number (MT login) + server | MetaApi; the subscriber types only the trading password, on MetaApi's page |
| **OANDA** | Account ID + API token | OANDA v20 market order |
| **Paper** | nothing | simulated fill, to try the flow |

Then, per account:

- **Ask me each time** (default): each signal gets **Place trade / Skip** buttons on its card on the dashboard,
  in Telegram and in Discord. Pressing **Place trade** sends the order to the broker straight away. The first
  answer wins; unanswered requests expire after `TRADE_APPROVAL_MINUTES`, and so do requests whose signal closed.
- **Place automatically**: no button to press, but every setting below still applies.
- **Settings**: lot size (or stake and multiplier on Deriv), which target to close at (**TP1, TP2 or TP3**),
  maximum open trades, which markets, the broker's symbol ending (`EURUSDm`, `EURUSD.pro`), and "only
  signals with a stop loss" (on by default). Markets a broker doesn't offer (synthetic indices on a regular
  MT broker) are marked "Not sent" with the reason instead of failing at the broker.

Orders are market orders with the signal's stop loss and the chosen take profit. Everything (placed, failed,
skipped, expired, blocked by rules) is in the subscriber's execution history.

**Safety built in**
- Auto-execution is **off** until the subscriber links an account, ticks three risk statements, and switches it on.
- **MetaTrader passwords never touch your server.** The account is created in MetaApi without
  credentials, and the subscriber types them on MetaApi's own secure page.
- Deriv and OANDA API tokens are verified first (for Deriv: the token must belong to the account ID typed and
  have the Trade scope), then stored **AES-256-GCM encrypted** (`ENCRYPTION_KEY`). Subscribers can delete the
  token on Deriv or OANDA at any time to cut access.
- Deriv trading needs `DERIV_APP_ID` (register an app at api.deriv.com; `1089` works for testing) and Node.js 22.
- Approve buttons only work for the owner: the Telegram callback must come from their linked Telegram
  account, and Discord clicks are signature-checked (Ed25519) and matched to their Discord account.
- A request can only be decided once (double taps don't place two orders), and only while the plan is active.

**How it's triggered:** when your scanner logs a signal (`POST /api/admin/signals`), the API creates a
trade request for every subscriber with auto-execution on whose rules allow that pair. Nothing changes
in your pipeline.

### Set up MetaApi (MT4/MT5)
1. Create an account at [metaapi.cloud](https://metaapi.cloud) and generate an API token (`METAAPI_TOKEN`).
2. Set `METAAPI_REGION` (default `new-york`; pick the one closest to most brokers you serve).
3. MetaApi bills per connected account. Check their pricing and decide whether to include it in your plans.

### OANDA
Generate a 64-character `ENCRYPTION_KEY` (`openssl rand -hex 32`) and keep it safe. Subscribers paste
their own account ID and API token, choosing Practice or Live.

### Discord approve buttons
In the Discord developer portal, set **Interactions Endpoint URL** to
`{APP_URL}/api/delivery/discord/interactions` and copy the **Public Key** into `DISCORD_PUBLIC_KEY`.

### Before you offer this
Placing trades on clients' accounts, even with their approval, may count as a regulated activity
(investment advice, portfolio management or operating a trading platform), depending on where you and
your customers are. In Kenya that's the Capital Markets Authority. Get legal advice and the right
licence before switching it on for real money. Until then, keep it on paper or practice accounts.

## Free signals and code-locked trades (anti-sharing)

Every signal gets a **reward ratio**: the distance to its first target divided by the distance to its stop.

- **Under 2R: free.** Subscribers see every level (direction, entry, stop, targets) in the dashboard and the channels, and can press **Place trade** as before.
- **2R and up: code-locked.** While the signal is open, its direction and levels are never sent to subscribers: not in the dashboard, the channel post (a teaser with the market and reward only), or follow-ups (no stop prices). Each subscriber gets a **personal trade code** such as `AIS-7KQ3-9XPM-T4WD`, by Telegram/Discord DM and on the signal's card. Pasting it in the dashboard places the trade on their own broker with the stop and target set. Once the signal closes, its levels appear in Results and the public track record as normal.

A code only works for the account it was made for, on that account's activated device, once, and only while the signal is open. 60 random bits; stored hashed for lookups and encrypted so the owner can view it again. A device change replaces the code. If another account pastes it, nothing is placed, and the attempt is recorded: admins see **Shared codes N×** on that subscriber in **Admin → Subscribers**, with who tried and when. Code-locked signals never create automatic trade requests, so even "automatic" accounts need the code. Change the threshold with `PREMIUM_MIN_RR` (default `2`).

## Intro pages

First-time visitors to sign-in or sign-up see a three-page intro (`/welcome`): how signals arrive, free trades, and code-locked trades. It can be swiped, used with the arrow keys or skipped, and is shown once per browser. "See how it works" on the sign-in page opens it again.

## Sign-in security: social confirmation and two-factor

**Google, Facebook and Apple.** One tap connects (or creates) the account. On a browser we haven't seen before, the user lands on **Check your inbox** and we email a *Confirm sign-in* message with a button and a 6-digit code. The button opens `/login/confirm`, which needs a press (a POST), so email link scanners can't sign anyone in. Confirming on a phone moves the original tab on by itself (it checks every 3 seconds). A confirmed browser is trusted for 30 days. If the provider didn't vouch for the email and it matches an existing account, the two are only linked after this email is confirmed. Set `CONFIRM_SOCIAL_LOGINS=false` to skip the email for trusted providers.

**Two-factor (optional, per user, in Account → Sign-in security):**
- **Authenticator app** (Google Authenticator, Authy, 1Password): scan the QR code or copy the key, then type a code to turn it on. Standard TOTP (RFC 6238), 30-second codes, each code works once.
- **Text message**: add a phone number (Kenyan `07…` numbers become `+254…`), confirm it with a texted code. Set `SMS_PROVIDER=africastalking` (`AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID`) or `SMS_PROVIDER=twilio` (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`). Without a provider, codes are only logged in development.
- **Backup codes**: 10 single-use codes are shown once, when 2FA is first turned on; they can be remade later.
- Turning 2FA off or making new codes needs the password (or a current code). Five wrong codes in 15 minutes ends the sign-in attempt. "Forget all" un-trusts every browser.

## Markets & news (admins set the sources, subscribers just view)

Subscribers get a **Markets & news** tab and a rates ticker under the dashboard tabs: live rates, a TradingView chart, trending investments, New York Times and Finnhub headlines, and trending posts on X.

Admins choose the sources in **Admin → Markets & news**:

| Card | Options | Needs a key |
|---|---|---|
| Live rates | Deriv (free, streams in the browser) or Twelve Data | Twelve Data only |
| Charts | TradingView widget or off; symbols and interval | No |
| Trending investments | TradingView top movers, or your watchlist via Twelve Data / Finnhub | For watchlist |
| The New York Times | Top Stories sections | Yes, free at developer.nytimes.com |
| X (Twitter) | Recent-search query, sorted by engagement | Yes, a bearer token on a **paid** X API plan |
| Finnhub / Twelve Data | Market news / quotes | Yes |

API keys are **write-only**: they're stored encrypted (`DATA_ENCRYPTION_KEY`), the admin page only ever shows the last 4 characters, and browsers never receive them. The server fetches from each provider and caches the results (quotes 20s, watchlist 60s, news 10 min, X 15 min) so many subscribers don't burn through quotas. **Test key** checks a key before subscribers see anything. Keep the "Data provided by The New York Times" credit and TradingView's link; their terms require them.

## The website (4 pages)

| Page | What's on it |
|---|---|
| **Home** `/` | Headline, scan illustration, how it works, features, live win rate and latest reviews, pairs, pricing, FAQ |
| **Markets** `/markets` | Live prices for majors, crosses, gold and crypto, plus a live chart (TradingView widgets), and every scanned pair with its own win rate |
| **Track record** `/track-record` | Win rate, wins/losses, net pips, monthly chart, results by pair, recently closed signals, how results are counted. 30 days / 90 days / 12 months / all time |
| **Reviews** `/reviews` | Average rating, star breakdown and reviews from **verified paying subscribers** only |

Nothing on these pages is made up. Accuracy is calculated live from the `signals` table, and reviews come
only from people who have paid. Until your scanner logs signals and subscribers write reviews,
the pages show honest empty states. Edit the pair list and the copy in `client/src/content.js`.

### Feeding signals from another scanner (optional)

The built-in desk publishes signals for you. If you also run a scanner of your own (any language), it can log
signals through the admin API with the `x-admin-key: <ADMIN_API_KEY>` header.

```bash
# 1. Log a signal when the scanner issues it. Subscribers see it on their dashboard right away.
curl -X POST "$APP_URL/api/admin/signals" -H "x-admin-key: $ADMIN_API_KEY" -H "Content-Type: application/json" \
  -d '{"externalId":"run-2026-11-14-eurusd","pair":"EURUSD","direction":"buy","confidence":0.82,
       "timeframe":"H1","entryPrice":1.0832,"takeProfit":1.0880,"stopLoss":1.0800}'

# 2. Close it when price hits the target (win), the stop (loss), or it times out (expired).
curl -X POST "$APP_URL/api/admin/signals/run-2026-11-14-eurusd/resolve" -H "x-admin-key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" -d '{"status":"win","closePrice":1.0880,"resultPips":48}'
```

- `pair` accepts `EUR/USD`, `EURUSD` or `BTCUSDT`. `confidence` accepts `0.82` or `82`.
- Send an array to log many signals in one request. Re-sending the same `externalId` is ignored, so retries are safe.
- Closed signals appear on the public Track record page. Open ones are only for subscribers.
- Set `SCAN_WEBHOOK_URL` and the dashboard's "Start a scan" button POSTs there, so your pipeline can run on demand.

### Moderating reviews

Use **Reviews** in the admin console, or the API:

```bash
curl "$APP_URL/api/admin/reviews?status=pending" -H "x-admin-key: $ADMIN_API_KEY"
curl -X POST "$APP_URL/api/admin/reviews/<id>" -H "x-admin-key: $ADMIN_API_KEY" -H "Content-Type: application/json" \
  -d '{"status":"published"}'     # or "hidden"
```

Publish fair negative reviews too. Hiding them, or posting reviews that didn't come from real
customers, is misleading, and consumer-protection laws in many countries ban it.

## Look and feel

The GenZ light theme is used on every screen (website, sign-in, setup steps, dashboard and admin console; set by the `gz` class on `<html>`). It's a loud, friendly GenZ style: lavender background, ink outlines with hard shadows, lime buttons, purple and pink accents, Unbounded headlines and Plus Jakarta Sans text (styles in `client/src/genz.css`, tokens under `.gz` in `dashboard.css`). Buy/sell stay green/red. The dashboard's dark mode is still one tap away.

- **Landing page** (`/`) for visitors: headline, an animated scan illustration, how it works,
  features, live plan prices with the yearly saving worked out from your prices, payment methods,
  the one-device rule, FAQ and a risk notice.
- **Design:** dark navy with an amber accent. Green and red are used only for buy/sell direction.
  Fonts are Bricolage Grotesque for headlines, IBM Plex Sans for text and IBM Plex Mono for crypto
  addresses. Everything is in `client/src/styles.css`, with the colors as variables at the top.
- **Subscriber dashboard** (`client/src/dashboard.css`): a light market board by default (dark in the account
  menu). Category tabs across the top (bottom tabs on phones), filter chips with counts, and one card per
  signal: TP1–TP3 with the reward in R and how often past signals reached each target, the live price, and the
  Place trade / Skip buttons. A side rail shows the broker, channels, trading sessions and recent activity.
- **Copy:** headline, features, steps and FAQ live in `client/src/content.js`. Edit them there, and
  only make claims you can back up. There are no made-up stats or reviews.
- Every page works on phones and with a keyboard. Errors show next to the field they belong to,
  password managers and paste work, and animation is turned off for people who ask their device to
  reduce motion.

## The flow

```
Sign up / Sign in  (email + password, Google, Facebook or Apple)
        │
        ▼
Verify email  (6-digit code, expires in 15 min, 5 tries, 60 s resend cooldown)
        │
        ▼
Choose Quarterly or Yearly → pay with M-Pesa, crypto or card   (dashboard stays locked until paid)
        │
        ▼
Activate this device  (subscription locked to this browser)
        │
        ▼
Get signals: connect Telegram and/or Discord  (added to the private channel automatically)
        │
        ▼
My subscription
  ├ stat strip: days left, channels joined, signals and win rate (last 30 days)
  ├ Overview: Telegram / Discord status, tips, recent activity, review
  ├ Signals: open signals and closed results
  ├ Auto-trading: link MT4 / MT5 / OANDA, rules, approvals, execution history
  ├ Billing: plan, renew / manage card, payment history with M-Pesa receipts
  └ Account: email, change password, device, sign out other sessions
```

Signing in to the same account **on a second device** shows the "in use on another device" screen.
The scanner API refuses that device. The user can move the subscription to the new device, which
signs the old device out and emails them. Moves are limited (default: 2 per 30 days), so one paid
account can't be passed around.

## Plans and payments

| | Quarterly | Yearly |
|---|---|---|
| Access | 90 days | 365 days |
| **M-Pesa** (STK push, KES) | one-off payment | one-off payment |
| **Crypto** (deposit address, priced in USD) | one-off payment | one-off payment |
| **Card** (Stripe) | renews every 3 months | renews every year |

- **M-Pesa:** the user enters their Safaricom number and gets a PIN prompt on their phone. Access
  unlocks once Safaricom confirms. The server double-checks every "paid" callback with Daraja's
  query API and checks the amount. If a callback never arrives, the checkout screen keeps asking
  Daraja, so payments still go through.
- **Crypto:** the user picks a coin (USDT on Tron, BTC, ETH…) and gets a **one-time deposit address**
  and the exact amount to send, through NOWPayments. Access unlocks when the deposit is confirmed.
  Status updates come from signed notifications, with polling as a backup. Partial payments are
  detected and the user is told how much is missing.
- **Paying again early adds time on top** (M-Pesa and crypto). The dashboard has an "Add more time"
  button. Card subscriptions renew on their own and are managed in Stripe's billing portal.
- A **Test payment** tab unlocks a plan without paying, for development only.

Each step is enforced **on the server**, not just in the browser. Every scanner API call checks:
signed in → email verified → active subscription → this is the activated device.

## What's stored in the database

| Table | What it holds |
|---|---|
| `users` | email (unique), bcrypt password hash, when the email was verified |
| `oauth_accounts` | linked Google / Facebook / Apple logins |
| `sessions` | every login: SHA-256 of the session token, IP, browser, expiry, revoked |
| `email_codes` | hashed verification codes and password-reset tokens |
| `subscriptions` | plan, status, active-until date, payment method, Stripe customer/subscription |
| `payments` | every M-Pesa / crypto payment: amount, phone or deposit address, status, M-Pesa receipt or tx hash |
| `devices` | the device each subscription is locked to (the database allows only **one** active device per user) |
| `delivery_links` | each subscriber's connected Telegram / Discord account, and whether they're currently in |
| `auth_events` | audit log: signups, logins, failed logins, verifications, device changes |

## Demo logins

For a demo or staging site, create two ready-to-use accounts:

```bash
cd server && npm run seed:demo          # run again any time to reset them
```

| Who | Email | Password | Signs in at |
|---|---|---|---|
| Admin | `admin@aiscanner.demo` | `AdminDemo#2026` | `/admin/login` |
| Subscriber | `trader@aiscanner.demo` | `TraderDemo#2026` | `/login` (yearly plan; activates on the first device used) |

Build the client with `VITE_DEMO_LOGINS=true` (see `client/.env.example`) to show a **Demo accounts** box with a "Fill in" button on both sign-in pages. Set `DEMO_ADMIN_PASSWORD` / `DEMO_USER_PASSWORD` to use other passwords. The script refuses to run with `NODE_ENV=production`, since these passwords are public. `npm run seed:demo -- --remove` deletes both accounts.

## Run it on your computer

You need **Node.js 20+** and **Docker** (for PostgreSQL).

```bash
cp .env.example .env        # defaults work for local development
npm install
npm run db:up               # starts PostgreSQL in Docker
npm run dev:server          # terminal 1: API on http://localhost:4000 (creates the tables automatically)
npm run dev:client          # terminal 2: app on http://localhost:5173
```

Open http://localhost:5173 and create an account.

- **Verification codes** show up in terminal 1 (the API), because no email server is set up yet.
- **Payments:** until you add M-Pesa, crypto or Stripe keys, only the **Test payment** tab shows.
  It unlocks a plan instantly. Set the `PRICE_*` values in `.env` to see prices.
- **Try the device lock:** after activating, open the app in a private window or another browser
  and sign in with the same account.

## Run the tests

```bash
npm run db:up
npm test
```

The tests use a separate `ai_scanner_test` database and wipe it on every run. They cover: sign-up,
duplicate emails, wrong codes and lockout, login/logout, password reset, the paywall, device
activation, blocking a second device, moving devices, the move limit, and cross-site request blocking.
`test/payments.test.js` covers M-Pesa (STK push, callback, forged callbacks, underpayment,
cancellations by polling, renewal stacking) and crypto (deposit address, signed notifications, bad
signatures, underpayment, polling). Safaricom and NOWPayments are faked, so no real money moves.
`test/delivery.test.js` covers Telegram linking, approving only the payer's join request, declining
forwarded links, one account per subscription, Discord role grants, and automatic removal when a plan ends.
`test/execution.test.js` covers linking accounts, the risk confirmation, OANDA token encryption and
orders, approvals (approve once, skip, expire, other users blocked), and rules (pairs, stop loss, open-trade
limit, plan ended). `test/delivery.test.js` also covers approving from Telegram buttons and signed
Discord button clicks.
`test/me.test.js` covers the subscriber area: stat strip numbers, signal history, payments,
activity, changing the password and signing out other sessions.
`test/brokers.test.js` covers Deriv by account ID (wrong ID, read-only tokens, token hidden), placing a Deriv
Multipliers trade only after Place trade with the right stop/target amounts and the chosen TP, broker refusals,
markets a broker doesn't offer, and the TP1–TP3 hit rates shown on signal cards.
`test/admin.test.js` covers admin roles (ADMIN_EMAILS promotion, subscribers kept out), the subscriber
tools (add days, end a plan, reset the device lock, change roles), desk storage (personal secrets encrypted
at rest), the one-device auto-scan lease, and desk publishing (re-sends ignored, one open signal per market,
TP1 updates, breakeven and win results in the track record).
`test/content.test.js` covers the admin API, the dashboard's open signals, track record maths (win
rate, expired signals, by pair), and reviews (paying subscribers only, moderation, no links).

GitHub Actions (`.github/workflows/ci.yml`) runs the tests and the React build on every push.

## Put it on GitHub

```bash
git init
git add .
git commit -m "AI Scanner: auth, subscriptions, device lock"
git branch -M main
git remote add origin https://github.com/<you>/ai-scanner.git
git push -u origin main
```

After your first `npm install`, commit `package-lock.json` too. Then change `npm install` to
`npm ci` in the CI workflow.

## Deploy (Render, free tier)

1. Push to GitHub (above).
2. On [render.com](https://render.com): **New + → Blueprint**, then pick your repo. `render.yaml`
   creates the web service and the PostgreSQL database.
3. After the first deploy, set **APP_URL** to your app's URL (e.g. `https://ai-scanner.onrender.com`)
   and redeploy.
4. To try the whole flow before payments are set up, set `ALLOW_MOCK_BILLING=true` temporarily.
   **Turn it off before real users arrive**, or anyone can subscribe for free.

The app runs migrations on startup. Any host that runs Node and gives you PostgreSQL works too
(Railway, Fly.io, a VPS). Build with `npm install --include=dev && npm run build`, start with
`npm start`, and set the environment variables from `.env.example`.

## Turn on the real services

### Email (required for production)
Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `EMAIL_FROM` from any email provider
(Resend, Postmark, SendGrid, Mailgun, Amazon SES).

### Prices
Set `PRICE_QUARTERLY_KES`, `PRICE_YEARLY_KES` (M-Pesa) and `PRICE_QUARTERLY_USD`, `PRICE_YEARLY_USD`
(crypto). The plans page shows them. Card prices come from your Stripe prices.

### M-Pesa (Safaricom Daraja)
1. Create an app on the [Daraja portal](https://developer.safaricom.co.ke) with **M-Pesa Express**.
   Copy the consumer key and secret into `MPESA_CONSUMER_KEY` / `MPESA_CONSUMER_SECRET`.
2. **Sandbox:** `MPESA_ENV=sandbox`, `MPESA_SHORTCODE=174379`, and the sandbox passkey from the portal.
   **Live:** apply for Go-Live with your Paybill or Till, then set `MPESA_ENV=production`, your
   shortcode and the production passkey Safaricom emails you.
   For a Till, set `MPESA_TRANSACTION_TYPE=CustomerBuyGoodsOnline` and `MPESA_PARTY_B` to the Till number.
3. Set `MPESA_CALLBACK_TOKEN` to a long random string (e.g. `openssl rand -hex 24`). Safaricom posts
   results to `{APP_URL}/api/billing/mpesa/callback/{token}`. It must be a public **https** URL,
   so test on your deployed site or through a tunnel like ngrok.

### Crypto (NOWPayments)
1. Sign up at [nowpayments.io](https://nowpayments.io), complete verification, and add the wallet
   your coins should be paid out to.
2. Create an API key (`NOWPAYMENTS_API_KEY`) and an IPN secret (`NOWPAYMENTS_IPN_SECRET`) in the
   dashboard. Payment notifications go to `{APP_URL}/api/billing/crypto/ipn` (set automatically on
   each payment).
3. Choose the coins in `CRYPTO_CURRENCIES` using NOWPayments codes, e.g. `usdttrc20,btc,eth`.
   Each coin has a minimum payment amount, so keep your USD prices above it.
4. To test without real coins, use their sandbox: `NOWPAYMENTS_SANDBOX=true` with a sandbox API key.

### Stripe (card)
1. Create a product with two **recurring** prices: one every 3 months, one every year. Copy the
   price IDs into `STRIPE_PRICE_QUARTERLY` / `STRIPE_PRICE_YEARLY`.
2. Set `STRIPE_SECRET_KEY`.
3. Add a webhook endpoint `{APP_URL}/api/billing/webhook` with these events:
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
4. Turn on the Customer Portal in Stripe settings. The dashboard's "Manage billing" button opens it.

Local webhook testing: `stripe listen --forward-to localhost:4000/api/billing/webhook`.

### Google, Facebook, Apple sign-in
Register these callback URLs with each provider, then fill in the matching variables:

| Provider | Where | Callback URL |
|---|---|---|
| Google | Google Cloud Console → Credentials → OAuth client (Web) | `{APP_URL}/api/auth/oauth/google/callback` |
| Facebook | Meta for Developers → Facebook Login → Settings | `{APP_URL}/api/auth/oauth/facebook/callback` |
| Apple | Apple Developer → Identifiers → Services ID (Sign in with Apple) | `{APP_URL}/api/auth/oauth/apple/callback` |

Apple only works over https, so test it on your deployed URL. Buttons for providers you haven't set up
stay disabled. Before launch, swap the text buttons for each provider's official button design (see
their brand guidelines).

## Where the scanner lives

The scanner is the Trade Desk engine in `client/src/desk/core/` (strategy rules and indicators in `ind.js`,
scanning and signal tracking in `engine.js`, publishing in `publish.js`). It loads only for admins, so
subscribers' pages stay light. The server side is `server/src/routes/admin.js` (desk state, the auto-scan lease,
publishing) and `server/src/services/broadcast.js` (channel posts and follow-ups).

## How the device lock works (and its limits)

Each browser gets a random, long-lived, **httpOnly** cookie (`did`) that page scripts can't read.
Activation stores its hash in `devices`. A unique index makes sure each user can only ever have one
active device. Every scanner request compares the browser's cookie with that record.

This stops casual account sharing: a friend who logs in with your email and password gets blocked.
Like any web app, a technically skilled user could copy cookies out of their browser. If you need
stronger guarantees later, add a native app with device attestation, or limit concurrent sessions
too. The switch limit and the "your subscription moved" email already make sharing obvious and
painful.

## Security features included

- Passwords hashed with bcrypt (cost 12). Session and reset tokens are stored only as SHA-256 hashes.
- httpOnly, SameSite=Lax, Secure (in production) cookies, plus a same-origin check on every
  state-changing request.
- Rate limiting on sign-in, sign-up, verify and reset (30 per 15 min per IP). Code lockout after 5 tries.
- Login takes the same time whether or not an email exists. Forgot-password never reveals which emails exist.
- Password reset signs out all sessions. Moving devices signs out the old one.
- OAuth uses `state`, plus PKCE for Google. ID tokens are verified against Google's and Apple's keys.
  A social login is only linked to an existing account when the provider confirms the email.
- Helmet security headers and a Content Security Policy.
- Payments: Stripe webhooks and NOWPayments notifications are verified by signature. M-Pesa
  callbacks need a secret URL and are re-checked with Daraja. Amounts are checked against the plan
  price, and each payment can only add time once.

## Project layout

```
server/
  src/
    app.js            Express app (routes, security, serves the React build)
    index.js          starts the server (runs migrations first)
    migrations/       SQL schema
    routes/           auth, oauth, billing (Stripe, M-Pesa, crypto), devices, delivery, trading, public, admin
    services/         sessions, email codes, access rules, payments, mpesa, crypto, email, delivery,
                      execution, brokers, broadcast (channel posts for desk signals)
    grant-admin.js    npm run admin:grant -- you@example.com
    middleware/       auth / verified / subscription / device guards
  test/               end-to-end API tests (sign-in/device lock, payments)
client/
  src/
    App.jsx           routes + step gating
    auth.jsx          session state (GET /api/auth/me)
    pages/            Home, Markets, Track record, Reviews, Login (also /admin/login), Signup, Verify, Plans,
                      Activate, DeviceBlocked, Connect, Dashboard, Forgot/Reset password
    admin/            Admin console shell, Subscribers, Reviews moderation, business numbers
    desk/             Trade Desk: core/ (engine, Deriv data, fast trader, review, MT5 bridge, publishing,
                      server-backed storage, auto-scan lease), screens/, ui/, desk.css
  public/             manifest, service worker and icons (installable app)
render.yaml           Render blueprint
docker-compose.yml    local PostgreSQL
```
