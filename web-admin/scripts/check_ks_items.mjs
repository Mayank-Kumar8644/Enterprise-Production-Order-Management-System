import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
const serviceKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA";

const supabase = createClient(supabaseUrl, serviceKey);

async function checkItems() {
  // First get the actual schema by fetching a few rows
  const { data: sample, error: sampleErr } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .limit(2);
  
  if (sampleErr) {
    console.error('Error getting sample:', sampleErr);
    return;
  }
  
  console.log('Column names:', sample?.[0] ? Object.keys(sample[0]).join(', ') : 'no rows');
  
  // Get all items in queue
  const { data: items, error } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .in('workflow_status', ['confirmed','readyForCutting','inCutting','readyForStitching','inStitching'])
    .limit(50);
  
  if (error) {
    console.error('Error:', error);
    return;
  }

  console.log(`\nFound ${items?.length ?? 0} items in queue:`);
  items?.forEach(i => {
    const cols = Object.keys(i);
    const skuCol = cols.find(c => c.toLowerCase().includes('sku'));
    const labelCol = cols.find(c => c.toLowerCase().includes('label'));
    console.log(`  id=${i.id} | sku-related: ${JSON.stringify(Object.fromEntries(cols.filter(c => c.toLowerCase().includes('sku') || c.toLowerCase().includes('label') || c.toLowerCase().includes('product')).map(c => [c, i[c]])))}`);
  });
}

checkItems();
