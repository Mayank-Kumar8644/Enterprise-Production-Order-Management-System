import { POST as createUser } from '../app/api/users/route';
import { DELETE as deleteUser } from '../app/api/users/[userId]/route';
import { createSessionCookieValue } from '../src/lib/server/session';
import { listTeamUsersFromDb } from '../src/lib/server/normalizedDb';

const tempEmail = 'codex-route-smoke@indubindu.local';

const run = async () => {
  const cookie = createSessionCookieValue({
    userId: 'smoke-manager',
    role: 'manager',
    name: 'Smoke Manager',
    email: 'smoke@indubindu.local',
  });

  const request = new Request('http://localhost/api/users', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `indubindu_web_session=${cookie}`,
    },
    body: JSON.stringify({
      name: 'Route Smoke User',
      email: tempEmail,
      role: 'packing',
      employeeId: 'PKROUTE1',
      isActive: true,
    }),
  });

  const response = await createUser(request);
  const body = await response.json();
  const users = await listTeamUsersFromDb();
  const created = users?.find((user) => user.email === tempEmail) || null;

  const result: Record<string, unknown> = {
    status: response.status,
    created: !!created,
    message: (body as any)?.error || (body as any)?.message || null,
  };

  if (created) {
    const deleteRequest = new Request(`http://localhost/api/users/${created.id}`, {
      method: 'DELETE',
      headers: {
        cookie: `indubindu_web_session=${cookie}`,
      },
    });
    const deleteResponse = await deleteUser(deleteRequest, { params: { userId: String(created.id) } });
    result.deleteStatus = deleteResponse.status;
  }

  console.log(JSON.stringify(result));
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
