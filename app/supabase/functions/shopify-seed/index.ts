const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-seed-token',
};

declare const Deno: {
  env: {
    get: (key: string) => string | undefined;
  };
  serve: (handler: (req: Request) => Response | Promise<Response>) => void;
};

const shopifyApiVersion = Deno.env.get('SHOPIFY_API_VERSION')?.trim() || '2026-01';
const shopDomain = normalizeDomain(Deno.env.get('SHOPIFY_SHOP_DOMAIN'));
const accessToken = Deno.env.get('SHOPIFY_ADMIN_ACCESS_TOKEN')?.trim() || '';
const seedToken = Deno.env.get('SHOPIFY_SEED_TOKEN')?.trim() || '';

function normalizeDomain(value: string | undefined) {
  return String(value || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function parsePositiveInt(value: string | null, fallback: number) {
  const nextValue = Number.parseInt(value || '', 10);
  if (!Number.isFinite(nextValue) || nextValue <= 0) return fallback;
  return Math.min(nextValue, 25);
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

const productNames = ['Kurta Set', 'Lounge Shirt', 'Embroidered Blouse', 'Everyday Dress', 'Tailored Pants', 'Wrap Top'];
const colors = ['Sand', 'Indigo', 'Olive', 'Crimson', 'Graphite', 'Ochre', 'Ivory', 'Teal'];
const sizes = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL'];
const firstNames = ['Aarav', 'Ira', 'Kabir', 'Meera', 'Arjun', 'Anika', 'Reyansh', 'Sara'];
const lastNames = ['Sharma', 'Patel', 'Verma', 'Kapoor', 'Mehta', 'Rao', 'Nair', 'Bose'];
const streets = ['Palm Avenue', 'Market Road', 'Lake View', 'Cedar Lane', 'Sunset Street'];
const cities = ['Mumbai', 'Delhi', 'Bengaluru', 'Pune', 'Ahmedabad', 'Jaipur'];
const productImages = [
  'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=1200&q=80',
  'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=1200&q=80',
  'https://images.unsplash.com/photo-1496747611176-843222e1e57c?w=1200&q=80',
  'https://images.unsplash.com/photo-1594938298596-36359c938c64?w=1200&q=80',
  'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?w=1200&q=80',
  'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?w=1200&q=80',
];

const rand = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const randint = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
const money = (min: number, max: number) => (Math.round((Math.random() * (max - min) + min) * 100) / 100).toFixed(2);
const slugify = (value: string) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const pickUniqueSizes = (count: number) => {
  const pool = [...sizes];
  const picked: string[] = [];

  while (pool.length && picked.length < count) {
    const index = randint(0, pool.length - 1);
    picked.push(pool.splice(index, 1)[0]);
  }

  return picked.sort((a, b) => sizes.indexOf(a) - sizes.indexOf(b));
};

type LocalProductSeed = {
  title: string;
  handle: string;
  bodyHtml: string;
  images: Array<{ src: string; alt: string }>;
  variants: Array<{ option1: string; price: string; sku: string; inventoryQuantity: number }>;
};

type LocalOrderSeed = {
  nameHint: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address1: string;
  city: string;
  province: string;
  zip: string;
  country: string;
  financialStatus: 'paid' | 'pending';
  tags: string;
  note: string;
  lineItems: Array<{ sku: string; quantity: number }>;
};

const LOCAL_PRODUCT_SEEDS: LocalProductSeed[] = [
  {
    title: 'Navy Blue Blazer',
    handle: 'navy-blue-blazer',
    bodyHtml: '<strong>Local mock data product.</strong><p>Navy Blue Blazer from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1594938298596-36359c938c64?w=1200&q=80', alt: 'Navy Blue Blazer front view' },
      { src: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=1200&q=80', alt: 'Navy Blue Blazer alternate view' },
    ],
    variants: [{ option1: 'M', price: '18500', sku: 'BLZ-NAV-M', inventoryQuantity: 12 }],
  },
  {
    title: 'Matching Trouser',
    handle: 'matching-trouser',
    bodyHtml: '<strong>Local mock data product.</strong><p>Matching Trouser from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1624378439575-d8705ad7ae80?w=1200&q=80', alt: 'Matching Trouser front view' },
    ],
    variants: [{ option1: 'M', price: '6400', sku: 'TRS-BLK-M', inventoryQuantity: 18 }],
  },
  {
    title: 'White Formal Shirt',
    handle: 'white-formal-shirt',
    bodyHtml: '<strong>Local mock data product.</strong><p>White Formal Shirt from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?w=1200&q=80', alt: 'White Formal Shirt front view' },
    ],
    variants: [{ option1: 'L', price: '3200', sku: 'SHRT-WHT-L', inventoryQuantity: 26 }],
  },
  {
    title: 'Charcoal Trouser',
    handle: 'charcoal-trouser',
    bodyHtml: '<strong>Local mock data product.</strong><p>Charcoal Trouser from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1473966968600-fa801b869a1a?w=1200&q=80', alt: 'Charcoal Trouser front view' },
    ],
    variants: [{ option1: 'L', price: '5900', sku: 'TRS-CHR-L', inventoryQuantity: 16 }],
  },
  {
    title: 'Embroidered Sherwani',
    handle: 'embroidered-sherwani',
    bodyHtml: '<strong>Local mock data product.</strong><p>Embroidered Sherwani from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?w=1200&q=80', alt: 'Embroidered Sherwani front view' },
      { src: 'https://images.unsplash.com/photo-1551232864-3f0890e580d9?w=1200&q=80', alt: 'Embroidered Sherwani alternate view' },
    ],
    variants: [{ option1: '40', price: '45000', sku: 'SHR-EMB-40', inventoryQuantity: 6 }],
  },
  {
    title: 'Velvet Bandhgala Jacket',
    handle: 'velvet-bandhgala-jacket',
    bodyHtml: '<strong>Local mock data product.</strong><p>Velvet Bandhgala Jacket from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?w=1200&q=80', alt: 'Velvet Bandhgala Jacket front view' },
    ],
    variants: [{ option1: '40', price: '16000', sku: 'BDG-VLV-40', inventoryQuantity: 4 }],
  },
  {
    title: 'Pintuck Kurta',
    handle: 'pintuck-kurta',
    bodyHtml: '<strong>Local mock data product.</strong><p>Pintuck Kurta from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1622340268560-618f081591c2?w=1200&q=80', alt: 'Pintuck Kurta front view' },
    ],
    variants: [{ option1: 'L', price: '11000', sku: 'KRT-PIN-L', inventoryQuantity: 10 }],
  },
  {
    title: 'Powder Pink Anarkali',
    handle: 'powder-pink-anarkali',
    bodyHtml: '<strong>Local mock data product.</strong><p>Powder Pink Anarkali from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1496747611176-843222e1e57c?w=1200&q=80', alt: 'Powder Pink Anarkali front view' },
      { src: 'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=1200&q=80', alt: 'Powder Pink Anarkali alternate view' },
    ],
    variants: [{ option1: '38', price: '12900', sku: 'ANK-PPK-38', inventoryQuantity: 8 }],
  },
  {
    title: 'Embroidered Dupatta',
    handle: 'embroidered-dupatta',
    bodyHtml: '<strong>Local mock data product.</strong><p>Embroidered Dupatta from the factory seed.</p>',
    images: [
      { src: 'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=1200&q=80', alt: 'Embroidered Dupatta front view' },
    ],
    variants: [{ option1: 'Free', price: '2700', sku: 'DUP-EMB-FS', inventoryQuantity: 20 }],
  },
];

