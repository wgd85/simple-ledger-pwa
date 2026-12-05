import { useState } from 'react';
import type { EmailAuthApi } from '../hooks/useEmailAuth';

export type CloudStatus = 'idle' | 'syncing' | 'synced' | 'error';

interface Props {
  auth: EmailAuthApi;
  cloudStatus: CloudStatus;
  cloudMessage: string | null;
  onSyncNow: () => void;
  onOpenLegal: () => void;
}

/**
 * 뷰 2 상단 — 비로그인 체험은 그대로 두고, 원할 때만 이메일로 백업하는 영역.
 * Supabase 키가 없으면 로컬 모드 안내만 깔끔히 보여 준다.
 */
export function AuthPanel({ auth, cloudStatus, cloudMessage, onSyncNow, onOpenLegal }: Props) {
  const [mode, setMode] = useState<'magic' | 'password'>('magic');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);

  const signedIn = Boolean(auth.session);

  const sendMagic = async () => {
    if (!email.trim()) return;
    const ok = await auth.requestOtp(email.trim());
    if (ok) setCodeSent(true);
  };

  const verify = async () => {
    if (!email.trim() || !code.trim()) return;
    await auth.verifyOtp(email.trim(), code.trim());
  };

  return (
    <section className="auth-panel" aria-label="이메일 백업과 로그인">
      <div className="auth-head">
        <div className="auth-title">
          <b>이메일 백업·로그인</b>
          <span>
            {signedIn
              ? '기기를 바꿔도 장부를 이어서 쓸 수 있어요'
              : '로그인 없이 쓰던 기록은 그대로, 필요할 때만 백업해요'}
          </span>
        </div>
        <span className={`auth-chip ${signedIn ? 'on' : auth.configured ? '' : 'local'}`}>
          {signedIn ? '백업 연결됨' : auth.configured ? '로그인 가능' : '로컬 모드'}
        </span>
      </div>

      {!auth.configured && (
        <p className="auth-local-note">
          지금은 <b>로컬 모드</b>예요. 기록은 이 기기 브라우저에만 저장되고 서버로 보내지 않아요. 이메일 백업을 쓰려면
          운영자가 Supabase 주소와 공개 키를 설정하면 바로 켜져요.
        </p>
      )}

      {auth.configured && !signedIn && (
        <div className="auth-form">
          <div className="auth-tabs" role="group" aria-label="로그인 방식">
            <button
              type="button"
              className={mode === 'magic' ? 'active' : ''}
              onClick={() => setMode('magic')}
              aria-pressed={mode === 'magic'}
            >
              매직링크·코드
            </button>
            <button
              type="button"
              className={mode === 'password' ? 'active' : ''}
              onClick={() => setMode('password')}
              aria-pressed={mode === 'password'}
            >
              비밀번호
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

          {mode === 'password' && (
            <label className="auth-field">
              <span>비밀번호</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="8자 이상"
              />
            </label>
          )}

          {mode === 'magic' && codeSent && (
            <label className="auth-field">
              <span>메일로 받은 6자리 코드</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="123456"
                maxLength={10}
              />
            </label>
          )}

          <div className="auth-actions">
            {mode === 'magic' ? (
              codeSent ? (
                <>
                  <button type="button" className="primary" onClick={verify} disabled={auth.pending}>
                    코드 확인
                  </button>
                  <button type="button" className="ghost-btn" onClick={sendMagic} disabled={auth.pending}>
                    메일 다시 보내기
                  </button>
                </>
              ) : (
                <button type="button" className="primary" onClick={sendMagic} disabled={auth.pending || !email.trim()}>
                  매직링크 보내기
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  className="primary"
                  onClick={() => auth.signIn(email.trim(), password)}
                  disabled={auth.pending || !email.trim() || !password}
                >
                  로그인
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => auth.signUp(email.trim(), password)}
                  disabled={auth.pending || !email.trim() || password.length < 6}
                >
                  처음이면 가입
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {signedIn && (
        <div className="auth-signed">
          <p>
            <b>{auth.email ?? '이메일 사용자'}</b>
            <span>
              {cloudStatus === 'syncing'
                ? '클라우드와 맞추는 중…'
                : cloudStatus === 'error'
                  ? '동기화가 잠시 멈췄어요'
                  : cloudStatus === 'synced'
                    ? '이 기기와 클라우드가 같아요'
                    : '다음 기록부터 자동으로 백업해요'}
            </span>
          </p>
          <div className="auth-actions">
            <button type="button" className="ghost-btn" onClick={onSyncNow} disabled={auth.pending}>
              지금 동기화
            </button>
            <button type="button" className="ghost-btn" onClick={() => void auth.signOut()}>
              로그아웃
            </button>
          </div>
        </div>
      )}

      {(auth.message || cloudMessage) && (
        <p className={`auth-message ${cloudStatus === 'error' ? 'warn' : ''}`} role="status">
          {auth.message ?? cloudMessage}
        </p>
      )}

      <p className="auth-foot">
        이메일은 백업과 로그인에만 쓰고 광고·마케팅에 쓰지 않아요. 자세한 내용은{' '}
        <button type="button" className="link-inline" onClick={onOpenLegal}>
          개인정보처리방침
        </button>
        을 봐 주세요.
      </p>
    </section>
  );
}
