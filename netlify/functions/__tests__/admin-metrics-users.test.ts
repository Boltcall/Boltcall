import { describe, expect, it, vi } from 'vitest';
import { loadAuthUsers } from '../admin-metrics';

type Admin = Parameters<typeof loadAuthUsers>[0];

/** Any page containing a broken row fails, as Supabase Auth does. */
function fakeAdmin(rows: string[], isBroken: (id: string) => boolean) {
  const listUsers = vi.fn(async ({ page = 1, perPage = 50 }: { page?: number; perPage?: number }) => {
    const slice = rows.slice((page - 1) * perPage, page * perPage);
    return slice.some(isBroken)
      ? { data: { users: [] }, error: { message: 'Database error finding users' } }
      : { data: { users: slice.map((id) => ({ id })) }, error: null };
  });
  return { listUsers, admin: { listUsers } as unknown as Admin };
}

const rows = Array.from({ length: 23 }, (_, i) => `u${i + 1}`);

describe('admin-metrics loadAuthUsers', () => {
  it('uses the single bulk request when every row is readable', async () => {
    const { admin, listUsers } = fakeAdmin(rows, () => false);
    expect(await loadAuthUsers(admin)).toMatchObject({ users: { length: 23 }, unreadable: 0 });
    expect(listUsers).toHaveBeenCalledTimes(1);
  });

  it('returns everyone else and counts the malformed row, even when it is last', async () => {
    const { admin } = fakeAdmin(rows, (id) => id === 'u23');
    const { users, unreadable } = await loadAuthUsers(admin);
    expect(users.map((u) => u.id)).toEqual(rows.slice(0, 22));
    expect(unreadable).toBe(1);
  });

  it('throws when nothing can be read instead of returning an empty list', async () => {
    const { admin } = fakeAdmin(rows, () => true);
    await expect(loadAuthUsers(admin)).rejects.toThrow(/User list unavailable/);
  });
});
