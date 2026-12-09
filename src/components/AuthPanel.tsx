import { useState } from 'react';
import type { AccountApi } from '../hooks/useAccount';

export type CloudStatus = 'idle' | 'syncing' | 'synced' | 'error';

interface Props {
  account: AccountApi;
  cloudStatus: CloudStatus;
  cloudMessage: string | null;
  onSyncNow: () => void;
  onOpenLegal: () => void;
}

/** 운영자(마스터) 초기 비밀번호 설정 폼 — 메인 화면 카드와 이 패널이 함께 쓴다. */
export function SetupForm({ account }: { account: AccountApi }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const ready = password.length >= 8 && password === confirm;

  return (
    <form
      className="setup-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void account.setup(password, confirm).then((ok) => {
          if (ok) {
            setPassword('');
            setConfirm('');
          }
        });
      }}
    >
      <label className="auth-field">
        <span>초기 비밀번호 (8자 이상)</span>
        <input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="8자 이상"
        />
      </label>
      <label className="auth-field">
        <span>비밀번호 확인</span>
        <input
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          placeholder="같은 비밀번호 한 번 더"
        />
      </label>
      {confirm.length > 0 && password !== confirm && <p className="auth-message warn">두 비밀번호가 서로 달라요.</p>}
      <div className="auth-actions">
        <button type="submit" className="primary" disabled={!ready || account.pending}>
          {account.pending ? '설정하는 중…' : '운영자 비밀번호 설정'}
        </button>
      </div>
    </form>
  );
}

/**
 * 계정 패널 — 로그인·회원가입·비밀번호 변경·로그아웃.
 * 로그인하지 않아도 장부는 이 기기에 저장되며, 로그인하면 서버에도 저장된다.
 */
export function AuthPanel({ account, cloudStatus, cloudMessage, onSyncNow, onOpenLegal }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [changing, setChanging] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newConfirm, setNewConfirm] = useState('');

  const signedIn = Boolean(account.user);

  const submitAuth = async () => {
    if (mode === 'login') {
      await account.login(email.trim(), password);
    } else {
      await account.register(email.trim(), password, confirm);
    }
    setPassword('');
    setConfirm('');
  };

  const submitChange = async () => {
    const ok = await account.changePassword(currentPassword, newPassword, newConfirm);
    if (ok) {
      setChanging(false);
      setCurrentPassword('');
      setNewPassword('');
      setNewConfirm('');
    }
  };

  const chip = signedIn ? '서버 저장 중' : account.setupRequired ? '초기 설정 필요' : '로그인 가능';

  return (
    <section className="auth-panel" aria-label="계정과 서버 저장">
      <div className="auth-head">
        <div className="auth-title">
          <b>계정 · 서버 저장</b>
          <span>
            {signedIn
              ? '기기를 바꿔도 같은 장부를 이어서 쓸 수 있어요'
              : '로그인하지 않아도 이 기기에 저장돼요 · 게스트 기록은 계정 장부와 따로 보관돼요'}
          </span>
        </div>
        <span className={`auth-chip ${signedIn ? 'on' : account.setupRequired ? '' : 'local'}`}>{chip}</span>
      </div>

      {!signedIn && account.setupRequired && (
        <div className="auth-setup">
          <p className="auth-setup-title">
            <b>운영자 초기 설정</b>
            <span>meta@brgr.app 계정의 첫 비밀번호를 정하면 서비스가 열려요. 일반 사용자는 그 뒤에 가입할 수 있어요.</span>
          </p>
          <SetupForm account={account} />
        </div>
      )}

      {!signedIn && (
        <div className="auth-form">
          <div className="auth-tabs" role="group" aria-label="로그인 방식">
            <button
              type="button"
              className={mode === 'login' ? 'active' : ''}
              onClick={() => setMode('login')}
              aria-pressed={mode === 'login'}
            >
              로그인
            </button>
            <button
              type="button"
              className={mode === 'register' ? 'active' : ''}
              onClick={() => setMode('register')}
              aria-pressed={mode === 'register'}
              disabled={account.setupRequired}
              title={account.setupRequired ? '운영자 초기 설정 뒤에 가입할 수 있어요' : undefined}
            >
              회원가입
            </button>
          </div>

          <label className="auth-field">
            <span>이메일</span>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </label>

          <label className="auth-field">
            <span>비밀번호</span>
            <input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="8자 이상"
            />
          </label>

          {mode === 'register' && (
            <label className="auth-field">
              <span>비밀번호 확인</span>
              <input
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="같은 비밀번호 한 번 더"
              />
            </label>
          )}

          <div className="auth-actions">
            <button
              type="button"
              className="primary"
              onClick={() => void submitAuth()}
              disabled={
                account.pending || !email.trim() || password.length < (mode === 'login' ? 1 : 8) || (mode === 'register' && confirm !== password)
              }
            >
              {account.pending ? '처리 중…' : mode === 'login' ? '로그인' : '가입하고 시작'}
            </button>
          </div>

          {mode === 'register' && account.setupRequired && (
            <p className="auth-message">운영자가 초기 비밀번호를 설정한 뒤에 가입할 수 있어요.</p>
          )}
        </div>
      )}

      {signedIn && (
        <div className="auth-signed">
          <p>
            <b>{account.user?.email}</b>
            <span>
              {account.user?.isMaster ? '운영자 계정 · ' : ''}
              {cloudStatus === 'syncing'
                ? '서버와 맞추는 중…'
                : cloudStatus === 'error'
                  ? '서버 저장이 잠시 멈췄어요 — 이 기기에는 그대로 저장돼요'
                  : cloudStatus === 'synced'
                    ? '이 기기와 서버 장부가 같아요'
                    : '다음 기록부터 서버에 자동 저장해요'}
            </span>
          </p>
          <div className="auth-actions">
            <button type="button" className="ghost-btn" onClick={onSyncNow} disabled={account.pending || cloudStatus === 'syncing'}>
              지금 동기화
            </button>
            <button type="button" className="ghost-btn" onClick={() => setChanging((value) => !value)}>
              {changing ? '비밀번호 변경 닫기' : '비밀번호 변경'}
            </button>
            <button type="button" className="ghost-btn" onClick={() => void account.logout()}>
              로그아웃
            </button>
          </div>

          {changing && (
            <div className="auth-change">
              <label className="auth-field">
                <span>지금 비밀번호</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                />
              </label>
              <label className="auth-field">
                <span>새 비밀번호 (8자 이상)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </label>
              <label className="auth-field">
                <span>새 비밀번호 확인</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newConfirm}
                  onChange={(event) => setNewConfirm(event.target.value)}
                />
              </label>
              <div className="auth-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => void submitChange()}
                  disabled={account.pending || !currentPassword || newPassword.length < 8 || newPassword !== newConfirm}
                >
                  비밀번호 바꾸기
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {(account.message || cloudMessage) && (
        <p className={`auth-message ${cloudStatus === 'error' ? 'warn' : ''}`} role="status">
          {account.message ?? cloudMessage}
        </p>
      )}

      <p className="auth-foot">
        이메일은 로그인과 장부 저장에만 쓰고 광고·마케팅에 쓰지 않아요. 자세한 내용은{' '}
        <button type="button" className="link-inline" onClick={onOpenLegal}>
          개인정보처리방침
        </button>
        을 봐 주세요.
      </p>
    </section>
  );
}
