import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = createClient(supabaseUrl, supabaseKey);

async function checkUsers() {
  const { data: users, error } = await supabase
    .from('indubindu_team_users')
    .select('*');
  
  if (error) {
    console.error('Error fetching users:', error);
    return;
  }
  
  console.log('--- ALL TEAM USERS IN DB ---');
  users.forEach(u => {
    console.log(`ID: ${u.id} | Name: ${u.name} | Role: ${u.role} | Email: ${u.email} | Phone: ${u.phone} | Active: ${u.is_active}`);
  });
}

checkUsers();
