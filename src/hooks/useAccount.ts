import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  changePassword as apiChangePassword,
  fetchAuthState,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  setupMaster,
  type AccountUser,
} from '../../lib/account-api';

export interface AccountApi {
  /** 서버에 계정 상태를 처음 물어봤는지 */
  ready: boolean;
  user: AccountUser | null;
  /** 운영자(마스터) 초기 비밀번호가 아직 없는 상태 */
  setupRequired: boolean;
  pending: boolean;
  message: string | null;
  setup: (password: string, confirm: string) => Promise<boolean>;
  login: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string, confirm: string) => Promise<boolean>;
  changePassword: (currentPassword: string, newPassword: string, confirm: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearMessage: () => void;
}

/**
 * 서버 세션(HttpOnly 쿠키)을 기준으로 로그인 상태를 관리한다.
 * 서버에 닿지 않으면(오프라인·점검) 로그인은 그대로 두고 안내만 한다 — 로컬 장부는 계속 쓸 수 있다.
 *
 * `beforeLogout` 은 쿠키를 지우기 전에 불린다. 화면이 마지막 변경을 그 계정 장부로
 * 저장하고 나서 게스트 화면으로 넘어가기 위한 자리다.
 */
export function useAccount(options: { beforeLogout?: () => Promise<void> } = {}): AccountApi {
  const beforeLogoutRef = useRef(options.beforeLogout);
  beforeLogoutRef.current = options.beforeLogout;

  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<AccountUser | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const state = await fetchAuthState();
        if (!alive) return;
        setUser(state.user);
        setSetupRequired(state.setupRequired);
      } catch {
        if (alive) setMessage('서버에 연결하지 못했어요. 기록은 이 기기에 저장하고 있어요.');
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(async (task: () => Promise<AccountUser>, successMessage?: string): Promise<boolean> => {
    setPending(true);
    setMessage(null);
    try {
      const nextUser = await task();
      setUser(nextUser);
      setSetupRequired(false);
      if (successMessage) setMessage(successMessage);
      return true;
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : '요청을 처리하지 못했어요.');
      return false;
    } finally {
      setPending(false);
    }
  }, []);

  const setup = useCallback(
    (password: string, confirm: string) =>
      run(() => setupMaster(password, confirm), '운영자 비밀번호를 설정했어요. 이제 이 계정으로 로그인할 수 있어요.'),
    [run],
  );

  const login = useCallback(
    (email: string, password: string) => run(() => apiLogin(email, password), '로그인했어요. 장부를 서버와 맞출게요.'),
    [run],
  );

  const register = useCallback(
    (email: string, password: string, confirm: string) =>
      run(() => apiRegister(email, password, confirm), '가입하고 로그인했어요. 이제 장부가 서버에 저장돼요.'),
    [run],
  );

  const changePassword = useCallback(
    (currentPassword: string, newPassword: string, confirm: string) =>
      run(() => apiChangePassword(currentPassword, newPassword, confirm), '비밀번호를 바꿨어요.'),
    [run],
  );

  const logout = useCallback(async () => {
    setPending(true);
    try {
      await beforeLogoutRef.current?.();
    } catch {
      /* 마지막 저장이 실패해도 로그아웃은 진행한다 */
    }
    try {
      await apiLogout();
    } catch {
      /* 네트워크가 없어도 화면은 로그아웃 상태로 */
    } finally {
      setPending(false);
      setUser(null);
      setMessage('로그아웃했어요. 이 기기의 게스트 화면으로 돌아갑니다.');
      void fetchAuthState()
        .then((state) => setSetupRequired(state.setupRequired))
        .catch(() => undefined);
    }
  }, []);

  const clearMessage = useCallback(() => setMessage(null), []);

  return { ready, user, setupRequired, pending, message, setup, login, register, changePassword, logout, clearMessage };
}
