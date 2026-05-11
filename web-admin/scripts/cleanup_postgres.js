require('dotenv').config({ path: '../.env.production.local' });
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function run() {
  const { data: items, error } = await supabase.from('indubindu_order_items').select('id');
  if (error) { console.error(error); return; }
  
  let deletedCount = 0;
  for (const item of items) {
    if (item.id.match(/-\d+-\d+$/) && !item.id.match(/-\d{4,}-\d+$/)) {
      console.log("Deleting duplicate/bad ID:", item.id);
      await supabase.from('indubindu_order_items').delete().eq('id', item.id);
      deletedCount++;
    }
  }
  console.log(`Deleted ${deletedCount} bad items.`);
}
run();
