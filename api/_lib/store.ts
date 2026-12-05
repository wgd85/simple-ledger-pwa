/**
 * 시놀로지 Supabase(`vroker_status`)에 돈톡 데이터를 넣고 읽는 저장소.
 *
 * vroker 허브와 100% 격리하기 위해 **특수 행 두 종류만** 쓴다(새 테이블 없음):
 * - `__dontok_users__`            : 회원 목록(이메일·scrypt salt/hash·마스터 여부)
 * - `__dontok_ledger_{userId}__`  : 사용자별 장부 JSON 한 벌
 *
 * vroker 의 `readSpecial`/`writeSpecial`(repos/vroker/lib/hub-db.ts)과 같은 규칙으로
 * JSON 을 `site` 텍스트 열에 넣는다. 허브는 `__` 로 시작하는 행을 상태 보드에서
 * 걸러 내므로 돈톡 행은 허브 화면·API 에 나타나지 않는다.
 */

export const STATUS_TABLE = 'vroker_status';
export const USERS_ID = '__dontok_users__';
export const LEDGER_PREFIX = '__dontok_ledger_';

export type StoredUser = {
  id: string;
  email: string;
  salt: string;
  hash: string;
  isMaster: boolean;
  createdAt: string;
  passwordUpdatedAt: string;
};

export type UsersPayload = { v: 1; users: StoredUser[] };

export type LedgerRecord = { ledger: unknown; updatedAt: string };

function config(): { url: string; key: string } {
  const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!url || !key) {
    throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 설정되지 않았습니다');
  }
  return { url, key };
}

async function rest(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  const { url, key } = config();
  const headers: Record<string, string> = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
    'Cache-Control': 'no-store',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'resolution=merge-duplicates,return=minimal';
  }
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`supabase ${res.status}: ${detail.slice(0, 200)}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function readSpecial(id: string): Promise<unknown | null> {
  const path = `${STATUS_TABLE}?id=eq.${encodeURIComponent(id)}&select=site&limit=1`;
  const rows = (await rest('GET', path)) as { site?: string | null }[] | null;
  const raw = (rows?.[0]?.site ?? '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function writeSpecial(id: string, payload: unknown): Promise<void> {
  await rest('POST', `${STATUS_TABLE}?on_conflict=id`, {
    id,
    name: id,
    role: '',
    site: JSON.stringify(payload),
    projects: [],
    schedules: [],
    constraints: [],
    next_tasks: [],
    updated_by: 'dontok',
    updated_at: new Date().toISOString(),
  });
}

/* ------------------------------------------------------------------ 회원 */

function isStoredUser(value: unknown): value is StoredUser {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    typeof row.email === 'string' &&
    typeof row.salt === 'string' &&
    typeof row.hash === 'string'
  );
}

export async function loadUsers(): Promise<StoredUser[]> {
  const payload = (await readSpecial(USERS_ID)) as Partial<UsersPayload> | null;
  if (!payload || !Array.isArray(payload.users)) return [];
  return payload.users.filter(isStoredUser).map((user) => ({
    ...user,
    isMaster: user.isMaster === true,
  }));
}

export async function saveUsers(users: StoredUser[]): Promise<void> {
  await writeSpecial(USERS_ID, { v: 1, users } satisfies UsersPayload);
}

/* ------------------------------------------------------------------ 장부 */

export function ledgerRowId(userId: string): string {
  return `${LEDGER_PREFIX}${userId}__`;
}

export async function readLedger(userId: string): Promise<LedgerRecord | null> {
  const payload = (await readSpecial(ledgerRowId(userId))) as
    | { v?: number; userId?: string; ledger?: unknown; updatedAt?: string }
    | null;
  if (!payload || payload.userId !== userId || payload.ledger == null) return null;
  return {
    ledger: payload.ledger,
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : new Date(0).toISOString(),
  };
}

export async function writeLedger(userId: string, ledger: unknown, updatedAt: string): Promise<void> {
  await writeSpecial(ledgerRowId(userId), { v: 1, userId, ledger, updatedAt });
}

export type Store = {
  loadUsers: () => Promise<StoredUser[]>;
  saveUsers: (users: StoredUser[]) => Promise<void>;
  readLedger: (userId: string) => Promise<LedgerRecord | null>;
  writeLedger: (userId: string, ledger: unknown, updatedAt: string) => Promise<void>;
};

export const defaultStore: Store = { loadUsers, saveUsers, readLedger, writeLedger };
