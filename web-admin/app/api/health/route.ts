import { ok } from '@/lib/server/http';

export async function GET() {
  return ok({
    service: 'indubindu-web-admin',
    status: 'up',
    timestamp: new Date().toISOString(),
  });
}
