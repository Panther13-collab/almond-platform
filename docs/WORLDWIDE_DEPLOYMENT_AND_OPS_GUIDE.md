# Almond Jobs — Worldwide Deployment, Operations & Next-Phase Roadmap

This guide covers all **external setup steps (outside the codebase)** required to make **Almond Jobs (`almondjobs.com`)** fast, visible, and reliable for candidates worldwide, plus the saved roadmap for **Phase 2 (Admin Automation)** and **Phase 3 (Landing Page UI Upgrade)**.

---

## Quick Verification: Razorpay Live Setup

You already completed KYC, set live `rzp_live_` keys, enabled **International Payments**, and added the live webhook. Confirm these two remaining items in Razorpay Dashboard:

1. **Verify Exact Webhook Endpoint URL:**
   - The backend route in `platform/app.py` is:
     `https://almondjobs.com/api/razorpay/webhook`
2. **Save `RAZORPAY_WEBHOOK_SECRET` in `.env` & Render:**
   - Currently `RAZORPAY_WEBHOOK_SECRET` is unset in `.env`. Copy the **Webhook Secret** you set in Razorpay Dashboard (`Account & Settings -> Webhooks`) and add it to both local `platform/.env` and Render Environment Variables:
     `RAZORPAY_WEBHOOK_SECRET=<your_webhook_secret>`
3. **Optional Event Cleanup:**
   - Having all 55 events checked is harmless because `/api/razorpay/webhook` only processes `payment.captured` and `order.paid`, though narrowing active events to **`payment.captured`** and **`order.paid`** reduces unnecessary webhook calls.

---

## Part B: Render Upgrade, Persistence & Environment Variables

1. **Upgrade Instance Tier:**
   - Open your Render Web Service (`almondjobs.com`) -> **Settings / Instance Type** -> upgrade from Free to **Starter** (or **Standard+** for higher Playwright PDF & search concurrency).
   - This eliminates the 15-minute Free-tier sleep/cold-start delay. *(`.github/workflows/keep_alive.yml` can remain as a lightweight `/health` uptime monitor.)*
2. **Confirm Service Commands:**
   - **Root Directory:** `platform` *(or repo root if configured accordingly)*
   - **Build Command:** `pip install -r requirements.txt && playwright install chromium` *(if using Playwright PDF generation)*
   - **Start Command:** `uvicorn app:app --host 0.0.0.0 --port $PORT`
   - **Health Check Path:** `/health`
3. **Add a Persistent Disk (Recommended While Using Local SQLite + `uploads/`):**
   - Go to **Disks -> Add Disk** -> mount to your `data` / `uploads` directory so `almond_auth.db`, feed caches, and uploaded resumes survive deploys & restarts alongside Supabase cloud sync.
4. **Verify All Environment Variables in Render (`Environment -> Env Vars`):**
   - **Database / Auth:** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - **Payments:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - **Google Sign-In:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
   - **Transactional Email:** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
   - **Admin & Tracking:** `ALMOND_ADMIN_KEY`, `GA_MEASUREMENT_ID` *(currently unset — add `G-XXXXXXXXXX` from Google Analytics 4)*, `META_PIXEL_ID` *(can also be saved in `/admin -> Settings`)*

---

## Part C: Cloudflare DNS, Global Edge Proxy & Geo-Routing Setup

Almond Jobs reads Cloudflare headers (`cf-ipcountry`, `cf-ipcity`, `cf-region`) in `app.py` to detect every international visitor's country, switch pricing currency (`INR` / `USD` / `EUR` / `GBP`), and preload region-relevant job feeds. **Without Cloudflare's orange-cloud proxy active, `/api/geo-currency` falls back to browser heuristics.**

1. **Add Site to Cloudflare:**
   - Sign in to Cloudflare (Free plan works) -> **Add a Site** -> enter `almondjobs.com` -> select **Free Plan**.
2. **Point Registrar Nameservers to Cloudflare:**
   - Cloudflare gives you two nameservers (e.g., `ada.ns.cloudflare.com`, `bob.ns.cloudflare.com`).
   - Open your domain registrar dashboard (GoDaddy / Namecheap / Hostinger / etc.) -> **DNS / Nameservers -> Custom Nameservers** -> replace existing nameservers with Cloudflare's two nameservers. Wait 5–30 minutes for propagation.
3. **Configure DNS Records in Cloudflare (`DNS -> Records`):**
   - Get the custom domain target from **Render -> Settings -> Custom Domains** (`almondjobs.com` and `www.almondjobs.com`):
     - Root `@` (`almondjobs.com`): `A` record to Render's IP *(or `CNAME` flattening to `<your-app>.onrender.com`)* -> **Proxy Status: Proxied (Orange Cloud ON)**.
     - Subdomain `www`: `CNAME` to `<your-app>.onrender.com` -> **Proxy Status: Proxied (Orange Cloud ON)**.
   - Add a **Redirect Rule** (or Page Rule) redirecting `www.almondjobs.com/*` -> `https://almondjobs.com/$1` (`301 Permanent`) so SEO canonical authority stays unified on `https://almondjobs.com`.
4. **SSL/TLS Settings (`SSL/TLS -> Overview`):**
   - Set encryption mode to **Full (strict)**.
   - Under **SSL/TLS -> Edge Certificates**, turn ON **Always Use HTTPS** and **Automatic HTTPS Rewrites**.
