# InduBindu — Organized Project Context

> Single source of truth for engineers/agents picking up this project. Built fresh from the
> codebase (not copied from the old `InduBindu_AI_Context/INDUBINDU_FRESH_SESSION_CONTEXT_*.md`,
> which is large and messy). Keep this lean: document what's non-obvious, not what the code
> already says. Last refreshed: 2026-06-22 (see §33 — newest session: No Fabric handling).

---

## 1. What this is

A garment-manufacturing tracking system for a custom-tailoring business. Shopify orders flow
into a factory workflow (cut → stitch → handwork → QC → ship); workers progress each garment by
scanning its QR/barcode, and they're paid per completed stage.

Two apps, one git repo (`YashMahawa/InduBindu`, default branch `main`):

| App | Stack | Who uses it | Deploy |
|-----|-------|-------------|--------|
| **`web-admin/`** | Next.js 14.2 (App Router), React 18 | Admins/managers (browser) | Auto-deploy on push to `main` → Vercel → `https://indubindu.vercel.app` |
| **`app/`** | React Native 0.83 / Expo SDK 55, package `com.indubindu.app` | Factory workers (Android) | Manual APK build + install (see §11) |

Backend is **Supabase Postgres** (project ref `pxhotzevcvzqeapyxwig`, `https://pxhotzevcvzqeapyxwig.supabase.co`).
The mobile app has **no direct DB access** — everything goes through the web-admin API. Other
integrations: Shopify (order/product sync), Firebase (Google sign-in).

---

## 2. Repo layout

```
InduBindu_webadmin_actual/
├── app/                     # React Native / Expo worker app
│   └── android/             # prebuilt native project (release signed w/ debug keystore)
├── web-admin/               # Next.js admin + the API the app talks to
│   ├── app/api/             # API route handlers
│   ├── src/lib/server/      # server logic — normalizedDb.ts is the core engine
│   └── supabase/migrations/ # schema (the DB's history backbone)
├── InduBindu_AI_Context/    # older context docs (messy; superseded by this file)
└── Organized_Context.md     # this file
```

Not an active monorepo — the two apps deploy independently. (Vercel/Turbo env vars exist but each
app is built on its own.)

---

## 3. Infrastructure, secrets & config

**Secrets are never committed in plaintext here and never shipped in the APK.**

- **web-admin** reads `web-admin/.env.production.local` (Vercel-managed). Key var *names* (not values):
  `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_PASSWORD`,
  `NEXT_PUBLIC_SUPABASE_URL`/`_ANON_KEY`, `SHOPIFY_ADMIN_ACCESS_TOKEN` + other `SHOPIFY_*`,
  `FIREBASE_*`/`NEXT_PUBLIC_FIREBASE_*`, `WEB_ADMIN_SESSION_SECRET`, `WEB_ADMIN_AUTH_REQUIRED`.
- **app** reads `app/.env` — only `EXPO_PUBLIC_*` vars (safe to bundle). `EXPO_PUBLIC_API_URL`
  points the app at the web-admin API (defaults to `https://indubindu.vercel.app`).
  `EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` is intentionally **empty** — the service role key must
  never be in the APK.

**Hard rules (carried across sessions):**
- No mock/local fallbacks for real data — the app must read live data via the API.
- Never put the Supabase service role key in the APK.
- Commit/push **only when the user explicitly asks**.
- If you discover an unrelated issue, report it before acting on it.

---

## 4. Data model (Supabase)

Key tables (prefix `indubindu_`):

- **`orders`** — order-level row. Cols incl. `id` (`O-<n>`), `shopify_order_id`, `order_number`,
  `status`, `customer_name/phone/email`, `payment_type` (cod/prepaid), `awb_number`, `raw` jsonb.
- **`order_items`** — the manufacturing unit (SKU × size × piece). **~250k rows.** Cols:
  `id` (`MI-SH-...`), `order_id`, `order_number`, `barcode` (unique), `workflow_status` (mirrors
  `raw.currentStage`), `product_type`, `product_code`, `sku`, `size`, `image_url`,
  `inventory_status`, `updated_at`, and **`raw` jsonb** (see below). Indexed on `barcode`,
  `order_id`, `order_number`, `updated_at`, and an expression index on `raw->>'assignedWorkerId'`.
- **`worker_wage_events`** — immutable wage ledger. One row per paid stage completion.
  PK `id = md5(item_id|worker_id|stage|completed_at)`. Cols: `worker_id`, `worker_name`, `stage`,
  `wage_role`, `item_id`, `product_type`, `rate`, `earnings`, `completed_at`, `work_date` (IST).
- **`worker_daily_wages`** — daily rollup (`worker_id`, `work_date`, `completed_items`, `earnings`).
- **`team_users`** — worker/admin roster (id, name, email/phone, role). Drives both apps' auth.
- **`timeline_comments`** — per-order comment thread.
- **`inventory_variants`** — ready stock (product_code × size × qty).
- **`app_state`** / dashboard refresh-signal table — global flags + realtime refresh versioning.

### The `order_items.raw` JSONB (the heart of an item)
```jsonc
{
  "currentStage": "inStitching",          // mirrors workflow_status column
  "workflowStatus": "inStitching",
  "stageTimeline": [                        // chronological history; source of Product Status History + wages
    { "stage": "inCutting", "startedAt": "...", "completedAt": "...", "workerId": 6, "workerName": "Rishi" },
    ...
  ],
  "assignedWorkerId": 7,                     // ONLY on in* stages + readyForRework (see invariants)
  "assignedWorkerName": "Dhruv Patil",
  "qcDecision": { "approved": false, "rejectionReason": "...", "inspectedAt": "...", "inspectorId": 24 },
  "customer": "...", "customerPhone": "...", "productType": "shirt",
  "qrGeneratedAt": "...", "qrGeneratedBy": 12, "qrDownloadedAt": "..."
}
```

---

## 5. Workflow stages (the manufacturing pipeline)

Allowed transitions are defined in `web-admin/src/lib/server/normalizedDb.ts`
(`WORKFLOW_ALLOWED_TRANSITIONS`, ~line 453). Forward-only DAG with **one** legal loop-back
(`inRework → readyForQc`):

```
pendingConfirmation → confirmed
   ├─(make new)──→ readyForCutting → inCutting → readyForStitching → inStitching
   │                                  → readyForHandwork → inHandwork → readyForQc
   └─(use stock)─────────────────────────────────────────────────────→ readyForQc
                                                  inQualityCheck
                                                    ├─ approve → readyForShipping → shipped → delivered
                                                    └─ reject  → readyForRework → inRework → readyForQc (loop)
cancelled = terminal (reachable from any active stage; compensates the active worker)
```

- **`ready*` = queue stages** (waiting for a worker). **`in*` = active stages** (a worker is on it).
- **`wage_role` mapping** (`indubindu_wage_role_for_stage`): `cutting`, `stitching`, `qc`.
  Rework stages are **unpaid**. Handwork earnings are hidden from the worker UI.

---

## 6. Critical invariants (don't break these)

1. **Worker lives only on active `in*` stages.** `assignedWorkerId`/`assignedWorkerName` are set
   when entering an `in*` stage and cleared on every `ready*`/terminal stage —
   **except `readyForRework`**, which intentionally keeps the original tailor so the scanner can
   gate who picks up the rework.
2. **DB integrity trigger** `enforce_order_item_assignment_integrity` rejects any write that has a
   worker in `raw` while `workflow_status` is in the forbidden list:
   `pendingConfirmation, readyForCutting, readyForStitching, readyForHandwork, readyForQc,
   readyForShipping, shipped, delivered, cancelled`. (`readyForRework` is deliberately **not** in
   this list — migration `20260604090000`.) When transitioning an item TO a terminal/queue stage,
   you must null the worker in `raw` or this trigger throws.
3. **`mapDbItem`** (API serialization) strips the worker for those same queue/terminal stages but
   **keeps it for `readyForRework`** — so the app's "already assigned to another worker" gate works
   on rework items.
4. **Forward-only DAG** — no rewinding past a decision point (also enforced for bulk routing,
   migration `20260603193000`).
5. **Wages: pay each role at most once per item.** A rework item is QC'd twice (two
   `inQualityCheck` timeline entries); the wage trigger keeps only the first per role
   (migration `20260604120000`). The timeline keeps both entries — only the second *payment* is
   dropped, so the web Product Status History still shows both QC passes.

---

## 7. Backend mutation engine

Everything funnels through **`updateItemInDb`** in `web-admin/src/lib/server/normalizedDb.ts`
(~line 3028) and its **`advanceStage(targetStage, opts)`** closure (~line 3199). In one pass it:
- guards the transition against the DAG (unless `force: true` for manager/QC overrides);
- closes the open `in*` timeline entry (`completedAt = now`, backfills worker if missing);
- appends a new `{stage, startedAt, workerId?, workerName?}` entry — **worker stamped only when
  `targetStage.startsWith('in')`**; de-dupes against an already-open entry for that stage;
- syncs `workflow_status` (column) + `raw.currentStage` + `raw.workflowStatus` +
  `raw.stageTimeline` in lockstep.

**Order-level actions** (`confirm`/`ship`/`deliver`/`cancel`) loop over the order's items.
- `ship`/`deliver` must null `assignedWorkerId/Name` in `raw` (rework items carry a worker) and
  surface errors — otherwise the integrity trigger silently strands the item at `readyForShipping`
  while the order shows shipped (this was a real bug — see §13).
- `cancel` compensates a worker mid-`in*`-stage by closing their entry + writing a wage event.

**QC action** (~line 3383): approve → `readyForShipping`; reject → `readyForRework` **and**
auto-assigns the item back to the original tailor (reverse-scans the timeline for the
stitching worker). If the item is still at `readyForQc`, it first synthesizes an `inQualityCheck`
entry stamped with the inspector so QC always shows a worker in history.

---

## 8. Wage system

- Wages are **derived**, not hand-written: DB trigger `indubindu_rebuild_worker_wage_events_for_item`
  fires on any `order_items` insert/update of `raw`/`workflow_status`/`product_type`. It deletes the
  item's wage rows and rebuilds them by walking `stageTimeline` — emitting one event per paid
  `in*`-stage entry that has a `completedAt`, at most once per `wage_role` (the pay-once rule).
- Rates come from a wage-rates config keyed by `(wage_role, product_type)`.
- The worker earnings page (`web-admin/app/dashboard/workers/[workerId]/page.tsx` + API
  `app/api/workers/[workerId]/route.ts`) reads the ledger over a rolling window and aggregates by
  `work_date` (IST) into today/week/month totals + a daily series.
- **Full rebuild is now non-destructive** (migration `20260604130000`): `indubindu_rebuild_worker_wages`
  no longer `TRUNCATE`s the ledger — it loops the per-item rebuild (which upserts each item's rows
  idempotently) and recomputes the daily rollup, under a raised statement timeout. A slow/failed
  rate-change rebuild can therefore no longer blank or stale-out worker wages. `/api/wages` POST now
  returns `rebuildOk:false` on failure (rates still saved) and the web prompts a retry instead of a
  blind "success" toast. This closes the concern parked in
  `InduBindu_AI_Context/PENDING_WAGE_REBUILD_RELIABILITY_FIX.md` (keep the `Math.max` blend + 200-item
  window — still load-bearing).

---

## 9. Worker mobile app (`app/`)

- **Roles:** `cutting`, `tailor`, `handwork`, `qc` (+ `admin`/`manager` bypass). Removed over time:
  `manufacturing_manager`, `customer_support`, `packing`. Source: `app/src/store/useAuthStore.ts`,
  `app/src/types/index.ts`.
