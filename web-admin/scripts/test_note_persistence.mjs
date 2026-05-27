import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function test() {
  console.log('1. Reading current item...');
  const itemId = 'MI-SH-7163485552831-16107906695359-1';
  const { data: itemBefore, error: err1 } = await supabase
    .from('indubindu_order_items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();

  if (err1) {
    console.error('Error fetching:', err1);
    return;
  }

  console.log('Current item notes:', itemBefore.item_notes);
  console.log('Current raw itemNotes:', itemBefore.raw?.itemNotes);

  console.log('2. Updating notes...');
  const nextNote = 'Hello Note Test ' + Date.now();
  const rawPatch = {
    ...itemBefore.raw,
    itemNotes: nextNote,
    adminNote: nextNote,
    sharedInstructions: nextNote
  };

  const { data: itemAfter, error: err2 } = await supabase
    .from('indubindu_order_items')
    .update({
      item_notes: nextNote,
      raw: rawPatch
    })
    .eq('id', itemId)
    .select('*')
    .maybeSingle();

  if (err2) {
    console.error('Error updating:', err2);
    return;
  }

  console.log('Updated item notes:', itemAfter.item_notes);
  console.log('Updated raw itemNotes:', itemAfter.raw?.itemNotes);
}

test().catch(console.error);
