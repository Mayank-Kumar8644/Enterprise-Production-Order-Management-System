import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
// ANON KEY (used by the mobile app)
const anonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYyNDIwMTAsImV4cCI6MjA5MTgxODAxMH0.MjR7z6cvQDH7T9hIW_t-6H_iYp-apbQVhLiGwQYdzHA";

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
