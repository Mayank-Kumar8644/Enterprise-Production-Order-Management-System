import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
const serviceKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA";

const supabase = createClient(supabaseUrl, serviceKey);

const DEFAULT_QC_RATES = {
  qc_kurta_set: 120,
  qc_kurta: 60,
  qc_pants: 50,
  qc_top: 50,
  qc_dress: 80,
  qc_saree_dress: 120,
  qc_jackets_full: 120,
  qc_jackets_half: 80,
};

async function seed() {
  console.log('Seeding QC wages into indubindu_wages_rates...');

  for (const [category, rate] of Object.entries(DEFAULT_QC_RATES)) {
    const { data, error } = await supabase
      .from('indubindu_wages_rates')
      .upsert(
        { item_category: category, rate: rate, updated_at: new Date().toISOString() },
        { onConflict: 'item_category' }
      );

    if (error) {
      console.error(`Error seeding ${category}:`, error.message);
    } else {
      console.log(`Successfully seeded ${category} with rate ₹${rate}`);
    }
  }

  console.log('QC wages seeding completed!');
}

seed();
