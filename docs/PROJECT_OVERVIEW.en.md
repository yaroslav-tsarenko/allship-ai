# AllShip AI — Project Overview

Handover document for the client. Snapshot of the codebase as of late November 2026 (branch `main`, last commit "Follow up with shoppers who saw moving prices but didn't book"). It describes what the product does, who uses it, what is in the code, how it is configured, and what is still open. Only environment variable **names** are listed, never values.

> **Heads-up on the older docs.** `README.md`, `DEVELOPMENT.md` and `HANDOFF.md` were written before two later changes: card payments moved from Stripe to **Square** (OAuth-connected merchant) and email moved to **SMTP** (Google Workspace) with Resend kept as a fallback. Where they disagree with this file, trust this file (verified against the code). See [section 9](#9-existing-documentation-in-the-repo).

---

## 1. What the product is

**AllShip AI (allship.ai)** is a US online marketplace for shipping and moving. A customer (the *shipper*) describes what they need moved; verified carriers and movers price it or bid on it; the customer picks one and pays through the platform; the job is then tracked to delivery.

**Categories (23):** vehicles (car, motorcycle, boat, jet ski, ATV, RV, trailer, parts, commercial truck), **moving** (local, long distance, household, office, business, corporate, student, military, heavy lifting), freight, heavy equipment, truck rental, truck with driver.

**Role in the market.** It sits in the same space as uShip (there is a dedicated `/compare/uship-alternative` page): a two-sided marketplace that earns a service fee per booking. Its differentiators, as built:

- **Honest pricing.** Mover prices are computed from each mover's own published rate card. A mover with no rate for that distance is left out instead of guessed. Ratings come only from real reviews, with no fake "best match" and no invented testimonials.
- **Verified carriers.** Carriers are checked against FMCSA (USDOT) before they can bid.
- **Money is protected.** Payments run through the platform with a double-entry ledger, proof of delivery, disputes, and an auto-release after 72 hours.
- **A full operating system for carriers**, not just a lead board: dispatchers, drivers, live GPS, chat, payouts, instant quotes.
- **An AI assistant** that works on the user's real data and drafts loads and bids, but never changes anything without the user's confirmation.

The project is a ground-up rebuild of three older repos (Express + MongoDB API, a React dashboard, a marketing site) into **one Next.js application**. Only real accounts and carriers (16 users, 5 carriers with rate cards) were migrated; bots and fake records were dropped.

## 2. Who it is for

| Role | Who they are | What they do on the platform |
|---|---|---|
| **Shipper** | Individual or business that needs something moved | Gets prices, posts loads, compares bids, pays, tracks, confirms delivery, reviews, opens disputes |
| **Carrier / mover** | A company (an organization with an owner) | Passes FMCSA verification, browses the load board, bids, publishes a rate card for instant quotes, manages team and fleet, gets paid |
| **Dispatcher** | Carrier staff | Same as the owner except team management: bids, assigns drivers, tracks trips |
| **Driver** | Carrier staff on the road | Mobile-first trip screen: start trip, share GPS, pickup photos, delivery proof (photos, name, signature) |
| **Admin** | Platform staff (2FA mandatory) | Verifies carriers, resolves disputes, watches payments and leads, runs the blog and testimonials, monitors email sequences |
| **Visitor / lead** | Anonymous traffic from Google Ads and SEO | Uses calculators and quote forms; the account is created automatically when they submit |

## 3. Pains solved and how

| Pain | How the product addresses it |
|---|---|
| Shippers can't tell which mover is real or fairly priced | FMCSA-verified carriers, prices from published rate cards, real reviews only, side-by-side bid comparison with an itemized breakdown |
| Fear of paying up front and being scammed | Platform-held payments, ledger, proof of delivery, 72 h auto-release, disputes with admin release / refund / split; blog guides on spotting scams |
| Moving quotes require phone calls and waiting | `/moving`: instant prices in seconds from ZIP/city, then reserve online |
| Carriers waste time on bad leads and paperwork | Load board with filters, rate-card instant quotes, bids with a "you receive / shipper pays" breakdown, payouts, invoices |
| Carriers lack dispatch tools | Team roles, driver accounts, live map, trip statuses, chat |
| Proof of delivery disputes | Pickup photos, POD photos, recipient name, drawn signature, GPS trail, timeline of every status change |
| Leads leaking out of ad funnels | Email is captured as soon as the field is filled; abandoned-form and post-quote email sequences; Telegram alerts to admins; UTM / gclid attribution |
| Trust and compliance | CAN-SPAM unsubscribe and suppression, CCPA data export and delete, 2FA, CSP, rate limits, bot protection |

## 4. Main user journeys

### 4.1 Moving funnel on `/moving` (the main acquisition flow)

1. **Where and when.** The visitor types a ZIP or a city. Autocomplete uses the bundled ZIP and city index (`src/server/geo`, `src/server/matcher/geo*.ts`) and Google Places when a key is present; `/moving/places` is the lookup endpoint. A route and mileage are resolved (local if ≤ 150 miles, otherwise long distance).
2. **Home size.** Bedrooms (1 to 8) map to a cubic-feet volume; options for packing, unpacking, storage, insurance, climate control.
3. **Prices from movers.** `findMatches` prices every instant-quote mover from its rate tiers (mileage band × volume + packing, unpacking, storage) and returns up to 6, sorted by total. Prices show the mover's charge plus the 10% AllShip fee, itemized.
4. **Contact unlock.** The prices are blurred until the visitor leaves name, email and phone (Turnstile and an IP rate limit protect this step). This creates a lead and starts the "moving prices follow-up" email sequence (`moving_quote`). Signed-in users skip it.
5. **Reserve with a 10% booking fee.** Choosing a mover creates the account (passwordless), the load and an instant bid (`bid.origin = 'instant_quote'`). The customer pays **only the 10% service fee now** and pays the mover the rest on delivery. For moving categories, `bookingAmounts` charges the fee and records the rest as a balance due on delivery; for all other categories the full amount (bid + 10%) is charged up front and held.
6. **Payment via Square** (Web Payments card form) when a merchant is connected; otherwise simulated (see [5.4](#54-payments)). After payment the load is `booked`.
7. If a mover is not chosen, **"Post my move"** publishes the load open for bids instead.
8. An existing account is asked to sign in first; a new one is signed in on the spot and lands on `/app/loads/AS-XXXX?welcome=1`.

A hidden **$10 test mover** ("AllShip Test Mover", only reachable on a special 8-bedroom Alaska test lane) exists for checking live payments without a real move.

### 4.2 General load posting and bidding

1. **Post a load** at `/app/loads/new` (signed in) or on a public form (`/vehicle-load`, `/moving-load`, `/heavy-load`, `/freight-load`, `/rent-truck`, `/quote`, `/lp/*`). The wizard is generated from per-category specs (`src/features/loads/spec.ts`); the VIN decoder and make/model lookup help for vehicles.
2. **Public form shortcut.** The email is captured as soon as it is typed (partial lead). On submit a passwordless account and a draft load are created and a "confirm to publish" magic link (72 h) is emailed; clicking it signs the user in and publishes the load.
3. **Carriers bid** from the load board (`/app/board`), with an optional message and dates. Rate-card carriers also appear as highlighted instant quotes.
4. **Shipper compares bids** (price, FMCSA badge, rating, completed jobs) and accepts one → status `awaiting_payment` (30-minute window, then the load reopens).

### 4.3 Booking, payment, trip, delivery, trust

`draft → open → awaiting_payment → booked → assigned → en_route_to_pickup → in_transit → delivered → completed` (also `cancelled`, `expired`, `disputed`). Every transition goes through one function (`transitionLoad`) that enforces who may move which status and writes a timeline event.

- **Payment** is recorded in a double-entry ledger (`ledger_entry`): shipper cash, escrow, platform revenue, carrier payable, carrier paid, refunds.
- **Trip:** carrier assigns a driver → driver starts → **live GPS** (about one point every 20 s, screen kept awake, stale after 5 minutes) → pickup photos → delivery proof (photos, recipient, signature).
- **Completion:** shipper confirms, or it auto-completes after 72 h (cron) and the payout is released.
- **Chat** between shipper and carrier (realtime with polling fallback, attachments) and an in-app **notification center** (bell, per-type preferences).
- **Reviews** with carrier replies; **disputes** (damage, not delivered, late, missing items, overcharge, no-show, other) resolved by an admin as release, refund or split.
- **Invoices** per load (`/app/loads/[id]/invoice`) and by email.

### 4.4 Carrier journey

1. **Sign up** as a carrier and complete onboarding (company, USDOT/MC, contact).
2. **FMCSA status:** automatic lookup if `FMCSA_WEB_KEY` is set (`verified / pending / failed / manual_review / unverified`); otherwise the admin verifies manually in `/admin/carriers`. Unverified carriers cannot bid.
3. **Rate cards and instant quotes** at `/app/settings/pricing`: mileage tiers per cubic foot plus packing, unpacking and storage rates; opting in makes the carrier appear on `/moving`.
4. **Bid** on the board, **win**, assign a driver, run the trip.
5. **Payouts** at `/app/payouts` (Stripe Connect onboarding when Stripe is used; see gaps).
6. **Team and fleet:** invite dispatchers and drivers (`/app/team`), watch live positions (`/app/fleet`).
7. A **carrier-activation** email sequence nudges verification, payouts, rate card and first bid.

### 4.5 Driver journey

Invited by the carrier (account created, sign-in link emailed). The driver sees only their own trips. One screen drives the whole job: **Start trip → share location → Confirm pickup (photos) → Confirm delivery (POD photos, recipient name, signature)**, with Navigate and Call shortcuts. Photos are shrunk in the browser before upload.

### 4.6 Admin console (`/admin`, 2FA required)

Overview, carrier verification queue, loads (with trip admin actions), payments and payouts (retry), disputes (resolve), leads (with UTM / gclid), users (create, ban), blog editor (markdown, scheduling, SEO, AI writing helpers), showcase (curated, source-labelled testimonials and partner logos), emails (sequence funnel and enrollments).

## 5. Features and modules

### 5.1 Authentication (`src/server/auth`, `src/features/auth`)

**Better Auth** with: email + password (legacy bcrypt hashes are re-hashed at first login; breached-password check that never blocks sign-in if the service is down), **magic link**, email OTP, **Google OAuth**, **TOTP 2FA** and **passkeys**, organizations (owner / dispatcher / driver) and the admin plugin. Admin access counts only with 2FA on. Turnstile guards sign-up and reset. Better Auth's own organization/admin endpoints are blocked over HTTP and used only from server code. Every server action resolves a fresh `Actor` from the database (`authedAction`).

### 5.2 AI assistant (`src/server/ai`, `src/features/assistant`, `/api/ai/chat`)

A chat panel (⌘/Ctrl + J) available in the app, aware of the user's role and current page. It uses the OpenAI Responses API with streaming (NDJSON) and a tool loop of up to 5 rounds. Tools are read-only and role-scoped: `list_my_loads`, `get_my_load`, `search_open_loads`, `get_open_load`, `list_my_bids`, `list_trips`, `payout_status`, `recent_notifications`, `estimate_price`, `search_help`, plus action tools `draft_load`, `draft_bid`, `open_page`, `start_tour`. Actions come back as **cards the user confirms** (prefilled wizard or bid form, open a page, start a tour). Tool output and user text are treated as data (prompt-injection hardening). Limits: 20 messages / 5 min, 200 / day. Without `OPENAI_API_KEY` a deterministic **offline mode** answers from the same tools. Also: 10 Driver.js **guided tours** (one welcome tour per role). Admin blog editor has AI writing helpers. *(The assistant is being actively developed in a separate branch, so details may change.)*

### 5.3 Email (`src/server/email`, `src/server/nurture`, `src/server/funnel`, `src/emails`)

- **Transport:** SMTP via nodemailer (Google Workspace; `SMTP_*`) is preferred; Resend is the fallback; with neither, emails are printed to the console in development and **throw in production**. React Email templates. One-click `List-Unsubscribe`, a suppression list (bounces, complaints, opt-outs) and a Resend webhook (`/api/email/resend-webhook`).
- **Categories:** transactional (always sent unless the address hard-bounced), lifecycle, marketing.
- **Nurture sequences** (`src/server/nurture/schedule.ts`), run by the `/api/cron/nurture` cron every 15 minutes:

| Sequence | Purpose | Steps after the anchor |
|---|---|---|
| `verify_publish` | Confirm email so a posted load goes live | 1 h, 24 h, 72 h |
| `abandoned_form` | Finish a quote form that was started | 30 min, 24 h, 4 d |
| `load_followup` | After posting: compare bids, bidding closes | 0, 24 h, 72 h |
| `post_delivery` | Rate the carrier, next shipment | 1 d, 14 d |
| `moving_quote` | Reserve a mover after seeing prices on `/moving` | 2 h, 24 h, 3 d |
| `carrier_activation` | Verification, payouts, rate card, bidding tips | 0, 1 d, 3 d, 6 d |

  Rules: each step re-checks its condition when it fires; sends only 8:00–20:00 in the recipient's time zone (from the state); max 2 per day per recipient, at least 4 h between steps; `FOR UPDATE SKIP LOCKED` prevents double sends; up to 3 attempts. Admin view: `/admin/emails`.
- **Notifications:** in-app (realtime bell) and email, with per-type preferences, via `notifyUsers`.
- **Newsletter:** double opt-in (`/api/newsletter/confirm`), unsubscribe page.
- **Contact and quote forms** store leads and email the team.

### 5.4 Payments (`src/server/payments`, `src/server/square`)

Provider selection (in `createPaymentForBid`):

1. **Stripe** if `STRIPE_SECRET_KEY` is set (Connect Express for carriers, PaymentIntent, signed idempotent webhook at `/api/stripe/webhook`, transfers with `source_transaction`, refunds).
2. **Square** if no Stripe key and a Square merchant is connected. The merchant authorizes through **OAuth** (`/api/square/connect` → `/api/square/callback`, scopes PAYMENTS_READ / PAYMENTS_WRITE / MERCHANT_PROFILE_READ). Access and refresh tokens are **encrypted at rest** in `square_connection`; a daily cron (`/api/cron/square`) refreshes tokens that expire within 7 days. Customers pay with the **Square Web Payments** card form; the server charges with an idempotency key and a claim-then-charge guard against double clicks, with friendly decline messages and a Telegram alert if Square rejects the token. `pnpm square:link` prints the connect link.
3. **Simulated** mode (no keys; always in development, in production only when `PAYMENTS_MODE=simulated`): the full flow runs without real money, invoices say "Card (test mode)".

Other parts: **ledger** (balanced journals, always sum to zero), **invoices** (page and email), **payouts** (pending / scheduled / paid / held / reversed; failed ones are held, admin is alerted via Telegram, `retryHeldPayouts` runs in the marketplace cron), a **payment window** of 30 minutes, fee `PLATFORM_FEE_BPS` (default 1000 = 10%, paid by the shipper; the carrier keeps 100% of the bid), refunds and partial refunds for disputes.

### 5.5 Matcher, pricing, geo (`src/server/matcher`, `src/server/geo`, `src/features/moving`)

Instant-quote engine described in 4.1; `carrier_service_rates` holds packing/unpacking/storage rates, rate tiers live on the carrier profile. Proof blocks on `/moving` show only real data (published testimonials with a source, real review counts once there are at least 3). Geo data: generated ZIP→state prefix index and a city index (`pnpm geo:zip-index`, `pnpm geo:city-index`), optional Google Places / Routes with `GOOGLE_MAPS_SERVER_KEY`. Vehicles: make / model / VIN decode through NHTSA vPIC (`/api/vehicles/*`). Public calculators (moving cost, car shipping cost, cubic feet, freight class) live under `/tools`.

### 5.6 Telegram admin alerts (`src/server/notify/telegram.ts`)

`notifyAdmins` posts short messages to a private admin chat: new /moving leads and bookings, failed payouts, rejected Square charges. Silent no-op if the bot token or chat id is missing.

### 5.7 Realtime, uploads, storage

Supabase **private broadcast channels** with a short-lived server-signed token listing the allowed topics (`user:`, `load:`, `conv:`), enforced by an RLS policy on `realtime.messages`; polling fallback without keys. Uploads go straight from the browser to storage through signed URLs (private `load-media`, public `blog-media` bucket); file type is verified by magic bytes, size is capped while streaming, SVG/HTML rejected; local `.uploads/` fallback in development.

### 5.8 Security

- **CSP:** two modes: per-request **nonce + `strict-dynamic`** for `/app`, `/admin`, auth, `/invite`, `/blog/preview` (set in `src/proxy.ts`); a static hash-based policy for marketing pages (`next.config.ts`). Reports go to `/api/csp-report`. Square, GTM, Google Ads, Turnstile and Maps hosts are allow-listed.
- **Rate limits** stored in Postgres (`rate_limit` table; `consumeRateLimit`), used on sign-in, unlock, AI, CSP reports and more. Upstash variables exist but the DB limiter is what runs.
- **Turnstile** on sign-up, password reset and the `/moving` unlock.
- **RLS** enabled on every table with no grants to `anon` / `authenticated`: the browser never queries tables.
- Other: HSTS, Permissions-Policy, `X-Robots-Tag: noindex` on private routes and previews, timing-safe cron secret, open-redirect-safe `next` parameters, PII-scrubbed Sentry, structured JSON logs, `/api/health`, tests for authorization (including DB-backed integration tests), OWASP-style audit of 109 entry points, CCPA export / delete.

### 5.9 Content and SEO

23 service pages, 6 seeded blog guides (`content/blog`, loaded with `pnpm content:seed`), admin-editable blog with scheduling, JSON-LD, sitemaps, legacy-URL 301 redirects, Consent Mode v2 + Google Tag Manager, UTM / gclid attribution cookie, Google Ads landing pages under `/lp/*`. Home page has a raw WebGL hero and a scripted "Product Theater" demo engine built from real components.

## 6. Pages and routes

### 6.1 Marketing — `src/app/(marketing)` (public, static/ISR)

| Route | What it is |
|---|---|
| `/` | Home: hero, quote starter, live board counts |
| `/moving` | Moving funnel (4.1); `/moving/places` lookup, `/moving/claim` sign-in return |
| `/ship` | Start-shipping hub |
| `/all` | All 23 categories |
| `/services/[slug]` | One page per category (23) |
| `/vehicle-load`, `/moving-load`, `/heavy-load`, `/freight-load`, `/rent-truck` | Public load-posting forms |
| `/truck-with-driver` | Hourly truck + driver page |
| `/load/[loadId]`, `/load/claim`, `/load/confirm` | Public load view, claim and confirm-to-publish magic link |
| `/loads` | Public open-loads board |
| `/partners`, `/drivers`, `/lead-generate`, `/time-schedule` | Carrier / driver recruitment, lead gen, scheduling |
| `/pricing`, `/how-it-works`, `/why-choose-us`, `/safety`, `/faq`, `/about`, `/ai` | Product and trust pages |
| `/compare/uship-alternative` | Competitor comparison |
| `/tools`, `/tools/moving-cost-calculator`, `/tools/car-shipping-cost-calculator`, `/tools/cubic-feet-calculator`, `/tools/freight-class-calculator` | Calculators |
| `/blog`, `/blog/[slug]`, `/blog/category/[slug]`, `/blog/preview/[id]` | Blog (preview is admin only) |
| `/contact-us`, `/unsubscribe`, `/square/connected` | Contact form, email unsubscribe, Square connect result |
| `/terms-and-conditions`, `/privacy-policy`, `/cookie-policy`, `/legal/cancellation-refunds`, `/legal/carrier-agreement`, `/legal/do-not-sell` | Legal (drafts) |
| `/dev/sections`, `/dev/theater`, `/dev/webgl` | Internal galleries, 404 in production |

### 6.2 Landing — `src/app/(landing)` (Google Ads, minimal chrome)

`/quote`, `/quote/thanks`, `/lp/moving-quote`, `/lp/car-shipping`, `/lp/freight-quote`, `/lp/heavy-equipment`, `/lp/carriers-join`.

### 6.3 Auth — `src/app/(auth)`

`/sign-in`, `/sign-up`, `/forgot-password`, `/reset-password`, `/verify-email`, `/two-factor`, `/invite/[invitationId]` (team invite).

### 6.4 App — `src/app/(app)/app` (signed-in, role-aware)

| Route | Roles | What it is |
|---|---|---|
| `/app` | all | Role home |
| `/app/loads`, `/loads/new`, `/loads/[id]`, `/loads/[id]/edit`, `/loads/[id]/invoice` | shipper | My loads, wizard, detail with bids, pay, edit, invoice |
| `/app/board`, `/board/[id]` | carrier | Open-load board with filters, load detail + bid form |
| `/app/bids` | carrier | My bids |
| `/app/trips`, `/trips/[id]` | carrier, driver, shipper | Trips and the live trip screen |
| `/app/fleet`, `/fleet/[userId]` | carrier | Drivers, live positions |
| `/app/team` | carrier owner | Invite dispatchers / drivers |
| `/app/messages`, `/messages/[id]` | all | Chat |
| `/app/notifications` | all | Notification center |
| `/app/payouts` | carrier | Payout status and onboarding |
| `/app/reviews` | all | Reviews given / received, replies |
| `/app/onboarding` | new users | Role and company setup |
| `/app/settings`, `/settings/security`, `/settings/notifications`, `/settings/pricing` | all (pricing: carrier) | Profile and data export/delete, 2FA and passkeys, preferences, rate card |

### 6.5 Admin — `src/app/(admin)/admin` (admin + 2FA)

`/admin` (overview), `/carriers`, `/carriers/[orgId]`, `/loads`, `/loads/[publicId]`, `/payments`, `/disputes`, `/disputes/[id]`, `/leads`, `/users`, `/blog`, `/blog/new`, `/blog/[id]`, `/showcase`, `/emails`.

### 6.6 API — `src/app/api`

| Route | Purpose |
|---|---|
| `auth/[...all]` | Better Auth handler |
| `ai/chat` | Assistant stream (NDJSON) |
| `realtime/token` | Short-lived realtime token |
| `stripe/webhook` | Stripe events (idempotent, signed) |
| `square/connect`, `square/callback` | Square OAuth start / return |
| `cron/marketplace`, `cron/blog`, `cron/nurture`, `cron/square` | Scheduled jobs (secret-protected) |
| `email/resend-webhook`, `email/unsubscribe`, `newsletter/confirm` | Email events and consent |
| `account/export` | CCPA data download |
| `vehicles/makes`, `vehicles/models`, `vehicles/vin/[vin]` | Vehicle lookups |
| `uploads/local` | Dev-only upload sink |
| `csp-report`, `health` | CSP violations, health check |
| `media/blog/[...key]` (outside `/api`) | Dev blog media |

## 7. Technology and infrastructure

| Area | Choice |
|---|---|
| Framework | **Next.js 16** (App Router, RSC, Server Actions, `proxy.ts` instead of middleware), **React 19**, **TypeScript 6** strict |
| UI | **Tailwind CSS v4**, Material Design 3 tokens generated from the logo blue, Radix primitives, Google Sans, Material Symbols, GSAP, Lenis, raw WebGL2, Driver.js |
| Data | **Postgres on Supabase**, **Drizzle ORM**, 8 SQL migrations in `drizzle/` (about 45 tables), RLS lockdown, Supabase Realtime + Storage |
| Auth | Better Auth |
| Payments | Square (current), Stripe Connect (supported), simulated mode |
| Email | Nodemailer SMTP (Google Workspace), Resend fallback, React Email |
| AI | OpenAI Responses API (`OPENAI_MODEL`, default `gpt-4.1-mini`) |
| Validation / actions | zod 4, next-safe-action, react-hook-form, `@t3-oss/env-nextjs` |
| Hosting | **Vercel**, function region **`dub1`** (Dublin), Vercel Cron |
| Observability | Sentry (only when a DSN is set), structured logs, `/api/health` |
| Quality | Vitest (about 33 unit test files + DB integration tests for authorization), ESLint, GitHub Actions CI (lint, typecheck, test, build) |
| Tooling | pnpm 10, Node ≥ 22 |

**Cron jobs (`vercel.json`)**

| Path | Schedule | Does |
|---|---|---|
| `/api/cron/marketplace` | every 10 min | Expire stale loads and unpaid bookings, auto-complete deliveries after 72 h, retry held payouts, refresh cache |
| `/api/cron/blog` | every 15 min | Publish scheduled posts, refresh blog caches |
| `/api/cron/nurture` | every 15 min | Send due email-sequence steps |
| `/api/cron/square` | daily 06:00 UTC | Refresh Square tokens that expire within 7 days |

**Project layout:** `src/app` (routes), `src/server` (domain services: loads, bids, payments, square, trips, disputes, chat, fleet, ai, nurture, funnel, matcher, geo, auth, db/schema), `src/features` (UI per domain), `src/components` (M3 UI, sections, theater, webgl, motion), `src/lib` (security, seo, money, realtime), `drizzle/` (migrations), `scripts/`, `tests/`, `content/blog`, `docs/`.

**Useful scripts:** `pnpm dev`, `build`, `lint`, `typecheck`, `test`, `test:integration`, `db:migrate`, `admin:create`, `square:link`, `content:seed`, `legacy:import`, `demo:seed` / `demo:reset` (demo accounts on `@allship.test`), `geo:*`, `tokens`, `icons`.

## 8. Environment variables (names only)

Validated in `src/env.ts`. Set in Vercel; `.env.example` lists most of them. Local files `.env.local` / `.env.recovered.local` are git-ignored and must never be committed.

| Group | Variables |
|---|---|
| Core / app | `NEXT_PUBLIC_APP_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_TRUSTED_ORIGINS`, `NODE_ENV`, `LOG_LEVEL` |
| Database | `DATABASE_URL` (app, pooler), `DATABASE_URL_MIGRATIONS` (migrations and scripts) |
| Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` |
| Google sign-in / maps | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_MAPS_SERVER_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_KEY` |
| Email | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` |
| Payments — Square | `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET`, `SQUARE_ENVIRONMENT` (`production` / `sandbox`), `PAYMENTS_MODE` |
| Payments — Stripe (optional) | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |
| Marketplace | `PLATFORM_FEE_BPS`, `FMCSA_WEB_KEY`, `CRON_SECRET` |
| Bot protection | `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` |
| AI | `OPENAI_API_KEY`, `OPENAI_MODEL` |
| Admin alerts | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID` |
| Rate limiting (declared, not used by the current limiter) | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` |
| Analytics | `NEXT_PUBLIC_GTM_ID` |
| Monitoring | `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`, `SENTRY_TRACES_SAMPLE_RATE`, `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` |
| Dev / build only | `ALLOW_UNVERIFIED_CARRIERS` (never in production), `SKIP_ENV_VALIDATION`, `DEMO_PASSWORD`, `NEXT_DIST_DIR` |

## 9. Existing documentation in the repo

| File | What it contains | Status |
|---|---|---|
| `README.md` | Portfolio-style overview: story, product tour, architecture diagrams (load lifecycle, money flow), engineering highlights, stack, local run | Good for architecture; **payments and email text is outdated** (describes Stripe + Resend) |
| `DEVELOPMENT.md` | Developer guide: run locally, database, production services setup, observability, CSP, privacy, scripts, demo accounts | Mostly current; Stripe/Resend sections predate Square/SMTP |
| `HANDOFF.md` | Long internal handoff dated 2026-10-05: owner rules, stack, repo map, phases, marketing rebuild status, open items | Historical snapshot; some "next steps" are done |
| `docs/architecture.md` | Original v2 architecture decisions (some planned items, e.g. Inngest, Upstash, next-intl, were not adopted) | Design intent, partly diverged |
| `docs/product-map.md` | Map of the legacy app's flows | Reference |
| `docs/content-inventory.md` | Full copy, forms and assets of the old marketing site per route | Reference (2,360 lines) |
| `docs/seo-plan.md` | Page and blog plan, keywords | Reference |
| `docs/design-direction.md` | Material 3 / Google Sans direction | Reference |
| `docs/legacy-data-report.md` | What was imported from the old MongoDB and what was dropped | Reference |
| `docs/decisions.md` | 7 open business and legal decisions | Still open |
| `content/blog/*.md` | 6 SEO articles (verify movers, scams, valuation, freight class, auto transport, carriers) | Content |
| `.github/workflows/ci.yml` | CI pipeline | Active |
| `marketing/creatives/` | Ad creatives and promo video sources | Untracked, not part of the app |

## 10. Known gaps and roadmap

Inferred from the code, the docs and the history; none of these were tested against production.

**Payments**
- **Square has no refund or carrier-payout path.** Refunds (`disputes/service.ts`) and carrier transfers (`payouts.ts`) only work with Stripe or in simulated mode. Under Square in production this affects dispute refunds and full-escrow payouts (the moving 10% booking fee flow has nothing to transfer, since the mover is paid by the customer on delivery). Refunds of test charges are done by hand in Square. Decide whether to build Square refunds / payouts or return to Stripe Connect.
- A single Square merchant account receives all money; there is no Square split to carriers.
- Real-key end-to-end runs (Stripe test mode, Supabase Realtime and Storage, Google Maps/Places) are listed as unverified.
- The 30-minute payment window and a manual refund for superseded payments are open points.

**Business and legal (`docs/decisions.md`)**
- Carrier fee (0% today; the old site mentioned 5.5% dispatch fee).
- Legal pages are drafts pending a lawyer (late-cancel fee, retention, governing law, FMCSA broker registration).
- Calculator rates are working assumptions; support hours not published; example UI amounts are labelled "Example".

**Product and engineering**
- Marketing performance: Lighthouse mobile scores were 59–85 in the last audit (target ≥ 90); the `/tools` index page, branded images in shared benefit assets, and a soft `/safety` photo were open items.
- "Set a password" for passwordless accounts points to "Forgot password"; multiple stops and photo upload from the old public forms were dropped; the `generate_lead` conversion value is a placeholder of 1 USD.
- Driver documents (CDL, insurance) are stored as audit-log notes, not proper columns.
- The only owner of a carrier with no team can delete their account, leaving an ownerless organization; an admin who disables 2FA keeps access for up to 5 minutes (session cache).
- i18n: only `user.locale` exists, no translations.
- Demo data (`pnpm demo:seed`) must be removed (`demo:reset`) before real customers use the same database; `.env.local` currently points at **production**, so scripts must be run with care.
- Upstash env vars are declared but unused; Better Auth magic-link publishing relies on its internal token format.
- No automated browser (E2E) tests are in the repo; coverage is unit plus DB integration tests.
