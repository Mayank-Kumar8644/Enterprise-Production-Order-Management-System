#!/usr/bin/env node

import crypto from 'node:crypto';
import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
  }
  return env;
}

async function loadEnvFile(filePath) {
  if (!filePath) return {};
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

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function normalizeShopDomain(value) {
  return String(value || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function normalizeRedirectUri(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.toString();
  } catch {
    return '';
  }
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const token = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(token)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(token)) return false;
  return fallback;
}

function encodeQuery(params) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  return search.toString();
}

function buildAuthorizeUrl({ shop, clientId, redirectUri, scopes, state }) {
  const query = encodeQuery({
    client_id: clientId,
    scope: scopes,
    redirect_uri: redirectUri,
    state,
  });
  return `https://${shop}/admin/oauth/authorize?${query}`;
}

async function exchangeCodeForToken({ shop, clientId, clientSecret, code }) {
  const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
    }),
  });

  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text.slice(0, 300) };
  }

  if (!response.ok) {
    throw new Error(`Token exchange failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  const token = String(payload.access_token || '').trim();
  if (!token) {
    throw new Error(`Token exchange succeeded but no access_token was returned: ${JSON.stringify(payload)}`);
  }

  return {
    accessToken: token,
    scope: String(payload.scope || '').trim(),
    associatedUserScope: String(payload.associated_user_scope || '').trim(),
  };
}

async function verifyAdminToken({ shop, accessToken, apiVersion }) {
  const response = await fetch(`https://${shop}/admin/api/${apiVersion}/shop.json`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
  });

  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text.slice(0, 300) };
  }

  if (!response.ok) {
    throw new Error(`Token verification failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  const domain = String(payload?.shop?.myshopify_domain || payload?.shop?.myshopifyDomain || '').trim();
  return {
    ok: true,
    shopDomain: domain || shop,
    shopName: String(payload?.shop?.name || '').trim(),
    timezone: String(payload?.shop?.iana_timezone || '').trim(),
  };
}

async function writeEnvValue(filePath, key, value) {
  const text = await readFile(filePath, 'utf8').catch(() => '');
  const lines = String(text || '').split(/\r?\n/);
  const lineExpr = new RegExp(`^${key}\\s*=`);

  let replaced = false;
  const next = lines.map((line) => {
    if (!lineExpr.test(line)) return line;
    replaced = true;
    return `${key}=${value}`;
  });

  if (!replaced) {
    if (next.length && next[next.length - 1].trim() !== '') next.push('');
    next.push(`${key}=${value}`);
  }

  await writeFile(filePath, `${next.join('\n').replace(/\n+$/g, '')}\n`, 'utf8');
}

function waitForOAuthCode({ redirectUri, expectedState, timeoutMs }) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let timer = null;

    const done = (callback) => (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      callback(value);
    };

    const resolve = done(resolvePromise);
    const reject = done(rejectPromise);

    const parsed = new URL(redirectUri);
    const expectedPath = parsed.pathname || '/';
    const expectedHost = parsed.hostname;
    const expectedPort = Number(parsed.port || 80);

    const server = http.createServer((req, res) => {
      const reqHost = String(req.headers.host || '');
      const reqUrl = new URL(req.url || '/', `http://${reqHost || `${expectedHost}:${expectedPort}`}`);

      if (reqUrl.pathname !== expectedPath) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Invalid callback path.');
        return;
      }

      const code = String(reqUrl.searchParams.get('code') || '').trim();
      const state = String(reqUrl.searchParams.get('state') || '').trim();
      const error = String(reqUrl.searchParams.get('error') || '').trim();
      const errorDescription = String(reqUrl.searchParams.get('error_description') || '').trim();

      if (error) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(`OAuth failed: ${error}${errorDescription ? ` (${errorDescription})` : ''}`);
        server.close(() => reject(new Error(`OAuth failed: ${error}${errorDescription ? ` (${errorDescription})` : ''}`)));
        return;
      }

      if (!code) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Missing code in callback URL.');
        return;
      }

      if (expectedState && state !== expectedState) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('State mismatch. Refusing callback for security reasons.');
        server.close(() => reject(new Error('State mismatch during OAuth callback.')));
        return;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Authorization received. You can return to your terminal.');

      server.close(() => resolve({ code }));
    });

    server.on('error', (error) => {
      reject(error);
    });

    server.listen(expectedPort, expectedHost, () => {
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          server.close(() => reject(new Error(`Timed out waiting for OAuth callback after ${Math.round(timeoutMs / 1000)} seconds.`)));
        }, timeoutMs);
      }
    });
  });
}