const LOCAL_ORDER_SEEDS: LocalOrderSeed[] = [
  {
    nameHint: '#2401',
    firstName: 'Arjun',
    lastName: 'Mehta',
    email: 'arjun.mehta+seed@example.com',
    phone: '+919088070605',
    address1: '12 Shivaji Nagar',
    city: 'Pune',
    province: 'MH',
    zip: '411005',
    country: 'India',
    financialStatus: 'paid',
    tags: 'InduBindu, LocalSeed, 2401',
    note: 'Local seed order #2401',
    lineItems: [
      { sku: 'BLZ-NAV-M', quantity: 1 },
      { sku: 'TRS-BLK-M', quantity: 1 },
    ],
  },
  {
    nameHint: '#2402',
    firstName: 'Vikram',
    lastName: 'Singh',
    email: 'vikram.singh+seed@example.com',
    phone: '+919012345678',
    address1: '45 MG Road',
    city: 'Bengaluru',
    province: 'KA',
    zip: '560001',
    country: 'India',
    financialStatus: 'paid',
    tags: 'InduBindu, LocalSeed, 2402',
    note: 'Local seed order #2402',
    lineItems: [
      { sku: 'SHRT-WHT-L', quantity: 1 },
      { sku: 'TRS-CHR-L', quantity: 1 },
    ],
  },
  {
    nameHint: '#2403',
    firstName: 'Rahul',
    lastName: 'Sharma',
    email: 'rahul.sharma+seed@example.com',
    phone: '+919876501234',
    address1: '7 Bandra West',
    city: 'Mumbai',
    province: 'MH',
    zip: '400050',
    country: 'India',
    financialStatus: 'paid',
    tags: 'InduBindu, LocalSeed, 2403',
    note: 'Local seed order #2403',
    lineItems: [{ sku: 'SHR-EMB-40', quantity: 1 }],
  },
  {
    nameHint: '#2407',
    firstName: 'Karan',
    lastName: 'Mehrotra',
    email: 'karan.mehrotra+seed@example.com',
    phone: '+919112233445',
    address1: '6 Park Street',
    city: 'Kolkata',
    province: 'WB',
    zip: '700016',
    country: 'India',
    financialStatus: 'pending',
    tags: 'InduBindu, LocalSeed, 2407, COD',
    note: 'Local seed COD order #2407',
    lineItems: [{ sku: 'BDG-VLV-40', quantity: 1 }],
  },
  {
    nameHint: '#2411',
    firstName: 'Siddharth',
    lastName: 'Rao',
    email: 'siddharth.rao+seed@example.com',
    phone: '+919011223344',
    address1: '5 Koramangala',
    city: 'Bengaluru',
    province: 'KA',
    zip: '560034',
    country: 'India',
    financialStatus: 'paid',
    tags: 'InduBindu, LocalSeed, 2411',
    note: 'Local seed order #2411',
    lineItems: [{ sku: 'KRT-PIN-L', quantity: 1 }],
  },
  {
    nameHint: '#2398',
    firstName: 'Neha',
    lastName: 'Kapoor',
    email: 'neha.kapoor+seed@example.com',
    phone: '+919221100110',
    address1: '18 MG Road',
    city: 'Jaipur',
    province: 'RJ',
    zip: '302001',
    country: 'India',
    financialStatus: 'paid',
    tags: 'InduBindu, LocalSeed, 2398',
    note: 'Local seed order #2398',
    lineItems: [
      { sku: 'ANK-PPK-38', quantity: 1 },
      { sku: 'DUP-EMB-FS', quantity: 1 },
    ],
  },
  {
    nameHint: '#2399',
    firstName: 'Farhan',
    lastName: 'Ali',
    email: 'farhan.ali+seed@example.com',
    phone: '+919332211445',
    address1: '91 Park Circus',
    city: 'Kolkata',
    province: 'WB',
    zip: '700017',
    country: 'India',
    financialStatus: 'pending',
    tags: 'InduBindu, LocalSeed, 2399, COD',
    note: 'Local seed COD order #2399',
    lineItems: [{ sku: 'SHRT-WHT-L', quantity: 1 }],
  },
];

