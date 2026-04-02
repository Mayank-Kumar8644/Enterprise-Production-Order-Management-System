#!/usr/bin/env node

const DEFAULT_BASE = 'http://127.0.0.1:4010';

function getArg(name, fallback = '') {
  const prefix = `--${name}=`;
  const direct = process.argv.find((entry) => entry === `--${name}` || entry.startsWith(prefix));
  if (!direct) return fallback;
  if (direct.startsWith(prefix)) return direct.slice(prefix.length) || fallback;
  const index = process.argv.indexOf(direct);
  const next = process.argv[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
}

function buildHeaders() {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const apiKey = String(process.env.SMOKE_API_KEY || process.env.WEB_ADMIN_API_KEY || '').trim();
  if (apiKey) headers['x-indubindu-api-key'] = apiKey;

  const roleHeaderName = String(process.env.SMOKE_ROLE_HEADER || 'x-indubindu-role').trim();
  const roleHeaderValue = String(process.env.SMOKE_ROLE || '').trim();
  if (roleHeaderName && roleHeaderValue) headers[roleHeaderName] = roleHeaderValue;

  const cookie = String(process.env.SMOKE_SESSION_COOKIE || '').trim();
  if (cookie) headers.Cookie = cookie;

  return headers;
}

async function callApi(base, path, options = {}) {
  const response = await fetch(`${base}${path}`, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${options.method || 'GET'} ${path} failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

async function main() {
  const base = String(getArg('base', process.env.SMOKE_BASE_URL || DEFAULT_BASE)).replace(/\/+$/, '');
  const role = String(getArg('role', process.env.SMOKE_CREATE_ROLE || 'tailor')).trim();
  const headers = buildHeaders();

  const before = await callApi(base, '/api/users', {
    method: 'GET',
    headers,
  });

  const seed = Date.now().toString().slice(-6);
  const phone = `95${seed}11${seed.slice(0, 2)}`.slice(0, 10);
  const email = `smoke.${seed}@indubindu.app`;

  const createdList = await callApi(base, '/api/users', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: `Smoke User ${seed}`,
      phone,
      email,
      role,
      isActive: true,
    }),
  });

  const created = createdList.find((user) => String(user.phone || '') === phone || String(user.email || '') === email);
  if (!created?.id) {
    throw new Error('Could not identify created user in POST /api/users response.');
  }

  const updatedList = await callApi(base, `/api/users/${created.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      name: `Smoke Updated ${seed}`,
      role,
      isActive: true,
    }),
  });

  const updated = updatedList.find((user) => Number(user.id) === Number(created.id));
  if (!updated || !String(updated.name || '').includes('Smoke Updated')) {
    throw new Error('PATCH /api/users did not return updated user details.');
  }

  const deletedList = await callApi(base, `/api/users/${created.id}`, {
    method: 'DELETE',
    headers,
  });

  if (deletedList.some((user) => Number(user.id) === Number(created.id))) {
    throw new Error('DELETE /api/users did not remove the created user.');
  }

  const after = await callApi(base, '/api/users', {
    method: 'GET',
    headers,
  });

  console.log(JSON.stringify({
    ok: true,
    base,
    createdUserId: created.id,
    beforeCount: before.length,
    afterCount: after.length,
    restored: before.length === after.length,
  }, null, 2));
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
