import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
// ANON KEY (used by the mobile app) — read from env, never hardcode
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";

const supabase = createClient(supabaseUrl, anonKey);

async function testAnonAccess() {
  console.log('--- TESTING WITH ANON KEY (same as mobile app) ---');
  const { data: users, error } = await supabase
    .from('indubindu_team_users')
    .select('id, name, role, email, is_active');
  
  if (error) {
    console.error('ERROR fetching users with anon key:', error);
    return;
  }
  
  console.log(`Got ${users?.length ?? 0} user(s):`);
  users?.forEach(u => {
    console.log(`  ID: ${u.id} | Name: ${u.name} | Role: ${u.role} | Email: ${u.email ?? 'null'} | Active: ${u.is_active}`);
  });

  // Specifically test email match
  const target = 'yash235645@gmail.com';
  const match = users?.find(u => (u.email || '').trim().toLowerCase() === target.toLowerCase());
  console.log(`\nEmail lookup for '${target}': ${match ? `FOUND (ID ${match.id}, role=${match.role})` : 'NOT FOUND'}`);
}

testAnonAccess();