const shopifyFetch = async (path: string, options: RequestInit = {}, retryAttempt = 0): Promise<any> => {
  if (!shopDomain || !accessToken) {
    throw new Error('Missing Shopify configuration. Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN.');
  }

  const response = await fetch(`https://${shopDomain}/admin/api/${shopifyApiVersion}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
      ...(options.headers || {}),
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 429 && retryAttempt < 6) {
      // dev stores have strict order creation limits; retry with incremental backoff
      const waitMs = (retryAttempt + 1) * 15_000;
      await sleep(waitMs);
      return shopifyFetch(path, options, retryAttempt + 1);
    }
    throw new Error(`${path} failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  return payload;
};

const createLocalProduct = async (seed: LocalProductSeed, batchLabel: string) => {
  const product = await shopifyFetch('/products.json', {
    method: 'POST',
    body: JSON.stringify({
      product: {
        title: seed.title,
        handle: seed.handle,
        status: 'active',
        vendor: 'InduBindu Factory',
        product_type: 'local-seed',
        tags: `InduBindu, LocalSeed, ${batchLabel}`,
        body_html: seed.bodyHtml,
        options: [{ name: 'Size', values: seed.variants.map(variant => variant.option1) }],
        variants: seed.variants.map(variant => ({
          option1: variant.option1,
          price: variant.price,
          sku: variant.sku,
          inventory_management: 'shopify',
          inventory_quantity: variant.inventoryQuantity,
          requires_shipping: true,
          taxable: true,
        })),
        images: seed.images,
      },
    }),
  });

  return product.product;
};

const createLocalOrder = async (seed: LocalOrderSeed, skuToVariantId: Map<string, string>, batchLabel: string) => {
  const createdOrder = await shopifyFetch('/orders.json', {
    method: 'POST',
    body: JSON.stringify({
      order: {
        note: `${seed.note} (${batchLabel})`,
        tags: `${seed.tags}, ${batchLabel}`,
        email: seed.email,
        financial_status: seed.financialStatus,
        send_receipt: false,
        send_fulfillment_receipt: false,
        shipping_address: {
          first_name: seed.firstName,
          last_name: seed.lastName,
          address1: seed.address1,
          city: seed.city,
          province: seed.province,
          country: seed.country,
          zip: seed.zip,
          phone: seed.phone,
        },
        line_items: seed.lineItems.map((lineItem) => {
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
};

const createProduct = async (batchLabel: string, index: number) => {
  const name = `${rand(productNames)} ${rand(colors)}`;
  const title = `InduBindu ${batchLabel} ${index + 1} ${name}`;
  const handle = `${slugify(title)}-${randint(1000, 9999)}`;
  const variantCount = randint(1, 3);
  const variantSizes = pickUniqueSizes(Math.min(variantCount, sizes.length));
  const variants = variantSizes.map((size, variantIndex) => ({
    option1: size,
    price: money(799, 4999),
    sku: `IN-${batchLabel.toUpperCase()}-${index + 1}-${variantIndex + 1}-${size}`,
    inventory_management: 'shopify',
    inventory_quantity: randint(4, 60),
    requires_shipping: true,
    taxable: true,
  }));

  const product = await shopifyFetch('/products.json', {
    method: 'POST',
    body: JSON.stringify({
      product: {
        title,
        handle,
        status: 'active',
        vendor: 'InduBindu Test',
        product_type: 'test-seed',
        tags: `InduBindu, Seed, ${batchLabel}`,
        body_html: `<strong>Seeded product for testing.</strong><p>Batch: ${batchLabel}</p>`,
        options: [{ name: 'Size', values: variantSizes }],
        variants,
        images: [
          { src: rand(productImages), alt: `${title} front view` },
          { src: rand(productImages), alt: `${title} alternate view` },
        ],
      },
    }),
  });

  return product.product;
};

const createOrder = async (batchLabel: string, index: number, productPool: any[]) => {
  const lineItemCount = randint(1, Math.min(3, productPool.length));
  const selectedProducts = [...productPool].sort(() => Math.random() - 0.5).slice(0, lineItemCount);
  const customerFirst = rand(firstNames);
  const customerLast = rand(lastNames);
  const orderPrefix = index % 2 === 0 ? 'COD' : 'PREPAID';

  const createdOrder = await shopifyFetch('/orders.json', {
    method: 'POST',
    body: JSON.stringify({
      order: {
        note: `Seeded ${orderPrefix} test order (${batchLabel})`,
        tags: `InduBindu, Seed, ${batchLabel}, ${orderPrefix}`,
        email: `${customerFirst.toLowerCase()}.${customerLast.toLowerCase()}+${batchLabel}@example.com`,
        financial_status: 'pending',
        send_receipt: false,
        send_fulfillment_receipt: false,
        shipping_address: {
          first_name: customerFirst,
          last_name: customerLast,
          address1: `${randint(10, 999)} ${rand(streets)}`,
          city: rand(cities),
          province: 'KA',
          country: 'India',
          zip: String(randint(110001, 500000)),
          phone: `+91${randint(7000000000, 9999999999)}`,
        },
        line_items: selectedProducts.map((product) => ({
          variant_id: product.variants[0].id,
          quantity: randint(1, 2),
        })),
      },
    }),
  });

  return createdOrder.order;
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse({ ok: false, message: 'Method not allowed' }, 405);
  }

  const url = new URL(req.url);
  const token = req.headers.get('x-seed-token') || url.searchParams.get('token') || '';
  if (!seedToken || token !== seedToken) {
    return jsonResponse({ ok: false, message: 'Forbidden' }, 403);
  }

  const productsCount = parsePositiveInt(url.searchParams.get('products'), 4);
  const ordersCount = parsePositiveInt(url.searchParams.get('orders'), 3);
  const batchLabel = String(url.searchParams.get('batch') || `seed-${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9-_]/g, '-');
  const seedSource = String(url.searchParams.get('source') || 'local').trim().toLowerCase();

  try {
    const products: any[] = [];
    const orders: any[] = [];

    if (seedSource === 'random') {
      for (let index = 0; index < productsCount; index += 1) {
        products.push(await createProduct(batchLabel, index));
      }

      for (let index = 0; index < ordersCount; index += 1) {
        orders.push(await createOrder(batchLabel, index, products));
      }
    } else {
      const skuToVariantId = new Map<string, string>();

      for (const seed of LOCAL_PRODUCT_SEEDS) {
        const product = await createLocalProduct(seed, batchLabel);
        products.push(product);
        for (const variant of product.variants || []) {
          if (variant?.sku) {
            skuToVariantId.set(String(variant.sku), String(variant.id));
          }
        }
      }

      for (const seed of LOCAL_ORDER_SEEDS) {
        orders.push(await createLocalOrder(seed, skuToVariantId, batchLabel));
      }
    }

    return jsonResponse({
      ok: true,
      batch: batchLabel,
      source: seedSource,
      createdProducts: products.length,
      createdOrders: orders.length,
      sampleProduct: products[0]?.title || null,
      sampleOrder: orders[0]?.name || null,
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      message: (error as Error).message,
    }, 502);
  }
});