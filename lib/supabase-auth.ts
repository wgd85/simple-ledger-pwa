/**
 * 무료 이메일 백업·로그인 — Supabase Auth(매직링크/OTP·비밀번호) + 사용자별 장부 동기화 뼈대.
 *
 * VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 가 없으면 아무 것도 호출하지 않고,
 * 앱은 기존처럼 localStorage 로컬 모드로 100% 동작한다(무과금 원칙).
 * SDK 없이 GoTrue REST + PostgREST 만 쓴다.
 */
import type { LedgerState } from './model';
import { normalizeState } from './storage-adapter';

export interface AuthUser {
  id: string;
  email?: string;
}

export interface AuthSession {
  access_token: string;
  refresh_token?: string;
  /** epoch milliseconds */
  expires_at: number;
  user: AuthUser;
}

export interface AuthEnv {
  url?: string;
  anonKey?: string;
}

export interface AuthResult {
  ok: boolean;
  session?: AuthSession;
  message?: string;
}

export const AUTH_STORAGE_KEY = 'dontok-auth-session-v1';

export function authEnv(): AuthEnv {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
    return { url: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY };
  } catch {
    return {};
  }
}

export function isAuthConfigured(env: AuthEnv = authEnv()): boolean {
  return Boolean(env.url && env.anonKey);
}

/** GoTrue 토큰 응답을 앱 세션으로 바꾼다. */
export function sessionFromTokenResponse(json: unknown): AuthSession | null {
  if (!json || typeof json !== 'object') return null;
  const obj = json as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    expires_at?: number;
    user?: { id?: string; email?: string };
  };
  if (!obj.access_token || !obj.user?.id) return null;
  const expires_at =
    typeof obj.expires_at === 'number'
      ? obj.expires_at * 1000
      : Date.now() + (typeof obj.expires_in === 'number' ? obj.expires_in : 3600) * 1000;
  return {
    access_token: obj.access_token,
    refresh_token: obj.refresh_token,
    expires_at,
    user: { id: obj.user.id, email: obj.user.email },
  };
}

/** 매직링크/OTP 리디렉션 URL의 #access_token=...&refresh_token=... 를 읽는다. */
export function parseAuthRedirect(hash: string): AuthSession | null {
  if (!hash) return null;
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(clean);
  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token') ?? undefined;
  const expires_in = Number(params.get('expires_in') ?? '3600');
  const expires_at = Number(params.get('expires_at') ?? '0');
  // Supabase 버전에 따라 user_id 가 해시에 없을 수 있다. 그때는 토큰으로 /auth/v1/user 를 조회한다.
  const userId = params.get('user_id') ?? '';
  if (!access_token) return null;
  return {
    access_token,
    refresh_token,
    expires_at: expires_at > 0 ? expires_at * 1000 : Date.now() + (Number.isFinite(expires_in) ? expires_in : 3600) * 1000,
    user: { id: userId },
  };
}

function friendlyError(payload: unknown, status: number): string {
  const raw =
    payload && typeof payload === 'object'
      ? String((payload as { msg?: string; message?: string; error_description?: string }).msg ??
          (payload as { message?: string }).message ??
          (payload as { error_description?: string }).error_description ??
          '')
      : '';
  const lower = raw.toLowerCase();
  if (lower.includes('invalid login credentials')) return '이메일 또는 비밀번호가 맞지 않아요.';
  if (lower.includes('email not confirmed')) return '이메일 확인이 아직 안 됐어요. 받은 편지함의 링크를 눌러 주세요.';
  if (lower.includes('rate limit') || status === 429) return '요청이 너무 잦아요. 잠시 뒤에 다시 시도해 주세요.';
  if (lower.includes('invalid email')) return '이메일 주소를 다시 확인해 주세요.';
  if (lower.includes('signups not allowed')) return '지금은 새 가입을 받지 않고 있어요.';
  return raw || `요청을 처리하지 못했어요 (HTTP ${status}).`;
}

export class SupabaseAuthAdapter {
  readonly name = 'supabase-auth';

  constructor(
    private url: string,
    private anonKey: string,
    private storageKey = AUTH_STORAGE_KEY,
  ) {}

  get configured(): boolean {
    return Boolean(this.url && this.anonKey);
  }

  private base(): string {
    return this.url.replace(/\/$/, '');
  }

  private headers(token?: string): Record<string, string> {
    return {
      apikey: this.anonKey,
      Authorization: `Bearer ${token ?? this.anonKey}`,
      'Content-Type': 'application/json',
    };
  }

