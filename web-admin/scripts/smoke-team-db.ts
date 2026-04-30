import { deleteTeamUserFromDb, listTeamUsersFromDb, upsertTeamUserToDb } from '../src/lib/server/normalizedDb';

const TEMP_USER_ID = 999991;

const run = async () => {
  await upsertTeamUserToDb({
    id: TEMP_USER_ID,
    name: 'Codex Smoke User',
    role: 'packing',
    phone: '9999999991',
    email: 'codex-smoke-user@indubindu.local',
    employeeId: 'PK999991',
    isActive: true,
  });

  const users = await listTeamUsersFromDb();
  const found = users?.find((user) => user.id === TEMP_USER_ID) || null;

  await deleteTeamUserFromDb(TEMP_USER_ID);

  console.log(JSON.stringify({
    found: !!found,
    count: users?.length || 0,
  }));
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
