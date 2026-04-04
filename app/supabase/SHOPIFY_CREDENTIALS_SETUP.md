# Shopify Credentials In Supabase

Store the Shopify credentials in Supabase (single source for app + web), then let `shopify-preview` read from that table.

## 0) Enable automatic 24h refresh (recommended)

Set these Supabase function secrets:

- `SHOPIFY_CLIENT_ID`
- `SHOPIFY_CLIENT_SECRET`
- `SHOPIFY_TOKEN_MAX_AGE_HOURS=24`
- `SHOPIFY_TOKEN_AUTO_REFRESH=1`

When enabled, `shopify-preview` checks token age and mints a new token via `grant_type=client_credentials` before use when older than max age.

## 1) Insert or rotate credentials

Run in Supabase SQL editor:

```sql
update public.indubindu_shopify_credentials
set is_active = false, updated_at = now()
where is_active = true;

insert into public.indubindu_shopify_credentials (
  shop_domain,
  client_id,
  client_secret,
  admin_access_token,
  webhook_secret,
  api_version,
  token_created_at,
  is_active,
  created_at,
  updated_at
) values (
  '<SHOPIFY_SHOP_DOMAIN>',
  '<SHOPIFY_CLIENT_ID>',
  '<SHOPIFY_CLIENT_SECRET>',
  '<SHOPIFY_ADMIN_ACCESS_TOKEN>',
  '<SHOPIFY_WEBHOOK_SECRET>',
  '<SHOPIFY_API_VERSION>',
  now(),
  true,
  now(),
  now()
);
```

## 2) Validate credential state

Call the edge function check mode:

```bash
curl "${SUPABASE_URL}/functions/v1/shopify-preview?check=1"
```

Expected fields include:
- `configured: true`
- `credentialSource: "supabase"`
- `tokenCreatedAt`
- `tokenAgeHours`

## 3) Fetch preview data (shared path)

Both app and web should use:

```text
${SUPABASE_URL}/functions/v1/shopify-preview
```

Optional query params:
- `productsFirst`
- `ordersFirst`
- `includeCustomerDetails`
- `ensureFreshToken` (default `1`)
