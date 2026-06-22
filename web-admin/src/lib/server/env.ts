export const BRAND_BG = '#f7e6e6';
export const BRAND_FG = '#8c2131';

const cleanEnv = (value: unknown) => String(value || '')
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\\n$/g, '')
  .replace(/\n$/g, '');

export const SUPABASE_URL = String(
  cleanEnv(process.env.SUPABASE_URL)
  || cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL)
  || cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_URL)
  || ''
).trim();
export const SUPABASE_SERVICE_ROLE_KEY = cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
export const SUPABASE_ANON_KEY = String(
  cleanEnv(process.env.SUPABASE_ANON_KEY)
  || cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  || cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)
  || ''
).trim();

export const SUPABASE_STATE_TABLE = String(process.env.SUPABASE_STATE_TABLE || 'indubindu_app_state').trim();
export const SHOPIFY_CACHE_STATE_ID = String(
  process.env.SUPABASE_SHOPIFY_CACHE_ID
  || process.env.NEXT_PUBLIC_SUPABASE_SHOPIFY_CACHE_ID
  || process.env.EXPO_PUBLIC_SUPABASE_SHOPIFY_CACHE_ID
  || 'shopify-cache'
).trim();

// Production now runs on a single Supabase state row.
export const FACTORY_STATE_ID = SHOPIFY_CACHE_STATE_ID;

export const FIREBASE_SERVICE_ACCOUNT_JSON = String(
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON || ''
).trim();

export const FIREBASE_PROJECT_ID = String(
  process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || ''
).trim();

export const FIREBASE_API_KEY = String(
  process.env.FIREBASE_API_KEY
  || process.env.NEXT_PUBLIC_FIREBASE_API_KEY
  || process.env.EXPO_PUBLIC_FIREBASE_API_KEY
  || ''
).trim();

export const FIREBASE_CLIENT_EMAIL = String(process.env.FIREBASE_CLIENT_EMAIL || '').trim();

export const FIREBASE_PRIVATE_KEY = String(process.env.FIREBASE_PRIVATE_KEY || '').trim();

const toBool = (value: string | undefined, defaultValue: boolean) => {
  if (value === undefined || value === '') return defaultValue;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

export const WEB_ADMIN_AUTH_REQUIRED = toBool(
  process.env.WEB_ADMIN_AUTH_REQUIRED,
  process.env.NODE_ENV === 'production'
);

export const WEB_ADMIN_ALLOW_DEV_ROLE_HEADER = toBool(
  process.env.WEB_ADMIN_ALLOW_DEV_ROLE_HEADER,
  process.env.NODE_ENV !== 'production'
);

export const WEB_ADMIN_DEFAULT_ROLE = String(
  process.env.WEB_ADMIN_DEFAULT_ROLE || 'manager'
).trim().toLowerCase();

export const WEB_ADMIN_DEV_ROLE_HEADER = String(
  process.env.WEB_ADMIN_DEV_ROLE_HEADER || 'x-indubindu-role'
).trim().toLowerCase();

export const WEB_ADMIN_API_KEY = String(process.env.WEB_ADMIN_API_KEY || '').trim();

export const CRON_SECRET = String(process.env.CRON_SECRET || '').trim();

export const WEB_ADMIN_SESSION_SECRET = String(
  process.env.WEB_ADMIN_SESSION_SECRET
  || WEB_ADMIN_API_KEY
  || SUPABASE_SERVICE_ROLE_KEY
  || 'indubindu-web-admin-session-secret'
).trim();

export const WEB_ADMIN_SESSION_COOKIE_NAME = String(
  process.env.WEB_ADMIN_SESSION_COOKIE_NAME || 'indubindu_web_session'
).trim();

// Default 30 days so admins/managers stay logged in across days (the cookie is a stateless,
// HMAC-signed token kept in the browser). Was 12h, which logged everyone out overnight. The
// session is per-browser and independent, so multiple people can be signed in at once.
// Override with WEB_ADMIN_SESSION_TTL_HOURS if a shorter window is ever wanted.
export const WEB_ADMIN_SESSION_TTL_HOURS = Math.max(
  1,
  Number(process.env.WEB_ADMIN_SESSION_TTL_HOURS || 24 * 30)
);

export const SHOPIFY_PREVIEW_URL = String(
  cleanEnv(process.env.SHOPIFY_PREVIEW_URL)
  || (SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/shopify-preview` : '')
).trim();

export const SHOPIFY_SHOP_DOMAIN = String(process.env.SHOPIFY_SHOP_DOMAIN || '').trim();

export const SHOPIFY_ADMIN_ACCESS_TOKEN = String(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || '').trim();

export const SHOPIFY_API_VERSION = String(process.env.SHOPIFY_API_VERSION || '2026-01').trim();

export const SHOPIFY_CREDENTIALS_TABLE = String(
  process.env.SHOPIFY_CREDENTIALS_TABLE || 'indubindu_shopify_credentials'
).trim();

export const SHOPIFY_SYNC_FROM_PREVIEW = toBool(
  process.env.SHOPIFY_SYNC_FROM_PREVIEW,
  true
);

export const SHOPIFY_INCLUDE_CUSTOMER_DETAILS = toBool(
  process.env.SHOPIFY_INCLUDE_CUSTOMER_DETAILS,
  false
);

export const SHOPIFY_SYNC_INTERVAL_MS = Math.max(
  10_000,
  Number(process.env.SHOPIFY_SYNC_INTERVAL_MS || 60_000)
);

export const SHOPIFY_LOOKBACK_DAYS = Math.max(
  1,
  Number(process.env.SHOPIFY_LOOKBACK_DAYS || 120)
);

// Shopify "Fabrics" collection (product type "FABRIC LENGTHS"). Fabric master codes are the trailing
// number of the F001F-series product title (e.g. "...Per Meter - F001F3082" -> 3082). Used by the
// fabric-collection sync (manual button + nightly cron) to mirror new fabrics into indubindu_fabrics.
export const FABRIC_COLLECTION_ID = String(process.env.FABRIC_COLLECTION_ID || '33189953639').trim();

export const SHOPIFY_PREVIEW_ORDERS_FIRST = Math.max(
  10,
  Math.min(10000, Number(process.env.SHOPIFY_PREVIEW_ORDERS_FIRST || 100))
);

export const SHOPIFY_PREVIEW_PRODUCTS_FIRST = Math.max(
  5,
  Math.min(250, Number(process.env.SHOPIFY_PREVIEW_PRODUCTS_FIRST || 40))
);

export const SHOPIFY_EXCLUDE_TERMINAL_ORDERS = toBool(
  process.env.SHOPIFY_EXCLUDE_TERMINAL_ORDERS,
  false
);
