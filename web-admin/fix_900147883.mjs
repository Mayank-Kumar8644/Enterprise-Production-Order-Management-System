import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function fix() {
  console.log('Fixing order 900147883 specifically...');

  // 1. Fetch
  const { data: items, error: fetchErr } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('order_id', 'O-7134652301503');

  if (fetchErr) {
    console.error('Fetch error:', fetchErr);
    return;
  }

  console.log('Current items in DB:', items.map(i => ({ id: i.id, sku: i.sku, status: i.workflow_status })));

  const kk = items.find(i => i.sku.includes('-KK'));
  const kp = items.find(i => i.sku.includes('-KP'));

  if (!kk || !kp) {
    console.log('Did not find both KK and KP items.');
    return;
  }

  // 2. Update KK to canonical parent SKU and merge status
  console.log('Updating KK item...');
  const { data: updateData, error: updateErr } = await supabase
    .from('indubindu_order_items')
    .update({
      sku: 'KS72J3038D',
      product_code: 'KS72J3038D',
      workflow_status: 'readyForRework',
      production_codes: ['KS72J3038D-KK72J3038', 'KS72J3038D-KP72J3038']
    })
    .eq('id', kk.id)
    .select();

  if (updateErr) {
    console.error('Update error:', updateErr);
  } else {
    console.log('Update success!', updateData);
  }

  // 3. Delete KP
  console.log('Deleting KP item...');
  const { data: deleteData, error: deleteErr } = await supabase
    .from('indubindu_order_items')
    .delete()
    .eq('id', kp.id)
    .select();

  if (deleteErr) {
    console.error('Delete error:', deleteErr);
  } else {
    console.log('Delete success!', deleteData);
  }
}

fix().catch(console.error);
