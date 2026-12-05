import { describe, expect, it } from 'vitest';
import { handleAuth, needsSetup, type AuthDeps } from '../api/_lib/auth-handler';
import { handleLedger, ledgerDeps, MAX_LEDGER_BYTES } from '../api/_lib/ledger-handler';
import type { LedgerRecord, Store, StoredUser } from '../api/_lib/store';

const SECRET = 'test-secret-not-a-real-key';
const MASTER = 'meta@brgr.app';

function memoryStore(): Store & { users: StoredUser[]; ledgers: Map<string, LedgerRecord> } {
  const users: StoredUser[] = [];
  const ledgers = new Map<string, LedgerRecord>();
  return {
    users,
    ledgers,
    loadUsers: async () => users.map((user) => ({ ...user })),
    saveUsers: async (next) => {
      users.splice(0, users.length, ...next.map((user) => ({ ...user })));
    },
    readLedger: async (id) => ledgers.get(id) ?? null,
    writeLedger: async (id, ledger, updatedAt) => {
      ledgers.set(id, { ledger, updatedAt });
    },
  };
}

function deps(store: Store): AuthDeps {
  return { store, secret: SECRET, masterEmail: MASTER, now: () => new Date('2026-12-06T02:00:00.000Z') };
}

function cookieOf(result: { cookies?: string[] }): string {
  const cookie = result.cookies?.[0] ?? '';
  return cookie.split(';')[0] ?? '';
}

async function setupMaster(store: Store): Promise<{ cookie: string; id: string }> {
  const result = await handleAuth(
    { method: 'POST', cookie: '', body: { action: 'setup', password: 'master-pass-1', confirm: 'master-pass-1' } },
    deps(store),
  );
  expect(result.status).toBe(200);
  const body = result.body as { user: { id: string } };
  return { cookie: cookieOf(result), id: body.user.id };
}

describe('돈톡 /api/auth', () => {
  it('처음에는 마스터 설정이 필요하고 세션이 없다', async () => {
    const store = memoryStore();
    const result = await handleAuth({ method: 'GET', cookie: '', body: {} }, deps(store));
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ ok: true, user: null, setupRequired: true });
    expect(needsSetup(store.users, MASTER)).toBe(true);
  });

  it('비밀번호가 8자 미만이면 설정하지 않는다', async () => {
    const store = memoryStore();
    const result = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'setup', password: 'short7!' } },
      deps(store),
    );
    expect(result.status).toBe(400);
    expect((result.body as { code: string }).code).toBe('weak_password');
    expect(store.users).toHaveLength(0);
  });

  it('마스터 비밀번호를 설정하면 HttpOnly 세션 쿠키를 주고 다시 설정할 수 없다', async () => {
    const store = memoryStore();
    const result = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'setup', password: 'master-pass-1', confirm: 'master-pass-1' } },
      deps(store),
    );
    expect(result.status).toBe(200);
    const cookie = result.cookies?.[0] ?? '';
    expect(cookie).toContain('dontok_session=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(store.users[0]).toMatchObject({ email: MASTER, isMaster: true });
    expect(store.users[0].hash).not.toContain('master-pass-1');

    const again = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'setup', password: 'another-pass' } },
      deps(store),
    );
    expect(again.status).toBe(409);
    expect((again.body as { code: string }).code).toBe('already_setup');

    const state = await handleAuth({ method: 'GET', cookie: cookieOf(result), body: {} }, deps(store));
    expect(state.body).toMatchObject({ setupRequired: false, user: { email: MASTER, isMaster: true } });
  });

  it('운영자 설정 전에는 일반 가입을 막고, 설정 뒤에는 로그인·가입이 된다', async () => {
    const store = memoryStore();
    const blocked = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'register', email: 'user@example.com', password: 'user-pass-1' } },
      deps(store),
    );
    expect(blocked.status).toBe(403);

    await setupMaster(store);

    const registered = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'register', email: 'User@Example.com', password: 'user-pass-1' } },
      deps(store),
    );
    expect(registered.status).toBe(200);
    expect((registered.body as { user: { email: string } }).user.email).toBe('user@example.com');

    const duplicate = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'register', email: 'user@example.com', password: 'user-pass-2' } },
      deps(store),
    );
    expect(duplicate.status).toBe(409);

    const login = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'login', email: 'user@example.com', password: 'user-pass-1' } },
      deps(store),
    );
    expect(login.status).toBe(200);
    expect(cookieOf(login)).toContain('dontok_session=');

    const wrong = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'login', email: 'user@example.com', password: 'nope-nope-1' } },
      deps(store),
    );
    expect(wrong.status).toBe(401);
  });

  it('마스터 이메일로는 회원가입할 수 없다', async () => {
    const store = memoryStore();
    await setupMaster(store);
    const result = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'register', email: MASTER, password: 'someone-pass-1' } },
      deps(store),
    );
    expect(result.status).toBe(400);
    expect((result.body as { code: string }).code).toBe('master_email_only');
  });

  it('로그인 상태에서 현재 비밀번호를 확인하고 비밀번호를 바꾼다', async () => {
    const store = memoryStore();
    const { cookie } = await setupMaster(store);

    const wrongCurrent = await handleAuth(
      {
        method: 'POST',
        cookie,
        body: { action: 'change_password', currentPassword: 'wrong-pass-1', newPassword: 'new-master-1' },
      },
      deps(store),
    );
    expect(wrongCurrent.status).toBe(400);

    const changed = await handleAuth(
      {
        method: 'POST',
        cookie,
        body: { action: 'change_password', currentPassword: 'master-pass-1', newPassword: 'new-master-1', confirm: 'new-master-1' },
      },
      deps(store),
    );
    expect(changed.status).toBe(200);

    const oldLogin = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'login', email: MASTER, password: 'master-pass-1' } },
      deps(store),
    );
    expect(oldLogin.status).toBe(401);
    const newLogin = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'login', email: MASTER, password: 'new-master-1' } },
      deps(store),
    );
    expect(newLogin.status).toBe(200);
  });

  it('로그아웃은 쿠키를 지우고, 위조 세션은 사용자로 인정하지 않는다', async () => {
    const store = memoryStore();
    await setupMaster(store);
    const logout = await handleAuth({ method: 'POST', cookie: '', body: { action: 'logout' } }, deps(store));
    expect(logout.cookies?.[0]).toContain('Max-Age=0');

    const forged = await handleAuth(
      { method: 'GET', cookie: 'dontok_session=abc.def', body: {} },
      deps(store),
    );
    expect((forged.body as { user: unknown }).user).toBeNull();
  });

  it('설정 키가 없으면 로그인 요청을 처리하지 않는다', async () => {
    const store = memoryStore();
    const result = await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'login', email: MASTER, password: 'master-pass-1' } },
      { store, secret: '', masterEmail: MASTER },
    );
    expect(result.status).toBe(503);
  });
});

