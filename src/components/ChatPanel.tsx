import { useEffect, useRef } from 'react';
import { SpeakerIcon } from './icons';
import { CONFIRM_THRESHOLD } from '../../lib/dontok-prompt';

export interface ChatMessage {
  id: string;
  role: 'user' | 'ai';
  text: string;
  question?: string;
  chips?: string[];
  detail?: { label: string; value: string }[];
  /** 기록된 분류의 최소 확신도 — 0.75 미만이면 확인 배지 */
  confidence?: number;
  ts: number;
}

interface Props {
  messages: ChatMessage[];
  thinking: boolean;
  onChip: (text: string) => void;
  onSpeak: () => void;
}

export function ChatPanel({ messages, thinking, onChip, onSpeak }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const lastAi = [...messages].reverse().find((m) => m.role === 'ai');
  const chips = lastAi?.chips ?? [];

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, thinking]);

  return (
    <section className="chat" aria-label="AI 브리핑과 피드백">
      <div className="chat-head">
        <span className="ai-avatar" aria-hidden="true">
          AI
        </span>
        <div className="chat-title">
          <b>브리핑</b>
          <span>한 줄만 말하면 기록은 제가 할게요</span>
        </div>
        <button type="button" className="icon-btn" onClick={onSpeak} aria-label="최신 브리핑을 음성으로 듣기" title="브리핑 듣기">
          <SpeakerIcon width={18} height={18} />
        </button>
      </div>

      <div className="messages" ref={listRef} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            <div className="bubble">
              <p>{m.text}</p>
              {m.question && <p className="question">{m.question}</p>}
            </div>
            {m.detail && m.detail.length > 0 && (
              <div className="detail">
                {m.detail.map((d) => (
                  <span key={d.label}>
                    <em>{d.label}</em> {d.value}
                  </span>
                ))}
                {typeof m.confidence === 'number' && m.confidence < CONFIRM_THRESHOLD && (
                  <span className="conf-badge" title={`분류 확신도 ${Math.round(m.confidence * 100)}%`}>
                    분류 확인
                  </span>
                )}
              </div>
            )}
          </div>
        ))}

        {thinking && (
          <div className="msg ai">
            <div className="bubble typing" aria-label="분류하는 중">
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
      </div>

      {chips.length > 0 && !thinking && (
        <div className="chips">
          {chips.map((chip) => (
            <button type="button" key={chip} className="chip" onClick={() => onChip(chip)}>
              {chip}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
