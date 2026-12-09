import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GUEST_STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  LocalStorageAdapter,
  createStorage,
  ledgerStorageKey,
  userStorageKey,
} from '../lib/storage-adapter';
import { hasOwnRecords, reconcileLoginLedger } from '../lib/ledger-identity';
import { createEmptyState, type LedgerState, type Tx } from '../lib/model';
import { createSeedState } from '../lib/seed';
import { handleAuth } from '../api/_lib/auth-handler';
import { handleLedger, ledgerDeps } from '../api/_lib/ledger-handler';
import type { LedgerRecord, Store, StoredUser } from '../api/_lib/store';

const NOW = new Date(2026, 11, 9, 18, 0, 0);
const MASTER = 'meta@brgr.app';
const SECRET = 'test-secret-not-a-real-key';

/* --------------------------------------------------------------- 도우미 */

function fakeLocalStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}

function tx(merchant: string, source: Tx['source'], amount = 4500): Tx {
  return {
    id: `tx-${merchant}-${Math.random().toString(36).slice(2, 8)}`,
    type: 'expense',
    amount,
    merchant,
    category: '식비',
    account: '국민은행',
    date: '2026-12-09',
    source,
    createdAt: '2026-12-09T01:00:00.000Z',
    flow_type: 'EXPENSE',
    account_code: 'EXP_DINING_CAFE',
    kosis_code: 'C02',
    payment_method: 'CREDIT_CARD',
    owner_type: 'PERSONAL',
    tax_tag: null,
    confidence: 0.9,
  };
}

