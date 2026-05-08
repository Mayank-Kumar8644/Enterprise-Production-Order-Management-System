import { createClient } from '@supabase/supabase-js';

const supabaseUrl = String(process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
const supabaseKey = String(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim();
const supabaseServiceRoleKey = String(process.env.EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY || '').trim();

export const supabaseClient = supabaseUrl && supabaseKey
  ? createClient(supabaseUrl, supabaseKey)
  : null;

export const supabaseWriteClient = supabaseUrl && supabaseServiceRoleKey
  ? createClient(supabaseUrl, supabaseServiceRoleKey)
  : supabaseClient;
