import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { fetchShopifyPreviewPayload } from '@/lib/server/state';
import { syncShopifyPreviewPayloadToNormalized } from '@/lib/server/normalizedDb';

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    
    // Webhook Signature Verification (Optional check, active only when secret is set)
    const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
    if (secret) {
      const hmacHeader = request.headers.get('X-Shopify-Hmac-Sha256') || request.headers.get('x-shopify-hmac-sha256');
      if (!hmacHeader) {
        return new Response('Missing signature header.', { status: 401 });
      }
      const hash = crypto
        .createHmac('sha256', secret)
        .update(rawBody, 'utf8')
        .digest('base64');
      const expected = Buffer.from(hash, 'utf8');
      const actual = Buffer.from(hmacHeader, 'utf8');
      if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
        return new Response('Invalid webhook signature.', { status: 401 });
      }
    } else {
      console.warn('[Shopify Webhook] SHOPIFY_WEBHOOK_SECRET is not configured. Webhook signature verification bypassed.');
    }

    const payload = JSON.parse(rawBody);
    const shopifyOrderId = payload?.id;

    if (!shopifyOrderId) {
      return new Response('Invalid payload: Missing order ID.', { status: 400 });
    }

    console.log(`[Shopify Webhook] Received update for order: ${shopifyOrderId} (${payload?.name})`);

    // Fetch the fresh, fully detailed order data from Shopify via GraphQL
    // This runs fast (< 1s) because it targets exactly one order by ID.
    const previewPayload = await fetchShopifyPreviewPayload({
      orderQuery: `id:${shopifyOrderId}`,
      timeoutMs: 10_000,
      allowSlowFallback: false,
      ordersFirst: 1,
      ordersPageSize: 1,
      includeCustomerDetails: true,
      excludeTerminal: false,
    });

    if (previewPayload && Array.isArray(previewPayload.orders) && previewPayload.orders.length > 0) {
      // Upsert the detailed order and its item details into Supabase
      const success = await syncShopifyPreviewPayloadToNormalized(previewPayload);
      if (success) {
        console.log(`[Shopify Webhook] Successfully synced order: ${shopifyOrderId}`);
        return new Response('Order synced successfully.', { status: 200 });
      } else {
        console.error(`[Shopify Webhook] Failed to write order: ${shopifyOrderId} to database.`);
        return new Response('Database upsert failed.', { status: 500 });
      }
    } else {
      console.warn(`[Shopify Webhook] Shopify GraphQL returned no orders matching id:${shopifyOrderId}.`);
      return new Response('No matching order found on Shopify.', { status: 404 });
    }
  } catch (error) {
    console.error('[Shopify Webhook Error]:', error);
    return new Response(`Error: ${(error as Error).message}`, { status: 500 });
  }
}