describe('돈톡 /api/ledger', () => {
  it('세션 없이는 읽지도 쓰지도 않는다', async () => {
    const store = memoryStore();
    const read = await handleLedger({ method: 'GET', body: {}, cookie: '' }, ledgerDeps({ store, secret: SECRET }));
    expect(read.status).toBe(401);
    const write = await handleLedger(
      { method: 'PUT', body: { ledger: { transactions: [], accounts: [] } }, cookie: '' },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(write.status).toBe(401);
  });

  it('로그인 사용자의 장부를 저장하고 그대로 돌려준다', async () => {
    const store = memoryStore();
    const { cookie, id } = await setupMaster(store);
    const ledger = {
      version: 2,
      accounts: [{ id: 'kb-bank', name: '국민은행', kind: 'bank', opening: 120000 }],
      transactions: [{ id: 'tx-1', amount: 4500 }],
      fixed: [],
      settings: { payday: 25 },
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T00:00:00.000Z',
    };
    const saved = await handleLedger(
      { method: 'PUT', body: { ledger }, cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(saved.status).toBe(200);
    expect(store.ledgers.get(id)?.ledger).toEqual(ledger);

    const read = await handleLedger({ method: 'GET', body: {}, cookie }, ledgerDeps({ store, secret: SECRET }));
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ ok: true, ledger });
  });

  it('장부가 아니면 400, 너무 크면 413', async () => {
    const store = memoryStore();
    const { cookie } = await setupMaster(store);
    const invalid = await handleLedger(
      { method: 'PUT', body: { ledger: { foo: 1 } }, cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(invalid.status).toBe(400);

    const big = {
      transactions: [],
      accounts: [],
      memo: 'x'.repeat(MAX_LEDGER_BYTES + 10),
    };
    const tooLarge = await handleLedger(
      { method: 'PUT', body: { ledger: big }, cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(tooLarge.status).toBe(413);
  });

  it('계정이 지워지면 남은 세션 쿠키로 장부를 읽고 쓰지 못한다', async () => {
    const store = memoryStore();
    const { cookie } = await setupMaster(store);
    await handleLedger(
      { method: 'PUT', body: { ledger: { transactions: [], accounts: [] } }, cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(store.ledgers.size).toBe(1);

    // 운영자 초기화처럼 회원 행을 지운 뒤, 예전 쿠키는 무효가 된다.
    await store.saveUsers([]);
    const read = await handleLedger({ method: 'GET', body: {}, cookie }, ledgerDeps({ store, secret: SECRET }));
    expect(read.status).toBe(401);
    const write = await handleLedger(
      { method: 'PUT', body: { ledger: { transactions: [], accounts: [] } }, cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(write.status).toBe(401);
  });
});
