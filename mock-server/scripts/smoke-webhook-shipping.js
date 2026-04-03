const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 3000;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const WEBHOOK_SECRET = 'smoke-webhook-secret';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ensureFetch = () => {
  if (typeof fetch !== 'function') {
    throw new Error('Global fetch is unavailable. Run this test with Node.js 18+');
  }
};

const expect = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

const toJsonOrText = async (response) => {
  const raw = await response.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
};

const requestJson = async (urlPath, options = {}) => {
  const response = await fetch(`${BASE_URL}${urlPath}`, {
    method: options.method || 'GET',
    headers: {
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body,
  });

  const payload = await toJsonOrText(response);
  if (!response.ok) {
    throw new Error(`${options.method || 'GET'} ${urlPath} failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  return payload;
};

const waitForServer = async (timeoutMs = 25000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(`${BASE_URL}/stats`);
      if (response.ok) {
        return;
      }
    } catch {
      // Server is still booting.
    }
    await sleep(350);
  }
  throw new Error('Timed out waiting for mock-server to become ready.');
};

const serverAlreadyRunning = async () => {
  try {
    const response = await fetch(`${BASE_URL}/stats`);
    return response.ok;
  } catch {
    return false;
  }
};

const signWebhook = (body) => crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('base64');

const postWebhook = async (topic, bodyObj) => {
  const body = JSON.stringify(bodyObj);
  return requestJson(`/shopify/webhooks/${encodeURIComponent(topic)}`, {
    method: 'POST',
    body,
    headers: {
      'x-shopify-topic': topic,
      'x-shopify-hmac-sha256': signWebhook(body),
    },
  });
};

const main = async () => {
  ensureFetch();

  if (await serverAlreadyRunning()) {
    throw new Error('Port 3000 already has a running server. Stop it before running smoke tests.');
  }

  const server = spawn('node', ['index.js'], {
    cwd: path.resolve(__dirname, '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      SUPABASE_URL: '',
      SUPABASE_ANON_KEY: '',
      EXPO_PUBLIC_SUPABASE_URL: '',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: '',
      SHOPIFY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    },
  });

  let serverLogs = '';
  server.stdout.on('data', (chunk) => {
    const text = String(chunk || '');
    serverLogs += text;
  });
  server.stderr.on('data', (chunk) => {
    const text = String(chunk || '');
    serverLogs += text;
  });

  const shutdownServer = async () => {
    if (server.killed) return;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      server.once('exit', finish);
      server.kill('SIGTERM');
      setTimeout(() => {
        if (!server.killed) {
          server.kill('SIGKILL');
        }
        finish();
      }, 2000);
    });
  };

  try {
    await waitForServer();

    const shipped = await requestJson('/orders/O-2401/ship-label', {
      method: 'POST',
      body: JSON.stringify({ shippingMethod: 'SmokeShip', awbNumber: 'SMK-0001', workerId: 6, workerName: 'Smoke Tester' }),
    });
    expect(shipped.status === 'shipped', 'Expected O-2401 to be marked shipped.');
    expect(String(shipped.awbNumber || '').startsWith('SMK-'), 'Expected AWB to be set by ship-label endpoint.');

    const delivered = await requestJson('/orders/O-2401/deliver', {
      method: 'POST',
      body: JSON.stringify({ workerId: 6, workerName: 'Smoke Tester' }),
    });
    expect(delivered.status === 'delivered', 'Expected O-2401 to be marked delivered.');
    expect(Array.isArray(delivered.items) && delivered.items.every((item) => item.currentStage === 'delivered' || item.currentStage === 'cancelled'), 'Expected order items to be delivered.');

    const createPayload = {
      name: '#9999',
      order_number: 9999,
      total_price: '4200.00',
      financial_status: 'paid',
      phone: '9000011111',
      email: 'smoke@example.com',
      customer: { first_name: 'Smoke User', email: 'smoke@example.com', phone: '9000011111' },
      shipping_address: {
        address1: '42 Test Street',
        city: 'Pune',
        province: 'MH',
        country: 'IN',
        zip: '411001',
      },
      line_items: [
        { title: 'Smoke Kurta', sku: 'SMK-KRT-L', quantity: 1, variant_title: 'L' },
      ],
    };

    const webhookCreate = await postWebhook('orders/create', createPayload);
    expect(webhookCreate.ok === true && webhookCreate.changed === true, 'Expected orders/create webhook to mutate state.');

    expect(webhookCreate.topic === 'orders/create', 'Expected webhook topic normalization for orders/create.');

    const webhookFulfillment = await postWebhook('fulfillments/create', {
      order_name: '#2402',
      tracking_number: 'SMK-TRK-9999',
      tracking_company: 'SmokeShip',
    });
    expect(webhookFulfillment.ok === true && webhookFulfillment.changed === true, 'Expected fulfillments/create webhook to mutate state.');
    expect(webhookFulfillment.topic === 'fulfillments/create', 'Expected webhook topic normalization for fulfillments/create.');

    console.log('Smoke tests passed: shipping endpoints and Shopify webhook topic handling are working.');
  } catch (error) {
    console.error('Smoke test failed:', error.message);
    if (serverLogs.trim()) {
      console.error('--- mock-server logs ---');
      console.error(serverLogs.trim());
      console.error('--- end logs ---');
    }
    process.exitCode = 1;
  } finally {
    await shutdownServer();
  }
};

void main();