async function main() {
  const envFile = resolve(process.cwd(), getArg('envFile', '.env'));
  const saveEnvFile = getArg('saveEnvFile', envFile);
  const envFromFile = await loadEnvFile(envFile);

  if (hasFlag('help')) {
    console.log([
      'Usage:',
      '  node laptop-shopify-orders/get-admin-token-oauth.mjs --shop=<shop.myshopify.com> --clientId=<id> --clientSecret=<secret> [options]',
      '',
      'Options:',
      '  --envFile=.env                     env file to read defaults from',
      '  --shop=...                         Shopify myshopify domain',
      '  --clientId=...                     Shopify app client id',
      '  --clientSecret=...                 Shopify app client secret',
      '  --redirectUri=http://127.0.0.1:3456/callback',
      '  --scopes=read_orders,write_orders,read_products,write_products',
      '  --code=...                         skip callback listener and exchange this code directly',
      '  --listen=true|false                wait for callback if code not provided (default true)',
      '  --timeoutSeconds=300               callback wait timeout',
      '  --state=...                        override generated state value',
      '  --apiVersion=2026-01               verification API version',
      '  --saveEnv=true|false               persist token into env file (default true)',
      '  --saveEnvFile=.env                 output env file path',
      '',
      'Env keys consumed (optional):',
      '  SHOPIFY_SHOP_DOMAIN, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, SHOPIFY_REDIRECT_URI, SHOPIFY_SCOPES, SHOPIFY_API_VERSION',
      '',
      'Output:',
      '  JSON with access token, granted scopes, and verified shop details.',
    ].join('\n'));
    return;
  }

  const shop = normalizeShopDomain(getArg('shop', process.env.SHOPIFY_SHOP_DOMAIN || envFromFile.SHOPIFY_SHOP_DOMAIN || ''));
  const clientId = String(getArg('clientId', process.env.SHOPIFY_CLIENT_ID || envFromFile.SHOPIFY_CLIENT_ID || process.env.SHOPIFY_API_KEY || envFromFile.SHOPIFY_API_KEY || '')).trim();
  const clientSecret = String(getArg('clientSecret', process.env.SHOPIFY_CLIENT_SECRET || envFromFile.SHOPIFY_CLIENT_SECRET || process.env.SHOPIFY_APP_SECRET || envFromFile.SHOPIFY_APP_SECRET || '')).trim();
  const redirectUri = normalizeRedirectUri(getArg('redirectUri', process.env.SHOPIFY_REDIRECT_URI || envFromFile.SHOPIFY_REDIRECT_URI || 'http://127.0.0.1:3456/callback'));
  const scopes = String(getArg('scopes', process.env.SHOPIFY_SCOPES || envFromFile.SHOPIFY_SCOPES || 'read_orders,write_orders,read_products,write_products')).trim();
  const apiVersion = String(getArg('apiVersion', process.env.SHOPIFY_API_VERSION || envFromFile.SHOPIFY_API_VERSION || '2026-01')).trim() || '2026-01';
  const codeArg = String(getArg('code', '')).trim();
  const listen = parseBoolean(getArg('listen', ''), true);
  const timeoutSeconds = Number.parseInt(String(getArg('timeoutSeconds', '300')).trim(), 10) || 300;
  const timeoutMs = Math.max(10, timeoutSeconds) * 1000;
  const saveEnv = parseBoolean(getArg('saveEnv', ''), true);

  if (!shop) throw new Error('Missing shop domain. Provide --shop or SHOPIFY_SHOP_DOMAIN.');
  if (!clientId) throw new Error('Missing client id. Provide --clientId or SHOPIFY_CLIENT_ID.');
  if (!clientSecret) throw new Error('Missing client secret. Provide --clientSecret or SHOPIFY_CLIENT_SECRET.');
  if (!redirectUri) throw new Error('Missing or invalid redirect URI. Provide --redirectUri.');
  if (!scopes) throw new Error('Missing scopes. Provide --scopes or SHOPIFY_SCOPES.');

  const state = String(getArg('state', crypto.randomBytes(12).toString('hex'))).trim() || crypto.randomBytes(12).toString('hex');
  const authorizeUrl = buildAuthorizeUrl({ shop, clientId, redirectUri, scopes, state });

  let code = codeArg;

  if (!code) {
    if (!listen) {
      throw new Error('No code provided and callback listening is disabled. Pass --code or --listen=true.');
    }

    console.log('Open this URL in your browser and complete app authorization:');
    console.log(authorizeUrl);
    console.log('');
    console.log(`Waiting for callback on ${redirectUri} ...`);

    const callback = await waitForOAuthCode({
      redirectUri,
      expectedState: state,
      timeoutMs,
    });
    code = callback.code;
  }

  const token = await exchangeCodeForToken({
    shop,
    clientId,
    clientSecret,
    code,
  });

  const verification = await verifyAdminToken({
    shop,
    accessToken: token.accessToken,
    apiVersion,
  });

  if (saveEnv) {
    const savePath = resolve(process.cwd(), saveEnvFile);
    await writeEnvValue(savePath, 'SHOPIFY_SHOP_DOMAIN', verification.shopDomain || shop);
    await writeEnvValue(savePath, 'SHOPIFY_ADMIN_ACCESS_TOKEN', token.accessToken);
    await writeEnvValue(savePath, 'SHOPIFY_API_VERSION', apiVersion);
  }

  console.log(JSON.stringify({
    ok: true,
    authorizeUrl,
    shop: verification.shopDomain,
    shopName: verification.shopName,
    timezone: verification.timezone,
    scope: token.scope,
    associatedUserScope: token.associatedUserScope,
    accessToken: token.accessToken,
    savedToEnv: saveEnv ? resolve(process.cwd(), saveEnvFile) : null,
  }, null, 2));
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
