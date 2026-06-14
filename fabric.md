# Fabric Inventory — Implementation Plan (v2)

> Status: **IMPLEMENTED 2026-06-14** (web + DB). Migration `20260614120000_fabric_inventory.sql`
> applied live. Seeded with the client's **Fabric Upload Sheet** (398 fabrics, Total=Current=100 each).
> Per-product requirements (`indubindu_product_fabric_requirements`) are still empty, so the deduction
> hook is inert until requirements are backfilled (Shopify metafield / import). v2 rewrite 2026-06-14.

---

## 1. Goal

A **Fabric Inventory** section (admin/manager) styled like the Orders table, with **two tabs**:
**Fabrics** (the inventory table) and **Warnings** (fabrics below their threshold). Fabric meterage
is **auto-deducted when an item moves `inCutting → readyForStitching`** (i.e. when it's sent for
stitching). Each fabric tracks a cumulative **Total** added and a **Current** balance. The mapping of
which fabric(s) a garment uses comes from a **per-SKU+size catalog** that will be **backfilled from
the client's Excel** later.

---

## 2. Client spec + locked decisions (Q&A 2026-06-14)

### 2.1 Fabrics table columns (in order)
| Column | Meaning |
|---|---|
| **Photo** | Fabric image. URL stored per fabric (from Excel). Render as a small thumbnail. |
| **Fabric Code** | e.g. `3079`. The identity / join key. |
| **Total** | Cumulative meters ever added. **Only ever increases** (via Restock). |
| **Current** | Meters left now. **Decreases** on each `inCutting → readyForStitching`. May go **negative**. |
| **Total Orders** | Count of **active (in-manufacturing) orders that have already consumed** this fabric (≥1 item already past cutting→stitching using it). |
| **Used By** | A **clickable count** of the distinct **products** (not orders) that use this fabric. Clicking opens a **products page** (table: Photo · Product name · SKU) listing those products — see §7.1. |
| **Threshold** | Manager-entered. When `Current < Threshold` → fabric shows in **Warnings**. |
| **Restock** | Number input + **Add** button → adds the entered meters to **both Total and Current**. |

### 2.2 Locked decisions
| Topic | Decision |
|---|---|
| **Requirements source** | **Which product needs which fabric + how much comes from the Shopify product metafield** `manufacturing.fabric_requirements` (verified in v1). Value shape: `{ "fabrics": [{ "fabric_id", "fabric_code", "quantity_per_unit" }] }`. **Join on `fabric_code` only — ignore `fabric_id`** (the two can differ); compare `fabric_code` directly against the Excel master's code. A product can list **multiple fabrics**, each with a **quantity_per_unit**. Parsed **once per product**, persisted locally (no live re-checking). |
| **Granularity** | **Per product, SIZE-AGNOSTIC** (client-confirmed 2026-06-14): the same fabric amount applies to every size. One requirements row per product; deduct `quantity_per_unit × item.quantity` regardless of size. |
| **Fabric master source** | The **Excel** seeds the fabric catalog (codes + image links + initial stock). **Updated decision (2026-06-14): a metafield fabric_code NOT in the master is AUTO-CREATED** as a new fabric row with an empty image (total/current 0); the manager then adds the image link via the UI and saves. Existing fabrics are never clobbered (on-conflict-do-nothing). |
| **Per-item deduction** | On stitching, for each fabric the item's product requires, deduct `meters_per_piece × max(1, item.quantity)` from that fabric's **Current**. |
| **Deduction trigger** | **Only** on `inCutting → readyForStitching`. One-time per item, guarded by a `raw.fabricDeducted` flag. |
| **No restore path** | Undo-scan only reverts `inCutting → readyForCutting` — i.e. **before** any deduction. By the time fabric is deducted (move to stitching) undo is no longer possible, and rework (post-QC) never re-cuts. **So there is no restore/refund logic at all.** |
| **Total Orders** | Active orders (status NOT in shipped/delivered/cancelled) that have ≥1 item with `fabricDeducted = true` whose deductions include this fabric code. Computed on read over the (small) active-item set. |
| **Used By** | Distinct products whose metafield requirements reference this fabric code (catalog-driven, independent of current orders). Shown as a clickable count → products table (§7.1). |
| **Short stock** | Allow **Current to go negative** so the deficit is visible; surface in Warnings; **never block** the worker's stitching move. |
| **Total** | Monotonic — only Restock increases it; deduction never touches Total. |
| **Seed** | Until Excel + metafields are populated: 3–5 fabrics with random image links + random Total/Current, empty requirements. |


---

## 3. Data model

### 3.1 `indubindu_fabrics` — the inventory table (one row per fabric)
```sql
create table if not exists public.indubindu_fabrics (
  code           text primary key,             -- e.g. '3079' (identity + join key)
  image_url      text not null default '',      -- thumbnail shown in the Photo column
  total_added    numeric not null default 0,    -- cumulative meters added; only Restock raises it
  current_amount numeric not null default 0,    -- live balance; deduction lowers it; MAY be negative
  threshold      numeric not null default 0,    -- low-stock alert level (manager-entered)
  unit           text not null default 'meters',
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
```

