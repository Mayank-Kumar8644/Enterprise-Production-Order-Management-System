type ShopifyShop = {
  id: string;
  name: string;
  email: string;
  myshopifyDomain: string;
  currencyCode: string;
  primaryDomain: unknown;
};

declare const Deno: {
  env: {
    get: (key: string) => string | undefined;
  };
  serve: (handler: (req: Request) => Response | Promise<Response>) => void;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const shopifyApiVersion = Deno.env.get('SHOPIFY_API_VERSION')?.trim() || '2026-01';
const shopDomain = normalizeDomain(Deno.env.get('SHOPIFY_SHOP_DOMAIN'));
const accessToken = Deno.env.get('SHOPIFY_ADMIN_ACCESS_TOKEN')?.trim() || '';
const includeCustomerDetailsByDefault = String(Deno.env.get('SHOPIFY_INCLUDE_CUSTOMER_DETAILS') || '').trim() === '1';

function normalizeDomain(value: string | undefined) {
  return String(value || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function parsePreviewLimit(value: string | null, fallback: number) {
  const nextValue = Number.parseInt(value || '', 10);
  if (!Number.isFinite(nextValue) || nextValue <= 0) return fallback;
  return Math.min(nextValue, 25);
}

function parseBoolean(value: string | null, fallback: boolean) {
  if (value == null) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function normalizeImageUrl(value: unknown): string | null {
  const next = String(value || '').trim();
  if (!next) return null;
  if (!/^https?:\/\//i.test(next)) return null;
  return next;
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

function mapShopifyShop(shop: any): ShopifyShop {
  return {
    id: shop.id,
    name: shop.name,
    email: shop.email,
    myshopifyDomain: shop.myshopifyDomain,
    currencyCode: shop.currencyCode,
    primaryDomain: shop.primaryDomain || null,
  };
}

function mapShopifyProduct(product: any) {
  return {
    id: product.id,
    title: product.title,
    handle: product.handle,
    vendor: product.vendor,
    productType: product.productType,
    status: product.status,
    tags: product.tags || [],
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    options: product.options || [],
    images: (product.images?.nodes || [])
      .map((image: any) => ({
        id: image.id,
        url: normalizeImageUrl(image.url),
        altText: image.altText,
      }))
      .filter((image: any) => !!image.url),
    variants: (product.variants?.nodes || []).map((variant: any) => ({
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      barcode: variant.barcode,
      price: variant.price,
      inventoryQuantity: variant.inventoryQuantity,
      availableForSale: variant.availableForSale,
    })),
  };
}

function mapShopifyOrder(order: any) {
  const customerName = order.customer?.displayName || [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ') || null;
  const shippingAddress = order.shippingAddress || null;
  const billingAddress = order.billingAddress || null;
  const customerEmail = order.customer?.email || order.email || billingAddress?.email || shippingAddress?.email || null;
  const customerPhone = order.customer?.phone || shippingAddress?.phone || billingAddress?.phone || order.phone || null;
  const customerDisplayName = customerName || shippingAddress?.name || billingAddress?.name || customerEmail || null;
  const hasCustomerDetails = !!(customerDisplayName || customerEmail || customerPhone);
  return {
    id: order.id,
    name: order.name,
    financialStatus: order.displayFinancialStatus,
    fulfillmentStatus: order.displayFulfillmentStatus,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    totalPrice: order.totalPriceSet?.shopMoney || null,
    email: order.email || null,
    phone: order.phone || customerPhone || null,
    customer: hasCustomerDetails ? {
      displayName: customerDisplayName,
      name: customerDisplayName,
      email: customerEmail,
      phone: customerPhone,
    } : null,
    shippingAddress: shippingAddress ? {
      name: shippingAddress.name || customerName,
      phone: shippingAddress.phone || order.customer?.phone || order.phone || null,
      address1: shippingAddress.address1 || null,
      address2: shippingAddress.address2 || null,
      city: shippingAddress.city || null,
      province: shippingAddress.province || null,
      zip: shippingAddress.zip || null,
      country: shippingAddress.country || null,
    } : null,
    billingAddress: billingAddress ? {
      name: billingAddress.name || customerName,
      phone: billingAddress.phone || order.customer?.phone || order.phone || null,
      address1: billingAddress.address1 || null,
      address2: billingAddress.address2 || null,
      city: billingAddress.city || null,
      province: billingAddress.province || null,
      zip: billingAddress.zip || null,
      country: billingAddress.country || null,
    } : null,
    lineItems: (order.lineItems?.nodes || []).map((item: any) => ({
      title: item.title,
      quantity: item.quantity,
      sku: item.sku,
      variantTitle: item.variantTitle,
      imageUrl: normalizeImageUrl(item.variant?.image?.url || item.variant?.product?.featuredImage?.url || item.variant?.product?.images?.nodes?.[0]?.url),
      altText: item.variant?.image?.altText || item.variant?.product?.featuredImage?.altText || null,
      productId: item.variant?.product?.id || null,
      variantId: item.variant?.id || null,
    })),
  };
}

const SHOP_QUERY = `#graphql
  query ShopifyPreviewShop {
    shop {
      id
      name
      email
      myshopifyDomain
      currencyCode
      primaryDomain {
        host
        url
      }
    }
  }
`;

const PRODUCTS_QUERY = `#graphql
  query ShopifyPreviewProducts($first: Int!) {
    products(first: $first, sortKey: UPDATED_AT, reverse: true) {
      nodes {
        id
        title
        handle
        vendor
        productType
        status
        tags
        createdAt
        updatedAt
        options {
          name
          values
        }
        images(first: 5) {
          nodes {
            id
            url
            altText
          }
        }
        variants(first: 5) {
          nodes {
            id
            title
            sku
            barcode
            price
            inventoryQuantity
            availableForSale
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
      }
    }
  }
`;

const ORDERS_QUERY = `#graphql
  query ShopifyPreviewOrders($first: Int!) {
    orders(first: $first, sortKey: PROCESSED_AT, reverse: true) {
      nodes {
        id
        name
        email
        phone
        displayFinancialStatus
        displayFulfillmentStatus
        createdAt
        updatedAt
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
        customer {
          displayName
          firstName
          lastName
          email
          phone
        }
        shippingAddress {
          name
          phone
          address1
          address2
          city
          province
          zip
          country
        }
        billingAddress {
          name
          phone
          address1
          address2
          city
          province
          zip
          country
        }
        lineItems(first: 20) {
          nodes {
            title
            quantity
            sku
            variantTitle
            variant {
              id
              image {
                url
                altText
              }
              product {
                id
                featuredImage {
                  url
                  altText
                }
                images(first: 1) {
                  nodes {
                    url
                    altText
                  }
                }
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
      }
    }
  }
`;

const ORDERS_QUERY_RESTRICTED = `#graphql
  query ShopifyPreviewOrdersRestricted($first: Int!) {
    orders(first: $first, sortKey: PROCESSED_AT, reverse: true) {
      nodes {
        id
        name
        displayFinancialStatus
        displayFulfillmentStatus
        createdAt
        updatedAt
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
        lineItems(first: 20) {
          nodes {
            title
            quantity
            sku
            variantTitle
            variant {
              id
              image {
                url
                altText
              }
              product {
                id
                featuredImage {
                  url
                  altText
                }
                images(first: 1) {
                  nodes {
                    url
                    altText
                  }
                }
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
      }
    }
  }
`;

async function shopifyGraphQL(query: string, variables: Record<string, unknown> = {}) {
  if (!shopDomain || !accessToken) {
    const error = new Error('Missing Shopify configuration. Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN.');
    (error as any).code = 'SHOPIFY_CONFIG_MISSING';
    throw error;
  }

  const response = await fetch(`https://${shopDomain}/admin/api/${shopifyApiVersion}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });

  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.errors) {
    const error = new Error(`Shopify GraphQL request failed with status ${response.status}`);
    (error as any).status = response.status;
    (error as any).details = json.errors || json;
    throw error;
  }

  return json;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'GET') {
    return jsonResponse({ ok: false, message: 'Method not allowed' }, 405);
  }

  if (!shopDomain || !accessToken) {
    return jsonResponse({
      ok: false,
      message: 'Shopify is not configured.',
      required: ['SHOPIFY_SHOP_DOMAIN', 'SHOPIFY_ADMIN_ACCESS_TOKEN'],
      format: 'JSON via Shopify GraphQL Admin API',
      canFetch: [
        'shop { id name email myshopifyDomain currencyCode primaryDomain { host url } }',
        'products(first: N) { nodes { id title handle vendor productType status tags createdAt updatedAt options variants images } pageInfo }',
        'orders(first: N) { nodes { id name displayFinancialStatus displayFulfillmentStatus createdAt updatedAt totalPriceSet lineItems } pageInfo }',
      ],
      note: 'Provide the store domain and a valid Admin API access token before retrying.',
    }, 400);
  }

  const url = new URL(req.url);
  const productsFirst = parsePreviewLimit(url.searchParams.get('productsFirst'), 5);
  const ordersFirst = parsePreviewLimit(url.searchParams.get('ordersFirst'), 5);
  const includeCustomerDetails = parseBoolean(url.searchParams.get('includeCustomerDetails'), includeCustomerDetailsByDefault);

  try {
    const [shopResult, productsResult] = await Promise.all([
      shopifyGraphQL(SHOP_QUERY),
      shopifyGraphQL(PRODUCTS_QUERY, { first: productsFirst }),
    ]);

    let ordersResult;
    let restricted = false;
    if (includeCustomerDetails) {
      try {
        ordersResult = await shopifyGraphQL(ORDERS_QUERY, { first: ordersFirst });
      } catch (error) {
        const details = (error as any)?.details || [];
        const accessDenied = Array.isArray(details)
          && details.some((entry: any) => String(entry?.extensions?.code || '').toUpperCase() === 'ACCESS_DENIED');
        if (!accessDenied) {
          throw error;
        }

        restricted = true;
        ordersResult = await shopifyGraphQL(ORDERS_QUERY_RESTRICTED, { first: ordersFirst });
      }
    } else {
      restricted = true;
      ordersResult = await shopifyGraphQL(ORDERS_QUERY_RESTRICTED, { first: ordersFirst });
    }

    return jsonResponse({
      ok: true,
      format: 'json',
      source: 'shopify-admin-graphql',
      shop: mapShopifyShop(shopResult.data.shop),
      products: (productsResult.data.products?.nodes || []).map(mapShopifyProduct),
      orders: (ordersResult.data.orders?.nodes || []).map(mapShopifyOrder),
      restricted,
      includeCustomerDetails,
      pageInfo: {
        products: productsResult.data.products?.pageInfo || null,
        orders: ordersResult.data.orders?.pageInfo || null,
      },
      cachedAt: new Date().toISOString(),
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      message: (error as Error).message,
      code: (error as any).code || null,
      details: (error as any).details || null,
    }, (error as any).status || 502);
  }
});