5. **Caching Rules (`Caching -> Cache Rules`) — Very Important:**
   - **Cache static assets globally:** Create a Cache Rule matching URI Path starts with `/static/` -> **Eligible for cache** (Edge TTL e.g. 7 days) so `app.js`, explainer video `.mp4`, posters, and icons load fast across US/EU/APAC.
   - **Bypass edge HTML caching on dynamic routes:** Ensure `/` (`index.html` injects per-country `server-geo-country` meta tags + SSR feed), `/api/*`, and `/admin*` stay **Bypass cache** so visitors from different countries never receive someone else's cached HTML or session state.
6. **Verify Cloudflare Geo Headers Work Live:**
   - Visit `https://almondjobs.com/api/geo-currency` after DNS propagates.
   - Confirm `"source": "cf-ipcountry"` (instead of `"fallback"`) and your detected `"country"` & `"currency"`.

---

## Part D: Google Cloud OAuth, Search Consoles, Analytics & Global Email Deliverability

### D1. Google Cloud Console (Worldwide Google Login)
1. Go to **Google Cloud Console -> APIs & Services -> OAuth consent screen**:
   - Ensure **Publishing status** is **`In production`** (not *Testing*, which restricts login to up to 100 manually listed test users).
   - Confirm Authorized domains includes `almondjobs.com`.
2. Go to **APIs & Services -> Credentials -> OAuth 2.0 Client IDs**:
   - **Authorized JavaScript origins:**
     - `https://almondjobs.com`
     - `https://www.almondjobs.com`
   - **Authorized redirect URIs (exact route from `platform/app.py`):**
     - `https://almondjobs.com/api/auth/google/callback`

### D2. Google Search Console, Bing Webmaster Tools & GA4
*(Verification files are already wired in `platform/static/` and `platform/app.py`: `/google432aa8a1b134fe0c.html`, `/BingSiteAuth.xml`, and IndexNow keys `/b7e4f8812c854e4c92da1578f56efb89.txt` & `/indexnow-key.txt`.)*

1. **Google Search Console:**
   - Add property **`https://almondjobs.com`** (URL-prefix or Domain property via Cloudflare TXT).
   - Open **Sitemaps** -> submit **`https://almondjobs.com/sitemap.xml`**.
   - Verify Google sees all 3 child sitemaps: `sitemap-main.xml`, `sitemap-categories.xml` (including the 7 global hubs like `/jobs/remote-us-tech-jobs`, `/jobs/global-remote-engineering`), and `sitemap-jobs.xml`.
   - Use **URL Inspection** on `https://almondjobs.com/` and `https://almondjobs.com/jobs/global-remote-engineering` -> **Request Indexing**.
2. **Bing Webmaster Tools (Powers Bing, Yahoo, DuckDuckGo, Copilot):**
   - Verify via **Import from Google Search Console** or `/BingSiteAuth.xml`.
   - Submit **`https://almondjobs.com/sitemap.xml`**.
3. **Google Analytics 4 (GA4):**
   - Create a GA4 property in Google Analytics -> Data Streams -> Web (`https://almondjobs.com`) -> copy Measurement ID (`G-XXXXXXXXXX`) -> set `GA_MEASUREMENT_ID=G-XXXXXXXXXX` in Render Env Vars.

### D3. Custom Domain Email Authentication (For Worldwide OTP & Automated Emails)
Personal Gmail SMTP has strict daily limits (~500/day) and triggers spam filters at scale across international mailboxes. Before enabling automated onboarding, expiry, and social-proof emails in Phase 2:
1. Connect a transactional email provider (**Resend**, **Amazon SES**, **Brevo**, or **Postmark**) to your sending domain (e.g., `noreply@almondjobs.com` / `hello@almondjobs.com`).
2. Add the provider's **SPF (`TXT`)**, **DKIM (`CNAME`/`TXT`)**, and **`_dmarc` (`TXT`)** records inside **Cloudflare -> DNS** (keep Proxy Status = **DNS Only / Grey Cloud** for all email DNS records).
3. Update `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in `.env` & Render.

---

## Saved Roadmap for Upcoming Phases

### Phase 2: Admin Page Automation, Notifications & Coupon Tracking
- **Automated Welcome / Onboarding Outreach:** Trigger onboarding welcome Emails & WhatsApp notifications when users sign up.
- **Automated Pro Subscription Expiry Reminders (15 / 10 / 7 Days Before Expiry):**
  - Send scheduled automated reminder emails at **15 days**, **10 days**, and **7 days** before `paid_until` expires.
  - Include the member's **last 7 days summary / activity & unlocked job feed details** inside the reminder email.
- **Non-Paid User Nurturing (Without Arbitrary Price Cuts):**
  - Since pricing is fixed and transparent, do **not** spam price-drop offers to non-paying signups.
  - Instead, send curated **testimonials, real user feedback highlights, and "recently hired" community win stories** via Email / WhatsApp to build trust and convert free users organically.
- **Coupon Codes & Outreach Status Tracking in `/admin`:**
  - Create/manage targeted **coupon codes** and track delivery/engagement status per candidate in `/admin` (who received welcome, testimonial/hired stories, 15/10/7-day expiry reminders, or coupon codes, plus open/redemption/conversion state).

### Phase 3: Landing Page UI Upgrade
- Implement bespoke human-designed landing page UI concepts once design references are shared.
