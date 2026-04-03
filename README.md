# InduBindu

InduBindu is a React Native manufacturing workflow app for factory floor operators, managers, and admins.

## What is included

- OTP login flow with persisted session restore
- Test mode with OTP `123456`
- Role-based dashboards for workers, managers, and admins
- QR/barcode scanner flow
- Item detail workflow with stage actions, assignment, QC, and inventory decisions
- Order detail view
- Admin analytics, exports, and worker management
- Fully in-app mock backend with persisted seed data
- Shared theme and type definitions
- Loading screen while app state restores

## Quick start

1. Install app dependencies
   - `cd app`
   - `npm install`
2. Start the app
   - `npm start`
3. Open on Android
   - press `a` in the Expo terminal, or use Expo Go / a dev build on a connected device

## Device testing

For a physical Android phone:

- connect the phone to the same network as your computer, or use USB debugging
- start Expo in LAN mode
- scan the Expo QR from the terminal or Expo Dev Tools
- sign in with a test phone number and OTP `123456`

## Mock data storage

The app now persists factory data to Supabase when `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are set.

If Supabase is unavailable, it falls back to `AsyncStorage` on the device.

Factory users, inventory, items, and orders are stored as a JSON snapshot, so the seeded data survives app restarts without a continuously running backend.

Before first launch, create the `public.indubindu_app_state` table by running [app/supabase/schema.sql](app/supabase/schema.sql) in your Supabase SQL editor.

To reset the local mock database, uninstall the app or clear app storage on the device.

## Legacy mock server

The old visual test board still exists in `mock-server/`, but the app no longer depends on it.

The server is now optional and only needed if you want to generate Shopify preview snapshots from the backend bridge.

If you want to inspect it locally:

1. Open a terminal in `mock-server/`
2. Run `node index.js`
3. Open `http://127.0.0.1:3000/orders-test`

## Shopify integration

The app loads Shopify data from a Supabase Edge Function instead of the local mock server.

The function lives in [app/supabase/functions/shopify-preview/index.ts](app/supabase/functions/shopify-preview/index.ts) and returns the preview JSON the app already expects.

When Shopify mode is enabled, the app refreshes the snapshot when it starts and again every 10 minutes while it stays active.

Set these Supabase CLI secrets before deploying the function:

- `SHOPIFY_SHOP_DOMAIN`
- `SHOPIFY_ADMIN_ACCESS_TOKEN`
- `SHOPIFY_API_VERSION` if you want to override the default

Deploy with the Supabase CLI, then point `EXPO_PUBLIC_SHOPIFY_PREVIEW_URL` at `https://<project-ref>.supabase.co/functions/v1/shopify-preview`.

Recommended CLI flow:

1. `cd app`
2. `npx supabase login`
3. `npx supabase link --project-ref ovlujsaqjzzvygwzogyw`
4. `npx supabase secrets set SHOPIFY_SHOP_DOMAIN=... SHOPIFY_ADMIN_ACCESS_TOKEN=... SHOPIFY_API_VERSION=2026-01`
5. `npx supabase functions deploy shopify-preview`
6. Rebuild the app so it picks up the new preview URL

To generate random test data in the Shopify store, run `npm run shopify:seed -- --products 4 --orders 3` from `app/` after setting `SHOPIFY_ADMIN_ACCESS_TOKEN` in the shell.

### Get Shopify admin token via OAuth

If you only have Shopify app credentials (client id and client secret), use this script to complete OAuth and exchange the code for an admin access token:

1. `node laptop-shopify-orders/get-admin-token-oauth.mjs --shop=<your-shop>.myshopify.com --clientId=<app-client-id> --clientSecret=<app-client-secret> --redirectUri=<your-configured-redirect-uri>`
2. Open the printed authorize URL.
3. Approve app install in Shopify.
4. The script captures the callback code, exchanges it, verifies the token with `/shop.json`, and saves:
   - `SHOPIFY_SHOP_DOMAIN`
   - `SHOPIFY_ADMIN_ACCESS_TOKEN`
   - `SHOPIFY_API_VERSION`