### 3.2 `indubindu_product_fabric_requirements` — per-product requirements (from the metafield)
```sql
create table if not exists public.indubindu_product_fabric_requirements (
  product_id    text primary key,                 -- Shopify product id (the join key from the item)
  product_title text not null default '',          -- for "Used By"
  sku           text not null default '',           -- representative SKU, for the Used By table
  image_url     text not null default '',           -- product image, for the Used By table
  requirements  jsonb not null default '[]',         -- [{ "fabric_code": "3079", "meters_per_piece": 2.5 }, ...]
  source        text not null default 'shopify-metafield',
  updated_at    timestamptz not null default now()
);
```
- Populated by parsing each product's `manufacturing.fabric_requirements` metafield (see §5.1).
- Deduction lookup at stitching time: by the item's **`product_id`** (fall back to mapping via SKU).
- "Used By" for a fabric = `select product_title, sku, image_url where requirements @> [{fabric_code}]`.
- Join key is **`fabric_code`** — **never `fabric_id`** (they can differ). Tolerant parse for amount:
  `meters_per_piece ← quantity_per_unit|meters_per_piece|qtyPerUnit|quantity|amount|perUnit`.

> The **Excel** only fills `indubindu_fabrics` (§3.1) — fabric codes, image URLs, initial stock.
> The **metafield** fills this table — which product uses which fabric and how much.

### 3.3 Deduction flag on the item (no new per-item table)
On `indubindu_order_items.raw`, mirroring the existing `inventory_used` pattern:
```jsonc
raw.fabricDeducted   = true
raw.fabricDeductions = [ { "fabric_code": "3079", "amount": 5.0 }, ... ]   // what was taken, for audit / Total-Orders
```
Storage stays tiny (no JSON copied from a catalog onto 287k rows; just a flag + a short array on
items that have actually been cut).

---

## 4. Deduction logic (the only write path)

In `updateItemInDb`, `action: 'transition'`, when the resulting `workflow_status` becomes
**`readyForStitching`** from `inCutting` **and** `raw.fabricDeducted` is not already true:
1. Look up requirements by the item's **`product_id`** in `indubindu_product_fabric_requirements`
   (fall back to resolving via SKU if product_id is absent on the item).
2. If none → no deduction, soft warning ("no fabric requirement for product X"), **don't block**.
3. For each `{ fabric_code, meters_per_piece }`:
   - `required = meters_per_piece × max(1, item.quantity)`
   - `update indubindu_fabrics set current_amount = current_amount − required` (no clamp — may go negative).
   - If the fabric code isn't in `indubindu_fabrics` → auto-create a 0-stock stub + warn, so it surfaces.
   - Append `{ fabric_code, amount: required }` to `raw.fabricDeductions`.
4. Set `raw.fabricDeducted = true`; broadcast the existing dashboard refresh signal so the table updates live.
- **Idempotency:** the `fabricDeducted` flag prevents any double-deduction (e.g. a stale/replayed write).
- **No restore, no cancel handling** — deduction is final once it fires (per §2.2).

---

## 5. Read-side aggregates (computed, not stored)

- **Current / Total / Threshold / Photo / Code** → straight from `indubindu_fabrics`.
- **Total Orders** (per fabric): over active items only
  (`workflow_status NOT IN (shipped, delivered, cancelled)` and `raw.fabricDeducted = true`), expand
  `raw.fabricDeductions`, group by `fabric_code`, **count distinct `order_id`**. Active-set only, so
  cheap despite the 287k-row table.
- **Used By** (per fabric): **count** of distinct products in `indubindu_product_fabric_requirements`
  whose `requirements` contain the fabric code; the products page (§7.1) returns their
  `{ image_url, product_title, sku }`.
- **Warnings tab**: fabrics where `current_amount < threshold` (and `is_active`).

### 5.1 Syncing requirements from the metafield — IMPLEMENTED 2026-06-14
Order-driven, in `syncShopifyPreviewPayloadToNormalized` (runs after all order/item writes, fully
guarded — can never affect order ingestion):
- The preview payload's line items carry `productId` + sku→catalog code. We collect the distinct
  `(catalog code → product gid)` for products seen in the sync.
- For products **not already recorded** in `indubindu_product_fabric_requirements` (so it's idempotent
  and does zero work once known — no duplication, no repeat API calls), we batch-fetch
  `manufacturing.fabric_requirements` via the **Shopify Admin GraphQL API**.
  - **Credentials**: read the live, auto-refreshed token from the `indubindu_shopify_credentials`
    table (the same source the edge function uses) — NOT the web-admin env, which is stale (401).
  - Value shape `{ fabrics:[{ fabric_id, fabric_code, quantity_per_unit }] }`; join on `fabric_code`.
  - Capped per sync (60) to bound API usage; first-run backfills over a few syncs.
