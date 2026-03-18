# InduBindu App

InduBindu is an Expo + React Native manufacturing workflow app for factory floor operators, managers, and admins.

## What is included

- OTP login flow with persisted session restore
- Role-based dashboards for workers, managers, and admins
- QR/barcode scanner flow
- Item detail workflow with stage actions, assignment, QC, and inventory decisions
- Order detail view
- Admin analytics, exports, and worker management
- Mock-server-friendly API client
- Shared theme and type definitions

## Quick start

1. Install dependencies
   - `npm install`
2. Start the app
   - `npm start`
3. Open on Android
   - press `a` in the Expo terminal, or use Expo Go on a connected device

## Device testing

For a physical Android phone:

- connect the phone to the same network as your computer, or use USB debugging
- start Expo in LAN mode
- scan the Expo QR from the terminal or Expo Dev Tools
- sign in with a test phone number and OTP from the mock server

## Mock server

The local test backend lives in the sibling folder `../mock-server` in this workspace.

Start it separately before testing the app:

1. Open a terminal in the mock-server folder
2. Run the server from there
3. Keep it running while you use the app

Typical flow:

1. Start the mock server from the mock-server folder
2. Open the internal order/QR test board at http://127.0.0.1:3000/orders-test
3. Scan a sample QR/barcode from the board into the app
4. Test workflow actions, assignment, QC, export, and image download

### orders-test page

Use http://127.0.0.1:3000/orders-test as the visual testing board.

- It lists the seeded orders and items.
- It shows the QR/barcode data for each item.
- Open it in your browser while the mock server is running.
- If the page does not load, start the mock server first.
- Use the displayed barcodes like BC001, BC002, BC003, BC004, BC005, BC012, BC017, BC021, and BC022 for app testing.
- This page is only for local simulation and should not be used as the real customer flow.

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

- The app is currently wired to the mock OTP flow.
- Firebase auth is intentionally disabled for now.
- If you change the API host, update EXPO_PUBLIC_API_URL in the local environment file.

## Project structure

- App entry: App.tsx
- Screens: src/features/
- Navigation: src/navigation/
- API client: src/api/
- Theme: src/theme/
- Types: src/types/
- Mock fixtures: test-data/
