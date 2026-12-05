/**
 * 비밀번호 해시와 세션 토큰.
 *
 * 비밀번호는 scrypt(랜덤 salt)로만 저장하고, 세션은 HMAC-SHA256 서명 토큰을
 * HttpOnly 쿠키로 내보낸다. 비밀값(해시·서명 키)은 응답이나 로그에 남기지 않는다.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;
const SCRYPT_KEYLEN = 64;

export type PasswordHash = { salt: string; hash: string };

export function hashPassword(password: string): PasswordHash {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, stored: PasswordHash): boolean {
  try {
    const expected = Buffer.from(stored.hash, 'hex');
    const actual = scryptSync(password, stored.salt, expected.length || SCRYPT_KEYLEN);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function newUserId(): string {
  return `u-${randomBytes(9).toString('hex')}`;
}

export function newSecret(): string {
  return randomBytes(48).toString('base64url');
}

/* --------------------------------------------------------------- 세션 토큰 */

export type SessionPayload = {
  /** 사용자 id */
  sub: string;
  email: string;
  /** master 여부 */
  m: boolean;
  /** 만료 epoch seconds */
  exp: number;
};

export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

function b64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

export function signSession(payload: SessionPayload, secret: string): string {
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifySessionToken(token: string, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = createHmac('sha256', secret).update(body).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<SessionPayload>;
    if (typeof parsed.sub !== 'string' || typeof parsed.email !== 'string') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSeconds) return null;
    return { sub: parsed.sub, email: parsed.email, m: parsed.m === true, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 200;
}

export function passwordProblem(password: string): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상으로 정해 주세요.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) return '비밀번호가 너무 길어요.';
  return null;
}
