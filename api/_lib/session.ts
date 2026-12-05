/** 세션 쿠키 한 곳에서 정의한다 — 발급·확인·삭제가 같은 속성을 쓴다. */
import { SESSION_TTL_SECONDS, signSession, verifySessionToken, type SessionPayload } from './passwords.js';

export const SESSION_COOKIE = 'dontok_session';

function attributes(maxAge: number): string {
  return `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function issueSessionCookie(payload: Omit<SessionPayload, 'exp'>, secret: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const token = signSession({ ...payload, exp }, secret);
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${attributes(SESSION_TTL_SECONDS)}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${attributes(0)}`;
}

export function readSession(cookieHeader: string, secret: string): SessionPayload | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key !== SESSION_COOKIE) continue;
    let value = part.slice(index + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      return null;
    }
    return verifySessionToken(value, secret);
  }
  return null;
}