  loadSession(): AuthSession | null {
    try {
      const raw = globalThis.localStorage?.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AuthSession;
      if (!parsed?.access_token || !parsed?.user?.id) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  saveSession(session: AuthSession): void {
    try {
      globalThis.localStorage?.setItem(this.storageKey, JSON.stringify(session));
    } catch {
      /* 저장 불가 환경 — 메모리 세션으로 계속 */
    }
  }

  clearSession(): void {
    try {
      globalThis.localStorage?.removeItem(this.storageKey);
    } catch {
      /* noop */
    }
  }

  private async post(path: string, body: unknown, token?: string): Promise<AuthResult> {
    if (!this.configured) return { ok: false, message: '이메일 백업이 아직 설정되지 않았어요.' };
    try {
      const res = await fetch(`${this.base()}${path}`, {
        method: 'POST',
        headers: this.headers(token),
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as unknown;
      if (!res.ok) return { ok: false, message: friendlyError(json, res.status) };
      return { ok: true, session: sessionFromTokenResponse(json) ?? undefined };
    } catch {
      return { ok: false, message: '네트워크에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.' };
    }
  }

  /** 매직링크 또는 6자리 OTP 메일 발송 */
  async requestOtp(email: string): Promise<AuthResult> {
    const result = await this.post('/auth/v1/otp', { email, create_user: true });
    if (result.ok) return { ok: true, message: '메일을 보냈어요. 링크를 누르거나 6자리 코드를 입력해 주세요.' };
    return result;
  }

  async verifyOtp(email: string, token: string): Promise<AuthResult> {
    const result = await this.post('/auth/v1/verify', { type: 'email', email, token });
    if (result.ok && result.session) {
      this.saveSession(result.session);
      return { ok: true, session: result.session };
    }
    return result.ok ? { ok: false, message: '확인 코드를 다시 확인해 주세요.' } : result;
  }

  async signInWithPassword(email: string, password: string): Promise<AuthResult> {
    const result = await this.post('/auth/v1/token?grant_type=password', { email, password });
    if (result.ok && result.session) {
      this.saveSession(result.session);
      return { ok: true, session: result.session };
    }
    return result.ok ? { ok: false, message: '로그인 응답을 읽지 못했어요.' } : result;
  }

  async signUp(email: string, password: string): Promise<AuthResult> {
    const result = await this.post('/auth/v1/signup', { email, password });
    if (result.ok && result.session) {
      this.saveSession(result.session);
      return { ok: true, session: result.session, message: '가입하고 바로 로그인했어요.' };
    }
    return result.ok
      ? { ok: true, message: '가입했어요. 받은 편지함의 확인 링크를 눌러 주세요.' }
      : result;
  }

  async refresh(session: AuthSession): Promise<AuthSession | null> {
    if (!session.refresh_token) return null;
    const result = await this.post('/auth/v1/token?grant_type=refresh_token', {
      refresh_token: session.refresh_token,
    });
    if (result.ok && result.session) {
      this.saveSession(result.session);
      return result.session;
    }
    return null;
  }

  async signOut(session: AuthSession): Promise<void> {
    try {
      await fetch(`${this.base()}/auth/v1/logout`, {
        method: 'POST',
        headers: this.headers(session.access_token),
      });
    } catch {
      /* 네트워크가 없어도 로컬 세션은 지운다 */
    }
    this.clearSession();
  }

  async getUser(session: AuthSession): Promise<{ id: string; email?: string } | null> {
    try {
      const res = await fetch(`${this.base()}/auth/v1/user`, { headers: this.headers(session.access_token) });
      if (!res.ok) return null;
      const json = (await res.json()) as { id?: string; email?: string };
      return json.id ? { id: json.id, email: json.email } : null;
    } catch {
      return null;
    }
  }
}

/** 이메일 사용자별 장부(JSON) 한 줄을 PostgREST로 읽고 쓴다. RLS는 auth.uid() 기준. */
export class SupabaseLedgerCloud {
  readonly name = 'supabase-cloud';

  constructor(
    private url: string,
    private anonKey: string,
    private session: AuthSession,
    private table = 'user_ledgers',
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.anonKey,
      Authorization: `Bearer ${this.session.access_token}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  private base(): string {
    return this.url.replace(/\/$/, '');
  }

  async pull(): Promise<LedgerState | null> {
    try {
      const res = await fetch(
        `${this.base()}/rest/v1/${this.table}?id=eq.${encodeURIComponent(this.session.user.id)}&select=data`,
        { headers: this.headers() },
      );
      if (!res.ok) return null;
      const rows = (await res.json()) as { data: unknown }[];
      if (!Array.isArray(rows) || !rows.length) return null;
      return normalizeState(rows[0].data);
    } catch {
      return null;
    }
  }

  async push(state: LedgerState): Promise<{ ok: boolean; message?: string }> {
    try {
      const res = await fetch(`${this.base()}/rest/v1/${this.table}`, {
        method: 'POST',
        headers: this.headers({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: JSON.stringify([
          {
            id: this.session.user.id,
            data: state,
            updated_at: new Date().toISOString(),
          },
        ]),
      });
      if (!res.ok) return { ok: false, message: `백업하지 못했어요 (HTTP ${res.status})` };
      return { ok: true };
    } catch {
      return { ok: false, message: '오프라인이에요. 연결되면 다시 백업할게요.' };
    }
  }
}

export function createAuth(env: AuthEnv = authEnv()): SupabaseAuthAdapter | null {
  if (!isAuthConfigured(env)) return null;
  return new SupabaseAuthAdapter(env.url as string, env.anonKey as string);
}

export function createCloudSync(
  session: AuthSession | null,
  env: AuthEnv = authEnv(),
): SupabaseLedgerCloud | null {
  if (!session || !isAuthConfigured(env)) return null;
  return new SupabaseLedgerCloud(env.url as string, env.anonKey as string, session);
}
