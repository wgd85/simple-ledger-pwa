import { todayLabel } from '../../lib/format';
import { SpeakerIcon, SpeakerOffIcon } from './icons';

interface Props {
  now: Date;
  voiceOn: boolean;
  hudOn: boolean;
  /** 로그인한 계정 이메일 */
  userEmail: string | null;
  /** 운영자 초기 비밀번호가 아직 없는 상태 */
  setupRequired: boolean;
  onToggleVoice: () => void;
  onToggleHud: () => void;
  onOpenAuth: () => void;
  onOpenExport: () => void;
}

export function Header({
  now,
  voiceOn,
  hudOn,
  userEmail,
  setupRequired,
  onToggleVoice,
  onToggleHud,
  onOpenAuth,
  onOpenExport,
}: Props) {
  const accountLabel = userEmail ? userEmail.split('@')[0] : setupRequired ? '초기 설정' : '로그인';

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <div className="brand-text">
          <b>돈톡</b>
          <span>{todayLabel(now)}</span>
        </div>
      </div>

      <div className="topbar-actions">
        <button
          type="button"
          className={`ghost-btn hud-toggle ${hudOn ? 'on' : ''}`}
          onClick={onToggleHud}
          aria-pressed={hudOn}
          title={hudOn ? 'HUD 모드 끄기' : '스마트 글래스 HUD 모드'}
        >
          HUD
        </button>
        <button
          type="button"
          className={`icon-btn ${voiceOn ? 'on' : ''}`}
          onClick={onToggleVoice}
          aria-pressed={voiceOn}
          title={voiceOn ? '음성 브리핑 끄기' : '음성 브리핑 켜기'}
        >
          {voiceOn ? <SpeakerIcon width={18} height={18} /> : <SpeakerOffIcon width={18} height={18} />}
        </button>
        <button
          type="button"
          className={`ghost-btn account-btn ${userEmail ? 'on' : ''}`}
          onClick={onOpenAuth}
          title={userEmail ? `${userEmail} 계정` : setupRequired ? '운영자 초기 비밀번호 설정' : '로그인·회원가입'}
        >
          {userEmail ? (
            <span className="account-dot" aria-hidden="true" />
          ) : (
            <span className="account-emoji" aria-hidden="true">
              {setupRequired ? '🔧' : '🔑'}
            </span>
          )}
          <span className="account-label">{accountLabel}</span>
        </button>
        <button type="button" className="ghost-btn" onClick={onOpenExport}>
          <span className="export-label-full">상세 · </span>내보내기
        </button>
      </div>
    </header>
  );
}
