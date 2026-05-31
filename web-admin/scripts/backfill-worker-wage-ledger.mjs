import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const loadEnvFile = (path) => {
  try {
    const content = readFileSync(path, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const key = match[1];
      if (process.env[key]) continue;
      process.env[key] = match[2].trim().replace(/^["']|["']$/g, '');
    }
  } catch {
    // Env file is optional when variables are already exported.
  }
};

loadEnvFile(resolve(process.cwd(), '.env.production.local'));

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Missing SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/SUPABASE_ANON_KEY');
}

const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });

const stageToRole = (stage) => {
  const normalized = String(stage || '').trim().toLowerCase();
  if (!normalized || ['readyforrework', 'inrework', 'rework'].includes(normalized)) return null;
  if (normalized.includes('cutting')) return 'cutting';
  if (normalized.includes('stitching')) return 'stitching';
  if (normalized.includes('qualitycheck') || normalized.includes('qc')) return 'qc';
  return null;
};

const istDateKey = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
};

const rateFor = (rates, role, productType) => {
  const normalizedType = String(productType || '').trim() || '__misc__';
  return Number(rates.get(`${role}__${normalizedType}`) ?? rates.get(`${role}____misc__`) ?? 0);
};

const hashEventId = (...parts) => createHash('md5').update(parts.join('|')).digest('hex');

const currentRollingWindowStart = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString();
};

const fetchAll = async (table, select, pageSize = 250, buildQuery = (query) => query) => {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const baseQuery = supabase
      .from(table)
      .select(select)
      .range(from, from + pageSize - 1);
    const { data, error } = await buildQuery(baseQuery);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...(data || []));
    if (rows.length && rows.length % 1000 === 0) {
      console.log(`Loaded ${rows.length} rows from ${table}...`);
    }
    if (!data || data.length < pageSize) break;
  }
  return rows;
};

const chunk = (rows, size) => {
  const chunks = [];
  for (let index = 0; index < rows.length; index += size) chunks.push(rows.slice(index, index + size));
  return chunks;
};

const main = async () => {
  console.log('Loading wage rates...');
  const rateRows = await fetchAll('indubindu_wages_rates', 'item_category, rate');
  const rates = new Map(rateRows.map((row) => [String(row.item_category || '').trim(), Number(row.rate || 0)]));

  console.log('Loading order item timelines...');
  const windowStart = currentRollingWindowStart();
  const items = await fetchAll(
    'indubindu_order_items',
    'id, order_id, order_number, product_type, raw, updated_at',
    250,
    (query) => query.gte('updated_at', windowStart).order('updated_at', { ascending: false })
  );
  console.log(`Found ${items.length} items to scan.`);

  const events = [];
  for (const item of items) {
    const timeline = Array.isArray(item.raw?.stageTimeline) ? item.raw.stageTimeline : [];
    for (const entry of timeline) {
      const role = stageToRole(entry?.stage);
      if (!role) continue;
      const workerId = Number(entry?.workerId || 0);
      const completedAt = String(entry?.completedAt || '').trim();
      if (!Number.isFinite(workerId) || workerId <= 0 || !completedAt) continue;
      const completedStamp = new Date(completedAt);
      if (Number.isNaN(completedStamp.getTime())) continue;
      const workDate = istDateKey(completedStamp);
      if (!workDate) continue;
      const productType = String(item.product_type || item.raw?.productType || '__misc__').trim() || '__misc__';
      const rate = rateFor(rates, role, productType);
      events.push({
        id: hashEventId(item.id, workerId, entry.stage, completedStamp.toISOString()),
        item_id: item.id,
        order_id: item.order_id,
        order_number: item.order_number,
        worker_id: workerId,
        worker_name: String(entry?.workerName || '').trim() || null,
        stage: String(entry?.stage || '').trim(),
        wage_role: role,
        product_type: productType,
        rate,
        earnings: rate,
        completed_at: completedStamp.toISOString(),
        work_date: workDate,
        updated_at: new Date().toISOString(),
      });
    }
  }

  console.log(`Rebuilt ${events.length} wage events.`);
  await supabase.from('indubindu_worker_wage_events').delete().neq('id', '__never__');
  await supabase.from('indubindu_worker_daily_wages').delete().gte('work_date', '1900-01-01');

  for (const [index, batch] of chunk(events, 500).entries()) {
    const { error } = await supabase
      .from('indubindu_worker_wage_events')
      .upsert(batch, { onConflict: 'id' });
    if (error) throw new Error(`event upsert batch ${index + 1}: ${error.message}`);
    console.log(`Upserted event batch ${index + 1}/${Math.ceil(events.length / 500)}`);
  }

  const daily = new Map();
  for (const event of events) {
    const key = `${event.worker_id}|${event.work_date}`;
    const row = daily.get(key) || { worker_id: event.worker_id, work_date: event.work_date, completed_items: 0, earnings: 0 };
    row.completed_items += 1;
    row.earnings += Number(event.earnings || 0);
    daily.set(key, row);
  }

  const dailyRows = Array.from(daily.values()).map((row) => ({
    ...row,
    updated_at: new Date().toISOString(),
  }));
  for (const [index, batch] of chunk(dailyRows, 500).entries()) {
    const { error } = await supabase
      .from('indubindu_worker_daily_wages')
      .upsert(batch, { onConflict: 'worker_id,work_date' });
    if (error) throw new Error(`daily upsert batch ${index + 1}: ${error.message}`);
    console.log(`Upserted daily batch ${index + 1}/${Math.ceil(dailyRows.length / 500)}`);
  }

  console.log(`Backfill complete: ${events.length} events, ${dailyRows.length} daily rows.`);
};

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
