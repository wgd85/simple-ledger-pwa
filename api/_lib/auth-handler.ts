/**
 * `/api/auth` 의 본체. Vercel 어댑터(api/auth.ts)는 이 함수만 감싸므로
 * 같은 로직을 단위 테스트에서 가짜 저장소로 그대로 돌릴 수 있다.
 */
import { fail, ok, serverError, type ApiResult } from './http.js';
import {
  hashPassword,
  isValidEmail,
  newUserId,
  normalizeEmail,
  passwordProblem,
  verifyPassword,
  type SessionPayload,
} from './passwords.js';
import { clearSessionCookie, issueSessionCookie, readSession } from './session.js';
import { defaultStore, type Store, type StoredUser } from './store.js';

export const DEFAULT_MASTER_EMAIL = 'meta@brgr.app';

export type AuthDeps = {
  store: Store;
  secret: string;
  masterEmail: string;
  now?: () => Date;
};

export type AuthInput = { method: string; body: unknown; cookie: string };

export type PublicUser = { id: string; email: string; isMaster: boolean };

function publicUser(user: StoredUser): PublicUser {
  return { id: user.id, email: user.email, isMaster: user.isMaster };
}

function bodyField(body: unknown, key: string): string {
  if (!body || typeof body !== 'object') return '';
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

/** 마스터(운영자) 계정이 아직 비밀번호를 정하지 않았는지. */
export function needsSetup(users: StoredUser[], masterEmail: string): boolean {
  return !users.some((user) => user.isMaster && user.email === masterEmail && user.hash.length > 0);
}

/* 아주 단순한 실패 횟수 제한 — 같은 리전 인스턴스 안에서만 동작하는 보조 장치다. */
const failures = new Map<string, { count: number; resetAt: number }>();
const FAILURE_WINDOW_MS = 10 * 60 * 1000;
const FAILURE_LIMIT = 12;

function throttleKey(email: string): string {
  return `login:${email}`;
}

function tooManyFailures(key: string, now: number): boolean {
  const entry = failures.get(key);
  if (!entry) return false;
  if (entry.resetAt <= now) {
    failures.delete(key);
    return false;
  }
  return entry.count >= FAILURE_LIMIT;
}

function noteFailure(key: string, now: number): void {
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= now) {
    failures.set(key, { count: 1, resetAt: now + FAILURE_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

function clearFailures(key: string): void {
  failures.delete(key);
}

function sessionPayload(user: StoredUser): Omit<SessionPayload, 'exp'> {
  return { sub: user.id, email: user.email, m: user.isMaster };
}

export async function handleAuth(input: AuthInput, deps: AuthDeps): Promise<ApiResult> {
  const nowDate = deps.now ? deps.now() : new Date();
  const now = nowDate.getTime();
  const secret = deps.secret;

  try {
    if (input.method === 'GET') {
      const users = await deps.store.loadUsers();
      const setupRequired = needsSetup(users, deps.masterEmail);
      const session = secret ? readSession(input.cookie, secret) : null;
      const user = session ? users.find((candidate) => candidate.id === session.sub) ?? null : null;
      return ok({ user: user ? publicUser(user) : null, setupRequired });
    }

    if (input.method !== 'POST') return fail(405, 'method_not_allowed', '지원하지 않는 방식이에요.');
    if (!secret) return fail(503, 'auth_not_configured', '로그인 기능이 아직 설정되지 않았어요.');

    const action = bodyField(input.body, 'action');
    const users = await deps.store.loadUsers();
    const setupRequired = needsSetup(users, deps.masterEmail);

    if (action === 'setup') {
      if (!setupRequired) {
        return fail(409, 'already_setup', '이미 초기 비밀번호가 설정되어 있어요. 로그인해 주세요.');
      }
      const requestedEmail = bodyField(input.body, 'email');
      if (requestedEmail && normalizeEmail(requestedEmail) !== deps.masterEmail) {
        return fail(400, 'master_email_only', `초기 설정은 운영자 계정(${deps.masterEmail})으로만 할 수 있어요.`);
      }
      const password = bodyField(input.body, 'password');
      const confirm = bodyField(input.body, 'confirm');
      const problem = passwordProblem(password);
      if (problem) return fail(400, 'weak_password', problem);
      if (confirm && confirm !== password) return fail(400, 'password_mismatch', '비밀번호 확인이 서로 달라요.');

      const createdAt = nowDate.toISOString();
      const { salt, hash } = hashPassword(password);
      const master: StoredUser = {
        id: newUserId(),
        email: deps.masterEmail,
        salt,
        hash,
        isMaster: true,
        createdAt,
        passwordUpdatedAt: createdAt,
      };
      if (users.some((user) => user.email === master.email)) {
        return fail(409, 'already_setup', '이미 초기 비밀번호가 설정되어 있어요. 로그인해 주세요.');
      }
      await deps.store.saveUsers([...users, master]);
      return ok(
        { user: publicUser(master), setupRequired: false },
        [issueSessionCookie(sessionPayload(master), secret)],
      );
    }

    if (action === 'login') {
      const email = normalizeEmail(bodyField(input.body, 'email'));
      const password = bodyField(input.body, 'password');
      if (!isValidEmail(email) || !password) {
        return fail(401, 'invalid_credentials', '이메일 또는 비밀번호가 맞지 않아요.');
      }
      const key = throttleKey(email);
      if (tooManyFailures(key, now)) {
        return fail(429, 'too_many_attempts', '시도가 너무 잦아요. 10분 뒤에 다시 시도해 주세요.');
      }
      const user = users.find((candidate) => candidate.email === email);
      if (!user || !verifyPassword(password, { salt: user.salt, hash: user.hash })) {
        noteFailure(key, now);
        return fail(401, 'invalid_credentials', '이메일 또는 비밀번호가 맞지 않아요.');
      }
      clearFailures(key);
      return ok({ user: publicUser(user), setupRequired }, [issueSessionCookie(sessionPayload(user), secret)]);
    }

    if (action === 'register') {
      if (setupRequired) {
        return fail(403, 'setup_required', '운영자가 초기 설정을 마친 뒤에 가입할 수 있어요.');
      }
      const email = normalizeEmail(bodyField(input.body, 'email'));
      const password = bodyField(input.body, 'password');
      const confirm = bodyField(input.body, 'confirm');
      if (!isValidEmail(email)) return fail(400, 'invalid_email', '이메일 주소를 다시 확인해 주세요.');
      if (email === deps.masterEmail) {
        return fail(400, 'master_email_only', '운영자 계정으로는 가입할 수 없어요.');
      }
      const problem = passwordProblem(password);
      if (problem) return fail(400, 'weak_password', problem);
      if (confirm && confirm !== password) return fail(400, 'password_mismatch', '비밀번호 확인이 서로 달라요.');
      if (users.some((user) => user.email === email)) {
        return fail(409, 'email_taken', '이미 가입된 이메일이에요. 로그인해 주세요.');
      }
      const createdAt = nowDate.toISOString();
      const { salt, hash } = hashPassword(password);
      const user: StoredUser = {
        id: newUserId(),
        email,
        salt,
        hash,
        isMaster: false,
        createdAt,
        passwordUpdatedAt: createdAt,
      };
      await deps.store.saveUsers([...users, user]);
      return ok({ user: publicUser(user), setupRequired: false }, [issueSessionCookie(sessionPayload(user), secret)]);
    }

    if (action === 'change_password') {
      const session = readSession(input.cookie, secret);
      if (!session) return fail(401, 'login_required', '로그인한 뒤에 비밀번호를 바꿀 수 있어요.');
      const user = users.find((candidate) => candidate.id === session.sub);
      if (!user) return fail(401, 'login_required', '로그인 정보를 찾지 못했어요. 다시 로그인해 주세요.');
      const currentPassword = bodyField(input.body, 'currentPassword');
      const newPassword = bodyField(input.body, 'newPassword');
      const confirm = bodyField(input.body, 'confirm');
      if (!verifyPassword(currentPassword, { salt: user.salt, hash: user.hash })) {
        return fail(400, 'invalid_current_password', '지금 비밀번호가 맞지 않아요.');
      }
      const problem = passwordProblem(newPassword);
      if (problem) return fail(400, 'weak_password', problem);
      if (confirm && confirm !== newPassword) return fail(400, 'password_mismatch', '새 비밀번호 확인이 서로 달라요.');
      const { salt, hash } = hashPassword(newPassword);
      const updated: StoredUser = { ...user, salt, hash, passwordUpdatedAt: nowDate.toISOString() };
      await deps.store.saveUsers(users.map((candidate) => (candidate.id === user.id ? updated : candidate)));
      return ok({ user: publicUser(updated) }, [issueSessionCookie(sessionPayload(updated), secret)]);
    }

    if (action === 'logout') {
      return ok({}, [clearSessionCookie()]);
    }

    return fail(400, 'unknown_action', '알 수 없는 요청이에요.');
  } catch (error) {
    return serverError('auth', error);
  }
}

export function authDeps(overrides: Partial<AuthDeps> = {}): AuthDeps {
  return {
    store: overrides.store ?? defaultStore,
    secret: overrides.secret ?? (process.env.DONTOK_AUTH_SECRET ?? '').trim(),
    masterEmail: overrides.masterEmail ?? (process.env.DONTOK_MASTER_EMAIL ?? DEFAULT_MASTER_EMAIL).trim().toLowerCase(),
    now: overrides.now,
  };
}
