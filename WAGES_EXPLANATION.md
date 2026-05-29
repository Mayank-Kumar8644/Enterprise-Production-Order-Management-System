# InduBindu Wage Calculation Guide (For Client Review)

This guide explains in simple, non-technical language how the website and mobile app calculate the wages paid to workers for each garment item they complete. 

The system matches each completed garment to a specific category based on its SKU code (barcode label) or its product name and automatically applies the correct price.

---

## 1. Quality Check (QC) Wages
Quality Check wages are calculated dynamically using the exact same smart pattern as Stitching wages. 

Each garment is grouped into a category based on its style, and the QC worker is paid the rate configured for that category:

| Garment Category | How We Identify It (SKU starts with or contains) | Default QC Wage Per Piece |
| :--- | :--- | :--- |
| **Kurta Set** | SKU starts with `KS`, or name has "set of", "kurta set", "kurta pants", etc. | **Rs. 120** |
| **Kurta / Kaftan** | SKU starts with `KK`, or name contains "kurta" or "kaftan" | **Rs. 60** |
| **Pants / Palazzo / Pajama** | SKU starts with `KP`, or name contains "pants", "palazzo", "salwar", etc. | **Rs. 50** |
| **Top / Shirt / Blouse** | SKU starts with `TP`, or name contains "top", "shirt", or "blouse" | **Rs. 50** |
| **Dress / Anarkali** | SKU starts with `DS` or `DR`, or name contains "dress" or "anarkali" | **Rs. 80** |
| **Saree Dress** | SKU starts with `SD`, or name contains "saree dress" or "saree" | **Rs. 120** |
| **Jacket (Full Sleeve)** | SKU starts with `JK` or `KJ`, and name is for a full sleeve jacket | **Rs. 120** |
| **Jacket (Half Sleeve / Nehru)**| SKU starts with `JK` or `KJ`, and name has "half", "sleeveless", "nehru", etc. | **Rs. 80** |

*Note: You can easily change these prices at any time on the admin website for the current month, and the mobile app will automatically use your custom rates.*

---

## 2. Stitching (Tailor) Wages
Tailors are paid per completed piece based on the garment category:

| Garment Category | How We Identify It | Default Stitching Wage Per Piece |
| :--- | :--- | :--- |
| **Kurta Set** | SKU starts with `KS`, or name has "set of", "kurta set", etc. | **Rs. 200** |
| **Kurta / Kaftan** | SKU starts with `KK`, or name contains "kurta" or "kaftan" | **Rs. 100** |
| **Pants / Palazzo / Pajama** | SKU starts with `KP`, or name contains "pants", "palazzo", etc. | **Rs. 100** |
| **Top / Shirt / Blouse** | SKU starts with `TP`, or name contains "top", "shirt", etc. | **Rs. 100** |
| **Dress / Anarkali** | SKU starts with `DS` or `DR`, or name contains "dress" or "anarkali" | **Rs. 140** |
| **Saree Dress** | SKU starts with `SD`, or name contains "saree dress" or "saree" | **Rs. 200** |
| **Jacket (Full Sleeve)** | SKU starts with `JK` or `KJ` | **Rs. 240** |
| **Jacket (Half Sleeve / Nehru)**| SKU starts with `JK` or `KJ` and contains "half", "sleeveless", etc. | **Rs. 140** |

*Note: You can easily change these prices on the admin website for the current month, and the changes will instantly sync with the app.*

---

## 3. Cutting Wages
Cutting Master wages are calculated based on the item category. Standard categories pay flat rates, while **Jackets** use a detailed component breakdown:

### Standard Categories:
* **Kurta Set**: Rs. 60
* **Kurta**: Rs. 40
* **Pants**: Rs. 40
* **Top**: Rs. 40
* **Dress**: Rs. 50
* **Saree**: Rs. 50
* **Sample piece**: Rs. 80
* **Miscellaneous (any other type)**: Rs. 5

### Special Jacket Category:
For jackets, the cutting wage is calculated by summing the prices of the specific tasks performed:
1. **Fabric Selection**: Rs. 15
2. **Piece Cutting**: Rs. 10
3. **Piece Pressing**: Rs. 8
4. **Button Attachment**: Rs. 3
5. **Foam Selection & Cutting** *(Only if the jacket is quilted)*: Rs. 22.50 (consisting of Rs. 15 for foam selection + Rs. 7.50 for foam cutting)

**Total Jacket Cutting Wage**:
* **Non-Quilted Jacket**: Rs. 36 (15 + 10 + 8 + 3)
* **Quilted Jacket**: Rs. 58.50 (15 + 10 + 8 + 3 + 15 + 7.50)

---

## 4. Packaging (Packing) Wages
Packing workers are paid a flat rate of **Rs. 90 per item** that they mark as ready for shipping or package.

---

## 5. Hand Work Wages
Hand Work wages are **disabled (set to Rs. 0)** for now, as requested, and will be updated once your custom rates are ready.

---

## 6. How Wages Are Tracked
* **Worker Attribution**: When a worker scans a garment and performs an action (e.g. a tailor starts/finishes stitching, or a QC worker accepts/rejects a piece), the website and app record their name and employee ID directly on that stage.
* **Month Lock Security**: Wages are grouped by month (calculated in the local India time zone: UTC+5:30). If you update a rate on the website, it only applies to items completed in the **current month**. Past months are permanently locked to preserve the accuracy of historical payout records.
