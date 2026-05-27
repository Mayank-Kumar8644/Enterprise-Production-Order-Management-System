# Stitching Wages Rate Table

Below is the dynamic stitching wages rate table configured inside the InduBindu worker mobile app:

| Category | Description | Rate (₹) |
|---|---|---|
| `kurta_set` | Kurta Set | 200 |
| `kurta` | Kurta / Kaftan | 100 |
| `pants` | Pants / Pajama / Trouser | 100 |
| `top` | Top / Shirt / Blouse | 100 |
| `dress` | Dress / Anarkali | 140 |
| `saree_dress` | Saree Dress | 200 |
| `jackets_full` | Jackets Full Sleeves / Blazer / Bandhgala / Sherwani | 240 |
| `jackets_half` | Jackets Half Sleeves / Nehru / Sleeveless | 140 |

Wages are mapped dynamically based on:
1. Shopify `productType` metadata (e.g. `KURTASET` -> `kurta_set`, `KURTAS` -> `kurta`).
2. Regex-based billing matching on item titles as a robust fallback.
