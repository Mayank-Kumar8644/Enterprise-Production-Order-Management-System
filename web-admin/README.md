# InduBindu Web Admin and Backend (Vercel)

This folder contains a deploy-ready Next.js app for:

- Admin and manager web dashboard
- Backend API routes for order and production operations
- Supabase-backed shared state

## Brand palette

- Background: #f7e6e6
- Foreground: #8c2131

## Features implemented

- COD Confirmation tab
- Prepaid Review tab
- All Orders tab with search
- Order actions: confirm, cancel, verify size
- Edit order address, phone, pincode, notes
- Item actions: stage transition, worker assignment, item notes update
- Worker load panel
- Fabric alerts panel
- Ready inventory panel
- Customer history API endpoint
- Static INDUBINDU login wordmark (no bouncing animation)
- Firebase-authenticated web login (Google and OTP) with role mapping from Supabase state

## API endpoints

- GET /api/health
- POST /api/auth/login
- GET /api/auth/me
- POST /api/auth/logout
- GET /api/dashboard
- GET /api/orders
- PATCH /api/orders/:orderId
- PATCH /api/items/:itemId
- GET /api/workers
- GET /api/fabric
- GET /api/inventory
- GET /api/customers/history?q=phone-or-email-or-name

## Environment variables

Set these in Vercel Project Settings:

- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY (recommended for server routes)
- SUPABASE_ANON_KEY (fallback)
- SUPABASE_STATE_TABLE (optional, default: indubindu_app_state)
- SUPABASE_SHOPIFY_CACHE_ID (optional, default: shopify-cache)
- NEXT_PUBLIC_FIREBASE_API_KEY
- NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
- NEXT_PUBLIC_FIREBASE_PROJECT_ID
- NEXT_PUBLIC_FIREBASE_APP_ID
- NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID (optional)
- FIREBASE_SERVICE_ACCOUNT_JSON (recommended)
- FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY (fallback if JSON is not used)
- WEB_ADMIN_AUTH_REQUIRED (optional, defaults to `true` in production)
- WEB_ADMIN_DEFAULT_ROLE (optional, default: `manager`)
- WEB_ADMIN_ALLOW_DEV_ROLE_HEADER (optional, defaults to `true` in development)
- WEB_ADMIN_DEV_ROLE_HEADER (optional, default: `x-indubindu-role`)
- WEB_ADMIN_API_KEY (optional server-to-server key for admin access)
- WEB_ADMIN_SESSION_SECRET (required for stable login sessions across deploys)
- WEB_ADMIN_SESSION_COOKIE_NAME (optional, default: `indubindu_web_session`)
- WEB_ADMIN_SESSION_TTL_HOURS (optional, default: `12`)

## Auth and RBAC

- All operational API routes now enforce role-based authorization.
- Web login now verifies Firebase ID tokens (Google or OTP) and issues an HttpOnly signed session cookie.
- Admin login opens the admin interface.
- Manager, manufacturing_manager, and customer_support logins open the manager interface.
- Worker roles are blocked from web dashboard login.
- Firebase identity must match an active user in the Supabase-backed production state (email or phone).
- If needed, production can still use `Authorization: Bearer <supabase_access_token>`.
- `WEB_ADMIN_AUTH_REQUIRED=0` remains available as fallback env-mode access.

Current route protection:

- Read dashboards/orders/workers/fabric/inventory/customer history:
  - `admin`, `manager`, `manufacturing_manager`, `customer_support`
- Update orders:
  - `admin`, `manager`, `manufacturing_manager`, `customer_support`
  - `cancel` action is `admin` only
- Update items/stages/assignments:
  - `admin`, `manager`, `manufacturing_manager`, `cutting`, `tailor`, `handwork`, `qc`, `packing`
  - `assign` and `unassign` actions are `admin`/`manufacturing_manager` only

## Local development

1. cd web-admin
2. npm install
3. npm run dev

## Deploy to Vercel

1. Push this repo to GitHub
2. Import the project in Vercel
3. Set the environment variables above
4. Deploy

The same deployment serves both frontend pages and backend APIs.