By default the script writes to `.env` in the current directory. Use `--saveEnvFile=<path>` if you want to write to another env file such as `mock-server/.env`.

## App data modes

Inside the app login screen, there is now a data-source switch:

- `Factory` keeps using the current local mock database that supports edits and workflow actions.
- `Shopify` loads a separate snapshot database. If a preview URL is configured, it syncs from that endpoint; otherwise it falls back to a local snapshot copy.
- `Shopify` refreshes automatically on startup, on resume, and every 10 minutes while the app is active.

The Shopify snapshot stays stored separately from the factory data so you can switch back and forth without losing the current mock state.

## Test accounts

The mock backend includes these roles:

- admin
- manager
- cutting
- tailor
- handwork
- qc
- packing

## Sample QR/barcodes

Use this canonical scan format from the mock data: `ORDERID-ITEMID`.

Examples:

- O-2401-MI-001
- O-2401-MI-002
- O-2402-MI-003
- O-2402-MI-004
- O-2403-MI-005
- O-2499-MI-031-1

## Notes

- The app uses the in-app mock backend by default.
- Real Firebase OTP still requires a development build.
- The app icon/launcher branding is still not matching the requested final asset in the current device build.
- In the current build, the app opens and then closes on launch on some devices, so the Android launcher behavior still needs follow-up.
- App icon changes take effect after rebuilding/reinstalling the dev client.

## Project structure

- App entry: `app/App.tsx`
- Screens: `app/src/features/`
- Navigation: `app/src/navigation/`
- API client: `app/src/api/`
- Theme: `app/src/theme/`
- Types: `app/src/types/`
- Local mock backend: `app/src/mock/`
- Legacy mock server: `mock-server/`

## Workspace notes

- The app folder is tracked as part of this root repository.
- `node_modules` folders are ignored and should be installed locally with `npm install`.

## RAID server workspace

If you want to run commands on the RAID server and keep them scoped to the `yash` workspace, use the helper scripts in `scripts/`:

- Sync this repo to the RAID workspace:
  - `bash scripts/raid-sync.sh`
- Run any shell command on the server after forcing `cd` into the remote workspace first:
  - `bash scripts/raid-run.sh 'npm start'`
  - `bash scripts/raid-run.sh 'cd app && npm run android'`
  - `bash scripts/raid-run.sh 'cd mock-server && node index.js'`

Defaults:

- host: `10.36.16.97`
- user: `raid`
- remote workspace: `/home/raid/yash/InduBindu_App`

You can override any of those with environment variables, for example:

```bash
RAID_REMOTE_DIR=/home/raid/yash/InduBindu_App bash scripts/raid-run.sh 'npm start'
```

For Android builds, the remote host still needs the Android toolchain, Java, Node.js, and project dependencies installed. The script only moves execution; it does not provision those tools.

## Cloudflare setup

Use Cloudflare Tunnel only if you still want a public backend bridge. The app does not require it for normal factory data use anymore.

Recommended flow:

1. Create and route a named tunnel to a hostname:
   - `bash scripts/cloudflare-persistent-setup.sh`
2. Start the backend:
   - `cd mock-server && npm run start`
3. Run the named tunnel:
   - `bash scripts/cloudflare-persistent-run.sh`
4. Point the app at that hostname in `app/.env`:
   - `EXPO_PUBLIC_API_URL=https://api.indubindu.com`
5. Rebuild the Android release APK so the hostname is baked into the bundle.

One-command release flow:

- `CLOUDFLARE_HOSTNAME=api.indubindu.com bash scripts/cloudflare-release.sh`

That helper builds the Android release APK using the fixed hostname in `app/.env` and sends the APK with `./sendapk.sh`. Use the quick tunnel flow only if you have not set up the persistent hostname yet.

Notes:

- The app must not point at `127.0.0.1` or `10.x.x.x` in production.
- Only the backend talks to MongoDB Atlas; the phone never connects to Atlas directly.
- If you use a custom Cloudflare hostname, keep it HTTPS and stable across devices.
