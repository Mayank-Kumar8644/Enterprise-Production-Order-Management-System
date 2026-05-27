import { createClient } from '@supabase/supabase-js';

const supabase = createClient('https://pxhotzevcvzqeapyxwig.supabase.co', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA');

const ITEM_ID = 'MI-SH-7174198624447-16128636944575-1';

async function run() {
  const { data: row, error } = await supabase
    .from('indubindu_order_items')
    .select('id, raw')
    .eq('id', ITEM_ID)
    .single();

  if (error || !row) { console.error('Not found:', error?.message); process.exit(1); }

  const raw = row.raw;
  const timeline = raw.stageTimeline || [];

  const validTimeline = [];
  const seenStages = new Set();
  
  for (const entry of timeline) {
    if (entry.stage === 'inCutting') {
        if (!seenStages.has('inCutting_completed')) {
            if (entry.completedAt) {
                 validTimeline.push(entry);
                 seenStages.add('inCutting_completed');
            }
        }
        continue;
    }
    
    if (entry.stage === 'readyForQc') {
        if (!seenStages.has('readyForQc')) {
            // Keep the first one which has just startedAt. The second one has the completedAt, but wait, the second one completes the QC stage.
            // Let's actually keep the one with completedAt if we want to show it's done, but usually readyForQc is just a state.
            // Let's look at the raw data again. The first readyForQc has startedAt. The second has completedAt.
            // A stage usually has both if it's finished.
            validTimeline.push(entry);
            seenStages.add('readyForQc');
        } else {
             // merge completedAt into the first one if the second has it.
             if (entry.completedAt) {
                 const first = validTimeline.find(t => t.stage === 'readyForQc');
                 if (first) {
                     first.completedAt = entry.completedAt;
                     first.workerName = entry.workerName || first.workerName;
                     first.workerId = entry.workerId || first.workerId;
                 }
             }
        }
        continue;
    }

    validTimeline.push(entry);
  }

  console.log('Fixed timeline:');
  console.log(JSON.stringify(validTimeline, null, 2));

  raw.stageTimeline = validTimeline;

  const { error: updateError } = await supabase
    .from('indubindu_order_items')
    .update({ raw: raw })
    .eq('id', ITEM_ID);

  if (updateError) {
    console.error('Update failed:', updateError);
  } else {
    console.log('Successfully deduplicated timeline for 900148926.');
  }
}

run();
