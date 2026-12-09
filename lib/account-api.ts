/**
 * 돈톡 계정·장부 API 클라이언트.
 * 세션은 서버가 HttpOnly 쿠키로 들고 있으므로 브라우저는 토큰을 저장하지 않는다.
 */

export type AccountUser = { id: string; email: string; isMaster: boolean };

export type AuthState = { user: AccountUser | null; setupRequired: boolean };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string = 'error',
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
  } catch {
    throw new ApiError('서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'offline');
  }
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || payload.ok === false) {
    const message = typeof payload.message === 'string' ? payload.message : `요청을 처리하지 못했어요 (HTTP ${res.status}).`;
    const code = typeof payload.code === 'string' ? payload.code : 'error';
    throw new ApiError(message, code, res.status);
  }
  return payload as T;
}

export function fetchAuthState(): Promise<AuthState> {
  return call<AuthState & { ok: true }>('/api/auth', { method: 'GET' });
}

export async function setupMaster(password: string, confirm: string): Promise<AccountUser> {
  const result = await call<{ user: AccountUser }>('/api/auth', {
    method: 'POST',
    body: JSON.stringify({ action: 'setup', password, confirm }),
  });
  return result.user;
}

export async function login(email: string, password: string): Promise<AccountUser> {
  const result = await call<{ user: AccountUser }>('/api/auth', {
    method: 'POST',
    body: JSON.stringify({ action: 'login', email, password }),
  });
  return result.user;
}

export async function register(email: string, password: string, confirm: string): Promise<AccountUser> {
  const result = await call<{ user: AccountUser }>('/api/auth', {
    method: 'POST',
    body: JSON.stringify({ action: 'register', email, password, confirm }),
  });
  return result.user;
}

export async function changePassword(currentPassword: string, newPassword: string, confirm: string): Promise<AccountUser> {
  const result = await call<{ user: AccountUser }>('/api/auth', {
    method: 'POST',
    body: JSON.stringify({ action: 'change_password', currentPassword, newPassword, confirm }),
  });
  return result.user;
}

export async function logout(): Promise<void> {
  await call('/api/auth', { method: 'POST', body: JSON.stringify({ action: 'logout' }) });
}

export type CloudLedger = { ledger: unknown | null; updatedAt: string | null };

export function pullLedger(): Promise<CloudLedger> {
  return call<CloudLedger & { ok: true }>('/api/ledger', { method: 'GET' });
}

export async function pushLedger(ledger: unknown, expectedUserId?: string): Promise<string> {
  const result = await call<{ updatedAt: string }>('/api/ledger', {
    method: 'PUT',
    // 화면이 들고 있는 장부의 주인을 함께 보낸다 — 다른 탭에서 계정이 바뀐 경우
    // 세션 쿠키와 다른 사용자의 장부를 그 계정에 밀어 넣지 않게 서버가 거절한다.
    body: JSON.stringify({ ledger, userId: expectedUserId }),
  });
  return result.updatedAt;
}
