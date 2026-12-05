import { todayLabel } from '../../lib/format';
import { hudLine, hudMetrics } from '../../lib/hud';
import type { Summary } from '../../lib/finance';
import type { ChatMessage } from './ChatPanel';
import { MicIcon, SendIcon } from './icons';

interface Props {
  now: Date;
  summary: Summary;
  messages: ChatMessage[];
  thinking: boolean;
  input: string;
  listening: boolean;
  listeningText: string;
  notice: string | null;
  onInput: (value: string) => void;
  onSubmit: (value: string) => void;
  onMic: () => void;
  onExit: () => void;
}

/** 스마트 글래스용 고대비 미니멀 모드 — 두 숫자와 큰 마이크만 남긴다. */
export function HudView({
  now,
  summary,
  messages,
  thinking,
  input,
  listening,
  listeningText,
  notice,
  onInput,
  onSubmit,
  onMic,
  onExit,
}: Props) {
  const metrics = hudMetrics(summary);
  const last = [...messages].reverse().find((m) => m.role === 'ai');
  const line = thinking ? '기록하는 중…' : hudLine(last?.text ?? '한 줄만 말하면 기록해요', 140);

  return (
    <div className="hud" role="region" aria-label="HUD 모드">
      <div className="hud-glow" aria-hidden="true" />

      <header className="hud-head">
        <span className="hud-tag">HUD</span>
        <span className="hud-date">{todayLabel(now)}</span>
        <button type="button" className="hud-exit" onClick={onExit} aria-pressed="true" title="기본 화면으로 돌아가기">
          기본 화면
        </button>
      </header>

      <main className="hud-main">
        <div className="hud-metric">
          <span>총 잔고</span>
          <b>{metrics.balance}</b>
        </div>
        <div className={`hud-metric ${metrics.tight ? 'neg' : 'accent'}`}>
          <span>오늘 쓸 수 있는 돈</span>
          <b>{metrics.available}</b>
        </div>
        <p className="hud-line">{line}</p>
      </main>

      <form
        className="hud-composer"
        onSubmit={(event) => {
          event.preventDefault();
          const text = (listening && listeningText ? listeningText : input).trim();
          if (text) onSubmit(text);
        }}
      >
        <button
          type="button"
          className={`hud-mic ${listening ? 'on' : ''}`}
          onClick={onMic}
          aria-label={listening ? '음성 입력 중지' : '음성으로 입력'}
          aria-pressed={listening}
        >
          <MicIcon width={34} height={34} />
          {listening && <span className="pulse" aria-hidden="true" />}
        </button>

        <input
          className="hud-input"
          value={listening && listeningText ? listeningText : input}
          onChange={(event) => onInput(event.target.value)}
          placeholder={listening ? '듣고 있어요…' : '한 줄로 말해요'}
          aria-label="거래 내용 입력"
          enterKeyHint="send"
          autoComplete="off"
          readOnly={listening}
          maxLength={300}
        />

        <button type="submit" className="hud-send" aria-label="기록하기">
          <SendIcon width={24} height={24} />
        </button>
      </form>

      <p className="hud-hint">{listening ? '듣고 있어요. 말씀이 끝나면 자동으로 입력돼요.' : notice ?? '말하거나 한 줄로 입력하세요'}</p>
    </div>
  );
}