- For each product: **upsert** a requirements row (recorded even when empty, so it isn't re-fetched),
  and **auto-create** any referenced fabric code missing from `indubindu_fabrics` (empty image).
- Manual **"Sync fabric rules"** button → `POST /api/fabric/refresh-rules` scans products referenced by
  stored orders and runs the same sync (bounded, skips known products) for an immediate bulk backfill.
- Verified live: token from the credentials table works (HTTP 200); a recent product returns
  `{"fabrics":[{"fabric_id":"FAB2680","fabric_code":"2680","quantity_per_unit":3},…]}` (code 2680 is
  in the seeded master). Upsert + auto-create + no-clobber confirmed in a rolled-back transaction.

---

## 6. API

- `GET  /api/fabric` → `{ fabrics: [{ code, imageUrl, total, current, threshold, unit, totalOrders, usedByCount }], warnings: [...] }` (Total Orders + Used By **count** computed server-side).
- `GET  /api/fabric/[code]/products` → `{ products: [{ imageUrl, productTitle, sku }] }` — backs the **Used By** click-through page (§7.1).
- `POST /api/fabric/restock` `{ code, amount }` → `total_added += amount; current_amount += amount` (atomic; amount > 0).
- `PATCH /api/fabric` `{ code, threshold?, imageUrl?, isActive? }` → manager edits (threshold inline).
- `POST /api/fabric/catalog` (Excel import) → bulk upsert `indubindu_fabrics` (codes + image URLs + stock) from the sheet. **I'll wire it when you send the Excel.**
- `POST /api/fabric/refresh-rules` → re-pull `manufacturing.fabric_requirements` per product into `indubindu_product_fabric_requirements`.
- All admin/manager-gated via `requireRoles`.

> Reuse/repoint the existing dormant `/api/fabric` + `/api/fabric/config` routes onto these tables.

---

## 7. UI — Fabric Inventory section (`app/dashboard/page.tsx`)

- New top-level section with **two sub-tabs**: **Fabrics** and **Warnings** (badge = warning count).
- **Fabrics tab**: a table styled like the Orders table. Columns exactly as §2.1.
  - Photo = thumbnail; Threshold = inline-editable number (saves via PATCH); Restock = small number
    input + **Add** button per row (POST restock → optimistic bump of Total + Current).
  - **Used By** cell = a clickable count → opens the products page (§7.1).
  - Row highlighted when `current < threshold`.
- **Warnings tab**: just the below-threshold fabrics (Code, Photo, Current, Threshold, deficit).
- Live-updates via the same dashboard refresh signal already used elsewhere.

### 7.1 Used-By products page
Clicking a fabric's **Used By** count opens a page/modal titled e.g. *"Products using 3079"* with a
**table** (styled like the Orders table):
| Photo | Product name | SKU |
|---|---|---|
Rows come from `GET /api/fabric/[code]/products`. Read-only; lets the manager see at a glance which
products consume that fabric. (Products, not orders — one row per distinct product.)

---

## 8. Files touched (when implemented)

- **DB migration**: create `indubindu_fabrics`, `indubindu_product_fabric_requirements`; seed 3–5 demo fabrics.
- `src/lib/server/normalizedDb.ts`: `listFabricsWithAggregatesFromDb`, `getFabricUsedByProducts`,
  `restockFabricInDb`, `patchFabricInDb`, `syncProductFabricRequirements`, `deductFabricForItemInDb`;
  hook the deduction into `updateItemInDb` at the `inCutting → readyForStitching` transition.
- `app/api/fabric/route.ts` (+ `restock`, `[code]/products`, `catalog`, `refresh-rules` routes).
- Shopify fetch (edge fn `shopify-preview` or a web-admin sync route): include
  `manufacturing.fabric_requirements`; parse + upsert per-product requirements.
- `app/dashboard/page.tsx`: the two-tab Fabric Inventory section + table + restock + threshold edit
  + the Used-By products page (§7.1).

---

## 9. Seed data

Seeded directly from the client's **"Fabric Upload Sheet.xlsx"** (`Image URL | Fabric Code |
Fabric Id | Quantity`): **398 unique fabrics**, `image_url` from the sheet, `total_added` =
`current_amount` = Quantity (100), threshold 0. `Fabric Id` is ignored (join on `Fabric Code` only).
Re-running the migration is safe (`on conflict (code) do nothing` preserves edited stock).

---

## 10. Still-open (small) confirmations
1. **Product id on the item** — deduction joins on the item's `product_id` into the requirements
   table; confirm it's present on items (it appears to be), else we resolve via SKU.
2. **Metafield granularity** — **CONFIRMED size-agnostic** (same amount for all sizes). One row per
   product; no per-size rows. Join on `fabric_code`, never `fabric_id`.
3. **Excel columns** — when you send the sheet I'll map its columns to the fabric master
   `{ fabric_code, image_url, initial_total/current }` (tolerant to naming). The Excel fills the
   fabric catalog; the **metafield** fills the per-product requirements.

---

> **Note:** v2 keeps v1's verified Shopify finding — requirements come from the product metafield
> `manufacturing.fabric_requirements` (parsed once, stored locally). What changed from v1: the
> deduction trigger is now `inCutting → readyForStitching` (not `→ inCutting`); the model adds
> Total/Current/Restock/Threshold + Total-Orders + a clickable Used-By products page + a Warnings tab;
> and the fabric master (codes + images) comes from the Excel, not metafield auto-discovery.
