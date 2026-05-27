import { updateItemInDb } from '../src/lib/server/normalizedDb.ts';

async function test() {
  console.log('Testing updateItemInDb notes saving...');
  try {
    const res = await updateItemInDb('MI-SH-7163485552831-16107906695359-1', {
      batch: {
        itemNotes: 'This is a test note to see if notes save successfully.'
      }
    });
    console.log('Update Result:', res);
  } catch (err) {
    console.error('Error during update:', err);
  }
}

test().catch(console.error);
