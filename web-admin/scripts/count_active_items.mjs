import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function check() {
  console.log('Querying count of active (non-terminal) items...');
  const TERMINAL_STATUSES = ['shipped', 'delivered', 'cancelled'];
  const { count, error } = await supabase
    .from('indubindu_order_items')
    .select('id', { count: 'exact', head: true })
    .not('workflow_status', 'in', `(${TERMINAL_STATUSES.join(',')})`);

  if (error) {
    console.error('Error:', error);
    return;
  }

  console.log(`Active items count: ${count}`);
}

check().catch(console.error);
