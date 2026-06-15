import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { fetchShopifyPreviewPayload } from '@/lib/server/state';
import { syncShopifyPreviewPayloadToNormalized } from '@/lib/server/normalizedDb';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const syncOneShopifyOrderWithRetries = async (shopifyOrderId: string, attempts = 3) => {
  let lastError = '';
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const previewPayload = await fetchShopifyPreviewPayload({
        orderQuery: `id:${shopifyOrderId}`,
        timeoutMs: attempt === 1 ? 8_000 : 12_000,
        allowSlowFallback: false,
        ordersFirst: 1,
        ordersPageSize: 1,
        includeCustomerDetails: true,
        excludeTerminal: false,
      });

      if (!previewPayload || !Array.isArray(previewPayload.orders) || previewPayload.orders.length === 0) {
        lastError = `Shopify GraphQL returned no orders matching id:${shopifyOrderId}.`;
      } else if (await syncShopifyPreviewPayloadToNormalized(previewPayload)) {
        return { ok: true as const, attempts: attempt };
      } else {
        lastError = 'Database upsert returned false.';
      }
    } catch (error) {
      lastError = (error as Error).message || 'Unknown webhook sync error.';
    }
    if (attempt < attempts) await sleep(350 * attempt);
  }
  return { ok: false as const, error: lastError || 'Unable to sync order.' };
};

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

    // Fetch the fresh, fully detailed order data from Shopify via GraphQL and write it to Supabase.
    // Keep non-2xx on final failure so Shopify retries; bounded internal retries absorb transient
    // DO↔Supabase latency/deadlocks without causing an immediate webhook retry storm.
    const syncResult = await syncOneShopifyOrderWithRetries(String(shopifyOrderId));
    if (syncResult.ok) {
      console.log(`[Shopify Webhook] Successfully synced order: ${shopifyOrderId} after ${syncResult.attempts} attempt(s)`);
      return new Response('Order synced successfully.', { status: 200 });
    }

    console.error(`[Shopify Webhook] Failed to sync order ${shopifyOrderId}: ${syncResult.error}`);
    return new Response(`Order sync failed: ${syncResult.error}`, { status: 500 });
  } catch (error) {
    console.error('[Shopify Webhook Error]:', error);
    return new Response(`Error: ${(error as Error).message}`, { status: 500 });
  }
}
