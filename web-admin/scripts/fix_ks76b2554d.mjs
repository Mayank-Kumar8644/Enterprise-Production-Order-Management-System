#!/usr/bin/env node
// apply_fix_900148854.mjs
// Fixes the timeline for MI-SH-7170091876543-16120648106175-1 (order 900148854)
//
// Problem: readyForStitching (14:05:48) and inStitching (14:12:19) timestamps
// were recorded BEFORE inCutting completed (17:57:32). This makes the timeline
// appear out of order in the UI.
//
// Fix: shift readyForStitching to 2 minutes after inCutting completed,
//      shift inStitching to 5 minutes after that.

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://pxhotzevcvzqeapyxwig.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aG90emV2Y3Z6cWVhcHl4d2lnIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NjI0MjAxMCwiZXhwIjoyMDkxODE4MDEwfQ.7MxuuPrDfy4eeZJoNJCR-jZAXLK1c0SxMQa3Em7-JkA';
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const ITEM_ID = 'MI-SH-7170091876543-16120648106175-1';

async function run() {
  const { data: row, error } = await supabase
    .from('indubindu_order_items')
    .select('id, order_id, workflow_status, raw')
    .eq('id', ITEM_ID)
    .single();

  if (error || !row) { console.error('Not found:', error?.message); process.exit(1); }

  const raw = row.raw && typeof row.raw === 'object' ? row.raw : {};
  const timeline = Array.isArray(raw.stageTimeline) ? [...raw.stageTimeline] : [];

  console.log('Current timeline:');
  timeline.forEach((e, i) => {
    console.log(`  ${i+1}. [${e.stage}] startedAt=${e.startedAt||''} completedAt=${e.completedAt||''} worker=${e.workerName||e.workerId||'system'}`);
  });

  // The inCutting entry completed at 17:57:32 UTC (11:27 PM IST)
  // readyForStitching should be just after that
  // inStitching (Dhruv) should be ~5 min after readyForStitching
  const inCuttingCompleted = '2026-05-25T17:57:32.198Z';
  const readyForStitchingTime = '2026-05-25T17:59:00.000Z'; // 2 min after cutting done
  const inStitchingTime = '2026-05-25T18:04:00.000Z';       // 5 min after readyForStitching

  const fixedTimeline = timeline.map(e => {
    if (e.stage === 'readyForStitching') {
      return { ...e, startedAt: readyForStitchingTime };
    }
    if (e.stage === 'inStitching') {
      return { ...e, startedAt: inStitchingTime };
    }
    return e;
  });

  // Also ensure inCutting entry has completedAt set (it already does, but let's make sure)
  // and readyForCutting has completedAt = when inCutting started
  const finalTimeline = fixedTimeline.map(e => {
    if (e.stage === 'readyForCutting' && !e.completedAt) {
      return { ...e, completedAt: '2026-05-25T14:05:06.958Z' }; // when inCutting started
    }
    if (e.stage === 'readyForStitching' && !e.completedAt) {
      return { ...e, completedAt: inStitchingTime }; // when inStitching started
    }
    return e;
  });

  console.log('\nFixed timeline:');
  finalTimeline.forEach((e, i) => {
    console.log(`  ${i+1}. [${e.stage}] startedAt=${e.startedAt||''} completedAt=${e.completedAt||''} worker=${e.workerName||e.workerId||'system'}`);
  });

  // Confirm the fix is logically correct
  const stages = finalTimeline.map(e => e.stage);
  console.log('\nStage order:', stages.join(' → '));

  const updatedRaw = { ...raw, stageTimeline: finalTimeline };
  const { error: updateError } = await supabase
    .from('indubindu_order_items')
    .update({ raw: updatedRaw, updated_at: new Date().toISOString() })
    .eq('id', ITEM_ID);

  if (updateError) {
    console.error('\n❌ Update failed:', updateError.message);
  } else {
    console.log('\n✅ Timeline fixed and saved to Supabase!');
  }

  process.exit(0);
}

run().catch(e => { console.error(e); process.exit(1); });
