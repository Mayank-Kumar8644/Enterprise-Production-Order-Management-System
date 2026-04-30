import { recomputeCustomerSummariesFromOrders } from '../src/lib/server/normalizedDb';

const run = async () => {
  const ok = await recomputeCustomerSummariesFromOrders();
  console.log(JSON.stringify({ ok }));
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
