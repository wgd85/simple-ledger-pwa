import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createAuth,
  parseAuthRedirect,
  type AuthSession,
} from '../../lib/supabase-auth';

export type AuthStatus = 'local' | 'signedOut' | 'signedIn' | 'working' | 'error';

export interface EmailAuthApi {
  configured: boolean;
  session: AuthSession | null;
  email: string | null;
  status: AuthStatus;
  message: string | null;
  pending: boolean;
  requestOtp: (email: string) => Promise<boolean>;
  verifyOtp: (email: string, code: string) => Promise<boolean>;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  clearMessage: () => void;
}

/**
 * 이메일 백업·로그인 상태. Supabase 키가 없으면 configured=false 로
 * 로컬 모드 안내만 하고 아무 네트워크 요청도 하지 않는다.
 */
export function useEmailAuth(): EmailAuthApi {
  const adapter = useMemo(() => createAuth(), []);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [status, setStatus] = useState<AuthStatus>(adapter ? 'signedOut' : 'local');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!adapter) return;
    let alive = true;

    const restore = async () => {
      // 매직링크로 돌아온 경우 #access_token=... 를 먼저 읽는다.
      const hash = globalThis.location?.hash ?? '';
      const redirected = parseAuthRedirect(hash);
      if (redirected) {
        if (!redirected.user.id) {
          const user = await adapter.getUser(redirected);
          if (user) redirected.user = user;
        }
        adapter.saveSession(redirected);
        if (alive) {
          setSession(redirected);
          setStatus(redirected.user.id ? 'signedIn' : 'signedOut');
          setMessage(redirected.user.id ? '이메일 백업에 연결했어요.' : '로그인 정보를 확인하지 못했어요. 다시 시도해 주세요.');
        }
        try {
          globalThis.history?.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
        } catch {
          /* noop */
        }
        return;
      }
      if (hash.includes('error_description')) {
        setMessage('로그인 링크가 만료됐거나 이미 사용됐어요. 메일을 다시 보내 주세요.');
      }

      const stored = adapter.loadSession();
      if (!stored) {
        if (alive) setStatus('signedOut');
        return;
      }
      if (stored.expires_at > Date.now() + 30_000) {
        if (alive) {
          setSession(stored);
          setStatus('signedIn');
        }
        return;
      }
      const refreshed = await adapter.refresh(stored);
      if (!alive) return;
      if (refreshed) {
        setSession(refreshed);
        setStatus('signedIn');
      } else {
        adapter.clearSession();
        setStatus('signedOut');
        setMessage('로그인이 만료됐어요. 다시 연결해 주세요.');
      }
    };

    void restore();
    return () => {
      alive = false;
    };
  }, [adapter]);

  const run = useCallback(
    async (task: () => Promise<{ ok: boolean; session?: AuthSession; message?: string }>): Promise<boolean> => {
      if (!adapter) {
        setMessage('이메일 백업은 운영자가 Supabase 키를 설정하면 켜져요.');
        return false;
      }
      setPending(true);
      setStatus('working');
      setMessage(null);
      const result = await task();
      setPending(false);
      if (result.session) {
        setSession(result.session);
        setStatus('signedIn');
      } else if (result.ok) {
        setStatus('signedOut');
      } else {
        setStatus('signedOut');
      }
      if (result.message) setMessage(result.message);
      return result.ok;
    },
    [adapter],
  );

  const requestOtp = useCallback(
    (email: string) => run(() => adapter!.requestOtp(email)),
    [adapter, run],
  );

  const verifyOtp = useCallback(
    (email: string, code: string) => run(() => adapter!.verifyOtp(email, code)),
    [adapter, run],
  );

  const signIn = useCallback(
    (email: string, password: string) => run(() => adapter!.signInWithPassword(email, password)),
    [adapter, run],
  );

  const signUp = useCallback(
    (email: string, password: string) => run(() => adapter!.signUp(email, password)),
    [adapter, run],
  );

  const signOut = useCallback(async () => {
    if (session && adapter) await adapter.signOut(session);
    if (adapter) adapter.clearSession();
    setSession(null);
    setStatus(adapter ? 'signedOut' : 'local');
    setMessage('로그아웃했어요. 이 기기 저장은 그대로 남아 있어요.');
  }, [adapter, session]);

  const clearMessage = useCallback(() => setMessage(null), []);

  return {
    configured: Boolean(adapter),
    session,
    email: session?.user?.email ?? null,
    status,
    message,
    pending,
    requestOtp,
    verifyOtp,
    signIn,
    signUp,
    signOut,
    clearMessage,
  };
}
