#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

function parseEnvText(text) {
  const env = {};
  const lines = String(text || '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
  }
  return env;
}

async function loadEnvFile(filePath) {
  try {
    const text = await readFile(filePath, 'utf8');
    return parseEnvText(text);
  } catch {
    return {};
  }
}

function getArg(name, fallback = '') {
  const prefix = `--${name}=`;
  const token = process.argv.find((entry) => entry === `--${name}` || entry.startsWith(prefix));
  if (!token) return fallback;
  if (token.startsWith(prefix)) return token.slice(prefix.length) || fallback;
  const index = process.argv.indexOf(token);
  const next = process.argv[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
}

function normalizeShopDomain(value) {
  return String(value || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

async function shopifyFetch(baseUrl, accessToken, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
      ...(options.headers || {}),
    },
  });

  const text = await response.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 300) };
  }

  return { ok: response.ok, status: response.status, body };
}

async function runGraphQL(baseUrl, accessToken, query, variables = {}) {
  return shopifyFetch(baseUrl, accessToken, '/graphql.json', {
    method: 'POST',
    body: JSON.stringify({ query, variables }),
  });
}

async function listOrders(baseUrl, accessToken) {
  const output = [];
  let hasNextPage = true;
  let cursor = null;

  while (hasNextPage) {
    const query = `query Orders($first:Int!, $after:String) {\n  orders(first:$first, after:$after, sortKey:PROCESSED_AT, reverse:true) {\n    edges {\n      cursor\n      node { id name legacyResourceId }\n    }\n    pageInfo { hasNextPage endCursor }\n  }\n}`;

    const result = await runGraphQL(baseUrl, accessToken, query, {
      first: 100,
      after: cursor,
    });

    if (!result.ok) {
      throw new Error(`Failed to list orders (${result.status}): ${JSON.stringify(result.body)}`);
    }

    const errors = result.body?.errors;
    if (Array.isArray(errors) && errors.length) {
      throw new Error(`GraphQL list errors: ${JSON.stringify(errors)}`);
    }

    const connection = result.body?.data?.orders;
    const edges = Array.isArray(connection?.edges) ? connection.edges : [];
    for (const edge of edges) {
      if (edge?.node?.id) output.push(edge.node);
    }

    hasNextPage = !!connection?.pageInfo?.hasNextPage;
    cursor = connection?.pageInfo?.endCursor || null;

    if (output.length > 10000) {
      throw new Error('Too many orders; aborting to avoid accidental runaway operation.');
    }
  }

  return output;
}

async function deleteOneOrder(baseUrl, accessToken, order) {
  if (order.legacyResourceId) {
    const restDelete = await shopifyFetch(
      baseUrl,
      accessToken,
      `/orders/${order.legacyResourceId}.json`,
      { method: 'DELETE' }
    );

    if (restDelete.ok || restDelete.status === 404) {
      return { ok: true, method: 'rest', status: restDelete.status };
    }
  }

  const mutation = `mutation DeleteOrder($id: ID!) {\n  orderDelete(input: { id: $id }) {\n    deletedId\n    userErrors { field message }\n  }\n}`;

  const gqlDelete = await runGraphQL(baseUrl, accessToken, mutation, { id: order.id });

  if (!gqlDelete.ok) {
    return {
      ok: false,
      method: 'graphql',
      status: gqlDelete.status,
      details: gqlDelete.body,
    };
  }

  const userErrors = gqlDelete.body?.data?.orderDelete?.userErrors || [];
  if (Array.isArray(userErrors) && userErrors.length) {
    return {
      ok: false,
      method: 'graphql',
      status: 200,
      details: userErrors,
    };
  }

  return { ok: true, method: 'graphql', status: 200 };
}

async function main() {
  const envFromFile = await loadEnvFile(resolve(process.cwd(), getArg('envFile', '.env')));
  const domain = normalizeShopDomain(
    getArg('shop', process.env.SHOPIFY_SHOP_DOMAIN || envFromFile.SHOPIFY_SHOP_DOMAIN)
  );
  const accessToken = String(
    getArg('token', process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || envFromFile.SHOPIFY_ADMIN_ACCESS_TOKEN)
  ).trim();
  const version = String(
    getArg('version', process.env.SHOPIFY_API_VERSION || envFromFile.SHOPIFY_API_VERSION || '2026-01')
  ).trim() || '2026-01';

  if (!domain || !accessToken) {
    throw new Error('Missing Shopify credentials. Provide SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN.');
  }

  const confirm = String(getArg('confirm', 'no')).trim().toLowerCase();
  if (confirm !== 'yes') {
    throw new Error('Refusing destructive action. Re-run with --confirm=yes');
  }

  const baseUrl = `https://${domain}/admin/api/${version}`;

  const preflight = await shopifyFetch(baseUrl, accessToken, '/shop.json');
  if (!preflight.ok) {
    throw new Error(`Shopify preflight failed (${preflight.status}): ${JSON.stringify(preflight.body)}`);
  }

  const before = await listOrders(baseUrl, accessToken);
  let deleted = 0;
  const failures = [];

  for (const order of before) {
    const result = await deleteOneOrder(baseUrl, accessToken, order);
    if (result.ok) deleted += 1;
    else failures.push({ id: order.id, name: order.name, ...result });
  }

  const after = await listOrders(baseUrl, accessToken);

  console.log(JSON.stringify({
    ok: failures.length === 0,
    shop: preflight.body?.shop?.myshopify_domain || domain,
    beforeCount: before.length,
    deleted,
    failed: failures.length,
    afterCount: after.length,
    sampleFailures: failures.slice(0, 5),
  }, null, 2));
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
