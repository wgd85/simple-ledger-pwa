import { useEffect, useState } from 'react';
import { MicIcon, SendIcon } from './icons';

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onChip: (value: string) => void;
  onMic: () => void;
  listening: boolean;
  listeningText: string;
  notice: string | null;
  showExamples: boolean;
}

const EXAMPLES = ['치과에서 21,700원 썼어', '오늘 월급 100만 원 들어왔어', '지하철 1,400원'];

export function Composer({
  value,
  onChange,
  onSubmit,
  onChip,
  onMic,
  listening,
  listeningText,
  notice,
  showExamples,
}: Props) {
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(false), 900);
    return () => clearTimeout(id);
  }, [flash]);

  const submit = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setFlash(true);
      return;
    }
    onSubmit(trimmed);
  };

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit(value);
      }}
    >
      <div className={`composer-inner ${flash ? 'shake' : ''}`}>
        {showExamples && (
          <div className="composer-examples" aria-label="예시 입력">
            {EXAMPLES.map((example) => (
              <button type="button" key={example} className="chip subtle" onClick={() => onChip(example)}>
                {example}
              </button>
            ))}
          </div>
        )}

        <div className="input-row">
          <button
            type="button"
            className={`mic ${listening ? 'on' : ''}`}
            onClick={onMic}
            aria-label={listening ? '음성 입력 중지' : '음성으로 입력'}
            aria-pressed={listening}
          >
            <MicIcon width={24} height={24} />
            {listening && <span className="pulse" aria-hidden="true" />}
          </button>

          <input
            className="input"
            value={listening && listeningText ? listeningText : value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={listening ? '듣고 있어요…' : '예: 치과에서 21,700원 썼어'}
            aria-label="거래 내용 입력"
            enterKeyHint="send"
            autoComplete="off"
            readOnly={listening}
            maxLength={120}
          />

          <button type="submit" className="send" aria-label="기록하기">
            <SendIcon width={22} height={22} />
          </button>
        </div>

        {listening ? (
          <p className="hint">듣고 있어요. 말씀이 끝나면 자동으로 입력돼요.</p>
        ) : notice ? (
          <p className="hint warn">{notice}</p>
        ) : (
          <p className="hint">한 줄이면 충분해요 · 금액·상점·수단은 자동으로 정리돼요</p>
        )}
      </div>
    </form>
  );
}
