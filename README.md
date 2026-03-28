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

The app uses a local persisted mock backend inside the app itself.

It keeps users, inventory, items, and orders in `AsyncStorage`, so the seeded data stays after you close and reopen the app.

To reset the local mock database, uninstall the app or clear app storage on the device.

## Legacy mock server

The old visual test board still exists in `mock-server/`, but the app no longer depends on it.

If you want to inspect it locally:

1. Open a terminal in `mock-server/`
2. Run `node index.js`
3. Open `http://127.0.0.1:3000/orders-test`

## Shopify integration

The mock server now includes a Shopify preview bridge and webhook verifier.

Set these environment variables in `mock-server/` before running the server:

- `SHOPIFY_SHOP_DOMAIN`
- `SHOPIFY_ADMIN_ACCESS_TOKEN`
- `SHOPIFY_WEBHOOK_SECRET`

Preview data is available from `GET /shopify/preview` and returns JSON in this shape:

- `shop` - basic shop metadata such as `id`, `name`, `email`, `myshopifyDomain`, `currencyCode`, and `primaryDomain`
- `products` - GraphQL `nodes` mapped to plain JSON objects with `variants`, `images`, `tags`, and timestamps
- `orders` - GraphQL `nodes` mapped to plain JSON objects with `customer`, `shippingAddress`, `lineItems`, status fields, and totals

Webhook callbacks can be sent to `POST /shopify/webhooks/:topic`. The server verifies the `X-Shopify-Hmac-Sha256` signature with `SHOPIFY_WEBHOOK_SECRET`.

## App data modes

Inside the app login screen, there is now a data-source switch:

- `Factory` keeps using the current local mock database that supports edits and workflow actions.
- `Shopify` loads a separate snapshot database synced from the Shopify preview endpoint and is read-only for editing actions.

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

Use these sample barcodes from the mock data:

- BC001
- BC002
- BC003
- BC004
- BC005
- BC012
- BC017
- BC021
- BC022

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

Use Cloudflare Tunnel to give the backend a stable public HTTPS URL without exposing the server IP.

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
