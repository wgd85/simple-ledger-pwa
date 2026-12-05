import { todayLabel } from '../../lib/format';
import { SpeakerIcon, SpeakerOffIcon } from './icons';

interface Props {
  now: Date;
  voiceOn: boolean;
  onToggleVoice: () => void;
  onOpenExport: () => void;
}

export function Header({ now, voiceOn, onToggleVoice, onOpenExport }: Props) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <div className="brand-text">
          <b>초심플 가계부</b>
          <span>{todayLabel(now)}</span>
        </div>
      </div>

      <div className="topbar-actions">
        <button
          type="button"
          className={`icon-btn ${voiceOn ? 'on' : ''}`}
          onClick={onToggleVoice}
          aria-pressed={voiceOn}
          title={voiceOn ? '음성 브리핑 끄기' : '음성 브리핑 켜기'}
        >
          {voiceOn ? <SpeakerIcon width={18} height={18} /> : <SpeakerOffIcon width={18} height={18} />}
        </button>
        <button type="button" className="ghost-btn" onClick={onOpenExport}>
          상세 · 내보내기
        </button>
      </div>
    </header>
  );
}
