type ShopifyShop = {
  id: string;
  name: string;
  email: string;
  myshopifyDomain: string;
  currencyCode: string;
  primaryDomain: unknown;
};

type ShopifyCredentialRow = {
  id?: number;
  shop_domain?: string;
  client_id?: string;
  client_secret?: string;
  refresh_token?: string;
  admin_access_token?: string;
  api_version?: string;
  token_created_at?: string;
};

type ResolvedShopifyCredentials = {
  rowId: number | null;
  shopDomain: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  accessToken: string;
  apiVersion: string;
  tokenCreatedAt: string | null;
  source: 'supabase' | 'env';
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

const supabaseUrl = String(Deno.env.get('SUPABASE_URL') || '').trim().replace(/\/+$/, '');

// Resolve a Supabase secret/service key that survives revocation of the Legacy HS256 signing key.
// Preference order:
//   1. SERVICE_ROLE_SECRET_KEY  - a custom (non-reserved) secret you set to the new `sb_secret_...` key.
//   2. SUPABASE_SECRET_KEYS      - reserved dict Supabase auto-provides with the new secret API keys.
//   3. SUPABASE_SERVICE_ROLE_KEY - DEPRECATED legacy key (auto-injected; dies when Legacy HS256 is revoked).
// The legacy fallback keeps this working today; set (1) and redeploy before revoking HS256.
const resolveSupabaseSecretKey = (): string => {
  const explicit = String(Deno.env.get('SERVICE_ROLE_SECRET_KEY') || '').trim();
  if (explicit) return explicit;

  const raw = String(Deno.env.get('SUPABASE_SECRET_KEYS') || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const values: string[] = [];
      const push = (v: unknown) => {
        if (typeof v === 'string') values.push(v);
        else if (v && typeof v === 'object') {
          const o = v as Record<string, unknown>;
          [o.api_key, o.secret, o.key, o.value].forEach((x) => { if (typeof x === 'string') values.push(x); });
        }
      };
      if (Array.isArray(parsed)) parsed.forEach(push);
      else if (parsed && typeof parsed === 'object') Object.values(parsed).forEach(push);
      const trimmed = values.map((x) => String(x || '').trim()).filter(Boolean);
      return trimmed.find((x) => x.startsWith('sb_secret_')) || trimmed[0] || '';
    } catch { /* not JSON — ignore and fall through */ }
  }

  return String(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '').trim();
};
const supabaseServiceKey = resolveSupabaseSecretKey();
const credentialsTable = String(Deno.env.get('SHOPIFY_CREDENTIALS_TABLE') || 'indubindu_shopify_credentials').trim();
const envShopifyApiVersion = Deno.env.get('SHOPIFY_API_VERSION')?.trim() || '2026-01';
const envShopDomain = normalizeDomain(Deno.env.get('SHOPIFY_SHOP_DOMAIN'));
const envClientId = String(Deno.env.get('SHOPIFY_CLIENT_ID') || '').trim();
const envClientSecret = String(Deno.env.get('SHOPIFY_CLIENT_SECRET') || '').trim();
const envRefreshToken = String(Deno.env.get('SHOPIFY_REFRESH_TOKEN') || '').trim();
const envAccessToken = Deno.env.get('SHOPIFY_ADMIN_ACCESS_TOKEN')?.trim() || '';
const tokenMaxAgeHours = Math.max(1, Number.parseInt(String(Deno.env.get('SHOPIFY_TOKEN_MAX_AGE_HOURS') || '24').trim(), 10) || 24);
const shopifyTokenAutoRefresh = !['0', 'false', 'no', 'off'].includes(String(Deno.env.get('SHOPIFY_TOKEN_AUTO_REFRESH') || '').trim().toLowerCase());
const includeCustomerDetailsByDefault = String(Deno.env.get('SHOPIFY_INCLUDE_CUSTOMER_DETAILS') || '').trim() === '1';