- **Login:** Google sign-in (Firebase) validated against `team_users`. OTP login was removed.
- **Scan flow** (`app/src/features/manufacturing/screens/ScannerScreen.tsx`):
  scan → `GET /lookup?token=...` → eligibility checks (role matches stage via `STAGE_ROLES`; not
  assigned to another worker; not busy / no pending rework) → auto-transition `readyFor*→in*` via
  `POST /items/{id}/transition` → navigate to `ItemDetailScreen` **with `prefetchedItem`** so the
  detail screen renders instantly (customer, order #, image, stage are all on that item).
- **Key screens:** Login, WorkerDashboard, Scanner, ItemDetail, OrderDetail.
- **API client:** `app/src/api/client.ts` — base URL from `EXPO_PUBLIC_API_URL`, auto-refreshes
  the Firebase ID token per request. `app/src/mock/mockBackend.ts` exists for dev; its
  `refreshActiveDatabase()`/`loadRemoteDb('factory')` (a full ~250k-item pull) must stay **off** the
  scan/detail critical path — it was the cause of the 10–20s scan freeze (§13).

---

## 10. Web admin (`web-admin/`)

- **Pages** under `app/dashboard`: tabbed hub (`/dashboard?tab=orders|manufacturing|inventory|products|workers|customers`),
  plus detail pages `dashboard/orders/[orderId]`, `dashboard/items/[itemId]`,
  `dashboard/workers/[workerId]` (wages), `dashboard/customers/[customerKey]`. `/login` = Google sign-in.
- **Main API routes** under `app/api/`: `lookup`, `items` (+ `items/[id]/{transition,qc,assign,unassign,update}`,
  `items/batch` for bulk routing), `orders` (+ `orders/[id]/{confirm,deliver,ship-label}`), `workers`,
  `workers/[id]`, `wages`, `dashboard`, `inventory`, `auth/{login,logout,me}`, `webhooks/shopify`,
  `shopify/sync`.
- **Bulk actions:** dashboard → `POST /api/items/batch` (`action: 'bulk-route'`, ≤200 items, admin/manager).
- **Auth:** `requireRoles()` in `src/lib/server/auth.ts` — API key header → session cookie → bearer
  token → dev-header/default-role (gated by `WEB_ADMIN_AUTH_REQUIRED`). Roles resolved from
  `team_users`.

---

## 11. Operational runbook (gotchas learned the hard way)

**Connect to the live DB (psql via `pg`):**
- The `pg` npm package only resolves when Node runs **from inside `web-admin/`**.
- Connection string: `postgresql://postgres:<SUPABASE_DB_PASSWORD>@db.pxhotzevcvzqeapyxwig.supabase.co:5432/postgres`
  — read the password from `web-admin/.env.production.local` and **URL-encode `#` as `%23`**.

**Apply a migration to the live DB:**
- `supabase migration repair --status applied <id>` only marks history — it **does NOT run the SQL**.
- To actually apply, run the migration SQL directly (via `pg`) or `supabase db push`. Migration
  functions here are `CREATE OR REPLACE` + idempotent, so re-running is safe.

**Build & install the Android APK:**
```bash
cd app/android && ./gradlew assembleRelease          # Java 17, Gradle 8.13; ~1 min warm
# output: app/android/app/build/outputs/apk/release/app-<abi>-release.apk  (per-ABI splits)
adb -s <serial> shell getprop ro.product.cpu.abi     # pick the matching ABI (phones: arm64-v8a)
adb -s <serial> install -r app/android/app/build/outputs/apk/release/app-arm64-v8a-release.apk
```
Release builds are signed with the **debug keystore** (`android/app/build.gradle`), so the APK is
self-contained (JS bundled) and installable directly. Bump version in `android/app/build.gradle`.

**Deploy the web/API:** push to `main` → Vercel builds & deploys automatically.

---

## 12. Migrations index (`web-admin/supabase/migrations/`, chronological)

| File (prefix) | Purpose |
|---|---|
| `20260526075000` | `order_items.updated_at` column |
| `20260530090000` | routing indexes (barcode, order_number, updated_at) |
| `20260530093000` | `bulk_route_items` RPC (send to cutting) |
| `20260530100000` | unique barcode constraint (null-safe) |
| `20260531130000` | worker wage ledger + rebuild functions |
| `20260531143000` | wage refresh empty-array fix |
| `20260531150000` | dashboard realtime refresh signals |
| `20260531160000` | worker cancellation notices |
| `20260531162000` | assigned-worker + status fast index |
| `20260531165000` | expression index on `raw->>'assignedWorkerId'` |
| `20260601001000`–`005000` | recent-order search table + trigram + IST window |
| `20260602090000` | exact order_number lookup index |
| `20260602133000` | assignment integrity trigger (initial) |
| `20260602174500` | wage rebuild incl. cancellation compensation |
| `20260603133000` | enable RLS on remaining tables |
| `20260603193000` | bulk-route forward-only guard |
| `20260604090000` | integrity trigger: allow worker on `readyForRework` |
| `20260604120000` | wage trigger: pay each role once per item |
| `20260604130000` | atomic refresh-signal bump RPC (+ `payload` col); **non-destructive** full wage rebuild (no global TRUNCATE) + raised statement timeout |

---

## 13. Recent fixes (2026-06-04) & known state

### Dashboard refresh / sync architecture (added 2026-06-04, later session)
Client reported completed items "disappearing" from earnings/history mid-scan-burst (admin Wages
showed a worker as 0 when the ledger truly had 11), recovering only on logout/login. **The ledger
was correct the whole time** — verified directly against the live DB (zero `worker_wage_events` vs
`worker_daily_wages` mismatch). It was a read/refresh-path bug, not data loss. Three fixes:
- **Self-healing refresh** (`web-admin/app/dashboard/page.tsx`): the refresh-signal version is now
  committed **only after a successful load** (`dashboardSignalVersionRef` vs `dashboardTargetVersionRef`).
  Previously the version was advanced before the (silent, error-swallowing) fetch, so one failed
  refresh wedged the UI on stale data until a hard reload. Now a failed refresh retries on the next tick.
- **Reliable signal** (`normalizedDb.ts`): mutations now `await` an **atomic** version-bump RPC
  (`indubindu_bump_dashboard_refresh_signal`) before returning, so Vercel can't freeze the function
  before the bump runs (was the "signal sometimes doesn't reach the web" cause). The flaky per-call
  ephemeral broadcast channel was removed — realtime rides the existing `postgres_changes`
  subscription on `indubindu_dashboard_refresh_signals`. The signal carries a scoped `payload`
  (`itemId/orderId/stage`) — groundwork for **selective** refresh (patch one item via `applyItemPatch`
  instead of refetching the whole dashboard; web actions already do this, which is why handwork
  "refreshes quickly").
- **Clock-skew-safe merge** + **polling**: `mergeFreshOrderList` now trusts the server for all but
  in-flight (optimistic) orders instead of comparing absolute client-clock timestamps; the safety-net
  poll is 75s (was 20s) and pauses when the tab is hidden (Vercel free-tier invocation budget — note
  Hobby is non-commercial-only; consider Pro).

App side: kept the `Math.max` earnings blend but added a small "syncing" badge on the worker
dashboard TODAY card when local > server, so workers don't think finished work was lost. Shipped in
the APK below.

### App responsiveness pass (added 2026-06-04, commit `3836b14`, shipped in arm64 release APK)
Client-reported UX latency, all in `app/`:
- **"Success popup only shows when I press Back."** `ItemDetailScreen.handleAction`/`handleQc` used to
  `await fetchData()` (4 more API calls) *before* `Alert.alert('Success')`, so the worker stared at a
  spinner and navigated away before the popup rendered. Now the popup fires the instant the
  transition/QC POST resolves and `fetchData()` runs in the background (`void fetchData()`).
- **Opening an item from the queue was slow (full-screen spinner).** `WorkerDashboard` now passes the
  already-loaded queue row as `prefetchedItem` in the navigation params (the scanner already did this),
  so `ItemDetailScreen` renders immediately and refetches in the background. QR scan was always fast
  because it had `prefetchedItem`; tapping from the queue didn't.
- **OrderDetailScreen fired a wasted `/inventory` call per item on every open.** That map is only read
  by the manager-only prepaid "push to cutting/QC" route (`canEditItemDetails`, always `false` in the
  worker app), so the N round-trips are now skipped unless that flag is set.
- **Foreground refresh:** `WorkerDashboard` adds an `AppState` `active` listener so re-opening the app
  refreshes the queue once (the existing `useFocusEffect` already covers back-navigation).
- **Image cache:** RN `Image` already disk-caches via Fresco/NSURLCache; widened the warm-up prefetch
  from the first 8 to the first 24 queue thumbnails. (No `expo-image` dependency added — deliberately,
  to keep the build stable; it's the obvious future upgrade if richer caching/placeholders are wanted.)

Concurrency posture (≈100 workers + ~10 admins): backend talks to Supabase via supabase-js/PostgREST
(HTTP), so there is **no per-request Postgres connection-pool exhaustion** — it scales horizontally on
Vercel. The one shared hot row is `indubindu_dashboard_refresh_signals` (id='global'), bumped on every
write; concurrent bumps serialize on a row lock but each is sub-millisecond, so it's fine at this scale.
Watch items if usage climbs: Vercel Hobby ToS (non-commercial) + invocation budget, Supabase plan
limits (free tier compute/connections).

### IST standardization, slow-network resilience & focus-refresh throttle (added 2026-06-04, commits `e0bf6ff` + `c559082`)
- **#4 — IST everywhere (no UTC day-boundaries).** The wage *ledger* was already IST-correct (DB buckets
  every event as `(completed_at at time zone 'Asia/Kolkata')::date`) and the app's earnings tiles use
  IST helpers — **the DB and the `Math.max` blend were left untouched.** The fixes were the stragglers:
  web — fixed the UTC "today" in the code-generation filter + Daily Orders count, IST midnight for the
  Shopify incremental-sync window (was the Vercel host's UTC midnight), IST day-keys in `operations.ts`,
  made `normalizedDb` wage-aggregation day-keys host-TZ-independent (UTC getters on the +5:30 shift —
  identical on Vercel, no longer fragile), fixed the worker-wage route fallback key, and pinned every
  date/time display formatter to `Asia/Kolkata` (dashboard, worker/order/item/customer pages + Excel
  export). app — IST day-keys in `mockBackend` (`todayKey`/`getRecentDateKeys`/`dateDaysAgoKey`) and
  pinned all timeline/QC/order/cancellation displays to `Asia/Kolkata`. **Known exception:** the admin
  Wages preset date ranges still use the browser clock (= IST for an India-based admin); left as-is.
  Convention going forward: derive IST via the `+19800000` ms shift then read with `getUTC*`/`toISOString`
  (host-TZ-independent), or pin `Intl`/`toLocale*` with `timeZone: 'Asia/Kolkata'`.
- **#6 — slow shop Wi-Fi.** Stage/QC writes now use a 20s timeout (was the 10s axios default), and on a
  network/timeout error `ItemDetailScreen.handleAction` re-checks the item — if it already advanced to
  the target stage the write actually landed, so it reports success instead of a scary error that made
  workers retry into a confusing "action blocked" from the forward-only guard.
- **#5 — focus-refresh throttle.** `refreshActiveDatabase()` (pulls the *entire* active shop queue +
  orders/timelines/users and rebuilds the in-memory DB) used to refire on every queue focus. Now it
  throttles + de-dupes: a fresh in-memory copy (≤ `SUPABASE_CACHE_TTL_MS`, 120s) is reused and
  concurrent callers share one in-flight pull; pull-to-refresh passes `{ force: true }`. The queue list
  still refreshes every focus via its own independent `/items?stage` fetch — only cancellation notices
  can be ≤120s stale. ~10× fewer full-dataset pulls at 50-100 phones.

### Earlier the same day
Shipped this session (all three were client-reported):
1. **QC double-pay on rework** — wage trigger now pays QC once per item (`20260604120000`); cleaned
   the 2 historically double-paid items. Timeline (history) untouched.
2. **Bulk "mark shipped" stranded rework items** — `ship`/`deliver` now null the worker in `raw`
   and surface errors (`normalizedDb.ts`); fixed the 1 stranded item. Deployed to Vercel.
3. **Slow QR scan (10–20s)** — removed the whole-DB `refreshActiveDatabase()` fallback from the
   scan/detail path, parallelized `ItemDetailScreen` loads, and pass the scanner's already-resolved
   item to the detail screen for instant render. Shipped in a new APK (versionName in
   `android/app/build.gradle`).

Known/parked: wage-rebuild reliability fix (`InduBindu_AI_Context/PENDING_WAGE_REBUILD_RELIABILITY_FIX.md`).

> For deeper historical narrative (older bug write-ups, data-repair episodes), see
> `InduBindu_AI_Context/INDUBINDU_FRESH_SESSION_CONTEXT_2026-05-27.md` §53–61. This file is the
> maintained summary going forward — prefer updating it over that one.

---

## 14. Session 2026-06-04 (later) — product-type wages + selective refresh

Worked two linked problems: (a) dashboard "refreshing" 20–30s on every worker scan, and
(b) wages landing in **Miscellaneous** / wrong category because product type was *guessed*.
**All code below is implemented, typechecks, and the web `next build` passes. Nothing is pushed
(push = Vercel deploy, so deploy is the user's call).** The live data backfill is now **DONE** —
see §14.4/§14.5 (the deeper root cause turned out to be a *fabricated SKU*, and the user chose to
correct the FULL order history from Shopify, not just active+recent).

### 14.1 Root causes found (verified against live DB + Shopify)
- **Refresh:** the realtime handler (`web-admin/app/dashboard/page.tsx`) ignored the signal's scoped
  `payload` and called `loadDashboard()` — a full `/api/dashboard` rebuild (10k-item scan + every
  active order's items) — on *every* scan. The `payload` (itemId/orderId/stage) and `applyItemPatch`
  existed but were only used by web actions, never the mobile→realtime path. Bursts of scans kept the
  dashboard in permanent full-reload mode.
- **Product type:** `buildOrderItemRowsFromRawOrder` called `inferProductType(sku, **undefined**, name)`
  — the Shopify `product.productType` was passed as `undefined` and never used; type was guessed from
  **SKU prefix + product-name keywords**. The fatal one: SKU prefix **`KS`** was read as "Kurta Set"
  → `kurta_set`, but `KS…` actually denotes **KurtaS (single kurta)**; Shopify types them `KURTAS`.
  Result: single kurtas overpaid at the set rate (₹200 vs ₹100). Live counts: 26,408 items were
  `__misc__` (~10% of 250k; mostly Shopify type **`Fabric`** raw-fabric orders). The Edge Function
  `app/supabase/functions/shopify-preview/index.ts` ALREADY fetches `product.productType` per line
  item (it reaches `raw.lineItems[].productType`) — it was just never read.

### 14.2 Product decisions (from the user this session)
1. **Wages keyed on Shopify `product.productType` ONLY** — never SKU or name. `__misc__` only when
   Shopify genuinely has no type for the item.
2. **Canonicalize the rate KEY** (fold `KURTASET`/`Kurta Set`/`kurtaset` → one `kurta_set` key) so
   existing saved rates survive and there are no duplicate sections; **but DISPLAY the raw Shopify
   product-type text** (e.g. `KURTASET`, `Co-Ord`, `Fabric Lengths`, `Palazzos`) in the Wages tab for
   clarity. A folded section shows its most-common raw label.
3. Any new distinct type auto-creates its own wage section (already true: `/api/wages` GET discovers
   types from `order_items`/`inventory_products`; the app syncs rates from the same table).
4. Backfill scope = **active + recent** (not all-time history).

### 14.3 Code changes (web-admin, all committed to working tree, NOT pushed)
- **`src/lib/server/productType.ts`** (NEW) — single source of truth: `canonicalProductType(value, pName='')`
  (folds known synonyms, gives unknown non-empty types their own snake_case key, `__misc__` only when
  empty) + `productTypeLabel(key)`. `/api/wages` now imports this (its local copy was deleted).
- **`src/lib/server/normalizedDb.ts`** — both `order_items` build sites now set
  `product_type = canonicalProductType(lineItem.productType)` (type only) and store BOTH
  `raw.productType` (canonical) and `raw.shopifyProductType` (original Shopify text, for labels).
  Removed the dead `inferProductType` guesser. Inventory product creation (sync + manual) canonicalizes
  `product_type` too. The item-mutation refresh signal payload now also carries `workerIds` (current
  assignee + the worker who just completed a stage) so the client can patch their wages.
- **`src/lib/server/state.ts`** — direct-GraphQL fallback now requests `product { productType }` and
  maps `productType` onto each line item (the Edge Function already did this).
- **`app/api/wages/route.ts`** — returns a new `labels` map (canonical key → representative raw Shopify
  label, built from recent items' `raw.shopifyProductType`).
- **`app/dashboard/page.tsx`** — **selective refresh:** new `applyWorkerPatch`; the realtime
  `postgres_changes` handler now calls `refreshScopedFromSignal(version, payload)` which buffers
  changed item/worker ids over a 300ms debounce and patches just those (item via
  `GET /api/items/[itemId]`, order via the same response, worker wages via `GET /api/workers/[id]`).
  Falls back to a full `loadDashboard` when the payload has no itemId or >25 distinct items change in a
  window (`SELECTIVE_REFRESH_ITEM_CAP`). The 75s safety-net poll still does periodic full reloads. Also
  shows the raw Shopify label in the Wages tab (`wagesProductTypeLabels`). NOTE: the `apply*Patch`
  callbacks were moved above `refreshFromDashboardSignal` to fix declaration order.
- **App (`app/`):** NO changes needed — it already reads `productType` from the API and syncs rates from
  `indubindu_wages_rates`. So **no new APK required** for this work.

### 14.4 The live backfill — DONE (full history, from Shopify)
Superseded `backfill-product-type.mjs` (the active+recent, title-match approach). The user reviewed
the `kurta_set→kurta` examples and found the deeper bug (see §14.5): the stored **SKU itself** was
fabricated, so a title/type re-derive wasn't enough — the SKU had to be corrected too, across the
**entire** order history. New two-step pipeline (run from `web-admin/`, reads live token from
`indubindu_shopify_credentials`):

1. **`scripts/shopify-bulk-lineitems.mjs`** — one Shopify Admin GraphQL **bulk operation** exports
   every order's line items (`id, sku, title, product.productType`) + the full product catalog
   (variant sku → productType) to `scripts/data/*.jsonl`. Covers all ~147k orders in one async job
   (≈380k line-item JSONL rows; ~5 min). `--reuse` skips if files exist.
2. **`scripts/fix-sku-and-type.mjs`** — matches every `order_items` row to its Shopify line item by
   the **line-item id embedded in our row id** (`O-<order>-<lineId>-<n>` / `MI-SH-…`; fallback
   `orderNumber|title`), then corrects `sku`/`product_code` (catalog code via `extractCatalogCode` of
   Shopify sku-or-title — Shopify's `sku` is often an internal number like `620442`), `product_type`
   (`canonicalProductType(shopifyType, name)` — name only disambiguates jacket half/full, matching
   `productType.ts`), and mirrors `raw.{sku,displaySku,childSku,parentSku,productType,shopifyProductType}`.
   Default = dry run; `--apply` snapshots changed rows to `scripts/data/backfill_backup_*.json`, writes
   in 1k batches (the DB wage trigger rebuilds each touched item's ledger), then runs the daily rollup.

**Apply result (full history):** 248,956 items, **0 unmatched** (1 non-Shopify manual item skipped),
**77,687 rows changed** (43,776 SKU, 43,741 product_type). Top type transitions: `__misc__→fabric ×11,680`,
`dress→kurta_set ×9,908` (Set-of-Anarkali sets the old guesser called dresses), `__misc__→fabric_lengths
×9,194`, `__misc__→dupattas ×2,460`, `kurta_set→kurta ×1,763` (the screenshot bug), `pants→kurta_set
×1,736`, `dress→kurta ×1,643`. **Genuine sets stayed `kurta_set`** — Shopify's own distribution is
`KURTASET 118,769` vs `KURTAS 29,070`, so only the truly-single kurtas moved. New categories that
auto-created 0-rate wage sections: `fabric, fabric_lengths, co_ord, stoles, bags, skirts, capris, shorts,
shawl, shararas, tunics, suits, diamond, du, bahaar, gift_card`.

**Inventory:** `scripts/fix-inventory-type.mjs` corrected 128 of 207 `indubindu_inventory_products`
(mostly `kurta→kurta_set` for "Set Of…" titles) from the catalog. Inventory's effective sku is derived
at read time as `extractCatalogCode(product_code||title)` (`getReadyInventoryFromDb`), so item↔inventory
matching (the sized boxes) self-heals now that order SKUs are clean — no further inventory action needed.

### 14.5 Root cause #2 (the deeper one): fabricated SKUs, not just a type guess
The screenshot rows (single kurtas like "Roz Vaidya Kurta") were stored as `KS102B2956D` / `kurta_set`,
but Shopify returns `KK102B2956` / `KURTAS`. An **older sync fabricated** set SKUs from single lines:
it rewrote prefix `KK→KS` and appended `D`, then the SKU-prefix guesser read `KS…` as a set. Critically
the fabrication **also overwrote `raw`** (`raw.sku`, `raw.productType="KURTASET"`), so the original truth
was **gone from our DB and not reversible** (a design's kurta `KK27G2845` and pants `KP27G2845` both
collapsed to the same `KS27G2845D`). Hence the only source of truth was Shopify, matched per line item —
the reason §14.4 became a full-history bulk re-fetch. Two downstream effects, both resolved by the data fix:
(a) the dual-QR printer (`app/dashboard/page.tsx` `extractDualBody`, keyed on the `KS…D` pattern) would
print two cards (Kurta+Pants) for a single kurta — now the SKU is `KK…` so it prints one; (b) wage
mis-categorization. Pre-production, so **no real overpay occurred** (the live ledger had only 77
`kurta_set` events / ₹7,052, none on single kurtas).

### 14.6 Code hardening this session (working tree, not pushed)
- **`supabase/migrations/20260604140000_distinct_product_types_for_wages.sql`** (NEW, **applied to live
  DB**) — `indubindu_distinct_product_types()` returns the COMPLETE distinct set of `product_type` across
  `order_items` + `inventory_products`. `/api/wages` GET now seeds the rate grid from this (was capped at
  the recent 1000 items, which could miss an older-only type). Every type — now and any future Shopify
  type — gets a section seeded to 0; wages auto-rebuild when a rate is saved (the ledger trigger keys on
  the `product_type` column via `indubindu_wage_rate_for`, defaulting to 0).
- **`src/lib/server/state.ts`** — the legacy fallback guessers `getStitchingRateCategory` /
  `getCuttingRateCategory` now give the **Shopify product type precedence over the SKU prefix** (via
  `canonicalProductType`); the `sku.startsWith('KS')→kurta_set` branch is now only reached when an item
  has no Shopify type at all. Prevents any future stray SKU from forcing a wrong wage category.

> Deploy when ready = push to `main` (Vercel). The backfill/inventory scripts are run manually from a
> machine with DB + Shopify access (see §11), independent of deploy. The bulk JSONL + backup live under
> `web-admin/scripts/data/` (gitignored-size; the backup is the rollback set for the apply).

## 15. Session 2026-06-05 — wages keyed on RAW Shopify type (no grouping)

User decision (supersedes §14.2's canonicalization): **wage category = the RAW Shopify
`product.productType`, verbatim — NO folding, NO synonym grouping, NO name/SKU heuristics.**
Each distinct Shopify type is its own wage field; new types auto-create their own section.
Specific calls from the user this session:
- **Jackets:** Shopify has only one `JACKETS` type → ONE field, one rate. The old
  name-based `jackets_half`/`jackets_full` split is dropped (product type alone decides wage).
- **Casing/plurals kept separate:** Shopify genuinely returns distinct strings
  (`KURTASET` 118,769 **and** `KURTASETS` 5; `Trousers` 287 **and** `TROUSERS` 121;
  `Palazzos` 4,273 **and** `Palazzo` 1; `BLOUSE` 546 **and** `BLOUSES` 37) — verified in the
  bulk export. Each stays its own field (admin enters the rate per exact string).

**Where product_type lives / how wages auto-update (confirmed for the user):**
- `product_type` is stored **per order line item** in `indubindu_order_items.product_type`
  (fetched from Shopify per line item, written to Supabase on sync). Inventory has its own
  separate `indubindu_inventory_products.product_type` (used only for ready-stock boxes, NOT wages).
- The DB matches order type → rate by **exact string**: `indubindu_wage_rate_for` does
  `item_category = role || '__' || order_items.product_type` (no canonicalization in the DB).
- `POST /api/wages` upserts `indubindu_wages_rates` then calls `indubindu_rebuild_worker_wages()`
  → worker wages recompute immediately, reflected in **both web and app** (same Supabase ledger).
- Remaining `__misc__` = items where **Shopify itself has no product type** (1,056 → 2,138 after
  re-key; verified all have empty `raw.shopifyProductType`). It is no longer a guessing failure.

### 15.1 Code change
- **`src/lib/server/productType.ts`** — `canonicalProductType` is now a near-identity passthrough
  (trim + collapse whitespace; empty/none → `__misc__`); `pName` ignored; no folding. `productTypeLabel`
  returns the key verbatim (only `__misc__` → "Miscellaneous"). Name kept so all call sites
  (ingestion, rate key encode/decode, `/api/wages` grid, `state.ts` exact-match) keep working and now
  produce/consume raw keys. No hardcoded canonical strings exist elsewhere (grep-verified).
- `next build` + `tsc --noEmit` pass.

### 15.2 Live DB re-key (DONE, full history)
Run from `web-admin/`, reuse the §14.4 Shopify bulk export already on disk:
1. **`scripts/set-raw-product-type.mjs --apply`** — set every `order_items.product_type` to the raw
   Shopify type (match by embedded line-item id, same as fix-sku-and-type). **247,899 rows re-keyed**
   (e.g. `kurta_set→KURTASET ×118,605`, `jackets_full+jackets_half→JACKETS`, `pants→Palazzos/Trousers/
   TROUSERS/Pants`), SKUs untouched. Snapshot: `scripts/data/rawtype_backup_*.json`. Wages rebuilt.
2. **`scripts/set-raw-inventory-type.mjs --apply`** — 199 of 207 inventory products re-typed from catalog.
3. **`scripts/migrate-wage-rates-to-raw.mjs --apply`** — carried the admin's saved rates from the old
   folded keys to the raw type(s) they came from (spread, e.g. `kurta_set`→KURTASET+KURTASETS+KURTAPANTS,
   `pants`→Palazzos+Trousers+TROUSERS+Pants, `top`→TOPS+BLOUSE+BLOUSES+SHIRTS), deleted the 21 stale
   canonical rate rows, rebuilt wages. No worker pay dropped to 0 on the switch; new granular types
   (Fabric, DUPATTAS, SAREES-stitching, Bags, …) sit at ₹0 for the admin to fill.

**Result:** 37 distinct raw types in the live grid; 0 stale lowercase canonical rate keys; every order
type maps 1:1 to its own rate key.

## 16. Session 2026-06-05 (later) — Wages perf + UX + cancelled-order pay parity

### 16.1 Wages tab load was slow (fixed) — product-type registry
`GET /api/wages` discovered categories with `select distinct product_type` over the ~247k-row
`indubindu_order_items` table (plus a recent-1000 `raw` JSONB label scan) on **every** page open.
The wage *math* reads the small rates table and was always fast; only this discovery scan was slow.
- **Migration `20260605120000_product_type_registry.sql`** (applied live via `scripts/apply-sql.mjs`):
  new tiny table `indubindu_product_type_registry` (one row per type, ~37 now), backfilled once from
  the order_items+inventory distinct set, and **kept current by an `after insert/update of product_type`
  trigger** on both `indubindu_order_items` and `indubindu_inventory_products` (`on conflict do nothing`).
  A new Shopify type auto-registers on ingest → still shows as a new ₹0 section. The existing
  `indubindu_distinct_product_types()` RPC was **repointed to read the registry**, so the API call is
  unchanged but now O(#types) not O(#order_items).
- **`app/api/wages/route.ts`** — removed the inventory query and the recent-1000 `raw` JSONB label scan;
  labels are now identity (`productTypeLabel(pt)`, key == raw Shopify type). Reads only the registry RPC
  (~37 rows) + the rates table (~37×3). Verified: registry=RPC=true-distinct=37, 0 missing.
- A new type creates **one** registry row → shown under all 3 roles; rate rows in
  `indubindu_wages_rates` are written per role only when the admin saves a rate. Commit `df7166c`.

### 16.2 Piece-rate input UX (fixed)
`Configure Piece Rates` field was `<input type="number">`, which caused three bugs at once:
- **Saved 1 less than entered (50→49, 45→44):** number inputs decrement on mouse-wheel/arrow-key while
  focused — scrolling the page over a focused field silently dropped the value.
- **Spinner arrows** (built into `type="number"`).
- **Stuck at 0 on backspace** (`Number('')||0` snapped to 0 with cursor behind it).
Fix: switched to `type="text" inputMode="numeric"` (digits-only sanitize; empty shows blank with a "0"
placeholder). No spinners, no scroll/arrow decrement, clean backspace. `dashboard/page.tsx`. Commit `106a2d7`.

### 16.3 Cancelled orders now counted in worker wages everywhere (fixed)
Cancellation compensation lives **only** in `indubindu_worker_cancellation_notices.compensation_earnings`
— it is **never** written to the `indubindu_worker_wage_events` ledger (the rebuild only inserts events
from `stageTimeline` entries with `completedAt`). So web (which derives everything from the ledger) omitted
cancelled-order pay; the **mobile app reads the notices table separately** and adds it, which is why the app
showed cancelled orders (with timestamp) and web did not.
- **Key constraint:** do NOT add cancellations to the DB ledger — the app adds them separately on top of the
  ledger, so ledger-side inclusion would make the app double-count. Fix is **web-only, additive**, using the
  stored `compensation_earnings` (kept current by `indubindu_rebuild_worker_wages` on rate save).
- **`app/api/workers/[workerId]/route.ts`** (worker detail page) — fetches notices for the rolling window,
  merges them into `workerEvents` with the correct `cancelled_at` timestamp + compensation, flagged
  `cancelled:true`; folds comp into the earnings totals (NOT the completed-item count). Detail table row
  shows an "Order cancelled" badge (`dashboard/workers/[workerId]/page.tsx`). Commit `106a2d7`.
- **`src/lib/server/normalizedDb.ts` `getDashboardPayloadFromDb`** (the source for the main Wages-tab table) —
  fetches notices for the rolling 2-month window and folds `compensation_earnings` into each worker's
  per-day `wageRowsByWorker` bucket (earnings only, IST day of `cancelled_at`), so `earningsToday/Week/Month`
  + `dailySeries` → `earningsInRange` in the Wages table all include cancellation pay. Both web views now
  agree with the app. (Live: 3 notices, all worker #12, within window.) `tsc` + `next build` pass.

### 16.4 Follow-ups (commit `ddaab6f`) — recompute, Mon–Sun week, chart
- **Stale cancellation pay (44 vs 45):** web used the **stored** `compensation_earnings` on the notice,
  which lags a rate change until the next rebuild (showed ₹45 after `cutting__KURTAS` was set to ₹44;
  the app recomputes live and showed ₹44). Both the detail route and `getDashboardPayloadFromDb` now
  **recompute cancellation pay from current rates** via `getWorkerItemEarningRate(role, {productType}, ratesMap)`
  (the dashboard fetches the cancelled items' `product_type` for this), falling back to stored only when the
  item/type is unresolved. Web now matches the app. (The DB's stored value is left as-is; recompute-on-read
  makes it irrelevant for display — both surfaces recompute.)
- **"This week" = Monday→Sunday** of the current week, everywhere on web: the `week` presets in
  `dashboard/page.tsx` (Wages tab) and `dashboard/workers/[workerId]/page.tsx`, plus the server `earningsWeek`
  weekKeys in both the worker route and `getDashboardPayloadFromDb`. Was a rolling last-7-days window.
  **The app was already Monday-based** (`getStartOfWeekKolkata`, `day===0?-6:1`), so no app/APK change was
  needed — only web was the outlier. Preset labels now read "This week (Mon–Sun)".
- **Daily Earnings chart redesign** (`globals.css` + worker page): bars `flex:1 1 0` to fill the panel width
  (removed `min-width:max-content` + `overflow-x:auto` that caused the left-aligned scroll), gap 4px, labels
  thinned to ~12 max (`labelStep`) so a ~36-day range doesn't overlap, zero days show a faint baseline tick
  (`.bar-fill.is-zero`, 3px). Verified numbers via live DB: worker #12 = 310 (events) + 44 + 60 + 60
  (recomputed cancellations) = 474 in range.

### 16.5 Follow-ups (commit `efd2118`)
- **In-range item count now includes cancelled items** (detail page "Completed In Range" + Wages-tab
  table), matching the app's period count (`completedItems.length + cancellation notices`). Both the
  detail route and `getDashboardPayloadFromDb` now `+= 1` to `completedItems` for cancellations.
- **Chart fill + labels fixed properly:** restructured each bar as `bar-wrapper` → `bar-track` (flex:1
  growth area, holds the bar-fill) + a sibling **22px `bar-label` row BELOW** (was `position:absolute;
  bottom:4px`, which overlapped the bars). `bar-chart-bars` is a full-width flex row (`flex:1 1 0` items),
  grid-lines/y-axis padding aligned to the 22px label row. Expands to the right edge, no scroll, labels
  thinned to ~12.
- **No app/APK rebuild needed for any of §16.4–16.5:** the mobile app was already Monday-week, already
  counts cancellations in its period count, and already recomputes cancellation pay from current rates.
  Every inconsistency was web catching up to the app. App left untouched.

## 17. Session 2026-06-05 (later) — double-count fix, bulk QC, git recovery, inventory cleanup, __misc__ re-type

### 17.1 Bug — cancelled orders double-counted in web (FIXED, commit `bd96791`)
The cancellation pay/item was being added **on top of** the worker's normal wage ledger, while the
ledger *still contained the same item's normal event* → the cancelled item showed **twice** (one
normal row + one "(cancelled)" row) and both its **in-range item count** and **earnings** were
inflated. The app showed the count right but its totals are fetched from web, so the app totals were
wrong too. **Desired behaviour:** in a worker's profile, a cancelled item shows the cancelled entry
**only** (not the duplicated normal entry), but it is still counted **once** and its wage counted once.
- **`app/api/workers/[workerId]/route.ts`** — before merging cancellation events, drop any normal
  wage event whose `item.id` is in the set of cancelled item ids, then concat the cancellation events:
  ```js
  const cancelledItemIds = new Set(
    cancellationNotices.map((n) => String(n.item_id || '').trim()).filter(Boolean),
  );
  const dedupedWorkerEvents = workerEvents.filter(
    (ev) => !cancelledItemIds.has(String(ev.item?.id || '').trim()),
  );
  const allEvents = [...dedupedWorkerEvents, ...cancellationEvents].sort((a,b) => b.stamp - a.stamp);
  ```
- **`src/lib/server/normalizedDb.ts` `getDashboardPayloadFromDb`** — same dedup for the Wages-tab
  aggregation, keyed on `worker_id|item_id` so a worker's normal event for a cancelled item is skipped
  before its earnings/count are bucketed:
  ```js
  const cancelledWorkerItemKeys = new Set(
    cancellationNotices.map((n) => `${Number(n.worker_id||0)}|${String(n.item_id||'').trim()}`)
      .filter((k) => !k.startsWith('0|') && !k.endsWith('|')),
  );
  // inside wageEvents.forEach:
  if (cancelledWorkerItemKeys.has(`${workerId}|${String(event.item_id||'').trim()}`)) return;
  ```
- **Verified live:** worker #12 went 20→19 items and ₹1085→₹985 (the ₹100 duplicate dropped). App and
  web now agree, cancelled item counted exactly once.

### 17.2 Bug — bulk Send-for-QC / Send-for-cutting in inventory check (FIXED)
**Repro:** selecting *all* orders for bulk routing, where one item had matching inventory of the
correct size — nothing was sent for QC. Deselecting that item and sending the rest for cutting worked,
but then the in-stock item got "stuck": sending it for QC directly errored *"item is already in ready
for QC"*, even though the product page everywhere else showed it still in inventory-check.
- **Client (`app/dashboard/page.tsx` `bulkRouteManufacturingItems`):** the QC bulk path used to **throw**
  (aborting the whole batch) when any selected row wasn't actually in stock. Changed to **skip** non-stock
  rows (`skippedRowIds.push(row.id); return null`) and filter them out, early-return if nothing routable,
  and per the user's request the success toast just says **"X item(s) sent for QC."** (no list of skipped
  items). Skipped rows stay selected.
- **Server (`src/lib/server/normalizedDb.ts`, inventory routing guard ~L3329):** moved the `routedStage`
  computation **above** the idempotency guard and relaxed the guard so an already-`readyForQc`/routable
  item is treated idempotently instead of erroring — `if (!isManagerOrAdmin && pendingStage !== routedStage
  && !INVENTORY_ROUTABLE_STAGES.has(pendingStage))`. Future "send for QC" on an in-stock matching-size item
  auto-routes instead of bouncing.
- **Stuck order 900149440:** DB query showed it is actually at stage `confirmed` (clean, no corruption) —
  not `readyForQc` as the error implied. The idempotent guard + bulk-skip prevent the bad state going
  forward; the specific historical row is clean.

### 17.3 Git force-push recovery (RESOLVED — no corruption)
On 2026-06-04 AndyGravity (Antigravity) was asked to push the app and **force-pushed** `origin/main`
to a stale **app-only** commit `47ada15` (June 3, "perf: cache-first worker navigation", touched **zero**
web-admin files). All the §16 + §17 web work lived only on local `main` (prior sessions deliberately
didn't push, since push→Vercel deploy). Resolution: confirmed **no DB corruption** (147,452 orders /
248,993 items, 0 integrity-invariant violations — a git push can't touch Supabase), user confirmed local
`main` is canonical, preserved `47ada15` as remote branch **`backup/app-cache-first-47ada15`**, then
`git push --force-with-lease origin main` → `origin/main` = `bd96791`. Documented in memory
`indubindu-git-forcepush-2026-06-05`.

### 17.4 Inventory — Shopify-sourced rows removed (DONE)
Rule confirmed with user: **the inventory list must contain only rows derived from order items** — any
order item whose SKU has no matching inventory row creates an inventory entry. **Nothing** should come
from Shopify's own inventory, and nothing duplicated.
- Deleted the 6 `source='shopify'` rows from `indubindu_inventory_variants` (backed up first to
  `web-admin/scripts/data/inventory_shopify_backup_2026-06-05.json`). 0 duplicates remained after.
- **Read guard** in `getReadyInventoryFromDb` (`normalizedDb.ts` ~L2002): skips any variant whose
  `source` normalizes to `shopify` when building the product/size map, so even if a Shopify row reappears
  it won't surface in the inventory UI.
- Confirmed `syncNormalizedState` (L960) only ever upserts `inventory_products`, **never**
  `inventory_variants` — so order-driven variant creation is the only writer.

### 17.5 Kurta-set orders waged as Miscellaneous — root cause + full re-type (DONE)
**Symptom:** kurta-set orders (e.g. 900149445, 900149446, 900149468) waged at `cutting____misc__` = ₹20.
**Root cause:** at ingestion the Shopify `productType` was not captured (deploy-timing — see §17.6), so
`product_type` fell to `__misc__`; Shopify *does* return `"KURTASET"` for these. Wage rates are keyed on
the **raw** Shopify type verbatim (§15), so `__misc__` got the misc rate.
- **Fix chosen by user: Full `__misc__` re-type.** Ran a fresh Shopify Admin **bulk export** of all
  orders' line items (`scripts/shopify-bulk-lineitems.mjs`, includes `product { productType }`) →
  379,903 rows + 73,439 product/variant rows, written to `scripts/data/shopify_order_lineitems.jsonl`.
- Ran `scripts/set-raw-product-type.mjs` (re-keys every order_item's `product_type` from the JSONL,
  matching by embedded line-item id with order|title fallback). **Dry run: 248,996/248,996 matched,
  0 unmatched, 76 rows to change.** Applied with `--apply` (snapshot → `rawtype_backup_2026-06-05T*.json`,
  then batched updates; the DB wage trigger rebuilt each touched item's wages automatically).
- **Transitions:** `__misc__→KURTASET` 51, `__misc__→KURTAS` 12, `null→KURTASET` 4, `__misc__→KURTAPANTS` 3,
  `__misc__→DRESSES` 3, `__misc__→CO-ORD` 2, `__misc__→JACKETS` 1.
- **Verified:** 900149445/446/468 now `KURTASET`. The `__misc__` rows that remain are **legitimately
  type-less in Shopify** (fabric, lining, "Test", "Fabric And Dupatta…") — correct per the rule that
  `__misc__` is only for items Shopify gives no type.

### 17.6 Webhook / future orders — FIXED (Edge Function redeployed)
The web **sync code** reads `lineItem.productType` (pushed in `bd96791`), but the webhook feeds that sync
from the **Edge Function `shopify-preview`**, and the **deployed** Edge Function was **stale**: a live call
for order 900149445 returned `productType = undefined`, even though the repo source already requested
`product { productType }` and Shopify returns `"KURTASET"`. The Edge Function deploys to Supabase via
`supabase functions deploy` — **separately from Vercel/git** — so the git push had not updated it. This was
the root cause of new orders ingesting as `__misc__`.
- **Resolution (chosen Option A):** redeployed the function — `npx supabase functions deploy shopify-preview
  --project-ref pxhotzevcvzqeapyxwig` (run from `app/`; CLI v2.84.4 via npx, project already linked, existing
  access token still valid, no Docker needed). Deploy succeeded.
- **Verified the DEPLOYED function** now returns the field: a live call for order 900149445 returned
  `productType = "KURTASET"` for its line items (was `undefined` pre-deploy). So **future orders auto-ingest
  with correct product types**, and the dashboard "Sync from Shopify" (same Edge Function) is fixed too.
- Shopify token confirmed healthy this session (auto-refresh via Edge Function `?forceRefreshToken=1`;
  `shop{name}` → "InduBindu", api_version 2026-01).
- **CLI note:** the function source lives in `app/supabase/functions/shopify-preview/index.ts`; the linked
  project ref is `pxhotzevcvzqeapyxwig`. To redeploy in future: `cd app && npx supabase functions deploy
  shopify-preview`.

## 18. Session 2026-06-05 (later) — QC reject of a no-tailor item → back to Inventory Check

**Client report:** an item that goes inventory-check → QC **directly** (use-stock path, no tailor) and is
then QC-**rejected** was being assigned for "rework" to the **QC worker who rejected it**. New rule from the
client: such a no-tailor reject must go **back to Inventory Check as a normal order** (so he can re-decide:
cut a new one, or send to QC again), with the rejection visible only in the logs + a tag.

### 18.1 The bug (confirmed in code)
`web-admin/src/lib/server/normalizedDb.ts`, `qc` action reject branch. It reverse-scanned the timeline for a
stitching worker; when none existed it fell back to `currentRaw.assignedWorkerId` — which at reject time is
the **QC inspector** (stamped when the item entered `inQualityCheck`). So no-tailor rejects landed at
`readyForRework` owned by the inspector, then could advance to `inRework` stuck on that QC worker.

### 18.2 Fix (web-admin only — NO migration, NO APK; the app reads this via the API)
In the `qc` reject branch, after the existing tailor scan:
- **Tailor found** → unchanged: `readyForRework`, assigned back to that original tailor (the gated loop-back).
- **No tailor** → new branch: `next = 'confirmed'` (back to Inventory Check) instead of `readyForRework`;
  worker nulled; inventory-decision state reset (`inventory_used=false`, `inventory_status='pending'`,
  `inventory_quantity_used=0`, `raw.inventorySource` cleared) so it reappears in the Inventory Check tab and
  can be re-routed to Cutting **or** QC; the consumed ready-stock unit is **returned to its variant (+qty)**
  (matched by `product_code`+`size`, the same key the use-stock path used; best-effort, never blocks the
  reject); `raw.previouslyRejected = true`; **`qcDecision` (rejection reason) + the closed `inQualityCheck`
  timeline entry are kept** → Product Status History shows the QC rejection. `inQualityCheck → confirmed` is
  the **first backward step** in the workflow — tightly scoped to this case, uses the existing QC/manager
  `force` path, and `confirmed` is not in the integrity-trigger forbidden list (worker is nulled anyway).
- **`mapDbItem`** now exposes `previouslyRejected`; `domain.ts` `OrderItem` + the dashboard `ItemRow` type get
  the field.
- **`app/dashboard/page.tsx`:** a **"Rejected earlier"** pill (`status-cancelled` style) renders next to the
  product name **only in the Inventory Check (`qr`) tab** when `previouslyRejected` is set (looks normal
  everywhere else — the permanent record is the status history). Also **excluded `confirmed`-stage items from
  the QC tab** (the `!!qcDecision` clause used to keep them there) so a bounced item shows only in Inventory
  Check, not lingering in the QC queue.

### 18.3 Wages — unchanged, all constraints preserved
- **Tailor always paid:** the bounce creates no cutting/stitching events, so a later cut→stitch→QC produces
  the *first* events per role → cutter and tailor (even a different one) get paid normally; nothing suppressed.
- **QC pay-once, per the client:** the first QC (this rejection) is the paid one; a second QC pass is never
  paid regardless of who does it. This is exactly the existing wage trigger (pay each role once per item) —
  left untouched.
- `tsc --noEmit` + `next build` pass.

### 18.4 Data repair — stranded order 900149434 (CS50S2697, item `MI-SH-7195966210239-16172565659839-1`)
This CO-ORD item (Sukoon Fagun Co-Ord Set, size 3XL) was the live victim of the bug: stuck at `inRework`
assigned to **Harish (QC, id 24)**, who had been logged out. Repaired to the state the fixed code would have
produced via `web-admin/scripts/fix_900149434.mjs --apply` (snapshot →
`scripts/data/fix_900149434_backup_*.json`): `workflow_status='confirmed'`, worker nulled, inventory reset,
**stock restored CS50S2697-3XL 9→10**, `previouslyRejected=true`, `qcDecision` (reason "Defect") kept; the
bug-artifact `readyForRework`/`inRework` timeline entries (no real work) trimmed, leaving
`confirmed → readyForQc → inQualityCheck (Harish, rejected) → confirmed`. **Harish's QC wage event for the
item survived** (the first-QC pay). The order's other item (KS76B2942D, a real kurta-set) was untouched
(legitimately at `readyForStitching` after cutting by Soham).

> Deployed this session: pushed to `main` (Vercel) at the user's request.

### 18.5 Follow-ups — bounced item visibility + QC outcome in history (commit after §18.4)
Two issues surfaced after §18.4 went live, both fixed:
- **Bounced item didn't appear in the Inventory Check tab.** The `qr`-tab filter
  (`app/dashboard/page.tsx` `manufacturingRows`) required `orderStatus === 'confirmed'`, but order
  900149434 is `inManufacturing` (its sibling kurta-set is being stitched). An item at item-stage
  `confirmed` with pending inventory needs the inventory decision regardless of whether a sibling
  advanced the ORDER — so the filter now accepts `orderStatus` of **`confirmed` OR `inManufacturing`**
  (pending/cancelled/shipped/delivered still excluded). The item is already in `payload.allOrders`
  (the order is active), so relaxing the filter surfaces it.
- **Product Status History didn't show the QC outcome.** It showed `In Quality Check → Confirmed` with
  no Accepted/Rejected. Now:
  - QC writes stamp the outcome onto the closed `inQualityCheck` timeline entry
    (`StageTimelineEntry.qcApproved` + `qcRejectionReason`, set in `normalizedDb.ts` right after the
    QC `advanceStage(next)`), so each QC **pass** keeps its own outcome (a reworked item is QC'd twice).
  - Both history renderers — order detail (`dashboard/orders/[orderId]/page.tsx` `mapTimelineRows`) and
    item detail (`dashboard/items/[itemId]/page.tsx` `timelineRows`) — now (a) no longer dedupe
    `inQualityCheck` entries (keyed by stage+timestamp, so each pass shows) and (b) append
    **" (Accepted)"/" (Rejected)"** to the QC row. Outcome comes from the entry's `qcApproved`; older
    rows without the stamp fall back to the item-level `qcDecision` **only for the last QC pass**.
  - `StageTimelineEntry` gained `qcApproved?`/`qcRejectionReason?` in `domain.ts` + both page-local copies;
    `mapDbItem` already passes timeline entries through verbatim, so the fields flow to the client.
  - **Backfilled order 900149434**'s `inQualityCheck` entry with `qcApproved=false` so it reads "Rejected"
    from the entry itself (not just the fallback).
- `tsc --noEmit` + `next build` pass. Deployed to `main` (Vercel) this session.

## 19. Session 2026-06-06 — customer note in app, wages live-refresh, app egress cuts

Shipped together: **web pushed to `main` (Vercel)**, and a **new APK built (versionCode 2 / versionName
1.0.1)** sent to the user's phone via KDE Connect as `InduBinduLatest.apk`. App tsc + web tsc +
`next build` all pass. The earlier uncommitted app work (mock-backend removal / "egress fix" from
2026-06-05 — `client.ts`, `mockBackend.ts` gutted, `seedData.ts` deleted, `LoginScreen.tsx`,
`setUTCDate` IST week fix) was also committed/shipped in this same commit.

### 19.1 Customer (order) note now shows in the app (app — APK)
The Shopify **order-level note** (`order.note`) is stored in `indubindu_orders.order_notes` and serialized
by the API as `orderNotes` — verified live via Shopify GraphQL: only `order.note` carries the human note
(`customer.note` is null/unused, `customAttributes` are checkout/Gokwik metadata). Web's Notes box reads
`order.customerNote || order.orderNotes`; the app's **Customer Note** card read only `order.customerNote`
(never populated) so it always showed "No customer note provided," while `orderNotes` leaked into the
**Worker Note** card. Fix (`app/.../OrderDetailScreen.tsx`): Customer Note = `customerNote || orderNotes`;
Worker Note = `adminNote` only. There is **no separate admin order-note** in the DB — item-level notes are
the admin notes.

### 19.2 Wages-tab "current assignment" updated slowly / showed stale multiple orders (web)
Root cause: `mapDbItem` emits `assignedWorkerId/Name` as **`undefined`** once a worker is cleared, and
`JSON.stringify` **drops undefined keys**, so the API response omits them. The dashboard's
`applyItemPatch` did a shallow merge `{ ...item, ...updatedItem }` → the absent key left the **stale
assignment** in place, cleared only by a full reload (75s poll). So a worker's "current assignment" piled
up finished/handed-off orders and lagged, while the Manufacturing tab updated instantly (it keys on
`currentStage`, always present). Fix (`app/dashboard/page.tsx` `applyItemPatch`): force the assignment
fields from the authoritative patch — `{ ...item, ...updatedItem, assignedWorkerId: updatedItem.assignedWorkerId,
assignedWorkerName: updatedItem.assignedWorkerName }`. All 20+ callers pass a full `mapDbItem` item (none
partial), so this is behavior-preserving; now clears the instant the stage write lands.

### 19.3 App egress: queue + insights over-fetch (app — APK). The mobile app reads everything via the
web-admin REST API; only wage-rates + cancellation notices are direct-Supabase (anon key). Two cuts, both
behavior-preserving (the rendered set/count/earnings are provably unchanged):
- **Queue fetch was pulling the whole stage pool.** `WorkerDashboard.fetchQueue` fetched `/items?stage=X`
  (all ~250+ `readyForCutting` items, ~500KB) then displayed only the worker's own (`visibleItems` filters
  `assignedWorkerId === effectiveWorkerId`; header count uses `visibleItems.length`; the full pool fed only
  search, itself constrained to assigned). Now appends **`&assignedTo=${user.id}`** — server ANDs
  stage+assignedTo (`normalizedDb.ts:3051`, filters `raw->>assignedWorkerId`, the same field the client
  filter reads), and the whole app keys identity off `user.id` (scanner assigns `workerId:user.id`, login
  sets `user.id = team id`). Returns exactly the displayed set.
- **Insights `/items?completedBy` (≤200 items) was fetched on EVERY queue refresh**, even when Insights was
  never opened. Verified `completedItems` is consumed **only** under `activeTab === 'insights'` (every
  `completed*`/earnings memo; `myEarnings` is dead state). Now **lazy-loaded**: fetched only when Insights
  is shown (tab-switch effect + force on focus-while-insights + force on pull-to-refresh), with a 15s
  freshness window to de-dupe rapid Queue↔Insights toggles. **NOT** true delta-merge — that's unsafe (a
  cached completed item later cancelled/reworked would persist stale and the notice-suppression would hide
  the correction).
- **Payload trim:** `fetchCompletedItemsForWorkerFromLedger` (`normalizedDb.ts`, the only `completedBy`
  caller — web doesn't use it) now ships `stageTimeline: []` (~0.46KB/item, ~19% of the row) and instead
  surfaces the wage event's exact `completed_at` as **`ledgerCompletedAt`**; the app uses that for the
  displayed completion time/sort, with a stageTimeline fallback for older payloads. **Read-path only — no
  DB write, item counts unchanged (same item set, filtered by `ledgerWorkDate`), wages unchanged** (the app
  recomputes per-item ₹ via `getMobileItemEarning` from `productType` + separately-synced rates; cards use
  `Math.max(server profile, summarizeEarnings)` — none read `stageTimeline`). Cancellation notices/history
  left exactly as-is per the user's instruction.

### 19.4 Egress / cost context (verified against live DB)
The 2026-06-05 "egress fix" (mock-backend removal) was a **real production issue**, not dev-only: the
production APK has a working anon key (RLS doesn't block reads — confirmed 206s), and the old
`refreshActiveDatabase()` pulled ~1.44MB of queue/orders/users on login/focus/resume/10-min-autosync and
**discarded it** (the in-memory DB is read only by `mockAxiosAdapter`, which is `__DEV__`-gated). Now the
10-min auto-sync only syncs wage rates (~2.7KB) — ~99.8% per-call cut. Volumes: ~55 orders/day, 1.69
items/order; per-item JSON ~2.3KB; ~100 workers assumed. At these levels egress sits comfortably inside
**Vercel Pro (1TB) + Supabase Pro (250GB)** — no overage; the fixes preserve headroom.
**Unrelated finding flagged (not acted on):** the bundled anon key has full read access to the entire
order/customer DB — a pre-existing RLS concern worth tightening separately.

> APK build: `cd app/android && ./gradlew assembleRelease` → `app-arm64-v8a-release.apk` (phones), debug-keystore signed. Sent via `kdeconnect-cli --share`.

## 20. Session 2026-06-08 — measurements, view-only mode, handwork removal, Hold/Resume

Four linked pieces. Web `tsc`+`next build` and app `tsc` all pass. APK built (versionCode 6 / versionName 1.6.0) + installed to the connected phone; web pushed to `main` (Vercel). Two live DB changes were applied this session (independent of deploy): the handwork-removal migration/data fix and the hold-notices migration.

### 20.1 Custom-size "measurements" — two bugs fixed + shown in the app
The Inventory tab's **Size (Custom)** column stores into `indubindu_inventory_variants.custom_size` (column added by an earlier feature commit, **no migration file** exists for it). Format = a SINGLE string: `"top:::bottom"` for KS (set) items, plain value otherwise (`CUSTOM_SIZE_SEP=':::'`). KS detection in the web grid = `displayCatalogCode(row).includes('KS')` → two Top/Bottom boxes.
- **Bug: can't type spaces in the KS boxes** — `combineCustomSize` (`web-admin/app/dashboard/page.tsx`) ran `.trim()` on every keystroke, stripping a just-typed trailing space. Fix: removed trim from parse/combine; new `finalizeCustomSize` trims only at save.
- **Bug: saved size vanishes ~30s after refresh** — the inventory read path merges the manual variant row (holds `custom_size`) with an order-derived row (no custom_size) and keeps the HIGHER-quantity one — at `normalizedDb.ts` `getReadyInventoryFromDb` AND again in `app/api/inventory/route.ts` GET. The admin usually sets a size without a quantity, so the order-derived row won and wiped it on reload. Fix: both merges now carry `customSize` onto the winning row. Data was always safe in the DB.
- **App display:** `getItemFromDb` now enriches the scanned item with `customSize` (looked up by `product_code`(=extractCatalogCode)+`size`). `ManufacturingItem.customSize` added. ItemDetailScreen reorganized (see 20.2); shows Size + measurements: KS (or value containing `:::`) → "Top Measurement"/"Bottom Measurement", else single "Measurements".

### 20.2 ItemDetailScreen layout reorg + view-only scan mode (app)
- **Layout:** big photo (removed the small thumbnail strip) → Size & Measurements → Item Note (hidden if blank; **Order Note removed**) → **Finish** button → product name + Order#/SKU/Order Date/Status (no quantity, priority, or handwork) → status history → **second Finish** button. Workers see a single "Finish" action rendered twice (top+bottom) for ease; QC keeps Accept/Reject.
- **View-only mode:** workers (`cutting`/`tailor`/`qc`) get the full app; admin, manager, AND **unregistered Google accounts** log in as a read-only `viewOnly` user (LoginScreen) routed to a new `ViewOnlyScannerScreen` (RootNavigator branches on `user.viewOnly`). It only scans a QR → shows the product image (zoom + download) → scan another. Backed by new route `web-admin/app/api/lookup-image/route.ts` + `requireAuthenticated()` in `auth.ts` (authorizes ANY valid Firebase sign-in, no team row needed; returns images only, no PII). Token resolution reuses copied pure helpers in `src/lib/server/scanTokens.ts` (mirrors lookup/route.ts; the worker `/lookup` path was left untouched). UserRole dropped `handwork`, added `viewer`.

### 20.3 Handwork fully removed (app + web + live data)
Handwork is no longer a role. App: tailor finishes stitching straight to QC (no "Send to Handwork"); removed from roles/stages/labels/wage-hiding. Web (`dashboard/page.tsx`): removed the Handwork manufacturing tab, the overview "Handwork" load row, the `handwork` option from role dropdowns, and `handwork` from `MANAGER_TEAM_ROLES`/`MANUFACTURING_TEAM_ROLES` (so it's no longer selectable when adding a worker). **Live data migration** `scripts/migrate-handwork-removal.mjs --apply` (backup in `scripts/data/handwork_removal_backup_*.json`): the 1 `readyForHandwork` item → `readyForQc` (worker nulled, stamped now); 2 handwork users (#8 Sushanth, #15 XYZ) → `manager`. Handwork has NO wage_role (verified) so no wage events created/destroyed. `ManufacturingStage` keeps the handwork stage values + STAGE_LABELS for historical timeline display.

### 20.4 Order Hold/Resume + Hold tab (web + app)
Order-level, admin/manager, mirrors Cancel but reversible. New stage/status value **`onHold`** (web `domain.ts` + app `types`; no DB enum/check constraint). **Migration** `20260608120000_worker_hold_notices_and_onhold.sql` (applied live): `indubindu_worker_hold_notices` table + RLS, and `'onHold'` added to `enforce_order_item_assignment_integrity` forbidden-worker list.
- **Server** (`updateOrderInDb` actions `hold`/`resume`; `releaseHeldItemsInDb` for the Hold tab): HOLD closes any active `in*` stage entry (so the **normal wage ledger pays the role once** — this is "they get paid"), writes a hold notice (popup only — NOT folded into earnings, since the ledger already has it), pushes `{stage:'onHold'}`, nulls the worker, stores `raw.heldFromStage`/`heldWorkerId`/order `raw.heldFromStatus`. Because the closed `in*` entry stays in the timeline, the existing **pay-once-per-role** trigger means a different worker who finishes that role after resume is NOT paid again.
- **Resume-target rule** (`resumeReadyStage`): ready/queue stages STAY; `inCutting→readyForStitching`, `inStitching→readyForQc` (forward — paid step done); `inQualityCheck→readyForQc`, `inRework→readyForRework` (redo); readyForShipping holds resume to readyForShipping. Packing is gone (QC accept→readyForShipping→shipped). Rework/handwork are unpaid → hold comp/popup claims no payment for them.
- **Web UI:** Hold/Resume buttons on the order page (next to Cancel); "On Hold"/"Resumed → <stage>" in the status history (order + item pages); `.status-onHold` pill. New **Hold** manufacturing tab (after QC) listing `onHold` items, multi-select + bulk **Resume** / **Send to Cutting** / **Send to QC** via the **RPC-free** `release-held` batch action (does NOT use `indubindu_bulk_route_items`; recomputes each order's status when no held items remain). Held orders kept visible in the dashboard (`onHold` added to `getDashboardPayloadFromDb` + `ACTIVE_ORDER_STAGES` filters).
- **App:** `onHold` label/colour; scanner blocks a held item/order with a clear "**Order on hold — scan another**" notice (mirrors cancelled); the held worker is **freed** to work others (hold nulls the worker, so the scanner's `/items?assignedTo` busy-check skips it — same as cancel); new `fetchWorkerHoldNotices`/`dismissHoldNotice` + a one-time WorkerDashboard popup ("…put on hold… you've been paid ₹X"). Verified end-to-end against live data via rolled-back transactions.

> APK build #2 (versionCode 6 / 1.6.0): `cd app/android && ./gradlew assembleRelease` → installed via `adb install -r`. Web deployed via push to `main`.

### 20.5 Fix — Resume is now strictly whole-ORDER (2026-06-08, web, pushed `f5378ca`)
Client report: resuming **one** item from the Hold tab left the sibling on hold, so the order still
read "On Hold" for both, and the item's Product Status History showed "Resumed → Ready for QC" while
the order/sibling still showed onHold (looked like it "flipped back to onHold"). Root cause: the order
page `resume` action already loops **all** items (verified correct in live DB — order 900148928 fully
resumed: both items `readyForQc`, order `inManufacturing`, hold metadata cleared), but the Hold-tab
`releaseHeldItemsInDb('resume', …)` only touched the **explicitly-selected** item ids, so a partly-
selected order stayed half-held. Hold and resume are whole-order operations by design.
- **Fix (`normalizedDb.ts` `releaseHeldItemsInDb`):** for `target==='resume'`, expand the selected ids
  to **every item in their order(s)** before the resume loop (resolve `order_id`s, then load all items
  for those orders; the loop still only acts on items actually `onHold`). The existing order-status
  restoration (restore `heldFromStatus` once no held items remain) now always fires because all held
  items in the order are released together. Manager overrides `readyForCutting`/`readyForQc` stay scoped
  to the selected items (deliberate per-item routing). No history/wage change — "On Hold" + "Resumed →
  <stage>" entries are unchanged; pay-once-per-role untouched. **No migration, no APK** (app reads stage
  via API; whole-order resume means no item lingers `onHold`). web `tsc` + `next build` pass.
- **Fix #2 — status-history showed "On Hold" BELOW "Resumed → …":** the timeline data is chronologically
  correct in the DB (`… → onHold → readyForQc[resumedFromHold]`), but both Product Status History
  renderers (`orders/[orderId]/page.tsx` `timelineStamp`, `items/[itemId]/page.tsx` `timelineRows`)
  stamped the `onHold` row by its `completedAt` — which equals the **resume** time, so it tied with the
  "Resumed → …" row and stable-sort dropped it underneath. Fix: stamp `onHold` by its **`startedAt`**
  (when it was held) for sort/dedup/display, so it reads `… X → On Hold → Resumed → Y`. **No data
  change** — verified against the only held+resumed order (900148928, 2 items): simulating the fixed
  renderer yields `… inHandwork → On Hold → Resumed → readyForQc`. (Live audit: exactly 2 items ever
  held, both clean, single onHold + single resume entry each, no duplicates/corruption.)

### 20.6 Hold/Resume — split history rows, resumed-stays-in-Hold, whole-order selection (2026-06-08, web, pushed)
Three follow-ups from the user (all web-only, no migration, no APK):
- **"Resumed → X" split into two separate history rows ("Resumed" then "X").** User wanted the resume
  marker decoupled from the actual stage row so the resumed stage is an ordinary, unambiguous stage
  (zero chance of mis-recognition / double-pay — though verified there never was any: ready stages are
  unpaid and the resumed target is a ready stage; live held order had 1 QC event, no double-count).
  - Backend (`updateOrderInDb` resume + `releaseHeldItemsInDb`): resume now pushes a **clean**
    `{stage: target, startedAt}` entry — the `resumedFromHold` flag is **gone**. The "Resumed" row is
    **derived in the renderer** from the `onHold` entry's `completedAt` (= resume time).
  - Renderers (`orders/[orderId]` `mapTimelineRows` + `items/[itemId]` `timelineRows`): for an `onHold`
    entry with `completedAt`, emit TWO rows — "On Hold" (at `startedAt`) and "Resumed" (at `completedAt`)
    — then the target stage renders as its own normal row. `onHold` is now keyed by timestamp in the
    dedup (like `inQualityCheck`) so multiple hold cycles each show. Old data's lingering
    `resumedFromHold` flag is ignored (renders plainly) — fully backward-compatible (old held order
    renders identically: `… On Hold → Resumed → Ready For Qc`).
- **Resumed orders stay in the Hold tab until manually cleared.** New `raw.holdResolvedPending` flag set
  on resume (exposed via `mapDbItem`, `ItemRow.holdResolvedPending`). Hold-tab filter = `stage==='onHold'
  || holdResolvedPending`. Resumed rows show a green "Resumed → <stage>" pill (held rows show "On Hold").
  New **"Remove from Hold"** bulk button → batch action `clear-hold-resolved` → `clearResolvedHoldsInDb`
  (whole-order; clears the flag only, no stage/wage/timeline change). Manager overrides (Send to
  Cutting/QC) set the flag false (routed away intentionally, not "resumed"). Note: the clear path's
  returned item has `holdResolvedPending:undefined` which `JSON.stringify` drops (the §19.2 pattern), so
  `applyItemPatch` won't optimistically clear it — but the `loadDashboard` full refresh right after does.
- **Whole-order selection in the Hold tab (request).** Toggling any item's checkbox in the Hold tab now
  selects/deselects **every item of that order** (since Hold/Resume/Remove are whole-order). Other tabs
  keep per-item selection. The "Toggle Selection" (select-all) button already existed.

### 20.7 Hold/Resume hardening + lookup resilience (2026-06-08, web, pushed)
Follow-up fixes after live testing surfaced instability:
- **Resume no longer deletes the original ready-stage timestamp.** When an item was held WHILE sitting
  in a ready/queue stage (e.g. readyForQc), the old resume pushed a *duplicate* `{stage: readyForQc}`
  entry; the history renderer dedups by stage keeping the latest, so the original "in queue since"
  timestamp got hidden behind the resume time. Both resume paths (`updateOrderInDb` resume +
  `releaseHeldItemsInDb`) now only push a fresh stage entry when the item ISN'T already open in that
  stage (`hasOpenTarget`/`hasOpenDest` guard) — held-in-queue returns to its existing open entry
  (timestamp preserved); held-mid-work still moves forward to a new ready entry. **Live data fix:**
  removed the 2 old duplicate `resumedFromHold` readyForQc entries from order 900148928's items (backup
  `scripts/data/holdresume_dup_cleanup_backup_*.json`); their Ready-For-Qc now shows the original Jun-3
  time. No wage impact (ready stages unpaid; QC events untouched).
- **Double-hold can't strand an order.** HOLD now preserves the original `heldFromStatus` if the order is
  somehow already `onHold` (was overwriting it with `onHold` → resume would restore to `onHold` forever).
  Re-holding a resumed item also clears its `holdResolvedPending` flag.
- **`/lookup` resilience — fixes app "no matching item found" failure mode.** The app shows
  "No matching item or order was found" on ANY `/lookup` error (it swallows the exception). In
  `getItemFromDb` the order/inventory enrichment ran in a `Promise.all` that, if any sub-query errored,
  threw and **discarded a found item**. Now the base item is mapped first and the enrichment runs in
  try/catch (returns the base item on failure) — a found item is ALWAYS returned. The lookup route also
  wraps each `getItemFromDb`/`getOrderDetailsFromDb` call so one bad candidate can't 500 the whole lookup.
  (Root cause of the user's report not definitively reproduced — these are defensive hardening; if it
  persists, need the specific QR/worker-role/mode.)
- **Removed the "Send Selected to Cutting/QC" Hold-tab buttons** (user didn't want them). Backend
  `releaseHeldItemsInDb` still supports those targets but no UI triggers them. Resume + Remove from Hold remain.

## 21. Session 2026-06-09 — Inventory Check routing bugs (cutting never deducts, QC one-by-one)

Client report: the Inventory Check tab is very buggy — items sent for cutting/QC "go then come back",
sending for **cutting** wrongly matched & deducted inventory, and bulk **Send for QC** over rows that
share a SKU+size with insufficient stock did nothing. Three fixes (web `tsc`+`next build` pass;
migration applied live; **pushed to `main`** = Vercel deploy. No APK — app reads stage via API).

### 21.1 Root causes
- **"Send for Cutting" deducted stock.** `routeManufacturingItem` (`app/dashboard/page.tsx`) computed an
  exact-size inventory candidate for BOTH targets and sent `useInventory:!!candidate` even for cutting,
  so cutting deducted stock + showed "inventory matched". Cutting should never consult/consume stock.
- **Bulk "Send for QC" with shared insufficient stock aborted the whole batch (the "come back" bug).**
  Client `bulkRouteManufacturingItems` checked each row's stock **independently** — two rows with the
  same SKU+size both saw "stock=1" and both claimed it (over-promise). The RPC
  `indubindu_bulk_route_items` runs as ONE transaction and **`raise`d** when a row's variant hit 0, so
  it routed the first and rolled back the rest. Combined with the optimistic UI removing the rows first,
  rows visibly left then reappeared. (The dashboard reads LIVE `order_items`, so it was never a stale
  snapshot — confirmed.)

### 21.2 Fixes
- **Cutting never touches inventory**, enforced in 3 places: client `routeManufacturingItem` (no
  candidate lookup / `useInventory:false` for `readyForCutting`); server `updateItemInDb` inventory-
  decision branch (`useInventory = routedStage==='readyForQc' ? !!payload.useInventory : false`); and
  the RPC (`if next_stage='readyForCutting' then use_inventory:=false`). Bulk cutting never deducts
  regardless of stock.
- **QC deducts EXACTLY ONE unit** per item (each order item = one piece): client sends
  `inventoryQuantityUsed:1`; RPC sets `used_quantity:=1`.
- **Bulk QC one-by-one with skip** (req): client pre-allocates available units across the selected QC
  rows via a running `remainingById` map (no two rows claim the same unit; unallocated rows are left
  selected & untouched in Inventory Check). RPC now **SKIPS** (`continue`) a QC row whose variant is
  missing/out-of-stock (incl. exhausted earlier in the same batch) instead of raising — and also skips
  (idempotently) rows already at/past the decision point — so one bad row can't roll back the batch.
  RPC returns only the actually-routed rows; the client reconciles selection + optimistic inventory
  deduction off that returned set (aggregated per variant).
- **Migration `20260608140000_bulk_route_skip_and_no_cutting_inventory.sql`** — `CREATE OR REPLACE` of
  `indubindu_bulk_route_items` with the above. **Applied to live DB** via `scripts/apply-sql.mjs`.

### 21.3 Verification (live DB, rolled-back transactions)
- Cutting (even with client wrongly sending `useInventory:true` + an inventoryId): item→readyForCutting,
  `inventory_used=false`, variant qty unchanged. **PASS.**
- 2 confirmed items sharing 1 unit, both bulk-routed to QC: exactly ONE returned/routed + variant 1→0,
  the other stays `confirmed` (in Inventory Check). **PASS** (req #5).
- Bulk QC with 0 stock: 0 routed, no batch error. **PASS.**
- Bulk cutting with stock present: all routed, zero deduction. **PASS.**

> Deployed: pushed to `main` (Vercel). Commit `2b7bcdc`.

## 22. Session 2026-06-09 — repeated readyForQc/history + scanner blocked-card fixes

Client report: order `900149647` was put on hold after stitching while it was `readyForQc`; after
resume and QC reject/rework, Product Status History did not show the post-resume `readyForQc` or the
post-rework `readyForQc` again. A second live victim existed: `900149475`. Also, worker app QR scans for
wrong-role items showed a plain black alert instead of the neat cancelled/on-hold blocked-card UI.

### 22.1 Root cause
- Product Status History renderers still deduped most timeline rows by `stage`, keeping only the latest
  stage. That hid legal repeats like `readyForQc` after rework. **Do not dedupe timeline rows by stage**:
  an order/item can legitimately enter `readyForQc` multiple times; wages are controlled separately by
  the DB wage trigger's pay-once-per-role rule.
- The deeper data bug was stale open queue entries. Leaving a ready/queue stage did not close its
  timeline entry; only active `in*` stages were closed. So `readyForQc` stayed open across hold/resume,
  and later `inRework -> readyForQc` saw an already-open `readyForQc` and skipped appending the second
  QC queue row.
- Legacy dual-set merge (`mergedTimelineFromRows`) preserved only `stage` + `startedAt`, dropping
  `completedAt`, worker names, QC outcome, and hold metadata. That could corrupt history display for
  merged legacy split rows even when the source rows were correct.

### 22.2 Fixes
- `normalizedDb.ts` `advanceStage` now closes the previously open stage whenever the item leaves it,
  not only when the previous stage starts with `in`. Wages remain safe because the ledger only pays
  completed paid `in*` entries; completed ready/queue entries are display/history intervals only.
- Hold now closes the held-from stage even when the item was waiting in a queue; resume/release then
  creates a fresh ordinary destination entry. History now reads clearly with one duration row for hold:
  `Ready for QC -> On Hold (from-to) -> Ready for QC -> In Quality Check -> Ready for Rework -> In Rework -> Ready for QC`.
- Web order/item history renderers no longer stage-dedupe. They render each timeline entry in
  chronological order, keep repeated `readyForQc`/QC/hold rows, and show `startedAt to completedAt`
  when both timestamps exist (matching the app's clearer from-to history).
- `mergedTimelineFromRows` now preserves full timeline entry fields (`completedAt`, worker,
  QC/hold metadata, etc.) instead of rebuilding stripped rows.
- App `ScannerScreen` wrong-role and assigned-to-another-worker blocks now use the same on-screen
  blocked card pattern as cancelled/on-hold instead of a black `Alert` popup.

### 22.3 Live data repair + verification
- Live repaired only the two existing bad ready-for-QC rows:
  - `900149647` / `MI-SH-7206016680127-16192259096767-1`
  - `900149475` / `MI-SH-7198117167295-16176732143807-1`
- Repair added only missing `readyForQc` history intervals and closed stale queue/rework-ready entries:
  no wage rows were edited. The wage ledger still has only the first paid cutting/stitching/QC entries
  per item as intended.
- Bumped the dashboard refresh signal with reason `timeline-readyforqc-repair`.
- Checks run: web `npm run lint` passed; app `npx tsc --noEmit` passed; web `npm run build` passed.

> Not pushed/committed in this session unless the user asks.

### 22.4 Follow-up — no separate "Resumed" history row
User requested web Product Status History to match the app: a held item should show **On Hold** with a
clear `from to to` duration, not a separate "Resumed" row. The order and item history renderers now keep
`onHold` as one row using `startedAt to completedAt`; the resumed target stage still appears as the next
normal stage row. This is display-only; timeline data and wages are unchanged.

## 23. Session 2026-06-09 — Inventory Check cache bounce + parallel row routing

Client report: Inventory Check still bounced visually. Opening an order showed parent/item status changing
from `confirmed` to `inManufacturing` / `readyForCutting` in front of the user, and clicking one
`Send for Cutting` greyed all other Inventory Check buttons. After the 75s dashboard poll the data looked
correct, which pointed at local cache/selective-refresh state, not the DB transition itself.

### 23.1 Root causes
- **Stale order detail cache replayed old `confirmed` snapshots.** The order detail page loaded
  `indubindu:web-admin:order-cache:<orderId>` immediately and only later replaced it with live API data.
  That cache was not checked against the dashboard mutation version, so a stale order could flash on every
  open until the live fetch arrived.
- **Dashboard `openOrderDetails` seeded the detail cache from list rows.** If the row/list was stale, it
  overwrote the cache right before navigating, creating the repeated "changes in front of my eyes" effect.
- **Item patches were not immediately written into the dashboard cache.** React state updated, but if the
  user navigated quickly the persisted dashboard/order cache could still contain the old `confirmed` shape.
- **Inventory Check row buttons used global `saving`.** One row action disabled every other Send button,
  blocking smooth one-by-one/parallel routing.
- **Live data had old parent-status drift.** Audit found 24 orders where a child item was already beyond
  Inventory Check while parent `orders.status` still read `confirmed`.

### 23.2 Fixes
- Order detail cache is now version-gated against `indubindu:web-admin:dashboard-version`; stale caches are
  ignored/removed instead of shown. Better a tiny spinner than replaying a wrong status.
- Dashboard no longer pre-seeds order detail cache from list rows; it only prefetches live details and lets
  the detail page use an existing fresh cache or live fetch.
- `applyItemPatch` now bumps the local dashboard version and immediately patches both:
  - per-order detail cache (`order-cache:<orderId>`)
  - dashboard cache (`dashboard-cache`)
  including the parent order status change `confirmed -> inManufacturing` when an item reaches a stage after
  Inventory Check.
- Inventory Check now tracks per-row routing state (`routingInventoryItemIds`) instead of global `saving`.
  Clicking one `Send for Cutting` only disables that row; other rows can be clicked in parallel. A ref guards
  same-row double-clicks before React re-renders.
- Live repaired the 24 existing stale parent orders with the same reconciliation rule used by the code and
  bumped the dashboard refresh signal (`order-status-bulk-reconcile`). Follow-up audit returned
  `stale_count: 0`.

### 23.3 Verification
- Live DB audit: `confirmed` parent + progressed child mismatch count is now 0.
- Web verification completed before push: `npm run lint` passed, `npm run build` passed, and
  `git diff --check` passed.
- Pushed to `main` as `ff12f64 Fix inventory routing cache bounce`.

### 23.4 Bulk routing stability note
- Bulk **Send Selected to Cutting** and **Send Selected to QC** both route through
  `bulkRouteManufacturingItems` → `POST /api/items/batch` → `indubindu_bulk_route_items`.
- Bulk cutting is stable against the inventory bug because both client and RPC force
  `useInventory=false` for `readyForCutting`; it never matches/deducts ready stock.
- Bulk QC is stable against shared-stock rollbacks because the client pre-allocates available stock across
  selected rows and the RPC skips any QC row whose variant is exhausted by a concurrent action instead of
  raising/rolling back the whole batch.
- Bulk routed rows call the same `applyItemPatch` cache repair used by the individual row buttons, so routed
  items immediately update React state, the per-order detail cache, and dashboard cache with parent
  `confirmed -> inManufacturing` when applicable.
- Unlike individual row sends, bulk still uses the global `saving` lock intentionally because it is a single
  atomic batch button action. The parallel-click fix in §23 applies to one-by-one Inventory Check row routing.

### 23.5 Follow-up — individual and bulk Inventory Check share the same safe RPC
- `routeManufacturingItem` (the one-by-one **Send for Cutting/QC** buttons) now calls
  `POST /api/items/batch` with one item instead of the older `/api/items/:id` `generate-qr` path.
- This means individual cutting/QC and bulk cutting/QC now share the same locked
  `indubindu_bulk_route_items` implementation: no cutting stock deduction, QC one-unit deduction, QC skip on
  exhausted stock, and order-status reconciliation after successful routes.
- Bulk requests also mark their routed row IDs in `routingInventoryItemIds`, so while a bulk batch is running
  those same rows cannot be clicked again individually. Other rows are still free for one-by-one routing.
- Verification after this follow-up: `git diff --check` passed, web `npm run lint` passed, and web
  `npm run build` passed.

## 24. Session 2026-06-11 — Finish-goes-home, Top/Bottom labels, Cancel-state, rework-in-queue, Wages export

Seven client-requested changes across the app + web Wages tab. Web `tsc` + `npm run lint` +
`npm run build` pass; app `tsc` passes. APK bumped to **versionCode 7 / versionName 1.7.0**.
No DB migration (the undo-scan action reuses the existing engine; no schema change). All changes
in this session were pushed to `main` (Vercel) and the APK built + installed to the phone.

### 24.1 App — "Finish" goes straight home, no success popup (`ItemDetailScreen.tsx`)
Client: the "Success" confirmation popup isn't needed; finishing a task should return the worker to
the home queue (where they scan the next item). Removed the `Alert.alert('Success'|'Approved'|
'Rejected', …)` from `handleAction`, its network-recovery branch, and `handleQc` success paths. Added
a `goHome()` helper (`navigation.popToTop()`, falling back to `navigate('DashboardRoot')`) called on
every successful Finish/QC — `DashboardRoot` (WorkerDashboard) is "home" and carries the **Scan Code**
button. The pre-action "Confirm Status Change" / "Confirm QC Approval" prompts are KEPT (those are
safety confirms, not the success message). The dashboard refreshes its queue on focus, so dropping the
now-pointless `setItem`/`void fetchData()` on the leaving screen is fine.

### 24.2 App — measurement labels shortened to "Top"/"Bottom" (`ItemDetailScreen.tsx`)
The KS (set) dual-measurement rows now read **"Top"** and **"Bottom"** (were "Top Measurement" /
"Bottom Measurement"). Non-KS items already show a single **"Measurements"** row (the existing
`showDualMeasurement` = `isKsItem || customSize.includes(':::')` logic is unchanged) — that's the
"accordingly handle for non-KS" case, left as-is.

### 24.3 App + backend — "Cancel" button (undo a scan) below the lower Finish
**Use case:** a master/tailor/QC scanned an item into an active `in*` stage and now wants to release
it (change the task) — previously there was no way; it was stuck at the current state.
- **Backend (`normalizedDb.ts`, new `updateItemInDb` action `undo-scan`):** reverts an `in*` item to
  its preceding `readyFor*` queue stage via a reverse map (`inCutting→readyForCutting`,
  `inStitching→readyForStitching`, `inQualityCheck→readyForQc`, `inRework→readyForRework`,
  `inHandwork→readyForHandwork`). It **REMOVES** the open `in*` timeline entry (does NOT close it —
  closing would stamp `completedAt` and the wage trigger would pay it), **re-opens** the preceding
  ready entry (clears its `completedAt`) so the queue "waiting since" timestamp is preserved (or
  appends a fresh ready entry for legacy rows), sets `pendingStage` to the ready stage, and **nulls
  the worker** — EXCEPT for `readyForRework`, which keeps the gated tailor (the integrity-trigger
  exception; matches the pre-scan state). **Wages are provably unaffected**: the removed entry never
  had a `completedAt`, so the rebuild trigger produces the same (empty for that stage) result. Gated:
  only the assigned worker (or manager/admin) may cancel.
- **Route:** new `app/api/items/[itemId]/undo-scan/route.ts` (mirrors `transition/route.ts`,
  `action: 'undo-scan'`, all production roles).
- **App (`ItemDetailScreen.tsx`):** a `canCancelState` flag (`canAct` && stage ∈ the in* set) gates a
  new outlined-danger **"Cancel"** button rendered **below the bottom Finish**. `handleCancelState`
  confirms ("This undoes your scan: the item goes back to its previous queue and is unassigned from
  you."), POSTs `/items/{id}/undo-scan`, then `goHome()`. Same slow-Wi-Fi network-recovery re-check as
  Finish (if the item is no longer `in*`, treat as success).

### 24.4 App — rework items show in the Tailor's queue (`WorkerDashboard.tsx`)
`visibleItems` used to filter out `readyForRework` (`effStage !== 'readyForRework'`), so a tailor's
rework items were hidden. Removed that exclusion (kept the `!== 'confirmed'` one): a tailor now sees
their `readyForRework` items in the queue alongside any currently-assigned order, for clarity. Safe:
`activeAssignedItem` (the "finish your current item first" gate) only counts `in*` stages, so a
`readyForRework` item is not treated as active work; the rework still starts via a QR scan
(`readyForRework→inRework`), which is the existing gated loop-back.

### 24.5 Web Wages tab (`dashboard/page.tsx` + `api/workers/[workerId]/route.ts`)
- **Default duration = Today.** `wagesDatePreset` initial state `'rollingTwoMonths'` → `'today'`.
- **Pagination 100 rows** (was 10). New `WAGES_PAGE_SIZE = 100` constant replaces the hard-coded `10`
  in `wagesPageCount`/`pagedWagesRows` and the `wagesRows.length > 10` pager guard.
- **Bulk Excel export.** New checkbox column in the Wages table (per-worker) + a header select-all +
  a "Select All"/"Clear Selection" toggle and a **"Download Excel (N)"** button (select-all spans
  every filtered worker across pages, not just the current page; handwork is never selectable). The
  export (`exportSelectedWages`) fetches each selected worker's `/api/workers/{id}` in batches of 6,
  filters `workerEvents` to the selected period by `stamp`, and writes **one sheet** with rows
  **grouped per worker in the table's alphabetical order** (worker 1's orders first, then worker 2,
  …). Columns mirror the **individual-worker export** (`workers/[workerId]/page.tsx`
  `exportWorkerReport`) with **one column prepended**: `WORKER, ORDER, ITEM, EARNINGS, TIME` (₹
  rounded; TIME in IST via the same `+5:30` shift). To make "selected period" correct for ranges
  outside the default rolling window, `api/workers/[workerId]/route.ts` now accepts optional
  **`from`/`to`** query params (ISO or `YYYY-MM-DD` → IST work-date keys) that override the rolling
  2-month window on both the wage-events and cancellation queries (backward-compatible: absent =
  unchanged rolling window; also added the missing upper bound on both queries).

## 25. Session 2026-06-11 (later) — rework: scan any, rework-priority gate, faster Finish

Follow-ups to §24.3/§24.4. **App-only — no web/server change** (verified: transitions are per-item
and there is **no server-side single-active guard**, so a worker holding multiple `inRework` items at
once is already allowed; rework is also UNPAID so no wage interaction). APK bumped (see below).

### 25.1 Scan ANY rework freely; rework blocks NEW normal orders (`ScannerScreen.tsx`)
The old scanner "busy" check treated **any** of `inCutting/inStitching/inRework/readyForRework/rework`
as a blocking active item, so a tailor with one rework pending got a native-alert **"Rework pending …
complete that rework first"** and could **not** start a *different* rework — i.e. forced to do a
*particular* rework first. Rewritten into two intents:
- **Scanning a rework item** (`stage ∈ {readyForRework,inRework,rework}`): other pending rework
  **never blocks** it — any rework can be picked up in any order. Only an in-progress **normal** job
  (`inCutting`/`inStitching`) blocks ("Finish your current item first … send it to QC before rework").
- **Scanning a NEW normal order**: **rework has priority** — if the worker has N pending rework items
  the scan is blocked with **"Complete your rework first — you have N rework item(s) to finish before
  taking a new order."** Else the normal single-active gate applies.
- The block now renders via **`showBlockedNotice`** (the white in-camera card with *Back to queue* /
  *Scan another*, same style as the cancelled / role-mismatch cards) instead of the old grey/native
  `Alert` — this is the "newer white box with buttons" the client asked for, and it states the count.

### 25.2 ItemDetail gates made consistent (`ItemDetailScreen.tsx`)
`activeAssignedItem` no longer counts `inRework` (only `inCutting/inStitching/inPackaging`), so a
rework-in-progress never locks another item. New `isReworkItem` exempts rework from
`busyWithAnotherItem`; new `reworkBlocked` (= has pending rework AND current item is a *new normal*
one) blocks new orders. Both lock states now render **white `cancelledCard`-style boxes** (with the
rework count) instead of the yellow `scanWarning`. `reworkPendingItems` is derived from the existing
`/items?assignedTo` fetch.

### 25.3 Finish feels instant — optimistic queue removal (`useScanStore.ts` + both screens)
Client complaint: after Finish (cutter/tailor) the card lingered ~1–3 s before vanishing (QC felt
faster). Root cause: the card only disappears once the focus-refresh round trips complete, and the
focus effect **awaited `refreshActiveDatabase()` (wage-rate sync) before `fetchQueue()`**. Fixes:
- **`useScanStore`** gains `exitingItemIds` + `markItemExiting(id)` + `pruneExitingItems(presentIds)`.
- **`ItemDetailScreen`** calls `markItemExiting(itemId)` on a successful Finish/QC **when the target
  stage leaves the worker's queue** (target ∉ `ROLE_QUEUE_STAGES[role]`; QC decisions always leave) —
  including the slow-Wi-Fi network-recovery success path. (Cancel/undo-scan keeps the item in queue,
  so it is NOT marked.)
- **`WorkerDashboard`** filters `visibleItems` by `exitingItemIds` (instant hide) and, after each
  fresh `fetchQueue`, calls `pruneExitingItems(unique ids)` — an id is kept hidden only while the
  server still reports it (write not yet visible) and dropped once it's gone, so a stale read can
  never resurrect a finished card and a later rework loop-back reappears normally.
- The focus effect now fires `fetchQueue()` **immediately** and runs `refreshActiveDatabase()` in the
  background (rates only feed Insights, not the queue), removing a round trip from the refresh path.

### 25.4 Build
APK rebuilt for distribution (versionCode/Name bump in `android/app/build.gradle`), sent to the phone
via KDE Connect (manual install — ADB not connected).

## 26. Session 2026-06-11 (later) — cutting/QC bounce-back: the TRUE root cause

Follow-up to §23 (`ff12f64`, "Fix inventory routing cache bounce"). The client still saw routed items
**bounce back to Inventory Check on refresh, then re-advance to cutting with the QR regenerated**. §23
only hardened the **localStorage** layer (version-gating + per-row routing locks); the actual revert
was in the **in-memory dashboard merge**, which §23 never touched. **Web-only — `app/dashboard/page.tsx`.**

### 26.1 Root cause
`mergeFreshDashboardPayload` / `mergeFreshOrderList` only freshness-protected items belonging to a
**"dirty" order** — one with a recent *order-level* optimistic patch (Confirm/Cancel/Ship, tracked in
`optimisticPatchesRef`, 15 s window). **Routing for cutting/QC goes through `applyItemPatch`, which
never registers an order-level patch**, so the merge took the server snapshot **verbatim** for routed
items. A background `loadDashboard` (the 75 s safety-net poll, or a realtime signal fired by *any*
other mutation in the shop) whose Postgres read snapshot was taken **before** the route committed
resolves **after** the optimistic patch and clobbers the routed item back to `confirmed`. That reverted
`payload` is then persisted to `DASHBOARD_CACHE_KEY` with a *current* `savedAt`, so version-gating
treats it as fresh (exactly why §23's gate missed it) — on refresh the page hydrates the stale state
(item in Inventory Check), and the next poll/signal re-reads post-commit data → item jumps back to
cutting, QR "regenerated". Affected single-click, the Inventory-Check Send buttons, and bulk-select
(all funnel through `applyItemPatch`).

### 26.2 Fix
- New `recentlyPatchedItemsRef` (`itemId → Date.now()`), written inside `applyItemPatch`.
- `loadDashboard` builds a `dirtyItemIds` set from it (within `OPTIMISTIC_PATCH_WINDOW_MS = 15000`,
  the named constant now shared with the order-level filter that previously hardcoded `15000`), pruning
  expired entries in the same pass, and passes it to `mergeFreshDashboardPayload`.
- `mergeFreshOrderList` now freshness-protects a routed item **even when its parent order is not
  order-dirty**, and reconciles the parent order `confirmed → inManufacturing` so a protected item
  can't leave the order stuck in the Inventory-Check list while its item shows cutting.
- **Skew-immune:** both compared timestamps come straight from server responses (`updatedAt` /
  timeline), so this does NOT reintroduce the admin-clock-skew problem that originally forced the
  freshness guard to be scoped to dirty orders (see the comment block above `mergeFreshOrderList`).

### 26.3 Cost note (asked by owner)
The 15 s window is a **pure in-memory comparison threshold** — no timer, no fetch, no extra Vercel
invocation or Supabase query. It only changes how an already-occurring `loadDashboard` reconciles its
result. (Distinct from the **75 s poll**, `POLL_MS`, which *is* a real recurring network request and is
the main path that was surfacing the stale read.) `tsc --noEmit` and `next lint` pass clean.

---

## §27 Wages-list staleness + Finish auto-retry (2026-06-12, shipped d82e50a)

Two client reports, both diagnosed against the live DB (107 wage events in the rolling 2-month window
— the 10k query cap is NOT being hit; data is small).

### 27.1 Wages list showed less than the worker detail (e.g. Rs 120 vs 240)
NOT a calculation bug. The Wages **list** (`dashboard/page.tsx` `wagesRows`) reads
`payload.workers[].dailySeries`; the per-worker **detail** (`/api/workers/[workerId]`) fetches fresh on
every open. Both use the *same* `getWorkerItemEarningRate` over the *same* events+rates, so on an
identical range they are equal **when the list is fresh**. But the list's worker data only refreshes on
the **75 s poll** or a scoped realtime signal that names the worker (`item-update` signals do carry the
finishing worker via `lastCompleted.workerId`, normalizedDb.ts ~4060). Cold cache / not-yet-polled →
the list lagged: worker 6 (Rishi, cutting) had completed **4** items (=Rs 240, what the detail showed)
but the list still had the **2** from its last poll (=Rs 120). **Fix:** on Wages-tab entry, fire a silent
`loadDashboard(stateId, false, true)` so the list re-pulls fresh and matches the detail immediately.

### 27.2 Worker-detail date filter
Defaulted to `rollingTwoMonths`; the outside list defaults to `today`, which is why the two views also
disagreed by *range*. Changed detail default → `today` and added a **Yesterday** preset
(`workers/[workerId]/page.tsx`: `DatePreset` union, `getDateRange`, the `<select>`).

### 27.3 Finish needed a manual redo ("finished but stayed in stitching", same for cutting)
Item 900149787 / KS30J2974D timeline is **clean and linear** (inStitching closed → readyForQc, no dup
or reverted entries) → the first Finish never committed (dropped write on shop Wi-Fi); the redo
succeeded. **No data corruption; server transition logic is correct.** Fix is app-side resilience
(`app/.../ItemDetailScreen.tsx` `handleAction`): the forward transition is idempotent server-side, so on
a **network** error the app now re-checks and, if it truly didn't advance, **retries the transition once
automatically** before alarming — the manual redo becomes an invisible self-heal. Server **rejections**
(`err.response` present, e.g. a 400 from the forward-only guard) are NOT retried. QC left untouched
(not reported; involves rejection reason + inventory restore, so auto-retry is unsafe there). App change
needs a manual APK rebuild — done & installed this session (release variant, debug-keystore-signed like
all distributed builds). `tsc --noEmit` passes clean on both web-admin and app.

---

## 28. DigitalOcean cutover — order-ingestion outage & the webhook re-point (2026-06-13)

Web admin was mirrored Vercel → **DigitalOcean App Platform** and Vercel was then **paused**
(`apps-s-1vcpu-1gb-fixed`, $10/mo; URL `https://indubindu-web-admin-pbip9.ondigitalocean.app`).
After the pause, **new orders stopped landing in the DB** — last order `900149864` at 2026-06-12
18:17 UTC, then zero, while Shopify itself had ≥27 newer orders (…865→891).

### 28.1 How orders actually ingest — it's WEBHOOKS, not polling
New/updated orders enter via **two Shopify webhooks** registered on 2026-05-31 (`ORDERS_CREATE`,
`ORDERS_UPDATED`). Shopify POSTs each event to `app/api/webhooks/shopify/route.ts`, which reads
`payload.id`, re-fetches that single order (`fetchShopifyPreviewPayload({orderQuery:'id:<n>'})`) and
upserts via `syncShopifyPreviewPayloadToNormalized`. The registration lives **in the Shopify admin,
not in the repo** — which is why it's invisible to a code search (an earlier note wrongly claimed
"no webhooks / 60s-poll"; that was wrong). `SHOPIFY_WEBHOOK_SECRET` is unset → HMAC check is
bypassed, so the endpoint accepts any POST.

### 28.2 Root cause
Both webhook callback URLs still pointed at the **paused Vercel** host
(`https://indubindu.vercel.app/api/webhooks/shopify`). Paused → HTTP 503 → every delivery silently
failed (Shopify retries ~48h then drops). Nothing in DO/DB/Shopify was broken — only the **delivery
target** was a dead host. (Confirmed live via Admin API `webhookSubscriptions` query.)

### 28.3 Fix (no code deploy, no new recurring cost)
1. **Re-pointed both webhooks to the DO URL** via Admin API `webhookSubscriptionUpdate` (topics
   `ORDERS_CREATE` + `ORDERS_UPDATED` → `…ondigitalocean.app/api/webhooks/shopify`). Verified end-to-end:
   a test POST of a real order id → `200 "Order synced successfully."`
2. **Backfilled the outage gap** with a few one-time `GET /api/shopify/sync` calls (an open,
   scheduler-style endpoint in `app/api/shopify/sync/route.ts` that bulk-fetches "today"). DB caught
   up to `900149892`.

**Deliberately did NOT add a polling cron.** A 5-min poll of `/api/shopify/sync` would re-fetch up to
60 orders 288×/day (~5–9 GB/mo redundant Supabase egress); webhooks push only the one changed order
(~a few MB/day) and are near-realtime. So the efficient, correct mechanism was restored, not replaced.

### 28.4 Notes / gotchas for next time
- **The webhook target is the one thing that lives outside both hosts** — any host move must re-point
  it in Shopify (Admin API or admin UI). It is NOT in env or the repo.
- Re-pointing to DO means un-pausing Vercel would NOT resume Vercel ingestion (correct: DO is prod).
- DB scale: `indubindu_orders` 147k rows/453MB, `indubindu_order_items` 287k rows/1.2GB with **14
  indexes** + 3 triggers (`wage_sync`→`indubindu_rebuild_worker_wage_events_for_item`, product-type
  registry, assignment-integrity guard). Writes are still fast (~150ms for a ~120-row re-upsert; wage
  tables are tiny and the refresh fn short-circuits on empty arrays). Occasional `statement_timeout`
  (57014) log lines on the items upsert / 120-day relational hydrate are transient (lock/parallel-read
  contention, service_role default 60s), **not** the ingestion blocker — ruled out by data.
- DO scheduled jobs unchanged: only the daily `search-maintenance` (`15 0 * * *`, Asia/Kolkata) exists;
  no order-sync cron was added.

## 29. Session 2026-06-13 — wages export columns + Rejection Wage (4th wage type)

Two client asks this session. **All code is committed + pushed; the migration was applied live
(see below). A new APK was built + pushed to the phone via KDE Connect.**

### 29.1 Wages export — TDS / Payable columns + faster multi-worker export
Both payment-sheet exports (Wages-tab multi-worker `exportSelectedWages` in `app/dashboard/page.tsx`
and the single-worker `exportWorkerReport` in `dashboard/workers/[workerId]/page.tsx`) gained two
columns **between EARNINGS and BENEFICIARYID**: `TDS` = `round(earnings × 0.01)` (1%) and
`PAYABLE` = `earnings − TDS` (≈99%), whole rupees. Header order now
`S.No. · WORKER · EARNINGS · TDS · PAYABLE · BENEFICIARYID · REMARKS`.
**Speed:** the multi-worker export used to fetch `/api/workers/[id]` per selected worker (batched 6)
and re-sum events — slow for many workers. It now reads `worker.earningsInRange` straight off the
already-computed Wages-tab rows (same value shown in the table, derived from the server daily wage
series, cancellations folded in) → **zero network calls**. Dropped the per-worker fetch + its
`fromQuery`/`stateId`/time-format helpers + the "X couldn't be fetched" path.

### 29.2 Rejection Wage — a single global rate, separate from cutting/stitching/qc
New 4th wage section (**Wages tab → "Rejection Wage"**, one ₹ field, not per product type). Stored in
`indubindu_wages_rates` under the sentinel `item_category = 'rejection'` (0 ⇒ feature off).
- **QC** is paid this **extra on every rejection** (not pay-once): +rate per rejecting `inQualityCheck`
  pass, **only if the item had a tailor** (a real rework loop). Use-stock rejects (no tailor → route to
  inventory-check, not rework) earn **no** incentive.
- **Tailor** is **docked** this on **every** rework: −rate per completed `inRework` entry. **Net is
  allowed to go negative** (uncapped).
- Web shows each as a **separate ledger entry** in the worker profile (QC: green "Rejection incentive"
  +X; tailor: red "Rework penalty" −X). App shows them folded into the **per-item** number (tailor sees
  +40 instead of +50; QC sees the bumped amount).

**Mechanism (migration `20260613120000_rejection_wage.sql`, applied live).** Mirrors the
cancellation-comp pattern of breaking pay-once cleanly:
- New `event_kind` column on `indubindu_worker_wage_events` (`'stage'|'qc_rejection'|'rework_penalty'`,
  default `'stage'`, CHECK). `indubindu_rejection_rate()` reads the sentinel rate.
- `indubindu_rebuild_worker_wage_events_for_item` keeps the normal pay-once stage loop, then a 2nd
  pass emits adjustment rows: `qcRejectionBonus` (+rate, `event_kind='qc_rejection'`, wage_role `qc`,
  gated on an `inStitching` worker existing) per `qcApproved=false` QC pass, and `reworkPenalty`
  (−rate, `event_kind='rework_penalty'`, wage_role `stitching`) per `inRework`. Distinct synthetic
  stage names keep the PK (`md5(item|worker|stage|completedAt)`) unique → paid per occurrence.
- `indubindu_refresh_worker_daily_wages` now counts **only** `event_kind='stage'` rows as
  `completed_items` (adjustments move earnings, not the item count); earnings `sum()` unchanged so
  bonuses/penalties move totals. The migration is **behavior-preserving until a rejection rate is set**
  (all existing rows are `'stage'`; adjustment loop is gated on `rejection_rate <> 0`); it does NOT run
  a global rebuild — adjustment rows materialise on the next per-item write or the rate-save rebuild.

**Read paths.** `/api/wages` GET returns `rejectionRate`; POST upserts it then rebuilds. Both server
aggregators (`getDashboardPayloadFromDb`, `app/api/workers/[workerId]/route.ts`) recompute adjustment
earnings on read as `±ratesMap['rejection']` (no product-type recompute, **no** negative clamp) and
exclude them from the completed-item count; the worker route tags each event `kind`
(`normal|rejectionBonus|reworkPenalty`). **App** (`mockBackend.syncMockWagesRates` captures the
`rejection` rate → `getRejectionRate()`; `WorkerDashboard.getMobileItemEarning` applies the net from
`item.stageTimeline` + the rate, gated like the server). `stageTimeline` is passed through verbatim by
`mapDbItem`, so `qcApproved` + `inRework` entries reach the app. **Needs a new APK** (app math changed).

> Decisions taken from the client this session: net **allowed negative**; rate **applies to recent
> history** (rebuild-based, like other rates); **no bonus for stock rejects**.

### 29.3 Rejection-wage bug fixes (same day, after first deploy)
First cut shipped two bugs, both fixed:
1. **QC bonus never created.** Detection keyed on the per-entry `qcApproved` flag, but only the *web*
   QC action stamps it — the mobile QC flow doesn't, so live data had it on 6/70 inQualityCheck
   entries and **0** `qc_rejection` rows were produced (rework penalty was fine — it keys on
   `inRework`). Migration `20260613150000` re-detects a rejection structurally: an `inQualityCheck`
   entry **followed by `readyForRework`** (walk timeline, remember last QC inspector+time, credit the
   bonus when the next stage is `readyForRework`). No `qcApproved` dependency; fires at rejection time;
   pays every rejection; excludes stock rejects (→ `confirmed`, no `readyForRework`). Applied live +
   full rebuild (verified: a 2×-rejected item → QC normal 10 + 2×10 bonus = 30; tailor 200 − 2×10).
2. **App showed nothing / couldn't show separate entries.** The app's completed-items source
   (`fetchCompletedItemsForWorkerFromLedger`) deduped to one row per item, recomputed earnings from
   product type (ignoring `event_kind`), and shipped `stageTimeline: []` — so the client-side
   adjustment math was dead and a bounced/rejected item collapsed. Now it emits each `qc_rejection` /
   `rework_penalty` ledger row as its **own** tagged entry (`wageKind` + signed `ledgerEarnings`,
   unique composite id `<item>::<kind>::<ts>`), normal completions still one-per-item. App
   (`WorkerDashboard`) renders adjustments as separate signed cards (green "REJECTION BONUS" / red
   "REWORK PENALTY"), uses `ledgerEarnings` for them, and excludes them from the items-completed
   counts (they still count toward earnings). **Decision (updated):** both bonus AND penalty are shown
   as **separate entries** in the app too (not folded), matching the web. New APK **v11/1.8.2**.

### 29.4 QR label layout redesign (print PDF)
Reworked the printed QR card layout in `app/dashboard/page.tsx` (the jsPDF `exportMode==='qr'` branch;
barcode layout untouched). New top→bottom order, centered: **"Handcrafted For <NAME>"** (bold, name in
CAPS, wraps to ≤2 lines with a smaller font when long — card box size unchanged) · **order number**
(large bold) · **SKU • size** (shrinks to one line) · **`[Y]`/`[N]`** inventory flag (`IN-Y`→Y, else N)
+ the measurement text verbatim (`row.customSize`, not hardcoded) · QR · **"CUSTOM"** below the QR
**only when the item has a note** (new `CodeRow.itemNote` = `item.itemNotes || item.adminNote`). The old
layout (product-name title, Order/Qty lines, `Prod`, bottom italic "Handcrafted for") is gone. Verified
by rendering a sample PDF→PNG. Web-only — no APK impact.

### 29.5 Post-deploy diagnosis: QC reject "vanished" + scan slowness (2026-06-13, DO host)
Two linked findings after moving traffic to DigitalOcean (BLR1 / Bangalore); **diagnosed, fixes in progress.**

**(a) "Rejected order paid ₹10 then vanished a few minutes later" — a lost-update race, NOT the wage feature.**
Traced live: a QC reject (Harish, id 24) recorded correctly and paid ₹10 (+ would-be bonus), then ~2–3 min
later a background write **clobbered the item's `raw`**, reverting its `stageTimeline` to the pre-QC state
(dropping the `inQualityCheck`+`readyForRework` entries, `qcDecision`, and the assigned tailor) while the
`workflow_status` column stayed `readyForRework` — an internally inconsistent row. The wage rebuild then
deleted the QC pay. Root cause: **`updateItemInDb` does a read-modify-write on `raw` with no concurrency
guard**; on the slower DO host the race window widened so an overlapping/stale write committed after the
reject and overwrote it. It is host/concurrency-related, not QC- or wage-specific (it would clobber any
progress caught in the window). The Shopify sync paths were ruled out — `mergeItemRowsForShopifySync`
preserves in-progress `raw`/`workflow_status` (built `item.raw` has no `stageTimeline`). One item was left
corrupt+stuck (`MI-SH-7215813623999-16212466041023-1`: readyForRework, no QC step, `assignedWorkerId=null`
so the tailor can't pick it up). **Decisions (owner): repair that one item; add a DB safeguard trigger that
rejects any write which DELETES completed `stageTimeline` history (undo-scan's open last entry still allowed).
Optimistic locking considered but deferred (touches the hot path). — implementation pending.**

**(b) Scans/actions slow on DO — cross-region latency × many sequential round-trips.**
Not the wage feature; affects **all** roles (QC felt worst because a QC scan-then-reject is TWO full
mutations back-to-back, ~12 sequential Supabase round-trips; a plain scan is ~7–8). Each action chains
awaited Supabase calls: per-request auth `team_users` lookup + `/lookup` + `updateItemInDb` (read → write →
reconcile order status → refresh search index → bump refresh signal). The multiplier is distance: **the DO
app is in BLR1 (Bangalore) but the Supabase project is in Tokyo (`ap-northeast-1`)** → ~100–130 ms RTT ×
~12 round-trips ≈ multi-second QC rejects. DO compute itself is fine (static `/api/health` ~170 ms). Vercel
was faster (auto-scaled, warmer/closer to the DB). Fix directions: **co-locate DB & app** (best: move
Supabase to Mumbai `ap-south-1` near DO Bangalore — Supabase can't move a project in place, requires a new
project + data migration), and code-side cut the sequential round-trips (parallelize the post-write
reconcile/search-index/signal calls; cache the per-request auth lookup). — researching options.

### 29.6 Latency code optimizations (safe, behaviour-preserving) — shipped
Owner can't migrate Supabase off Tokyo, so cut sequential Supabase round-trips on the hot path instead.
Two changes, both web-only (no APK), verified `tsc` + `next build`:
- **Auth role cache** (`src/lib/server/roleCache.ts`, used in `auth.ts` `actorFromFirebaseToken`). Every
  worker-app request authenticates with a Firebase token and did one `indubindu_team_users` lookup to
  resolve role/is_active. Now cached per verified identity (email|phone), 30s TTL, **positive-only**
  (found+active). The Firebase token is STILL verified every request (only the identity→role mapping is
  cached, never token validity). `clearRoleCache()` is called from `updateTeamUserInDb`/`removeTeamUserInDb`,
  so a role change / deactivation / removal takes effect on the **next** request exactly as before — the
  TTL is only a backstop (and a backstop for any future multi-instance deploy). Saves ~1 round-trip on
  nearly every request.
- **Overlap post-write work in `updateItemInDb`.** `reconcileOrderStatusAfterItemProgress` stays first and
  unchanged (the search index reflects the reconciled status; it also keeps its throw-on-error behaviour).
  The independent `refreshRecentOrderSearchIndex` + dashboard refresh-signal bump now run via
  `Promise.all` instead of sequentially — both write separate tables, neither reads the other, and neither
  throws out (both swallow internally), so behaviour is identical, ~1 round-trip faster. The signal is
  still awaited before return (reliability guarantee preserved).
> NOT done (deferred, riskier): optimistic locking in the mutation engine, and skipping the wasted
> `authClient.auth.getUser()` call that always fails for Firebase tokens before falling through to
> `actorFromFirebaseToken` (reordering the auth flow). The real latency lever remains co-locating the DB
> (Supabase Mumbai `ap-south-1`) with the DO Bangalore app — see §29.5.

### 29.7 Clobber-race safeguard + stuck-item repair — shipped
Both items the owner approved in §29.5 are done:
- **DB safeguard trigger** `indubindu_protect_stage_timeline_history` (migration
  `20260613170000`, **applied live**). BEFORE UPDATE on `indubindu_order_items` (only when `raw`
  changes): for an item whose new status is an ACTIVE manufacturing stage, the count of COMPLETED
  stage-timeline entries (those with `completedAt`) may not DECREASE — else it raises and aborts the
  write. This blocks exactly the stale lost-update that erased the QC history (and the wage), while
  every legitimate path passes (advanceStage appends/stamps → grows; undo-scan removes only the OPEN
  entry → unchanged; sync preserves in-progress raw → unchanged). Terminal (shipped/delivered/
  cancelled) + pendingConfirmation are exempt (sync legitimately rebuilds their raw; not in the wage
  path). Verified live in a rolled-back tx: a history-dropping write is BLOCKED, a legitimate append is
  ALLOWED. NOTE: a future migration that intentionally rewrites timelines must disable this trigger
  for its run. The deeper fix (optimistic locking in `updateItemInDb`) is still deferred.
- **Repaired the one stuck item** `MI-SH-7215813623999-16212466041023-1` (snapshot first to
  `scripts/data/repair_backup_*.json`): closed its open `readyForQc`, re-added the `inQualityCheck`
  reject by Harish (id 24, reason "defect") + `readyForRework`, set `qcDecision`, and reassigned tailor
  Dhruv Patil (id 7) so he can pick up the rework. Wage trigger rebuilt → Harish now has ₹10 QC + ₹10
  rejection bonus = ₹20 (today), Dhruv keeps ₹200 stitching. Item is consistent again.
> No app change → no APK. Web/DB only; deploy via push (DO auto-deploy).

## 30. Session 2026-06-14 — Fabric Inventory (built; see fabric.md v2)

Implemented the Fabric Inventory feature (plan in `fabric.md` v2). Web + DB only — no app change, no APK.

- **Migration** `web-admin/supabase/migrations/20260614120000_fabric_inventory.sql` (applied live):
  - `indubindu_fabrics` (code PK, image_url, total_added, current_amount, threshold, unit, is_active) —
    the master + live stock; `current_amount` MAY go negative (deficit shown in Warnings; never blocks).
  - `indubindu_product_fabric_requirements` (product_code PK, requirements jsonb `[{fabric_code,
    meters_per_piece}]`, product_title/image_url for the Used-By page) — currently EMPTY → deduction inert.
  - RPCs `restock_indubindu_fabric` (adds to total+current) and `decrement_indubindu_fabric` (lowers
    current; no clamp). Both verified live (3079: 100/100 → 150/130 on +50/−20, rolled back).
  - Seeded **398 fabrics** from the client's "Fabric Upload Sheet.xlsx" (Total=Current=Quantity=100,
    images from the sheet). Join key is **Fabric Code** (Fabric Id ignored).
- **Deduction hook** in `normalizedDb.ts` `updateItemInDb`: on `inCutting → readyForStitching`, look up
  requirements by the item's `product_code`, set `raw.fabricDeducted`+`raw.fabricDeductions` in the same
  write (idempotent guard), then decrement stock AFTER the item write (best-effort, never throws → a
  fabric issue can't block a worker scan). Ready-made-stock items skip cutting so never deduct.
- **API**: `GET/PATCH /api/fabric` (list+aggregates / threshold edit), `POST /api/fabric/restock`,
  `GET /api/fabric/[code]/products` (Used By), `POST /api/fabric/catalog` (Excel master import),
  `POST /api/fabric/requirements` (requirements backfill). All admin/manager-gated.
- **UI** (`app/dashboard/page.tsx`): enabled the previously-disabled "Fabric" nav tab; two sub-tabs
  **Fabrics** (Photo · Code · Total · Current · Total Orders · Used By · Threshold · Restock) and
  **Warnings** (current < threshold). Used-By count is clickable → products modal (Photo·Name·SKU).
  Tapping any fabric/product image opens an enlarged zoom box. Inline threshold edit + per-row restock.
- **Aggregates** computed on read: Total Orders = distinct active orders with a deducted item using the
  fabric (over the manufacturing-stage slice only); Used By = distinct products in the requirements catalog.
> Pending (deferred): backfill `indubindu_product_fabric_requirements` from the Shopify metafield
> `manufacturing.fabric_requirements` (currently 0 products populated) so deduction actually fires.
> Build verified (`next build`), migration applied live.

### 30.1 Fabric requirements auto-sync from Shopify metafield (2026-06-14)

Made fabric requirements populate automatically (the deduction's missing input):
- **Order-driven**: `syncShopifyPreviewPayloadToNormalized` now collects each synced product's
  `(catalog code → product gid)` and, for products not yet recorded, batch-fetches the
  `manufacturing.fabric_requirements` metafield via the Shopify Admin GraphQL API, upserting
  `indubindu_product_fabric_requirements` and **auto-creating** any unknown fabric code (empty image,
  0 stock) without clobbering existing fabrics. Idempotent (skips known products), capped 60/sync,
  fully guarded + runs after all order/item writes → cannot affect existing ingestion.
- **Credentials source**: the live token comes from the `indubindu_shopify_credentials` table (active
  row; same source as the shopify-preview edge function), NOT the web-admin env token (which is stale →
  401). Cached 5 min in-process. Falls back to env only if the table is unavailable.
- **UI**: per-fabric "Add image"/"Edit" → image-link modal (saves via PATCH /api/fabric); a
  "Sync fabric rules" button → `POST /api/fabric/refresh-rules` (scans products in stored orders,
  bounded, skips known) for an immediate bulk backfill.
- Verified live: credentials-table token → HTTP 200; recent product returns
  `{"fabrics":[{"fabric_id":"FAB2680","fabric_code":"2680","quantity_per_unit":3},…]}`; upsert +
  auto-create + no-clobber + Used-By aggregate confirmed in a rolled-back transaction. Build clean.
> Note: only ~1/60 recent sampled products had the metafield set at build time; as the client fills
> more, the sync records them automatically. Deduction fires once a product's requirements exist.

### 30.2 Fabric Inventory performance + UX (2026-06-14)

- **Load speed**: `listFabricsWithAggregatesFromDb` Total-Orders query now filters server-side to
  deducted items only (`raw->>'fabricDeducted'='true'`), backed by new partial index
  `idx_indubindu_items_fabric_deducted` — was pulling the whole active-WIP slice cross-region.
  Migration `20260614170000_fabric_perf.sql`.
- **Restock latency**: `restock_indubindu_fabric` RPC now RETURNS the new (total, current) → single
  round-trip (was rpc + select).
- **Parallel restock (like Inventory)**: per-code busy map `fabricBusy` (replaced the single
  `fabricSavingCode`); restock clears the row input immediately and saves independently, so the
  manager can fire Add on many rows back-to-back and they save concurrently. Threshold save uses the
  same per-code busy state.
- **Scroll smoothness**: table thumbnails now request a small center-cropped Shopify CDN variant
  (`?width=96&height=96&crop=center`) with `loading=lazy` + `decoding=async` + fixed 46×46 dims —
  fixes the white-block flashing from decoding full-size images on scroll. Zoom uses the original.

### 30.3 Fabric deduction not firing — root cause + fixes (2026-06-14)

Reported: cutting→stitching scan didn't deduct fabric. Diagnosed live: the deduction hook DID fire,
but there was no requirements row for the product, so nothing to deduct. Two causes + fixes:
- **Requirements must exist BEFORE the cutting→stitching transition** (deduction reads them at that
  moment; it does not backfill retroactively). Operational, not a bug.
- **~8.5k of 250k order items lack `productId` in raw** (older items; metafield was fetched by product
  id only) — so those products' requirements could never be fetched. Fix: `syncFabricRequirementsForProducts`
  now has a **SKU-search fallback** — products without a stored productId are resolved via
  `products(query:"sku:<code> OR …")`, which returns the metafield inline. Both candidate collectors
  (order-sync + refresh-rules) now record codes even without a gid. Verified: SKU search resolves
  `KS120J2680D` → recorded requirements 2680×3, 2681×2.5 (live).
- **Live UI**: added an effect so the open Fabric tab reloads on each dashboard update (realtime/poll),
  so a deduction appears without a manual Refresh.
> Note: deduction is per manufacturing item; a product that splits into multiple cut pieces would
> deduct once per piece — revisit if set-splitting products need single-deduction semantics.

### 30.4 Fabric live in-place refresh + storage decision (2026-06-14)

- **Partial/live refresh (parity with order QR scans)**: the deduction now ships its (code, amount)
  deltas in the same realtime `item-update` signal; the web client patches the matching fabrics'
  `current` in place via `refreshScopedFromSignal` — no full dashboard reload, no refetch needed for
  the number to drop. The fabric-tab payload effect still reloads authoritative values shortly after
  (reconciles totalOrders etc.). So a worker's stitching scan updates the open Fabric tab instantly.
- **Storage decision — keep the per-product requirements table (do NOT fetch from Shopify per scan)**:
  distinct product_codes across ALL order history = 6,513, so the requirements table maxes at ~6.5k
  tiny rows (now 10 rows / 56 KB) and grows ONLY with new products, never with order volume —
  negligible. Fetching the metafield from Shopify on every inCutting→readyForStitching would add a
  cross-region Admin API call + rate-limit exposure to the worker's scan hot path (slower + riskier).
  Local read of one tiny row is far faster. Verdict: stored JSON stays.

### 30.5 Stage-timeline guard was blocking undo-scan — fixed (2026-06-14)

Symptom: "Cannot cancel / Refusing to drop completed stage-timeline history … (1 completed -> 0,
status readyforcutting). Likely a stale/overlapping write." when undoing a cutting scan on an item
(seen on the fabric-test order 900149881, but a latent bug for ANY undo).

Root cause: the §29.5 guard trigger (20260613170000) blocked any reduction in the count of *completed*
timeline entries. But undo-scan legitimately re-opens the preceding ready stage (clears its
completedAt) → reduces that count → wrongly blocked. (Not the cancel itself — cancel appends; the
error's `status readyforcutting` is the undo's revert target.)

Fix: migration `20260614190000_fix_history_guard_allow_undo.sql` replaces the invariant with the
precise one — **a stage that was COMPLETED in OLD must still be PRESENT (any entry) in NEW**. Undo
re-opens (keeps the entry) → allowed; the stale clobber REMOVES entries → still blocked. Strictly
looser than before, so no prior-working flow regresses. Verified live in rolled-back txns: undo
cutting/stitching ALLOWED, multi-stage delete BLOCKED. Trigger-only change; no app code.

## 31. Session 2026-06-15 — overnight sign-out, Fabric tab "(Later)", Used-By → Shopify link

Four client reports this session. **Web-only — no app/APK, no migration. NOT pushed** (commit/push
only on explicit request). Web `tsc --noEmit` + `next build` both pass.

### 31.1 "Signs out when I open the site the next day" — root cause: 12h session TTL
The 401 storm on first morning open (`/api/dashboard`, `/api/auth/me`, `/api/customers/history`) is the
admin session **cookie expiring overnight**, not a single-user limit and not a browser-storage problem.
The session is a stateless, HMAC-signed cookie (`src/lib/server/session.ts`); each browser holds its own
independent token, so **multiple people can be logged in at once** (it does NOT restrict to one user).
Root cause: `WEB_ADMIN_SESSION_TTL_HOURS` defaulted to **12h** (`src/lib/server/env.ts`) and is not set
in env → open the site 12h+ later (next morning) ⇒ cookie expired ⇒ 401 ⇒ forced re-login.
- **Fix:** default raised to **30 days** (`24 * 30`) in `env.ts`. Still overridable via the env var.
  The cookie's `Max-Age` + the signed `exp` both derive from this constant, so both extend together.
  Trade-off noted: role/active changes embedded in the cookie now persist up to the TTL (acceptable —
  only a few admins/managers; the worker APP uses Firebase tokens + the 30s role cache, not this cookie).

### 31.2 Fabric nav tab showed "Fabric (Later)" on order/worker/customer pages — fixed
The Fabric feature (§30) enabled the nav tab on the **main dashboard** (`app/dashboard/page.tsx`), but the
three standalone detail pages still had a hardcoded **disabled** `Fabric (Later)` button left over from
before Fabric shipped. So opening an order, a worker profile, or a customer made the sidebar's Fabric tab
go dead. Replaced the disabled button with a working nav on all three:
- `app/dashboard/orders/[orderId]/page.tsx` — added `'fabric'` to the `navigateTab` union, button →
  `navigateTab('fabric')`.
- `app/dashboard/workers/[workerId]/page.tsx` — button → `router.push('/dashboard?tab=fabric')`.
- `app/dashboard/customers/[customerKey]/page.tsx` — button → `navigateTab('fabric')` (its helper takes a
  string). The Fabric tab is now reachable from every page, as requested.

### 31.3 Used-By popup: product name now links to the product in Shopify
In the Fabric tab's "Used By" modal (product list for a fabric), the **product name is now a clickable
link** opening that product in the **Shopify admin** so a manager can review its configured details
(mirrors the order page's "View in Shopify"). No schema change needed — the requirements table
(`indubindu_product_fabric_requirements`) **already stores `product_id`** (numeric Shopify product id,
written on metafield sync, §30.1). Wiring:
- `FabricUsedByProduct` (`domain.ts`) gained optional `productId`.
- `getFabricUsedByProductsFromDb` (`normalizedDb.ts`) now selects + maps `product_id`.
- Modal (`app/dashboard/page.tsx`): name → `<a target="_blank">` to
  `https://admin.shopify.com/store/indubindu/products/<product_id>` when `productId` is present, else
  falls back to an admin product **search** by code (`/products?query=<productCode>`) for older rows not
  yet re-synced (gid populates as the requirements sync runs / via "Sync fabric rules").

### 31.4 "Fabric takes 1-2 min to load" + "unable to load dashboard" on first open — diagnosis
Measured live (warm DB, from `web-admin/` via `pg`): the Fabric API's three queries are **fast** —
fabrics 173ms / requirements 323ms / WIP-deducted 169ms (the §30.2 partial index
`idx_indubindu_items_fabric_deducted` is used, 0.06ms exec). The main dashboard queries are also fast
(manuf-items 190ms, active-orders 173ms, pending 497ms). **So neither is a query regression.**
- Why Fabric *felt* slow: **every** tab (incl. Fabric) is gated behind the full `/api/dashboard` payload
  (`if (loading && !payload) return dashboardLoadingShell` in `page.tsx` ~L5167); the Fabric tab content
  only needs its own `fabricList`, but it can't render until the heavy payload arrives. The URL persists
  `?tab=fabric`, so landing there means staring at "Loading dashboard…" during the payload load.
- Why the morning 500 / 1-2 min: **cold-start × cross-region** — idle DO Bangalore instance + Supabase in
  Tokyo (`ap-northeast-1`) + many sequential round-trips + a transient `statement_timeout` (57014). This
  is the documented architecture issue (§28.4, §29.5); the real fix is co-locating the DB (Supabase
  Mumbai), deferred by the owner. `loadFabrics` already prefetches in parallel (fires on tab regardless of
  payload), so it's as warm as the gate allows. The §31.1 TTL fix also removes the morning **re-login**
  round-trips. **Did NOT** refactor the global payload gate to render Fabric independently — invasive on a
  6.5k-line component, and the DB is fast when warm. Offered as an optional follow-up if the owner wants
  the Fabric tab to render before the full dashboard payload.

### 31.5 Used-By link follow-up — it WAS a link, just invisible
First cut (§31.3) rendered the product name as a bare `<a>`, but the global `a { color: inherit }`
(globals.css) made it look like plain text → client reported "still not a link." Fix: gave the anchor
the existing **`.fabric-link-btn`** class (pink + underline, same as the Used-By count). It opens the
product in the Shopify admin. (Pushed `b9d5824`.)

## 32. Session 2026-06-15 — DO latency/504s, mobile finish latency, stale fabric metafield cache

Investigated DigitalOcean App Platform 500/504s and slow `/api/dashboard`, `/api/dashboard/refresh`,
order-detail, and mobile scan/finish flows. DO logs showed Supabase `57014 statement timeout` and
`40P01 deadlock detected` during broad relational hydration / normalized sync upserts. Root cause is
primarily DO Bangalore app → Supabase Tokyo DB cross-region latency plus many sequential Supabase
round-trips; the $10 DO single-instance plan does not automatically outperform Vercel free/serverless
for this workload.

Code fixes made locally, **not pushed/deployed unless explicitly requested**:
- Dashboard/login/users/workers/fabric/inventory fallbacks skip the expensive 120-day relational
  `loadState()` hydrate where normalized DB payloads are already used.
- Dashboard stats, dashboard refresh signal, individual order optional inventory/users, and client GETs
  now fail soft / timebox / retry once instead of surfacing random 500/504s.
- Shopify sync upserts retry DB statement timeouts/deadlocks.
- Mobile scanner auto-start timeout raised to 20s; item transition returns after the durable item write,
  with derived web-refresh work moved behind the response.
- Fabric list ordering changed to highest/newest numeric fabric code first.

Fabric issue investigated for order `900150047`, item `KS62J2991D` ("Aina Ziya Set Of Kali Kurta Pants
Dupatta", 3XL). DB had `indubindu_product_fabric_requirements.product_code = KS62J2991D` recorded from
Shopify with `requirements: []` on 2026-06-14, while live Shopify currently has
`manufacturing.fabric_requirements` updated 2026-06-15 09:11 UTC with fabric `2991` qty 6 and `2990`
qty 3. Existing sync treated any known product code, even an empty requirements row, as permanently
known, so later metafield additions were skipped. Fix: stale empty requirements rows are eligible for
refresh instead of being skipped forever, and the cutting→stitching deduction lookup does one bounded
live Shopify refresh if the local requirements row is empty. Did **not** add product/metafield webhooks:
fabric rules refresh on order sync / on-demand transition, avoiding extra webhook load on the already
latency-sensitive DO↔Supabase path. Fabric decrement now runs separately from dashboard/search refresh
side effects so a post-commit freshness timeout cannot skip a valid deduction.

The same item's Product Status History starts at `inCutting` because legacy/raw stage timeline lacked
the prior queue rows when the scan advanced into the active cutting stage. Added a guard to seed missing
predecessor rows (e.g. `confirmed`, `readyForCutting`) for future active-stage scans. Targeted production
repair was run for order `900150047` item `MI-SH-7225042567359-16232441512127-1`: stored requirements
for `KS62J2991D`, deducted `2991` by 6m and `2990` by 3m, marked the item `fabricDeducted`, and inserted
missing `confirmed` / `readyForCutting` history rows.

Follow-up fixes in the same local change set:
- Dashboard pending-confirmation payload/stat counts now default to the last 31 days only
  (`DASHBOARD_PENDING_CONFIRMATION_WINDOW_DAYS` override), while manufacturing/active orders remain
  unrestricted so older WIP is not hidden.
- COD/Prepaid order-tab search uses only the fast recent indexed lane; the slow older search lane remains
  only for the broad All search.
- Order detail no longer calls the heavy local customer-history endpoint. It shows Shopify
  `numberOfOrders` from a bounded customer lookup and opens Shopify Admin customer history in a new tab.
- Existing Shopify order webhook now retries exact-order sync internally with bounded backoff and still
  returns non-2xx on final failure so Shopify retries instead of silently dropping order ingestion.

### 32.1 Follow-up — COD/Prepaid order-tab list now respects the pending-confirmation cutoff (`9cd73ab`, deployed)

§32 capped only the dashboard pending-confirmation **stat** (and the search lane) to the recent window.
The COD/Prepaid order **tabs** themselves were still doing an unbounded `created_at` scan for
`status = pendingConfirmation`, which is why opening the COD/Prepaid list (and clicking into an order
from it) sometimes took 20–30s and threw transient 500/504s under the DO Bangalore → Supabase Tokyo
latency. Fix in `listOrdersPageFromDb` (`normalizedDb.ts`): an `effectiveDateFrom` now defaults to
`dashboardPendingConfirmationCutoffIso()` (last 31 days) whenever `paymentType ∈ {cod, prepaid}` and
`status = pendingConfirmation` and no explicit `dateFrom` was passed; it's applied to both the recent
and older query lanes via `.gte('created_at', effectiveDateFrom)`. An explicit `dateFrom` still
overrides, and non-pending/active queries are unaffected so older WIP stays visible.

> Note on the two commits this session: `dadc78f` (the broad DO-stability change set) and the
> Codex-authored fixes were pushed via Gemini after a usage limit was hit; `9cd73ab` is this small
> follow-up. Both are on `main` and deployed. The §32 change set is now pushed (not "local only" as that
> section's caveat originally stated).

### 32.2 Customer link now opens the filtered ORDERS list, not the customer profile

Client wanted the order-detail customer link to land on the Shopify admin **orders list filtered to
that customer** (their order history), not the customer profile page. Changed `shopifyAdminCustomerUrl`
(`normalizedDb.ts`) to build `…/orders?query=customer_id:"<id>"` (URL-encoded) instead of
`…/customers/<id>`. Sample: `https://admin.shopify.com/store/indubindu/orders?query=customer_id%3A%22631187013735%22`.
The numeric id still comes from the Shopify Admin GraphQL `customers(first:1, query:…)` lookup
(email→phone→name priority); the order count still comes from that customer's `numberOfOrders`.

### 32.3 Inventory "save reverts to 0 on refresh" — client merge clobbered saved quantities

Reported: saving a ready-stock quantity (e.g. `KS76B2942D` medium) appears saved, but on refresh the
value falls back to 0; intermittent, worse when saving several rows at once. **Not a save bug** — live
DB confirmed the writes persist (`indubindu_inventory_variants` had S/M/L = 10, product_id correct).
Root cause was purely client display in `app/dashboard/page.tsx`: the inventory list renders from the
`/api/dashboard` payload's `readyInventory`, and `mergeFreshDashboardPayload` replaced it **wholesale**
on every background refresh — with none of the optimistic-patch protection orders/items get via
`recentlyPatchedItemsRef`. A save bumps the shared refresh version → fires a background dashboard
re-fetch that either (a) read the row pre-write or (b) hit the 5s server-side inventory timeout and
returned `[]`, overwriting the just-saved value. Fix: added `recentlyPatchedInventoryRef` (15s window),
a `mergeFreshReadyInventory` that keeps optimistic values for recently-saved rows, re-attaches saved
rows a stale snapshot dropped, and **never lets an empty payload wipe a populated list** (kills the
timeout-wipe); inventory saves now also update the localStorage fast-render cache so a full F5 shows the
saved value. No server/DB change needed — write path was already correct.

### 32.4 The REAL root cause of "inventory shows 0" — unpaginated variant read hit PostgREST's 1000-row cap

§32.3's client-merge fix was real but secondary. After the user cleared site data + relogged and STILL
saw `KS76B2942D` = 0, a forged-session probe of the **live** `/api/inventory?sku=…` proved the server
itself returned 0 for `KS76B2942D` S/M/L (id came back as the fallback `KS76B2942D-S`, i.e. the variant
join missed) while `KS55J2985D` returned correct 10/9/2. Both rows are identical in the DB
(`indubindu_inventory_variants`, qty saved, `product_id == product.id`). Difference was purely **physical
row position**: `getReadyInventoryFromDb` read variants with a bare `supabase.from('indubindu_inventory_variants').select('*')`
— no `.range()` — so **PostgREST's default 1000-row limit silently truncated** the result. The catalog
has **1779 variant rows** (213 products × ~11 sizes), so ~779 variants past row 1000 were dropped;
products whose variants landed beyond the cap (like `KS76B2942D`) read as quantity 0 even though saved.
This is exactly why it was SKU-specific, intermittent, and why `KS55J2985D` "worked" (its variants were
within the first 1000). Fix: added a `fetchAllRows(table, orderColumn)` helper that pages through the
full table in 1000-row `.range()` windows, and `getReadyInventoryFromDb` now uses it for BOTH variants
and products (products = 213 today, safe, but paged too so it can't silently truncate as the catalog
grows). Verified against live data: with all 1779 variants read, `KS76B2942D` S/M/L compute to 10.
**Lesson / audit follow-up:** any `.select('*')` on a table that can exceed 1000 rows must paginate —
worth grepping for other unpaginated full-table reads on `indubindu_*` tables.

## 33. Session 2026-06-22 — No Fabric handling (app flag → web remove/replace) (`150e712`, pushed)

Lets the floor flag an item that has no fabric and lets the office resolve it, without touching Shopify.
**No fabric pre-check anywhere** — stock may still go negative (deducted at `inCutting→readyForStitching`
as before).

- **Flag (app):** the view-only image-only user (`app/.../ViewOnlyScannerScreen.tsx`) gets a **No Fabric**
  button under the product image → `POST /api/no-fabric` (auth `requireAuthenticated`, the same any-signed-in
  identity that `/api/lookup-image` uses). The item moves to stage `noFabric`, is dropped from QR
  (`qrGeneratedAt` cleared). If a cutter had already scanned it (OPEN `in*` timeline entry), that entry is
  **removed Undo-Scan style (NOT closed)** so the wage trigger pays nothing and it never appears in earnings —
  exactly the "cutter won't get paid" requirement.
- **Resolve (web):** new **No Fabric** sub-tab in the Manufacturing section (`GET /api/no-fabric`,
  `POST /api/no-fabric/resolve`). Admin/manager can **Remove** (item then behaves as if it never existed in
  the order), **Replace** (edit SKU → a fresh NORMAL item created in the same order at `confirmed`+inventory
  pending = Inventory Check, new barcode/QR, **same size**, and it deducts the NEW SKU's fabric at stitching —
  behaves exactly like a normal item), or **Clear from List** (sets `raw.noFabricListDismissedAt` to hide
  resolved rows). Resolved rows stay in the tab showing **Removed/Replaced** until cleared.
- **Two new `WorkflowStage`s `noFabric` + `removed`** (migration `20260622140000_no_fabric_and_removed_stages.sql`,
  applied live): added to the `enforce_order_item_assignment_integrity` null-worker list. `removed` is a
  DISTINCT terminal stage (deliberately NOT `cancelled`) so it never triggers `worker_cancellation_notices`
  compensation. `removed` is excluded from the dashboard payload buckets, the reconciliation ready-to-ship
  `.every()`, and `allItemsDelivered`; `noFabric` is KEPT in reconciliation so an unresolved item legitimately
  blocks the order from shipping until it's handled.
- **Order detail page** shows ALL items incl. removed/replaced (separate fetch `getOrderDetailsFromDb`): the
  old/removed item is tagged **Removed** with its history collapsed to a single "removed" entry; the
  replacement item is tagged **Replaced** but keeps its real stage/progression. Helper `itemLifecycleBadge`.
  Removed items don't inflate the order subtotal.
- **Server fns** in `web-admin/src/lib/server/normalizedDb.ts`: `flagItemNoFabricInDb`,
  `resolveNoFabricItemInDb`, `listNoFabricItemsFromDb`, `dismissNoFabricListItemsInDb`.
- **App:** APK rebuilt to **1.8.3 (versionCode 12)** so the No Fabric button ships (points at the DO backend
  via `EXPO_PUBLIC_API_URL`). Web changes deploy on push (Vercel + DO).
