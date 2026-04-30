import { syncShopifyPreviewPayloadToNormalized } from '../src/lib/server/normalizedDb';
import { fetchShopifyPreviewPayload } from '../src/lib/server/state';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ORDER_LIMIT = 250;
const CHECKPOINT_FILE = process.env.INDUBINDU_BACKFILL_CHECKPOINT_FILE || resolve(process.cwd(), 'backfill-checkpoint.json');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchRange = async (from: Date, to: Date, depth = 0, attempt = 0): Promise<number> => {
  const rangeMs = to.getTime() - from.getTime();
  const query = `created_at:>=${from.toISOString()} created_at:<${to.toISOString()} status:any`;

  let payload: any = null;
  try {
    payload = await fetchShopifyPreviewPayload({
      orderQuery: query,
      includeProducts: false,
      includeCustomerDetails: true,
      history: true,
      ordersFirst: ORDER_LIMIT,
      ordersPageSize: 25,
      lineItemsFirst: 10,
      timeoutMs: 120000,
      allowSlowFallback: true,
    });
  } catch (error) {
    if (attempt < 2) {
      await sleep(1500 * (attempt + 1));
      return fetchRange(from, to, depth, attempt + 1);
    }
    if (rangeMs > 24 * 60 * 60 * 1000) {
      const middle = new Date(from.getTime() + Math.floor(rangeMs / 2));
      const left = await fetchRange(from, middle, depth + 1);
      const right = await fetchRange(middle, to, depth + 1);
      return left + right;
    }
    console.log(JSON.stringify({ from: from.toISOString(), to: to.toISOString(), status: 'error', depth, attempt, message: (error as Error).message }));
    return 0;
  }

  if (!payload || payload.ok === false) {
    if (rangeMs > 24 * 60 * 60 * 1000) {
      const middle = new Date(from.getTime() + Math.floor(rangeMs / 2));
      const left = await fetchRange(from, middle, depth + 1);
      const right = await fetchRange(middle, to, depth + 1);
      return left + right;
    }
    console.log(JSON.stringify({ from: from.toISOString(), to: to.toISOString(), status: 'failed', depth }));
    return 0;
  }

  const count = Array.isArray(payload.orders) ? payload.orders.length : 0;
  if (count >= ORDER_LIMIT && rangeMs > 6 * 60 * 60 * 1000) {
    const middle = new Date(from.getTime() + Math.floor(rangeMs / 2));
    const left = await fetchRange(from, middle, depth + 1);
    const right = await fetchRange(middle, to, depth + 1);
    return left + right;
  }

  if (count) await syncShopifyPreviewPayloadToNormalized(payload);
  console.log(JSON.stringify({ from: from.toISOString(), to: to.toISOString(), count, depth }));
  return count;
};

const run = async () => {
  const startArg = process.argv[2];
  const endArg = process.argv[3];
  let checkpointStart: Date | null = null;
  if (!startArg && existsSync(CHECKPOINT_FILE)) {
    try {
      const raw = JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf8'));
      const token = String(raw?.nextStart || '').trim();
      const stamp = new Date(token);
      if (!Number.isNaN(stamp.getTime())) checkpointStart = stamp;
    } catch {
      checkpointStart = null;
    }
  }
  const start = startArg ? new Date(startArg) : (checkpointStart || new Date('2020-01-01T00:00:00Z'));
  const end = endArg ? new Date(endArg) : new Date();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
    throw new Error('Usage: tsx scripts/backfill-normalized-history.ts [start-iso-date] [end-iso-date]');
  }
  let cursor = new Date(start);
  let total = 0;
  let windows = 0;

  while (cursor < end) {
    const next = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    const to = next < end ? next : end;
    const count = await fetchRange(cursor, to);
    total += count;
    windows += 1;
    console.log(JSON.stringify({ month: cursor.toISOString().slice(0, 7), count, total }));
    writeFileSync(CHECKPOINT_FILE, JSON.stringify({
      nextStart: next.toISOString(),
      lastCompletedMonth: cursor.toISOString().slice(0, 7),
      updatedAt: new Date().toISOString(),
      total,
    }, null, 2));

    cursor = next;
  }

  writeFileSync(CHECKPOINT_FILE, JSON.stringify({
    nextStart: end.toISOString(),
    completed: true,
    updatedAt: new Date().toISOString(),
    total,
  }, null, 2));
  console.log(JSON.stringify({ done: true, windows, total }));
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