function normalizeDomain(value: string | undefined) {
  return String(value || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function parsePreviewLimit(value: string | null, fallback: number, maxLimit = 250) {
  const nextValue = Number.parseInt(value || '', 10);
  if (!Number.isFinite(nextValue) || nextValue <= 0) return fallback;
  return Math.min(nextValue, maxLimit);
}

function parsePreviewLookbackDays(value: string | null, fallback: number) {
  const nextValue = Number.parseInt(value || '', 10);
  if (!Number.isFinite(nextValue) || nextValue <= 0) return fallback;
  return Math.min(nextValue, 3650);
}

function normalizeSearchToken(value: string | null) {
  const token = String(value || '').trim();
  if (!token) return '';
  return token.replace(/^O-/i, '').replace(/^#/, '').trim();
}

function parseBoolean(value: string | null, fallback: boolean) {
  if (value == null) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function calculateTokenAgeHours(tokenCreatedAt: string | null) {
  if (!tokenCreatedAt) return null;
  const stamp = new Date(tokenCreatedAt).getTime();
  if (!Number.isFinite(stamp)) return null;
  return Math.max(0, Math.floor((Date.now() - stamp) / (1000 * 60 * 60)));
}

async function fetchLatestSupabaseCredentials(): Promise<ShopifyCredentialRow | null> {
  if (!supabaseUrl || !supabaseServiceKey || !credentialsTable) return null;

  const endpoint = `${supabaseUrl}/rest/v1/${encodeURIComponent(credentialsTable)}?select=*&is_active=eq.true&order=updated_at.desc,id.desc&limit=1`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    const payload = await response.text().catch(() => '');
    const error = new Error(`Could not read Shopify credentials from Supabase (${response.status}).`);
    (error as any).status = response.status;
    (error as any).details = payload;
    throw error;
  }

  const rows = await response.json().catch(() => []);
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return (rows[0] || null) as ShopifyCredentialRow | null;
}

async function resolveShopifyCredentials(): Promise<ResolvedShopifyCredentials | null> {
  const candidates = await resolveShopifyCredentialCandidates();
  return candidates[0] || null;
}

async function resolveShopifyCredentialCandidates(): Promise<ResolvedShopifyCredentials[]> {
  const candidates: ResolvedShopifyCredentials[] = [];
  const row = await fetchLatestSupabaseCredentials().catch(() => null);
  const rowId = Number.isFinite(Number(row?.id)) ? Number(row?.id) : null;
  const tableDomain = normalizeDomain(row?.shop_domain);
  const tableClientId = String(row?.client_id || '').trim();
  const tableClientSecret = String(row?.client_secret || '').trim();
  const tableRefreshToken = String(row?.refresh_token || '').trim();
  const tableToken = String(row?.admin_access_token || '').trim();
  const tableApiVersion = String(row?.api_version || '').trim() || envShopifyApiVersion;

  if (tableDomain && tableToken) {
    candidates.push({
      rowId,
      shopDomain: tableDomain,
      clientId: tableClientId || envClientId,
      clientSecret: tableClientSecret || envClientSecret,
      refreshToken: tableRefreshToken || envRefreshToken,
      accessToken: tableToken,
      apiVersion: tableApiVersion,
      tokenCreatedAt: row?.token_created_at ? String(row.token_created_at) : null,
      source: 'supabase',
    });
  }

  if (envShopDomain && envAccessToken) {
    const isDuplicate = candidates.some((candidate) => (
      candidate.shopDomain === envShopDomain && candidate.accessToken === envAccessToken
    ));
    if (!isDuplicate) {
      candidates.push({
        rowId: null,
        shopDomain: envShopDomain,
        clientId: envClientId,
        clientSecret: envClientSecret,
        refreshToken: envRefreshToken,
        accessToken: envAccessToken,
        apiVersion: envShopifyApiVersion,
        tokenCreatedAt: null,
        source: 'env',
      });
    }
  }

  return candidates;
}

const canAutoRefreshCredential = (candidate: ResolvedShopifyCredentials) => (
  !!candidate.shopDomain
  && !!candidate.clientId
  && !!candidate.clientSecret
);

const tokenNeedsRefresh = (candidate: ResolvedShopifyCredentials) => {
  const ageHours = calculateTokenAgeHours(candidate.tokenCreatedAt);
  if (ageHours == null) return false;
  return ageHours >= tokenMaxAgeHours;
};

async function persistRefreshedCredential(candidate: ResolvedShopifyCredentials): Promise<ResolvedShopifyCredentials> {
  if (!supabaseUrl || !supabaseServiceKey || !credentialsTable) return candidate;

  const nowIso = new Date().toISOString();
  const payload = {
    shop_domain: candidate.shopDomain,
    admin_access_token: candidate.accessToken,
    api_version: candidate.apiVersion || envShopifyApiVersion,
    token_created_at: nowIso,
    is_active: true,
    updated_at: nowIso,
  };

  const baseHeaders = {
    apikey: supabaseServiceKey,
    Authorization: `Bearer ${supabaseServiceKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  if (candidate.source === 'supabase' && candidate.rowId != null) {
    const patchEndpoint = `${supabaseUrl}/rest/v1/${encodeURIComponent(credentialsTable)}?id=eq.${candidate.rowId}`;
    const patchResponse = await fetch(patchEndpoint, {
      method: 'PATCH',
      headers: {
        ...baseHeaders,
        Prefer: 'return=representation',
      },
      body: JSON.stringify(payload),
    });

    if (patchResponse.ok) {
      return {
        ...candidate,
        tokenCreatedAt: nowIso,
      };
    }
  }

  const insertResponse = await fetch(`${supabaseUrl}/rest/v1/${encodeURIComponent(credentialsTable)}`, {
    method: 'POST',
    headers: {
      ...baseHeaders,
      Prefer: 'return=representation',
    },
    body: JSON.stringify(payload),
  });

  if (!insertResponse.ok) {
    const details = await insertResponse.text().catch(() => '');
    const error = new Error(`Could not persist refreshed Shopify credentials (${insertResponse.status}).`);
    (error as any).status = insertResponse.status;
    (error as any).details = details;
    throw error;
  }

  const rows = await insertResponse.json().catch(() => []);
  const firstRow = Array.isArray(rows) ? rows[0] : null;
  const persistedRowId = Number.isFinite(Number(firstRow?.id)) ? Number(firstRow?.id) : candidate.rowId;

  return {
    ...candidate,
    rowId: persistedRowId,
    source: 'supabase',
    tokenCreatedAt: nowIso,
  };
}

async function refreshCredential(candidate: ResolvedShopifyCredentials): Promise<ResolvedShopifyCredentials | null> {
  if (!canAutoRefreshCredential(candidate)) return null;

  const formBody = new URLSearchParams();
  formBody.set('grant_type', 'client_credentials');
  formBody.set('client_id', candidate.clientId);
  formBody.set('client_secret', candidate.clientSecret);

  const response = await fetch(`https://${candidate.shopDomain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: formBody.toString(),
  });

  const text = await response.text().catch(() => '');
  let payload: any = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text.slice(0, 300) };
  }

  if (!response.ok) {
    const error = new Error(`Shopify token mint failed (${response.status}).`);
    (error as any).status = response.status;
    (error as any).details = payload;
    throw error;
  }

  const nextToken = String(payload?.access_token || '').trim();
  if (!nextToken) {
    const error = new Error('Shopify token mint response did not include access_token.');
    (error as any).details = payload;
    throw error;
  }

  const refreshed = {
    ...candidate,
    accessToken: nextToken,
    tokenCreatedAt: new Date().toISOString(),
  };

  return await persistRefreshedCredential(refreshed);
}