function ledger(updatedAt: string, options: { samples?: number; own?: string[] } = {}): LedgerState {
  const base = createEmptyState(NOW);
  const transactions: Tx[] = [
    ...Array.from({ length: options.samples ?? 0 }, (_, index) => tx(`샘플${index}`, 'sample')),
    ...(options.own ?? []).map((name) => tx(name, 'text')),
  ];
  return { ...base, transactions, updatedAt };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------- 저장 키 분리 */

describe('사용자별 저장 키', () => {
  it('게스트·사용자A·사용자B는 서로 다른 칸을 쓴다', () => {
    const guest = ledgerStorageKey(null);
    const a = ledgerStorageKey('u-aaa');
    const b = ledgerStorageKey('u-bbb');
    expect(guest).toBe(GUEST_STORAGE_KEY);
    expect(new Set([guest, a, b]).size).toBe(3);
    expect(a).toBe(userStorageKey('u-aaa'));
    // 예전 단일 키는 더 이상 쓰지 않는다(원본 보존).
    expect([guest, a, b]).not.toContain(LEGACY_STORAGE_KEY);
  });

  it('한 사람의 장부를 저장해도 다른 사람·게스트 칸은 그대로다', async () => {
    const local = fakeLocalStorage();
    vi.stubGlobal('localStorage', local);

    const guestStore = createStorage({}, ledgerStorageKey(null));
    const aStore = createStorage({}, ledgerStorageKey('u-aaa'));
    const bStore = createStorage({}, ledgerStorageKey('u-bbb'));

    const guestState = createSeedState(NOW);
    const aState = ledger('2026-12-09T02:00:00.000Z', { own: ['A의 커피'] });
    const bState = ledger('2026-12-09T03:00:00.000Z', { own: ['B의 택시'] });

    await guestStore.save(guestState);
    await aStore.save(aState);
    await bStore.save(bState);

    expect(local.data.has(GUEST_STORAGE_KEY)).toBe(true);
    expect(local.data.has(userStorageKey('u-aaa'))).toBe(true);
    expect(local.data.has(userStorageKey('u-bbb'))).toBe(true);

    const loadedGuest = await createStorage({}, ledgerStorageKey(null)).load();
    const loadedA = await createStorage({}, ledgerStorageKey('u-aaa')).load();
    const loadedB = await createStorage({}, ledgerStorageKey('u-bbb')).load();

    expect(loadedGuest?.transactions.every((item) => item.source === 'sample')).toBe(true);
    expect(loadedA?.transactions.map((item) => item.merchant)).toEqual(['A의 커피']);
    expect(loadedB?.transactions.map((item) => item.merchant)).toEqual(['B의 택시']);
  });

  it('게스트 칸에는 예전 단일 키(simple-ledger-v1)를 읽거나 덮어쓰지 않는다', async () => {
    const local = fakeLocalStorage();
    vi.stubGlobal('localStorage', local);
    const legacy = ledger('2026-12-09T04:00:00.000Z', { own: ['로그인하던 때의 기록'] });
    local.setItem(LEGACY_STORAGE_KEY, JSON.stringify(legacy));

    const adapter = new LocalStorageAdapter();
    expect(await adapter.load()).toBeNull();
    await adapter.save(ledger('2026-12-09T05:00:00.000Z', { own: ['게스트 기록'] }));
    // 예전 키는 손대지 않는다
    expect(JSON.parse(local.data.get(LEGACY_STORAGE_KEY) as string).transactions[0].merchant).toBe(
      '로그인하던 때의 기록',
    );
  });
});

/* --------------------------------------------- 로그인 시 서버/기기 장부 선택 */

describe('로그인 직후 장부 선택', () => {
  it('서버 장부가 있으면 그대로 보여주고 이 기기 사본은 쓰지 않는다', () => {
    const remote = ledger('2026-12-09T05:00:00.000Z', { own: ['서버 기록'] });
    const cache = ledger('2026-12-09T04:00:00.000Z', { own: ['기기 기록'] });
    const decision = reconcileLoginLedger(remote, cache, NOW);
    expect(decision.source).toBe('remote');
    expect(decision.push).toBe(false);
    expect(decision.state.transactions.map((item) => item.merchant)).toEqual(['서버 기록']);
  });

  it('서버에 장부가 없으면 게스트·샘플 기록을 끌어오지 않고 빈 장부로 시작한다', () => {
    const decision = reconcileLoginLedger(null, null, NOW);
    expect(decision.source).toBe('empty');
    expect(decision.push).toBe(true);
    expect(decision.state.transactions).toHaveLength(0);
    expect(decision.state.fixed).toEqual([]);
  });

  it('샘플만 있는 기기 사본은 빈 장부로 본다', () => {
    const cache = ledger('2026-12-09T04:00:00.000Z', { samples: 3 });
    expect(hasOwnRecords(cache)).toBe(false);
    const decision = reconcileLoginLedger(null, cache, NOW);
    expect(decision.source).toBe('empty');
    expect(decision.state.transactions).toHaveLength(0);
  });

  it('그 계정의 기기 사본에 직접 넣은 기록이 있으면 살려서 서버에 올린다', () => {
    const cache = ledger('2026-12-09T04:00:00.000Z', { samples: 2, own: ['오프라인 기록'] });
    const decision = reconcileLoginLedger(null, cache, NOW);
    expect(decision.source).toBe('cache');
    expect(decision.push).toBe(true);
    expect(decision.state.transactions.map((item) => item.merchant)).toEqual(['오프라인 기록']);
  });

  it('기기 사본이 서버보다 최신이면 기기 사본을 올린다', () => {
    const remote = ledger('2026-12-09T04:00:00.000Z', { own: ['서버 옛 기록'] });
    const cache = ledger('2026-12-09T06:00:00.000Z', { own: ['방금 넣은 기록'] });
    const decision = reconcileLoginLedger(remote, cache, NOW);
    expect(decision.source).toBe('cache');
    expect(decision.push).toBe(true);
    expect(decision.state.transactions[0].merchant).toBe('방금 넣은 기록');
  });

  it('기기에 저장된 것이 없어 방금 만든 빈 장부가 최신이어도 서버 장부를 덮지 않는다', () => {
    // 회귀: 캐시가 없을 때 createEmptyState() 를 사본으로 넣으면 updatedAt 이 방금이라
    // 서버 장부를 빈 장부로 덮어썼다(2026-12-09 E2E 에서 확인).
    const remote = ledger('2026-12-09T04:00:00.000Z', { own: ['서버 기록'] });
    const freshPlaceholder = createEmptyState(NOW); // updatedAt = NOW(더 최신)
    expect(freshPlaceholder.updatedAt > remote.updatedAt).toBe(true);

    const decision = reconcileLoginLedger(remote, freshPlaceholder, NOW);
    expect(decision.source).toBe('remote');
    expect(decision.push).toBe(false);
    expect(decision.state.transactions.map((item) => item.merchant)).toEqual(['서버 기록']);
  });
});

/* ------------------------------------------------- 서버 API 격리(쿠키 기준) */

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
    writeLedger: async (id, value, updatedAt) => {
      ledgers.set(id, { ledger: value, updatedAt });
    },
  };
}

function authDeps(store: Store) {
  return { store, secret: SECRET, masterEmail: MASTER, now: () => new Date('2026-12-09T09:00:00.000Z') };
}

