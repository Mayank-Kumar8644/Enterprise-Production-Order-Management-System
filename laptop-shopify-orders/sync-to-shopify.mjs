#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const shopDomain = String(process.env.SHOPIFY_SHOP_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
const accessToken = String(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || '').trim();
const apiVersion = String(process.env.SHOPIFY_API_VERSION || '2026-01').trim() || '2026-01';

const PRODUCT_CATALOG = [
  { sku: 'BLZ-NAV-M', title: 'Navy Blue Blazer', price: '18500', size: 'M', image: 'https://images.unsplash.com/photo-1594938298596-36359c938c64?w=1200&q=80' },
  { sku: 'TRS-BLK-M', title: 'Matching Trouser', price: '6400', size: 'M', image: 'https://images.unsplash.com/photo-1624378439575-d8705ad7ae80?w=1200&q=80' },
  { sku: 'SHRT-WHT-L', title: 'White Formal Shirt', price: '3200', size: 'L', image: 'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?w=1200&q=80' },
  { sku: 'TRS-CHR-L', title: 'Charcoal Trouser', price: '5900', size: 'L', image: 'https://images.unsplash.com/photo-1473966968600-fa801b869a1a?w=1200&q=80' },
  { sku: 'SHR-EMB-40', title: 'Embroidered Sherwani', price: '45000', size: '40', image: 'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?w=1200&q=80' },
  { sku: 'BDG-VLV-40', title: 'Velvet Bandhgala Jacket', price: '16000', size: '40', image: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?w=1200&q=80' },
  { sku: 'KRT-PIN-L', title: 'Pintuck Kurta', price: '11000', size: 'L', image: 'https://images.unsplash.com/photo-1622340268560-618f081591c2?w=1200&q=80' },
  { sku: 'KRT-IVY-40', title: 'Ivory Kurta Set', price: '12900', size: '38', image: 'https://images.unsplash.com/photo-1598033129183-c4f50c736f10?w=1200&q=80' },
  { sku: 'PJM-STR-40', title: 'Straight Pajama', price: '4500', size: '40', image: 'https://images.unsplash.com/photo-1593032465171-8bd10f6bfbf7?w=1200&q=80' },
  { sku: 'BLZ-BLK-42', title: 'Classic Black Blazer', price: '21000', size: '42', image: 'https://images.unsplash.com/photo-1617127365659-c47fa864d8bc?w=1200&q=80' },
  { sku: 'TRS-SLM-34', title: 'Slim Fit Trouser', price: '5200', size: '34', image: 'https://images.unsplash.com/photo-1506629905607-d9b1d0fd6d48?w=1200&q=80' },
  { sku: 'NHR-MUS-40', title: 'Mustard Nehru Jacket', price: '9800', size: '40', image: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?w=1200&q=80' },
  { sku: 'SHRT-SKY-L', title: 'Sky Blue Shirt', price: '7900', size: 'L', image: 'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?w=1200&q=80' },
  { sku: 'KRT-GRN-M', title: 'Forest Green Kurta', price: '7600', size: 'M', image: 'https://images.unsplash.com/photo-1622340268560-618f081591c2?w=1200&q=80' },
  { sku: 'KRT-RED-M', title: 'Red Cotton Kurta', price: '4500', size: 'M', image: 'https://images.unsplash.com/photo-1624378439575-d8705ad7ae80?w=1200&q=80' },
];

const ORDER_LINES = {
  'O-2499': [{ sku: 'KRT-RED-M', quantity: 3 }],
  'O-2401': [{ sku: 'BLZ-NAV-M', quantity: 1 }, { sku: 'TRS-BLK-M', quantity: 1 }],
  'O-2402': [{ sku: 'SHRT-WHT-L', quantity: 1 }, { sku: 'TRS-CHR-L', quantity: 1 }],
  'O-2403': [{ sku: 'SHR-EMB-40', quantity: 1 }],
  'O-2407': [{ sku: 'BDG-VLV-40', quantity: 1 }],
  'O-2411': [{ sku: 'KRT-PIN-L', quantity: 1 }],
  'O-2412': [{ sku: 'KRT-IVY-40', quantity: 1 }, { sku: 'PJM-STR-40', quantity: 1 }],
  'O-2413': [{ sku: 'BLZ-BLK-42', quantity: 1 }, { sku: 'TRS-SLM-34', quantity: 1 }],
  'O-2414': [{ sku: 'NHR-MUS-40', quantity: 1 }],
  'O-2415': [{ sku: 'SHRT-SKY-L', quantity: 1 }],
  'O-2416': [{ sku: 'KRT-GRN-M', quantity: 1 }],
};

function getArgValue(name, fallback) {
  const prefix = `--${name}=`;
  const flag = process.argv.find((entry) => entry === `--${name}` || entry.startsWith(prefix));
  if (!flag) return fallback;
  if (flag.startsWith(prefix)) return flag.slice(prefix.length) || fallback;
  const index = process.argv.indexOf(flag);
  const next = process.argv[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9@._+-]/g, '.');
}

function splitName(value) {
  const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts.shift() || 'Customer',
    lastName: parts.join(' ') || 'InduBindu',
  };
}

function parseCity(address) {
  const parts = String(address || '').split(',').map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : 'India';
}

function parseProvince(address) {
  const city = parseCity(address);
  const map = {
    Pune: 'MH',
    Mumbai: 'MH',
    Bengaluru: 'KA',
    Delhi: 'DL',
    Kolkata: 'WB',
    Kochi: 'KL',
    Ahmedabad: 'GJ',
    Lucknow: 'UP',
    Jaipur: 'RJ',
  };
  return map[city] || 'IN';
}

