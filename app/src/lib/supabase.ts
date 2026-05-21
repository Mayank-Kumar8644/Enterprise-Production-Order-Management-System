import { createClient } from '@supabase/supabase-js';

const cleanEnv = (value: unknown) => String(value || '')
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\\n$/g, '')
  .replace(/\n$/g, '');

const supabaseUrl = cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_URL || '');
const supabaseKey = cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '');
const supabaseServiceRoleKey = cleanEnv(process.env.EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY || '');

export const supabaseClient = supabaseUrl && supabaseKey
  ? createClient(supabaseUrl, supabaseKey)
  : null;

export const supabaseWriteClient = supabaseUrl && supabaseServiceRoleKey
  ? createClient(supabaseUrl, supabaseServiceRoleKey)
  : supabaseClient;
