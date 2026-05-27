import { listOrdersPageFromDb } from './src/lib/server/normalizedDb';

async function run() {
  try {
    console.log('Testing listOrdersPageFromDb search for "KS72J3038D"...');
    const result = await listOrdersPageFromDb({ search: 'KS72J3038D' });
    console.log('Search Result:', JSON.stringify(result, null, 2));
  } catch (err) {
    console.error('Error during search:', err);
  }
}

run().catch(console.error);