async function shopifyFetch(path, options = {}, retryAttempt = 0) {
  if (!shopDomain || !accessToken) {
    throw new Error('Missing Shopify configuration. Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN.');
  }

  let response;
  try {
    response = await fetch(`https://${shopDomain}/admin/api/${apiVersion}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': accessToken,
        ...(options.headers || {}),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cause = error && typeof error === 'object' ? error.cause : undefined;
    const causeCode = cause && typeof cause === 'object' ? String(cause.code || '') : '';
    const causeMessage = cause && typeof cause === 'object' ? String(cause.message || '') : '';
    const causeDetail = [causeCode, causeMessage].filter(Boolean).join(': ');
    throw new Error(`Network error while calling Shopify ${path}: ${message}${causeDetail ? ` (${causeDetail})` : ''}`);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 429 && retryAttempt < 6) {
      await sleep((retryAttempt + 1) * 10000);
      return shopifyFetch(path, options, retryAttempt + 1);
    }
    throw new Error(`${path} failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  return payload;
}

async function preflightShopifyAccess() {
  const result = await shopifyFetch('/shop.json', { method: 'GET' });
  if (!result?.shop?.myshopify_domain && !result?.shop?.myshopifyDomain) {
    throw new Error(`Shopify preflight succeeded but returned an unexpected payload: ${JSON.stringify(result)}`);
  }
  return result;
}

async function loadSnapshot(inputFile) {
  const raw = await readFile(inputFile, 'utf8');
  const payload = JSON.parse(raw);
  if (!Array.isArray(payload.orders)) {
    throw new Error('Input snapshot does not contain an orders array.');
  }
  return payload.orders;
}

async function createProduct(seed) {
  const product = await shopifyFetch('/products.json', {
    method: 'POST',
    body: JSON.stringify({
      product: {
        title: seed.title,
        status: 'active',
        vendor: 'InduBindu Factory',
        product_type: 'factory-seed',
        tags: `InduBindu, Factory, ${seed.sku}`,
        body_html: `<strong>Factory order item.</strong><p>SKU: ${seed.sku}</p>`,
        options: [{ name: 'Size', values: [seed.size] }],
        variants: [{
          option1: seed.size,
          price: seed.price,
          sku: seed.sku,
          inventory_management: 'shopify',
          inventory_quantity: 25,
          requires_shipping: true,
          taxable: true,
        }],
        images: [{ src: seed.image, alt: seed.title }],
      },
    }),
  });

  return product.product;
}

async function createOrder(order, skuToVariantId) {
  const lineItems = ORDER_LINES[order.id] || [];
  if (!lineItems.length) {
    throw new Error(`No line item mapping found for ${order.id}`);
  }

  const customerName = String(order.customer || '').trim();
  const { firstName, lastName } = splitName(customerName);
  const addressParts = String(order.address || '').split(',').map((part) => part.trim()).filter(Boolean);
  const address1 = addressParts[0] || order.address || 'InduBindu Factory';
  const city = parseCity(order.address);
  const province = parseProvince(order.address);
  const email = normalizeEmail(`${customerName || order.id}+${String(order.id).toLowerCase()}@example.com`);

  const createdOrder = await shopifyFetch('/orders.json', {
    method: 'POST',
    body: JSON.stringify({
      order: {
        note: `Factory sync for ${order.orderNumber}`,
        tags: `InduBindu, FactorySync, ${order.orderNumber}`,
        email,
        financial_status: order.paymentType === 'prepaid' ? 'paid' : 'pending',
        send_receipt: false,
        send_fulfillment_receipt: false,
        shipping_address: {
          first_name: firstName,
          last_name: lastName,
          address1,
          city,
          province,
          country: 'India',
          zip: String(order.pincode || '').trim() || '000000',
          phone: String(order.phone || '').trim(),
        },
        line_items: lineItems.map((lineItem) => {
          const variantId = skuToVariantId.get(lineItem.sku);
          if (!variantId) {
            throw new Error(`Missing variant for SKU ${lineItem.sku}`);
          }

          return {
            variant_id: variantId,
            quantity: lineItem.quantity,
          };
        }),
      },
    }),
  });

  return createdOrder.order;
}

async function main() {
  const inputFile = resolve(process.cwd(), getArgValue('input', 'factory-orders.json'));
  const orders = await loadSnapshot(inputFile);
  const preflight = await preflightShopifyAccess();
  const uniqueSkus = Array.from(new Set(Object.values(ORDER_LINES).flat().map((lineItem) => lineItem.sku)));
  const catalogBySku = new Map(PRODUCT_CATALOG.map((entry) => [entry.sku, entry]));

  for (const sku of uniqueSkus) {
    if (!catalogBySku.has(sku)) {
      throw new Error(`Missing product catalog entry for SKU ${sku}`);
    }
  }

  const createdProducts = [];
  const skuToVariantId = new Map();

  for (const sku of uniqueSkus) {
    const product = await createProduct(catalogBySku.get(sku));
    createdProducts.push(product);
    const variant = product.variants?.[0];
    if (!variant?.id) {
      throw new Error(`No variant returned for SKU ${sku}`);
    }
    skuToVariantId.set(sku, String(variant.id));
  }

  const createdOrders = [];
  for (const order of orders) {
    createdOrders.push(await createOrder(order, skuToVariantId));
  }

  console.log(JSON.stringify({
    ok: true,
    shop: preflight?.shop?.myshopify_domain || preflight?.shop?.myshopifyDomain || shopDomain,
    createdProducts: createdProducts.length,
    createdOrders: createdOrders.length,
    sampleOrder: createdOrders[0]?.name || null,
  }, null, 2));
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});