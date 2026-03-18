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
