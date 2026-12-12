# T-GO Travels — Car Rental & Self-Drive Booking Platform

A lightweight, zero-dependency car rental and self-drive booking web application built with vanilla HTML/CSS/JavaScript and a Node.js HTTP backend. Customers can book 5- or 7-seater rides online without creating an account, while a single administrator manages bookings, customer verification documents, and WhatsApp/Telegram alerts from a protected admin portal.

---

## Key Features

- **Public Booking Flow (`#services`)**
  - **Service modes:** **Rent** (chauffeur-driven) and **Self Drive**.
  - **Trip options:** One-way or Round-trip (with return date & time) and 5- or 7-seater selection.
  - **India Location Autocomplete:** Combines a built-in offline directory of major Indian cities/states with live OpenStreetMap search via [Photon](https://photon.komoot.io/).
  - **Self-Drive KYC Uploads:** Client-side image resizing via `<canvas>` plus PDF support (up to 1 MB) for Aadhaar, Driving Licence, and Customer Photo, with explicit verification consent.
  - **Validation:** Field-level inline validation (`aria-invalid` / `aria-describedby`) on the client and strict server-side date/time (`Asia/Kolkata`), consent, and file magic-byte verification.

- **Admin Portal (`#admin`)**
  - **Hidden entry:** Not linked in the public navigation; open via `#admin` or by triple-clicking the header logo.
  - **Single-admin authentication:** Password hashing with `crypto.scryptSync` + timing-safe comparison and 12-hour bearer session tokens.
  - **Booking management:** Live search (ID, customer, mobile, pickup, drop), status filters (`new`, `confirmed`, `completed`, `cancelled`), two-step delete confirmation, and auto-refresh every 20 seconds.
  - **Document viewer & export:** Native `<dialog>` preview for uploaded images/PDFs, MIME-matched downloads, formula-safe CSV export, and one-click pre-filled WhatsApp confirmation links (`wa.me`).

- **Reliable Alert Outbox**
  - Disk-backed delivery queue (`outbox.json`) that notifies the admin on new bookings and automatically retries every 60 seconds if a messaging provider is temporarily unreachable.
  - Supports **Telegram**, **WhatsApp Business Cloud API (`meta`)**, **CallMeBot**, multiple providers simultaneously, or **`console`** dry-run mode.

- **SEO & Production Readiness**
  - Dynamic `/robots.txt`, `/sitemap.xml`, Open Graph metadata, and `AutoRental` JSON-LD structured data using `SITE_URL`.
  - Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`), reverse-proxy rate limiting (`TRUST_PROXY`), and container deployment via `Dockerfile` + `render.yaml`.

---

## Project Structure

```text
tgo-website/
├── index.html            # Single-page app views (#home, #services, #privacy, #admin)
├── style.css             # Responsive light/dark theme, animations, and layout styles
├── config.js             # Business details, policy date, and API base URL resolution
├── intro.js              # Splash logo intro animation with reduced-motion & error fallbacks
├── places.js             # India pickup/drop autocomplete (offline list + Photon API)
├── booking.js            # Booking form validation, image compression, and submission
├── admin.js              # Admin auth, bookings table, CSV export, and document viewer
├── privacy.js            # Populates business details into the Privacy Policy & footer
├── router.js             # Hash-based view router (#home, #services, #privacy, #admin)
├── start-server.bat      # Windows launcher script
├── Dockerfile            # Node 20 Alpine container image
├── render.yaml           # Render Blueprint (web service + persistent 1 GB disk)
├── DEPLOY.md             # Step-by-step cloud deployment & Google indexing guide
└── server/
    ├── server.js         # Zero-dependency Node.js HTTP API, static server, & alert outbox
    ├── .env.example      # Environment variable template
    └── data/             # Runtime storage (gitignored: bookings, backups, files, admin)
```

---

## Prerequisites

- **Node.js 18+** (uses built-in `fetch`, `http`, `fs`, `path`, and `crypto` — no `npm install` required).

---

## Quick Start

### 1. Configure Environment & Business Info

Copy the example environment file and configure your notification provider:

```bash
cp server/.env.example server/.env
```

On Windows PowerShell:

```powershell
Copy-Item server\.env.example server\.env
```

Update `config.js` before going live to set your business contact details:

```js
business: { name: 'T-GO Travels', email: 'you@example.com', phone: '+91-XXXXXXXXXX' },
policyUpdated: '11 November 2026',
```

### 2. Start the Server

Run with Node.js from the project root:

```bash
node server/server.js
```

Or on Windows, double-click `start-server.bat`.

The app will be available at:
- **Public website:** `http://localhost:3000`
- **Admin portal:** `http://localhost:3000/#admin`

### 3. Register the Admin Account

1. Open `http://localhost:3000/#admin` and switch to the **Register** tab.
2. When `ADMIN_SETUP_CODE` is unset, registration is restricted to localhost (`127.0.0.1` / `::1`). When `ADMIN_SETUP_CODE` is set (recommended for cloud hosting), enter that code during registration.
3. Only **one** admin account can be registered. To reset it locally, stop the server and remove `server/data/admin.json`.

---

## Configuration Reference

### Server Environment Variables (`server/.env`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port. |
| `PROVIDER` | `console` | Comma-separated alert providers: `console`, `telegram`, `callmebot`, `meta`. |
| `ADMIN_WHATSAPP` | `916302274952` | Admin phone number (digits with country code) used by `callmebot` / `meta`. |
| `TELEGRAM_TOKEN` | — | Bot token from `@BotFather` (required if `PROVIDER` includes `telegram`). |
| `TELEGRAM_CHAT_ID` | — | Target chat ID (required if `PROVIDER` includes `telegram`). |
| `CALLMEBOT_APIKEY` | — | API key from CallMeBot (required if `PROVIDER` includes `callmebot`). |
| `META_TOKEN` | — | WhatsApp Business Cloud API access token (also sends customer confirmations as **T-GO Travels**). |
| `META_PHONE_ID` | — | WhatsApp Business Phone Number ID. |
| `META_TEMPLATE` | — | Optional approved Meta template name for admin alerts (single `{{1}}` body variable). |
| `META_TEMPLATE_LANG` | `en` | Language code for `META_TEMPLATE`. |
| `META_CUSTOMER_TEMPLATE` | — | Approved Meta utility template name for automated customer ride confirmations. |
| `META_CUSTOMER_TEMPLATE_LANG` | `en` | Language code for `META_CUSTOMER_TEMPLATE`. |
| `META_CUSTOMER_TEMPLATE_PARAMS` | `single` | `single` (one `{{1}}` summary) or `fields` (6 parameters: name, ID, service, route, date/time, trip). |
| `ADMIN_SETUP_CODE` | — | Secret code required to register the single admin remotely (e.g., on Render). |
| `DATA_DIR` | `server/data` | Directory for bookings, backups, uploaded documents, and `admin.json`. |
| `SITE_URL` | — | Public canonical URL (e.g., `https://www.tgotravels.in`) for SEO & default CORS. |
| `ALLOW_ORIGIN` | `SITE_URL` or `*` | Explicit `Access-Control-Allow-Origin` header value. |
| `TRUST_PROXY` | `false` (`true` on Render) | Set to `1` behind a reverse proxy so rate limits and `isLocal` use `X-Forwarded-For`. |

### CLI Utilities

```bash
# Discover your Telegram chat ID after messaging your bot
node server/server.js --telegram-id

# Send a test alert through the configured PROVIDER(s)
node server/server.js --test
```

---

## API Overview

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /health` | Public | Health check (`{ ok, provider }`). |
| `POST /api/bookings` | Public | Validate and store a new booking (and Self Drive KYC files), then queue admin alert. |
| `GET /api/admin/status` | Public | Returns `{ setup, needsCode, local }` for the admin auth UI. |
| `POST /api/admin/setup` | Public (1x) | Create the single admin account (localhost-only or `ADMIN_SETUP_CODE`). |
| `POST /api/admin/login` | Public | Authenticate admin and issue a 12-hour bearer token. |
| `POST /api/admin/logout` | Bearer | Invalidate the current session token. |
| `GET /api/admin/bookings` | Bearer | List bookings (newest first) with document metadata and alert status. |
| `PATCH /api/admin/bookings/:id` | Bearer | Update booking status (`new`, `confirmed`, `completed`, `cancelled`). |
| `DELETE /api/admin/bookings/:id` | Bearer | Delete booking, uploaded files, and any pending outbox alert. |
| `POST /api/admin/bookings/:id/resend` | Bearer | Re-queue an admin notification for a booking. |
| `GET /api/admin/bookings/:id/files/:kind` | Bearer | Retrieve `aadhaar`, `licence`, or `photo` with `Cache-Control: no-store`. |

---

## Data Storage & Security

- **Persistent files (`DATA_DIR`):**
  - `bookings.json` — active booking records.
  - `backups/bookings-YYYY-MM-DD.json` — automatic daily snapshots (latest 30 days retained).
  - `files/` — uploaded Aadhaar, licence, and photo files (stored unencrypted on disk; keep `DATA_DIR` private and backed up).
  - `admin.json` — admin mobile number, random salt, and `scrypt` password hash.
  - `outbox.json` — pending booking IDs awaiting alert delivery.
- **Repository hygiene:** `server/.env`, `server/data/`, `node_modules/`, and `*.zip` are excluded in both `.gitignore` and `.dockerignore`. Never commit live credentials or customer documents.

---

## Deployment

This repository includes a `Dockerfile` and `render.yaml` configured with a persistent `/data` disk (required so bookings, uploaded documents, and the admin account persist across restarts).

See [DEPLOY.md](DEPLOY.md) for the complete Render deployment and Google Search Console setup walkthrough.
