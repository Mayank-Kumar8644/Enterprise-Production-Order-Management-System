#!/usr/bin/env node

const seedToken = process.env.SHOPIFY_SEED_TOKEN || process.env.EXPO_PUBLIC_SHOPIFY_SEED_TOKEN || '';
const seedUrl = process.env.SHOPIFY_SEED_URL || 'https://ovlujsaqjzzvygwzogyw.supabase.co/functions/v1/shopify-seed';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const flag = args.find((entry) => entry === `--${name}` || entry.startsWith(`--${name}=`));
  if (!flag) return fallback;
  if (flag.includes('=')) return flag.split('=').slice(1).join('=');
  const next = args[args.indexOf(flag) + 1];
  return next && !next.startsWith('--') ? next : fallback;
};

const productCount = Number.parseInt(getArg('products', '4'), 10) || 4;
const orderCount = Number.parseInt(getArg('orders', '3'), 10) || 3;
const batchLabel = String(getArg('batch', `seed-${Date.now().toString(36)}`)).replace(/[^a-zA-Z0-9-_]/g, '-');
const source = String(getArg('source', 'local')).trim().toLowerCase();

if (!seedToken) {
  console.error('Missing SHOPIFY_SEED_TOKEN. Set it in the environment before running the seeder.');
  process.exit(1);
}

const main = async () => {
  const url = new URL(seedUrl);
  url.searchParams.set('products', String(productCount));
  url.searchParams.set('orders', String(orderCount));
  url.searchParams.set('batch', batchLabel);
  url.searchParams.set('source', source || 'local');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'x-seed-token': seedToken,
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.ok) {
    throw new Error(`Seeding failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  console.log(JSON.stringify(payload, null, 2));
};

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});