async function maybeRefreshExpiredPrimaryCandidate(
  candidates: ResolvedShopifyCredentials[],
  forceRefresh: boolean
): Promise<ResolvedShopifyCredentials[]> {
  if (!shopifyTokenAutoRefresh || candidates.length === 0) return candidates;

  const primary = candidates[0];
  if (!forceRefresh && !tokenNeedsRefresh(primary)) return candidates;

  const refreshed = await refreshCredential(primary).catch(() => null);
  if (!refreshed) return candidates;

  const remaining = candidates.slice(1).filter((candidate) => !(
    candidate.shopDomain === refreshed.shopDomain && candidate.accessToken === refreshed.accessToken
  ));

  return [refreshed, ...remaining];
}

function isShopifyAuthFailure(error: unknown) {
  const status = Number((error as any)?.status || 0);
  if (status === 401 || status === 403) return true;

  const message = String((error as any)?.message || '').toLowerCase();
  const detailsRaw = (error as any)?.details;
  const details = typeof detailsRaw === 'string'
    ? detailsRaw.toLowerCase()
    : JSON.stringify(detailsRaw || '').toLowerCase();

  return [message, details].some((text) => (
    text.includes('invalid api key')
    || text.includes('access token')
    || text.includes('unrecognized login')
    || text.includes('wrong password')
    || text.includes('access denied')
    || text.includes('unauthorized')
  ));
}

