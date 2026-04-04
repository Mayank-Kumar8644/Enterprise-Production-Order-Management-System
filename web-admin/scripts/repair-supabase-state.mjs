#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import process from 'process';
import { createClient } from '@supabase/supabase-js';

function getArg(name, fallback = '') {
  const prefix = `--${name}=`;
  const direct = process.argv.find((entry) => entry === `--${name}` || entry.startsWith(prefix));
  if (!direct) return fallback;
  if (direct.startsWith(prefix)) return direct.slice(prefix.length) || fallback;
  const index = process.argv.indexOf(direct);
  const next = process.argv[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
}

function readEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const token = line.trim();
    if (!token || token.startsWith('#')) continue;
    const idx = token.indexOf('=');
    if (idx < 0) continue;
    const key = token.slice(0, idx).trim();
    let value = token.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function fromEnv(env, ...keys) {
  for (const key of keys) {
    const value = String(env[key] || '').trim();
    if (value) return value;
  }
  return '';
}

function unwrapPayload(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  if (raw.payload && typeof raw.payload === 'object') return raw.payload;
  return raw;
}

function normalizeState(raw) {
  const state = raw && typeof raw === 'object' ? raw : {};
  return {
    users: Array.isArray(state.users) ? state.users : [],
    inventory: Array.isArray(state.inventory) ? state.inventory : [],
    fabricInventory: Array.isArray(state.fabricInventory) ? state.fabricInventory : [],
    productFabricRules: Array.isArray(state.productFabricRules) ? state.productFabricRules : [],
    items: Array.isArray(state.items) ? state.items : [],
    orders: Array.isArray(state.orders) ? state.orders : [],
    notifications: Array.isArray(state.notifications) ? state.notifications : [],
    otps: state.otps && typeof state.otps === 'object' ? state.otps : {},
    shopifyInternalAudit:
      state.shopifyInternalAudit && typeof state.shopifyInternalAudit === 'object'
        ? state.shopifyInternalAudit
        : undefined,
  };
}

function isEffectivelyEmpty(state) {
  return state.users.length === 0
    && state.inventory.length === 0
    && state.fabricInventory.length === 0
    && state.productFabricRules.length === 0
    && state.items.length === 0
    && state.orders.length === 0;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

async function main() {
  const envFile = getArg('env', '.env.local');
  const envPath = path.resolve(process.cwd(), envFile);
  const fileEnv = readEnvFile(envPath);
  const mergedEnv = { ...fileEnv, ...process.env };

  const url = fromEnv(mergedEnv, 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_URL');
  const key = fromEnv(mergedEnv, 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_SUPABASE_ANON_KEY');
  const table = fromEnv(mergedEnv, 'SUPABASE_STATE_TABLE') || 'indubindu_app_state';
  const factoryId = fromEnv(mergedEnv, 'SUPABASE_FACTORY_STATE_ID', 'NEXT_PUBLIC_SUPABASE_FACTORY_STATE_ID', 'EXPO_PUBLIC_SUPABASE_FACTORY_STATE_ID') || 'factory';
  const shopifyId = fromEnv(mergedEnv, 'SUPABASE_SHOPIFY_CACHE_ID', 'NEXT_PUBLIC_SUPABASE_SHOPIFY_CACHE_ID', 'EXPO_PUBLIC_SUPABASE_SHOPIFY_CACHE_ID') || 'shopify-cache';

  if (!url || !key) {
    throw new Error('Missing Supabase credentials. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY).');
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });

  const { data: rows, error } = await supabase
    .from(table)
    .select('id,payload')
    .in('id', [factoryId, shopifyId]);

  if (error) {
    throw new Error(`Failed to read state rows: ${error.message}`);
  }

  const rowById = new Map((rows || []).map((row) => [String(row.id), row]));
  const factoryRow = rowById.get(factoryId);
  const shopifyRow = rowById.get(shopifyId);

  let factoryState = normalizeState(unwrapPayload(factoryRow?.payload));
  let shopifyState = normalizeState(unwrapPayload(shopifyRow?.payload));

  if (isEffectivelyEmpty(factoryState) && !isEffectivelyEmpty(shopifyState)) {
    factoryState = clone(shopifyState);
  }

  if (isEffectivelyEmpty(factoryState)) {
    throw new Error('Factory state is empty. Cannot repair shopify-cache without a source dataset.');
  }

  let changedFactory = false;
  let changedShopify = false;

  if (isEffectivelyEmpty(shopifyState)) {
    shopifyState = clone(factoryState);
    changedShopify = true;
  }

  const teamMismatch = JSON.stringify(shopifyState.users) !== JSON.stringify(factoryState.users);
  if (teamMismatch) {
    shopifyState.users = clone(factoryState.users);
    changedShopify = true;
  }

  if (!factoryRow) {
    changedFactory = true;
  }
  if (!shopifyRow) {
    changedShopify = true;
  }

  const upserts = [];
  if (changedFactory) {
    upserts.push({ id: factoryId, payload: factoryState, updated_at: new Date().toISOString() });
  }
  if (changedShopify) {
    upserts.push({ id: shopifyId, payload: shopifyState, updated_at: new Date().toISOString() });
  }

  if (upserts.length) {
    const { error: upsertError } = await supabase
      .from(table)
      .upsert(upserts, { onConflict: 'id' });

    if (upsertError) {
      throw new Error(`Failed to write repaired state: ${upsertError.message}`);
    }
  }

  console.log(JSON.stringify({
    ok: true,
    table,
    factoryId,
    shopifyId,
    changedFactory,
    changedShopify,
    factoryCounts: {
      users: factoryState.users.length,
      orders: factoryState.orders.length,
      items: factoryState.items.length,
    },
    shopifyCounts: {
      users: shopifyState.users.length,
      orders: shopifyState.orders.length,
      items: shopifyState.items.length,
    },
  }, null, 2));
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
