import { todayLabel } from '../../lib/format';
import { SpeakerIcon, SpeakerOffIcon } from './icons';

interface Props {
  now: Date;
  voiceOn: boolean;
  hudOn: boolean;
  onToggleVoice: () => void;
  onToggleHud: () => void;
  onOpenExport: () => void;
  onOpenBackup: () => void;
}

export function Header({ now, voiceOn, hudOn, onToggleVoice, onToggleHud, onOpenExport, onOpenBackup }: Props) {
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
          className="ghost-btn backup-btn"
          onClick={onOpenBackup}
          title="이메일 백업·로그인"
        >
          <span className="backup-label-full">이메일 </span>백업
        </button>
        <button type="button" className="ghost-btn" onClick={onOpenExport}>
          <span className="export-label-full">상세 · </span>내보내기
        </button>
      </div>
    </header>
  );
}