function normalizeImageUrl(value: unknown): string | null {
  const next = String(value || '').trim();
  if (!next) return null;
  if (!/^https?:\/\//i.test(next)) return null;
  return next;
}

function parseMoneyNumber(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const token = String(value || '').trim();
  if (!token) return 0;
  const parsed = Number(token.replace(/[^0-9.-]+/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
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
    note: order.note || null,
    financialStatus: order.displayFinancialStatus,
    fulfillmentStatus: order.displayFulfillmentStatus,
    cancelledAt: order.cancelledAt || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    totalPriceSet: order.totalPriceSet || null,
    totalPrice: order.totalPriceSet?.shopMoney || null,
    orderValue: parseMoneyNumber(order.totalPriceSet?.shopMoney?.amount),
    metafields: (order.metafields?.nodes || order.metafields || []).map((entry: any) => ({
      namespace: String(entry?.namespace || '').trim() || undefined,
      key: String(entry?.key || '').trim(),
      value: String(entry?.value || '').trim(),
      type: String(entry?.type || '').trim() || undefined,
    })).filter((entry: any) => entry.key && entry.value),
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
      id: item.id,
      title: item.title,
      quantity: item.quantity,
      sku: item.sku,
      variantTitle: item.variantTitle,
      originalUnitPriceSet: item.originalUnitPriceSet || null,
      discountedUnitPriceSet: item.discountedUnitPriceSet || null,
      discountedTotalSet: item.discountedTotalSet || null,
      price: item.originalUnitPriceSet?.shopMoney?.amount || item.discountedUnitPriceSet?.shopMoney?.amount || item.variant?.price || null,
      currencyCode: item.originalUnitPriceSet?.shopMoney?.currencyCode || item.discountedUnitPriceSet?.shopMoney?.currencyCode || order.totalPriceSet?.shopMoney?.currencyCode || null,
      customAttributes: Array.isArray(item.customAttributes)
        ? item.customAttributes
          .map((attribute: any) => ({
            key: String(attribute?.key || '').trim(),
            value: String(attribute?.value || '').trim(),
          }))
          .filter((attribute: any) => attribute.key || attribute.value)
        : [],
      imageUrl: normalizeImageUrl(item.variant?.image?.url || item.variant?.product?.featuredImage?.url || item.variant?.product?.images?.nodes?.[0]?.url),
      altText: item.variant?.image?.altText || item.variant?.product?.featuredImage?.altText || null,
      productId: item.variant?.product?.id || null,
      variantId: item.variant?.id || null,
      productType: item.variant?.product?.productType || null,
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
  query ShopifyPreviewOrders($first: Int!, $query: String, $after: String, $lineItemsFirst: Int!) {
    orders(first: $first, query: $query, after: $after, sortKey: PROCESSED_AT, reverse: true) {
      nodes {
        id
        name
        email
        phone
        note
        displayFinancialStatus
        displayFulfillmentStatus
        cancelledAt
        createdAt
        updatedAt
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
        metafields(first: 30) {
          nodes {
            namespace
            key
            value
            type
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
        lineItems(first: $lineItemsFirst) {
          nodes {
              id
            title
            quantity
            sku
            variantTitle
            originalUnitPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            discountedUnitPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            discountedTotalSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            customAttributes {
              key
              value
            }
            variant {
              id
              image {
                url
                altText
              }
              product {
                id
                productType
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
        endCursor
      }
    }
  }
`;

const ORDERS_QUERY_RESTRICTED = `#graphql
  query ShopifyPreviewOrdersRestricted($first: Int!, $query: String, $after: String, $lineItemsFirst: Int!) {
    orders(first: $first, query: $query, after: $after, sortKey: PROCESSED_AT, reverse: true) {
      nodes {
        id
        name
        email
        phone
        note
        displayFinancialStatus
        displayFulfillmentStatus
        cancelledAt
        createdAt
        updatedAt
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
        shippingAddress {
          name
          phone
        }
        billingAddress {
          name
          phone
        }
        lineItems(first: $lineItemsFirst) {
          nodes {
            id
            title
            quantity
            sku
            variantTitle
            originalUnitPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            discountedUnitPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            discountedTotalSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            customAttributes {
              key
              value
            }
            variant {
              id
              image {
                url
                altText
              }
              product {
                id
                productType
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
        endCursor
      }
    }
  }
`;

const BULK_OPERATION_RUN_QUERY = `#graphql
  mutation ShopifyPreviewBulkRun($query: String!) {
    bulkOperationRunQuery(query: $query) {
      bulkOperation {
        id
        status
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const CURRENT_BULK_OPERATION_QUERY = `#graphql
  query ShopifyPreviewCurrentBulkOperation {
    currentBulkOperation {
      id
      status
      errorCode
      createdAt
      completedAt
      objectCount
      fileSize
      url
      partialDataUrl
    }
  }
`;

function bulkOrdersQuery(ordersQuery: string) {
  const safeQuery = JSON.stringify(ordersQuery || 'status:any');
  return `{
    orders(query: ${safeQuery}) {
      edges {
        node {
          id
          name
          email
          phone
          note
          displayFinancialStatus
          displayFulfillmentStatus
          cancelledAt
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
          lineItems {
            edges {
              node {
                id
                title
                quantity
                sku
                variantTitle
                originalUnitPriceSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                }
                discountedUnitPriceSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                }
                discountedTotalSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                }
                customAttributes {
                  key
                  value
                }
                variant {
                  id
                  image {
                    url
                    altText
                  }
                  product {
                    id
                    productType
                    featuredImage {
                      url
                      altText
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }`;
}

async function shopifyGraphQL(credentials: ResolvedShopifyCredentials, query: string, variables: Record<string, unknown> = {}) {
  if (!credentials.shopDomain || !credentials.accessToken) {
    const error = new Error('Missing Shopify configuration. Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN.');
    (error as any).code = 'SHOPIFY_CONFIG_MISSING';
    throw error;
  }

  const response = await fetch(`https://${credentials.shopDomain}/admin/api/${credentials.apiVersion}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': credentials.accessToken,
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

async function fetchOrdersWithPagination(
  candidate: ResolvedShopifyCredentials,
  query: string,
  ordersFirst: number,
  ordersQuery: string,
  ordersPageSize: number,
  lineItemsFirst: number,
) {
  const collectedNodes: any[] = [];
  let hasNextPage = true;
  let afterCursor: string | null = null;
  let lastPageInfo: any = null;
  let pageCount = 0;
  const maxPages = Math.max(20, Math.ceil(ordersFirst / 100) + 10);

  while (hasNextPage && collectedNodes.length < ordersFirst && pageCount < maxPages) {
    const batchSize = Math.min(Math.max(1, ordersPageSize), 100, ordersFirst - collectedNodes.length);
    const result = await shopifyGraphQL(candidate, query, {
      first: batchSize,
      query: ordersQuery || null,
      after: afterCursor,
      lineItemsFirst,
    });

    const nodes = result?.data?.orders?.nodes || [];
    const pageInfo = result?.data?.orders?.pageInfo || null;
    collectedNodes.push(...nodes);
    lastPageInfo = pageInfo;
    hasNextPage = !!pageInfo?.hasNextPage && !!pageInfo?.endCursor;
    afterCursor = pageInfo?.endCursor || null;
    pageCount += 1;

    if (!nodes.length) break;
  }

  return {
    nodes: collectedNodes.slice(0, ordersFirst),
    pageInfo: lastPageInfo,
  };
}

async function fetchPreviewPayloadForCandidate(
  candidate: ResolvedShopifyCredentials,
  productsFirst: number,
  ordersFirst: number,
  ordersQuery: string,
  includeCustomerDetails: boolean,
  includeProducts: boolean,
  ordersPageSize: number,
  lineItemsFirst: number,
) {
  const shopPromise = shopifyGraphQL(candidate, SHOP_QUERY);
  const productsPromise = includeProducts
    ? shopifyGraphQL(candidate, PRODUCTS_QUERY, { first: productsFirst })
    : Promise.resolve({ data: { products: { nodes: [], pageInfo: null } } });

  const [shopResult, productsResult] = await Promise.all([shopPromise, productsPromise]);

  let ordersData;
  let restricted = false;
  if (includeCustomerDetails) {
    try {
      ordersData = await fetchOrdersWithPagination(candidate, ORDERS_QUERY, ordersFirst, ordersQuery, ordersPageSize, lineItemsFirst);
    } catch (error) {
      const details = (error as any)?.details || [];
      const accessDenied = Array.isArray(details)
        && details.some((entry: any) => String(entry?.extensions?.code || '').toUpperCase() === 'ACCESS_DENIED');
      if (!accessDenied) {
        throw error;
      }

      restricted = true;
      ordersData = await fetchOrdersWithPagination(candidate, ORDERS_QUERY_RESTRICTED, ordersFirst, ordersQuery, ordersPageSize, lineItemsFirst);
    }
  } else {
    restricted = true;
    ordersData = await fetchOrdersWithPagination(candidate, ORDERS_QUERY_RESTRICTED, ordersFirst, ordersQuery, ordersPageSize, lineItemsFirst);
  }

  const ordersResult = {
    data: {
      orders: ordersData,
    },
  };

  return {
    shopResult,
    productsResult,
    ordersResult,
    restricted,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'GET') {
    return jsonResponse({ ok: false, message: 'Method not allowed' }, 405);
  }

  const url = new URL(req.url);
  const checkMode = parseBoolean(url.searchParams.get('check'), false);
  const bulkMode = String(url.searchParams.get('bulk') || '').trim().toLowerCase();
  const ensureFreshToken = parseBoolean(url.searchParams.get('ensureFreshToken'), true);
  const forceRefreshToken = parseBoolean(url.searchParams.get('forceRefreshToken'), false);
  const historyMode = parseBoolean(url.searchParams.get('history'), false);
  const includeProducts = parseBoolean(url.searchParams.get('includeProducts'), true);
  const productsFirst = parsePreviewLimit(url.searchParams.get('productsFirst'), 40, 100);
  const ordersFirst = parsePreviewLimit(url.searchParams.get('ordersFirst'), 5000, 10000);
  const ordersPageSize = parsePreviewLimit(url.searchParams.get('ordersPageSize'), historyMode ? 25 : 100, 100);
  const lineItemsFirst = parsePreviewLimit(url.searchParams.get('lineItemsFirst'), historyMode ? 10 : 250, 250);
  const lookbackDays = historyMode
    ? 3650
    : Math.max(3650, parsePreviewLookbackDays(url.searchParams.get('lookbackDays'), 3650));
  const excludeTerminal = parseBoolean(url.searchParams.get('excludeTerminal'), false);
  const activeOnly = historyMode ? false : parseBoolean(url.searchParams.get('activeOnly'), true);
  const includeCustomerDetails = historyMode
    ? true
    : parseBoolean(url.searchParams.get('includeCustomerDetails'), includeCustomerDetailsByDefault);
  const rawOrderQuery = String(url.searchParams.get('orderQuery') || '').trim();
  const searchToken = historyMode ? '' : normalizeSearchToken(url.searchParams.get('search'));

  const lookbackDate = new Date();
  lookbackDate.setDate(lookbackDate.getDate() - lookbackDays);
  const lookbackKey = lookbackDate.toISOString().slice(0, 10);
  const ordersQuery = rawOrderQuery
    || (searchToken
      ? `name:#${searchToken}`
      : (activeOnly ? 'status:open' : `created_at:>=${lookbackKey}`));

  let credentialCandidates = await resolveShopifyCredentialCandidates();
  if (ensureFreshToken) {
    credentialCandidates = await maybeRefreshExpiredPrimaryCandidate(credentialCandidates, forceRefreshToken);
  }
  const credentials = credentialCandidates[0] || null;

  if (checkMode) {
    if (!credentials) {
      return jsonResponse({
        ok: false,
        configured: false,
        message: 'Shopify credentials are missing in Supabase and env.',
        required: ['shop_domain', 'admin_access_token'],
        acceptedSources: ['public.indubindu_shopify_credentials (is_active=true latest row)', 'SHOPIFY_SHOP_DOMAIN + SHOPIFY_ADMIN_ACCESS_TOKEN env'],
      }, 400);
    }

    let refreshError: unknown = null;
    let tokenRefreshed = false;
    if (forceRefreshToken && credentials && shopifyTokenAutoRefresh) {
      const refreshedCandidate = await refreshCredential(credentials).catch((error) => {
        refreshError = error;
        return null;
      });
      if (refreshedCandidate) {
        credentialCandidates = [
          refreshedCandidate,
          ...credentialCandidates.slice(1).filter((candidate) => !(
            candidate.shopDomain === refreshedCandidate.shopDomain
            && candidate.accessToken === refreshedCandidate.accessToken
          )),
        ];
        tokenRefreshed = true;
      }
    }

    const checkedCredentials = credentialCandidates[0] || credentials;

    return jsonResponse({
      ok: true,
      configured: true,
      credentialSource: checkedCredentials.source,
      credentialSources: credentialCandidates.map((candidate) => candidate.source),
      shopDomain: checkedCredentials.shopDomain,
      apiVersion: checkedCredentials.apiVersion,
      tokenCreatedAt: checkedCredentials.tokenCreatedAt,
      tokenAgeHours: calculateTokenAgeHours(checkedCredentials.tokenCreatedAt),
      tokenMaxAgeHours,
      tokenNeedsRefresh: tokenNeedsRefresh(checkedCredentials),
      tokenRefreshed,
      tokenAutoRefreshEnabled: shopifyTokenAutoRefresh,
      tokenAutoRefreshConfigured: canAutoRefreshCredential(checkedCredentials),
      refreshError: refreshError ? {
        message: (refreshError as Error).message,
        status: Number((refreshError as any)?.status || 0) || null,
        details: (refreshError as any)?.details || null,
      } : null,
      checkedAt: new Date().toISOString(),
    });
  }

  if (!credentials) {
    return jsonResponse({
      ok: false,
      message: 'Shopify is not configured.',
      required: ['shop_domain', 'admin_access_token'],
      acceptedSources: ['public.indubindu_shopify_credentials (is_active=true latest row)', 'SHOPIFY_SHOP_DOMAIN + SHOPIFY_ADMIN_ACCESS_TOKEN env'],
      format: 'JSON via Shopify GraphQL Admin API',
      canFetch: [
        'shop { id name email myshopifyDomain currencyCode primaryDomain { host url } }',
        'products(first: N) { nodes { id title handle vendor productType status tags createdAt updatedAt options variants images } pageInfo }',
        'orders(first: N) { nodes { id name displayFinancialStatus displayFulfillmentStatus createdAt updatedAt totalPriceSet lineItems } pageInfo }',
      ],
      note: 'Store credentials in Supabase table for shared app/web behavior, or provide env fallback.',
    }, 400);
  }

  if (bulkMode === 'start' || bulkMode === 'status') {
    try {
      const candidate = credentials;
      if (bulkMode === 'status') {
        const result = await shopifyGraphQL(candidate, CURRENT_BULK_OPERATION_QUERY);
        return jsonResponse({
          ok: true,
          source: 'shopify-admin-graphql-bulk',
          bulkOperation: result?.data?.currentBulkOperation || null,
          checkedAt: new Date().toISOString(),
        });
      }

      const result = await shopifyGraphQL(candidate, BULK_OPERATION_RUN_QUERY, {
        query: bulkOrdersQuery(ordersQuery),
      });
      const payload = result?.data?.bulkOperationRunQuery || {};
      const userErrors = payload?.userErrors || [];
      if (Array.isArray(userErrors) && userErrors.length) {
        return jsonResponse({
          ok: false,
          source: 'shopify-admin-graphql-bulk',
          message: 'Shopify rejected the bulk operation.',
          userErrors,
        }, 409);
      }

      return jsonResponse({
        ok: true,
        source: 'shopify-admin-graphql-bulk',
        bulkOperation: payload?.bulkOperation || null,
        filters: {
          orderQuery: ordersQuery,
        },
        startedAt: new Date().toISOString(),
      });
    } catch (error) {
      return jsonResponse({
        ok: false,
        message: (error as Error).message,
        code: (error as any).code || null,
        details: (error as any).details || null,
      }, (error as any).status || 502);
    }
  }

  try {
    let lastError: unknown = null;

    for (let index = 0; index < credentialCandidates.length; index += 1) {
      let candidate = credentialCandidates[index];
      try {
        const {
          shopResult,
          productsResult,
          ordersResult,
          restricted,
        } = await fetchPreviewPayloadForCandidate(candidate, productsFirst, ordersFirst, ordersQuery, includeCustomerDetails, includeProducts, ordersPageSize, lineItemsFirst);

        const allOrders = (ordersResult.data.orders?.nodes || []).map(mapShopifyOrder);
        const orders = allOrders
          .filter((order: any) => String(order.createdAt || '').slice(0, 10) >= lookbackKey || !searchToken)
          .filter((order: any) => (excludeTerminal || activeOnly)
            ? !['FULFILLED', 'DELIVERED', 'CANCELLED'].includes(String(order.fulfillmentStatus || '').toUpperCase())
            : true);

        return jsonResponse({
          ok: true,
          format: 'json',
          source: 'shopify-admin-graphql',
          credentialSource: candidate.source,
          credentialSources: credentialCandidates.map((entry) => entry.source),
          tokenCreatedAt: candidate.tokenCreatedAt,
          tokenAgeHours: calculateTokenAgeHours(candidate.tokenCreatedAt),
          tokenMaxAgeHours,
          tokenAutoRefreshEnabled: shopifyTokenAutoRefresh,
          tokenAutoRefreshConfigured: canAutoRefreshCredential(candidate),
          shop: mapShopifyShop(shopResult.data.shop),
          products: (productsResult.data.products?.nodes || []).map(mapShopifyProduct),
          orders,
          filters: {
            lookbackDays,
            excludeTerminal,
            activeOnly,
            search: searchToken || null,
            orderQuery: rawOrderQuery || null,
          },
          restricted,
          includeCustomerDetails,
          pageInfo: {
            products: productsResult.data.products?.pageInfo || null,
            orders: ordersResult.data.orders?.pageInfo || null,
          },
          cachedAt: new Date().toISOString(),
        });
      } catch (error) {
        lastError = error;

        if (shopifyTokenAutoRefresh && isShopifyAuthFailure(error)) {
          const refreshedCandidate = await refreshCredential(candidate).catch(() => null);
          if (refreshedCandidate) {
            candidate = refreshedCandidate;
            try {
                const {
                  shopResult,
                  productsResult,
                  ordersResult,
                  restricted,
                } = await fetchPreviewPayloadForCandidate(candidate, productsFirst, ordersFirst, ordersQuery, includeCustomerDetails, includeProducts, ordersPageSize, lineItemsFirst);

              const allOrders = (ordersResult.data.orders?.nodes || []).map(mapShopifyOrder);
              const orders = allOrders
                .filter((order: any) => String(order.createdAt || '').slice(0, 10) >= lookbackKey || !searchToken)
                .filter((order: any) => (excludeTerminal || activeOnly)
                  ? !['FULFILLED', 'DELIVERED', 'CANCELLED'].includes(String(order.fulfillmentStatus || '').toUpperCase())
                  : true);

              return jsonResponse({
                ok: true,
                format: 'json',
                source: 'shopify-admin-graphql',
                credentialSource: candidate.source,
                credentialSources: credentialCandidates.map((entry) => entry.source),
                tokenCreatedAt: candidate.tokenCreatedAt,
                tokenAgeHours: calculateTokenAgeHours(candidate.tokenCreatedAt),
                tokenMaxAgeHours,
                tokenRefreshed: true,
                tokenAutoRefreshEnabled: shopifyTokenAutoRefresh,
                tokenAutoRefreshConfigured: canAutoRefreshCredential(candidate),
                shop: mapShopifyShop(shopResult.data.shop),
                products: (productsResult.data.products?.nodes || []).map(mapShopifyProduct),
                orders,
                filters: {
                  lookbackDays,
                  excludeTerminal,
                  activeOnly,
                  search: searchToken || null,
                  orderQuery: rawOrderQuery || null,
                },
                restricted,
                includeCustomerDetails,
                pageInfo: {
                  products: productsResult.data.products?.pageInfo || null,
                  orders: ordersResult.data.orders?.pageInfo || null,
                },
                cachedAt: new Date().toISOString(),
              });
            } catch (retryError) {
              lastError = retryError;
            }
          }
        }

        const hasNextCandidate = index < credentialCandidates.length - 1;
        if (!(hasNextCandidate && isShopifyAuthFailure(lastError))) {
          throw lastError;
        }
      }
    }

    throw (lastError || new Error('Could not fetch Shopify preview data.'));
  } catch (error) {
    return jsonResponse({
      ok: false,
      message: (error as Error).message,
      code: (error as any).code || null,
      details: (error as any).details || null,
    }, (error as any).status || 502);
  }
});