function cookieOf(result: { cookies?: string[] }): string {
  return (result.cookies?.[0] ?? '').split(';')[0] ?? '';
}

async function account(store: Store, email: string): Promise<{ cookie: string; id: string }> {
  const result = await handleAuth(
    { method: 'POST', cookie: '', body: { action: 'register', email, password: 'user-pass-1', confirm: 'user-pass-1' } },
    authDeps(store),
  );
  expect(result.status).toBe(200);
  return { cookie: cookieOf(result), id: (result.body as { user: { id: string } }).user.id };
}

describe('/api/ledger 사용자별 격리', () => {
  async function twoUsers() {
    const store = memoryStore();
    await handleAuth(
      { method: 'POST', cookie: '', body: { action: 'setup', password: 'master-pass-1', confirm: 'master-pass-1' } },
      authDeps(store),
    );
    const a = await account(store, 'a@example.com');
    const b = await account(store, 'b@example.com');
    return { store, a, b };
  }

  it('A가 저장한 장부는 B에게 보이지 않고 B의 장부도 A를 덮지 않는다', async () => {
    const { store, a, b } = await twoUsers();
    const ledgerA = { transactions: [{ id: 'a-1', merchant: 'A의 커피' }], accounts: [] };
    const ledgerB = { transactions: [{ id: 'b-1', merchant: 'B의 택시' }], accounts: [] };

    const saveA = await handleLedger(
      { method: 'PUT', body: { ledger: ledgerA }, cookie: a.cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(saveA.status).toBe(200);

    const readB = await handleLedger({ method: 'GET', body: {}, cookie: b.cookie }, ledgerDeps({ store, secret: SECRET }));
    expect(readB.body).toMatchObject({ ok: true, ledger: null });

    await handleLedger(
      { method: 'PUT', body: { ledger: ledgerB }, cookie: b.cookie },
      ledgerDeps({ store, secret: SECRET }),
    );

    const readA = await handleLedger({ method: 'GET', body: {}, cookie: a.cookie }, ledgerDeps({ store, secret: SECRET }));
    expect((readA.body as { ledger: { transactions: { merchant: string }[] } }).ledger.transactions).toEqual([
      { id: 'a-1', merchant: 'A의 커피' },
    ]);
    expect(store.ledgers.get(a.id)?.ledger).toEqual(ledgerA);
    expect(store.ledgers.get(b.id)?.ledger).toEqual(ledgerB);
  });

  it('본문의 userId 가 세션 사용자와 다르면 409 로 거절하고 아무 칸에도 쓰지 않는다', async () => {
    const { store, a, b } = await twoUsers();
    const written = await handleLedger(
      {
        method: 'PUT',
        body: { userId: a.id, ledger: { transactions: [], accounts: [], note: 'B가 A 자리에 쓰기 시도' } },
        cookie: b.cookie,
      },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(written.status).toBe(409);
    expect((written.body as { code: string }).code).toBe('user_mismatch');
    expect(store.ledgers.has(a.id)).toBe(false);
    expect(store.ledgers.has(b.id)).toBe(false);
  });

  it('본문의 userId 가 세션 사용자와 같으면 그 칸에 쓴다', async () => {
    const { store, a } = await twoUsers();
    const saved = await handleLedger(
      { method: 'PUT', body: { userId: a.id, ledger: { transactions: [], accounts: [] } }, cookie: a.cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    expect(saved.status).toBe(200);
    expect(store.ledgers.get(a.id)?.ledger).toEqual({ transactions: [], accounts: [] });
  });

  it('세션이 없거나 위조된 쿠키로는 어떤 장부도 읽고 쓰지 못한다', async () => {
    const { store, a, b } = await twoUsers();
    await handleLedger(
      { method: 'PUT', body: { ledger: { transactions: [], accounts: [] } }, cookie: a.cookie },
      ledgerDeps({ store, secret: SECRET }),
    );
    for (const cookie of ['', 'dontok_session=abc.def', `dontok_session=${encodeURIComponent(a.id)}`]) {
      const read = await handleLedger({ method: 'GET', body: {}, cookie }, ledgerDeps({ store, secret: SECRET }));
      expect(read.status).toBe(401);
      const write = await handleLedger(
        { method: 'PUT', body: { ledger: { transactions: [], accounts: [] } }, cookie },
        ledgerDeps({ store, secret: SECRET }),
      );
      expect(write.status).toBe(401);
    }
    expect(store.ledgers.get(b.id)).toBeUndefined();
  });
});
