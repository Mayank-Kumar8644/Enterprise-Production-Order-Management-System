import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { syncShopifyPreviewPayloadToNormalized } from '../src/lib/server/normalizedDb';
import { fetchShopifyPreviewPayload } from '../src/lib/server/state';

const ORDER_LIMIT = 250;
const MAX_ATTEMPTS = 6;
const MIN_SPLIT_RANGE_MS = 15 * 60 * 1000;
const DEFAULT_CONCURRENCY = 4;
const CHECKPOINT_FILE = process.env.INDUBINDU_PARALLEL_BACKFILL_CHECKPOINT_FILE
  || resolve(process.cwd(), 'backfill-parallel-checkpoint.json');

type RangeResult = {
  count: number;
  hadErrors: boolean;
};

type BackfillWindow = {
  key: string;
  from: string;
  to: string;
};

type Checkpoint = {
  completed: Record<string, { count: number; updatedAt: string }>;
};

const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const loadCheckpoint = (): Checkpoint => {
  if (!existsSync(CHECKPOINT_FILE)) return { completed: {} };
  try {
    const parsed = JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf8'));
    return {
      completed: parsed?.completed && typeof parsed.completed === 'object' ? parsed.completed : {},
    };
  } catch {
    return { completed: {} };
  }
};

const saveCheckpoint = (checkpoint: Checkpoint) => {
  writeFileSync(CHECKPOINT_FILE, JSON.stringify({
    ...checkpoint,
    updatedAt: new Date().toISOString(),
  }, null, 2));
};

const backfillWindows = (start: Date, end: Date): BackfillWindow[] => {
  const windows: BackfillWindow[] = [];
  let cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  if (cursor < start) cursor = new Date(start);

  while (cursor < end) {
    const windowStart = new Date(cursor);
    const nextDay = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate() + 1));
    const to = nextDay < end ? nextDay : end;
    windows.push({
      key: windowStart.toISOString().slice(0, 10),
      from: windowStart.toISOString(),
      to: to.toISOString(),
    });
    cursor = nextDay;
  }

  return windows;
};

const fetchRange = async (from: Date, to: Date, depth = 0, attempt = 0): Promise<RangeResult> => {
  const rangeMs = to.getTime() - from.getTime();
  const query = `created_at:>=${from.toISOString()} created_at:<${to.toISOString()} status:any`;

  let payload: any = null;
  try {
    payload = await fetchShopifyPreviewPayload({
      orderQuery: query,
      includeProducts: false,
      ordersFirst: ORDER_LIMIT,
      ordersPageSize: 100,
      lineItemsFirst: 100,
      includeCustomerDetails: true,
      timeoutMs: 60_000,
      allowSlowFallback: false,
    });
  } catch (error) {
    if (attempt < MAX_ATTEMPTS) {
      await sleep(1500 * (attempt + 1));
      return fetchRange(from, to, depth, attempt + 1);
    }
    if (rangeMs > MIN_SPLIT_RANGE_MS) return splitRange(from, to, depth);
    console.log(JSON.stringify({ from: from.toISOString(), to: to.toISOString(), status: 'error', depth, message: (error as Error).message }));
    return { count: 0, hadErrors: true };
  }

  if (!payload || payload.ok === false) {
    if (attempt < MAX_ATTEMPTS) {
      await sleep(2000 * (attempt + 1));
      return fetchRange(from, to, depth, attempt + 1);
    }
    if (rangeMs > MIN_SPLIT_RANGE_MS) return splitRange(from, to, depth);
    console.log(JSON.stringify({ from: from.toISOString(), to: to.toISOString(), status: 'failed', depth }));
    return { count: 0, hadErrors: true };
  }

  const count = Array.isArray(payload.orders) ? payload.orders.length : 0;
  const hasMorePages = !!payload?.pageInfo?.orders?.hasNextPage;
  if (count > 0 && (hasMorePages || count >= ORDER_LIMIT) && rangeMs > MIN_SPLIT_RANGE_MS) {
    return splitRange(from, to, depth);
  }

  if (count) await syncShopifyPreviewPayloadToNormalized(payload);
  console.log(JSON.stringify({ from: from.toISOString(), to: to.toISOString(), count, depth }));
  return { count, hadErrors: false };
};

const splitRange = async (from: Date, to: Date, depth: number): Promise<RangeResult> => {
  const middle = new Date(from.getTime() + Math.floor((to.getTime() - from.getTime()) / 2));
  const left = await fetchRange(from, middle, depth + 1);
  const right = await fetchRange(middle, to, depth + 1);
  return {
    count: left.count + right.count,
    hadErrors: left.hadErrors || right.hadErrors,
  };
};

const isWindowCompleted = (checkpoint: Checkpoint, window: BackfillWindow) => {
  return !!checkpoint.completed[window.key] || !!checkpoint.completed[window.key.slice(0, 7)];
};

const runWorker = async (id: number, queue: BackfillWindow[], checkpoint: Checkpoint) => {
  while (queue.length) {
    const window = queue.shift();
    if (!window) return;
    if (isWindowCompleted(checkpoint, window)) {
      console.log(JSON.stringify({ worker: id, window: window.key, status: 'skipped' }));
      continue;
    }

    const result = await fetchRange(new Date(window.from), new Date(window.to));
    if (result.hadErrors) {
      throw new Error(`Backfill window ${window.key} encountered fetch errors; refusing to mark completed.`);
    }

    checkpoint.completed[window.key] = {
      count: result.count,
      updatedAt: new Date().toISOString(),
    };
    saveCheckpoint(checkpoint);
    console.log(JSON.stringify({ worker: id, window: window.key, count: result.count, status: 'completed' }));
  }
};

const run = async () => {
  const start = new Date(process.argv[2] || '2016-01-01T00:00:00.000Z');
  const end = new Date(process.argv[3] || '2020-01-01T00:00:00.000Z');
  const concurrency = Math.max(1, Math.min(1000, Number.parseInt(process.argv[4] || String(DEFAULT_CONCURRENCY), 10) || DEFAULT_CONCURRENCY));

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
    throw new Error('Usage: tsx scripts/backfill-normalized-history-parallel.ts [start-iso-date] [end-iso-date] [concurrency]');
  }

  const checkpoint = loadCheckpoint();
  const windows = backfillWindows(start, end);
  const queue = windows.filter((window) => !isWindowCompleted(checkpoint, window));
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, (_, index) => runWorker(index + 1, queue, checkpoint)));

  const total = Object.entries(checkpoint.completed)
    .filter(([key]) => key >= start.toISOString().slice(0, 10) && key < end.toISOString().slice(0, 10))
    .reduce((sum, [, value]) => sum + Number(value.count || 0), 0);

  console.log(JSON.stringify({ done: true, windows: windows.length, total, checkpoint: CHECKPOINT_FILE }));
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
