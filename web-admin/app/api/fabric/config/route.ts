import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { setProductFabricRules } from '@/lib/server/operations';
import { getStateIdFromRequest, isReadOnlyStateId, loadState, mutateState } from '@/lib/server/state';

const ALLOWED_ROLES = ['admin', 'manager', 'manufacturing_manager'] as const;

export async function GET(request: Request) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  try {
    const state = await loadState({ stateId: getStateIdFromRequest(request) });
    return ok(state.productFabricRules || []);
  } catch (error) {
    return fail('Unable to load product fabric rules.', 500, (error as Error).message);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRoles(request, [...ALLOWED_ROLES]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const rules = Array.isArray((body as any).rules) ? (body as any).rules : [];
    const stateId = getStateIdFromRequest(request);

    if (isReadOnlyStateId(stateId)) {
      return fail('shopify-cache is read-only. Switch to factory mode to edit fabric rules.', 403);
    }

    const nextState = await mutateState((state) => {
      setProductFabricRules(state, rules as any);
    }, { stateId });

    return ok(nextState.productFabricRules || []);
  } catch (error) {
    const message = (error as Error).message || 'Unable to update product fabric rules.';
    return fail(message, 400);
  }
}
