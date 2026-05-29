/**
 * InduBindu Database QC Stage & Wages Migration Script
 *
 * This script performs a bulk clean-up on the existing Supabase database:
 * 1. Safely parses `stageTimeline` for each item.
 * 2. Maps any duplicate 'readyForQc' timeline entries into a single cohesive 'inQualityCheck' timeline event when scanned.
 * 3. Backfills inspector details (workerId and workerName) from the `qc_decision` field into the finished QC timeline event.
 * 4. Syncs the changes back to Supabase.
 */

const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
require('dotenv').config({ path: path.join(__dirname, '../.env.local') });

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) must be defined.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false }
});

async function runMigration() {
  console.log('Connecting to Supabase at:', supabaseUrl);
  
  // 1. Fetch all items
  const { data: items, error: itemsError } = await supabase
    .from('indubindu_order_items')
    .select('id, workflow_status, stage_timeline, qc_decision, assigned_worker_id, assigned_worker_name');

  if (itemsError) {
    console.error('Error fetching items from Supabase:', itemsError.message);
    process.exit(1);
  }

  console.log(`Successfully fetched ${items.length} order items from 'indubindu_order_items'.`);

  // 2. Fetch all team users to map worker names
  const { data: users, error: usersError } = await supabase
    .from('indubindu_team_users')
    .select('id, name');

  if (usersError) {
    console.warn('Warning: Could not fetch team users for name mapping. Using fallback names.');
  }

  const userMap = {};
  if (users) {
    users.forEach(u => {
      userMap[Number(u.id)] = u.name;
    });
  }

  let updateCount = 0;

  for (const item of items) {
    let changed = false;
    let timeline = Array.isArray(item.stage_timeline) ? [...item.stage_timeline] : [];
    
    // Parse QC decision if exists
    const decision = item.qc_decision ? (typeof item.qc_decision === 'string' ? JSON.parse(item.qc_decision) : item.qc_decision) : null;
    
    // Clean up timeline duplicates and backfill QC inspector info
    if (decision && (decision.inspectorId || decision.inspector_id)) {
      const inspectorId = Number(decision.inspectorId || decision.inspector_id);
      const inspectorName = userMap[inspectorId] || 'Inspector';

      // Find any 'readyForQc' or 'inQualityCheck' entries that are completed but don't have workerId set
      timeline = timeline.map(entry => {
        if ((entry.stage === 'readyForQc' || entry.stage === 'inQualityCheck') && entry.completedAt && !entry.workerId) {
          console.log(`Item #${item.id}: Backfilling inspector ${inspectorName} (ID: ${inspectorId}) on timeline event.`);
          changed = true;
          return {
            ...entry,
            workerId: inspectorId,
            workerName: inspectorName
          };
        }
        return entry;
      });
    }

    // Merge duplicate readyForQc entries if they exist
    const readyForQcEntries = timeline.filter(e => e.stage === 'readyForQc');
    if (readyForQcEntries.length > 1) {
      console.log(`Item #${item.id}: Found duplicate readyForQc entries. Merging...`);
      const mergedEntry = {
        stage: 'inQualityCheck',
        startedAt: readyForQcEntries[0].startedAt || readyForQcEntries[0].completedAt,
        completedAt: readyForQcEntries[readyForQcEntries.length - 1].completedAt || null,
        workerId: readyForQcEntries[readyForQcEntries.length - 1].workerId || null,
        workerName: readyForQcEntries[readyForQcEntries.length - 1].workerName || null,
      };
      // Keep other stages and replace duplicates with the merged single entry
      timeline = timeline.filter(e => e.stage !== 'readyForQc');
      timeline.push(mergedEntry);
      changed = true;
    }

    if (changed) {
      const { error: updateError } = await supabase
        .from('indubindu_order_items')
        .update({
          stage_timeline: timeline
        })
        .eq('id', item.id);

      if (updateError) {
        console.error(`Error updating item #${item.id}:`, updateError.message);
      } else {
        updateCount++;
      }
    }
  }

  console.log(`\nMigration run completed. Successfully migrated ${updateCount} items.`);
}

runMigration().catch(err => {
  console.error('Fatal migration error:', err);
});
