import { requireRoles } from '@/lib/server/auth';
import { getDashboardPayload } from '@/lib/server/operations';
import { fail, ok } from '@/lib/server/http';
import { getStateIdFromRequest, loadState } from '@/lib/server/state';
import type { AppState } from '@/lib/server/domain';

const EMPTY_STATE: AppState = {
  users: [],
  inventory: [],
  fabricInventory: [],
  productFabricRules: [],
  items: [],
  orders: [],
  notifications: [],
  otps: {},
};

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager', 'manufacturing_manager', 'customer_support']);
  if (!auth.ok) return auth.response;

  try {
    const state = await loadState({ stateId: getStateIdFromRequest(request) });
    return ok(getDashboardPayload(state));
  } catch (error) {
    return ok(getDashboardPayload(EMPTY_STATE));
  }
}
