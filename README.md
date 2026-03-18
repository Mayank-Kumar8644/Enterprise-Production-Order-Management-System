# InduBindu Workspace

This workspace contains the React Native app and the local mock server used for testing.

## Folders

- app/ — mobile app source
- mock-server/ — local API, seeded data, and the orders-test QR board

## Install dependencies

Install dependencies separately in each folder:

1. App
	- cd app
	- npm install
2. Mock server
	- cd mock-server
	- npm install

## Mock server

1. Open a terminal in mock-server/
2. Run node index.js
3. Open http://127.0.0.1:3000/orders-test in your browser

## Notes

- The design/export artifacts at the workspace root are ignored by Git.
- The app folder is tracked as part of this root repository.
- node_modules folders are ignored and should be installed locally with npm install.
