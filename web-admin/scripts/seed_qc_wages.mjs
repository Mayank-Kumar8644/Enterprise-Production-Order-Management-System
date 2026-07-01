import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://pxhotzevcvzqeapyxwig.supabase.co";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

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
