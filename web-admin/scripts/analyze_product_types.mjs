import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
const serviceKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA";

const supabase = createClient(supabaseUrl, serviceKey);

async function analyze() {
  const { data, error } = await supabase
    .from('indubindu_order_items')
    .select('product_code, product_name, product_type, sku');

  if (error) {
    console.error('Error fetching order items:', error);
    return;
  }

  console.log(`Total items retrieved: ${data.length}`);

  // Group by product_type
  const groups = {};
  for (const item of data) {
    const pt = item.product_type || '(blank)';
    if (!groups[pt]) {
      groups[pt] = {
        count: 0,
        samples: [],
        codes: new Set(),
      };
    }
    groups[pt].count++;
    groups[pt].codes.add(item.product_code);
    if (groups[pt].samples.length < 5) {
      groups[pt].samples.push({
        code: item.product_code,
        name: item.product_name,
        sku: item.sku
      });
    }
  }

  console.log('\n--- PRODUCT TYPE ANALYSIS ---');
  for (const [pt, info] of Object.entries(groups)) {
    console.log(`\nProduct Type: "${pt}" (Count: ${info.count})`);
    console.log('Samples:');
    info.samples.forEach(s => {
      console.log(`  - Code: ${s.code} | SKU: ${s.sku} | Name: ${s.name}`);
    });
    const uniqueCodes = Array.from(info.codes).slice(0, 10);
    console.log(`Unique Product Code Prefixes/Samples: ${uniqueCodes.join(', ')}`);
  }
}

analyze();
