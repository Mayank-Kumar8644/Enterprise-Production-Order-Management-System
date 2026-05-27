# Stitching Wages Rate Table

Below is the dynamic stitching wages rate table configured inside the InduBindu worker mobile app:

| Category | Description | Hindi Description | Rate (₹) |
|---|---|---|---|
| `kurta_set` | Kurta Set | कुर्ता सेट | 200 |
| `kurta` | Kurta / Kaftan | कुर्ता / कफ़तान | 100 |
| `pants` | Pants / Pajama / Trouser | पैंट / पाजामा / प्लाज़ो | 100 |
| `top` | Top / Shirt / Blouse | टॉप / शर्ट / ब्लाउज़ | 100 |
| `dress` | Dress / Anarkali | ड्रेस / अनारकली | 140 |
| `saree_dress` | Saree Dress | साड़ी ड्रेस | 200 |
| `jackets_full` | Jackets Full Sleeves / Blazer / Bandhgala / Sherwani | जैकेट फुल आस्तीन / ब्लेज़र | 240 |
| `jackets_half` | Jackets Half Sleeves / Nehru / Sleeveless | जैकेट हाफ आस्तीन / नेहरू | 140 |

Wages are mapped dynamically based on:
1. Shopify `productType` metadata (e.g. `KURTASET` -> `kurta_set`, `KURTAS` -> `kurta`).
2. Regex-based billing matching on item titles as a robust fallback.
