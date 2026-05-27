import { requireRoles } from '@/lib/server/auth';
import { fail, ok } from '@/lib/server/http';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } from '@/lib/server/env';

const supabaseKey = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
const supabase = SUPABASE_URL && supabaseKey ? createClient(SUPABASE_URL, supabaseKey, { auth: { persistSession: false } }) : null;

export async function GET(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  if (!supabase) {
    return fail('Supabase client not configured.', 500);
  }

  try {
    const { data, error } = await supabase
      .from('indubindu_wages_rates')
      .select('*')
      .order('id', { ascending: true });

    if (error) throw error;
    return ok(data || []);
  } catch (error) {
    return fail('Unable to load wages rates.', 500, (error as Error).message);
  }
}

export async function POST(request: Request) {
  const auth = await requireRoles(request, ['admin', 'manager']);
  if (!auth.ok) return auth.response;

  if (!supabase) {
    return fail('Supabase client not configured.', 500);
  }

  try {
    const body = await request.json();
    const { rates } = body; // Array of { item_category, rate }

    if (!Array.isArray(rates)) {
      return fail('Invalid request: rates must be an array.', 400);
    }

    // Upsert each rate
    for (const entry of rates) {
      const { item_category, rate } = entry;
      if (!item_category || typeof rate !== 'number') {
        return fail(`Invalid entry: ${JSON.stringify(entry)}`, 400);
      }

      const { error } = await supabase
        .from('indubindu_wages_rates')
        .upsert({
          item_category,
          rate,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'item_category' });

      if (error) throw error;
    }

    return ok({ success: true, message: 'Wages rates updated successfully.' });
  } catch (error) {
    return fail('Unable to save wages rates.', 500, (error as Error).message);
  }
}
