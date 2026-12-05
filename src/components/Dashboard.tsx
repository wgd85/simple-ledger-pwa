import type { LedgerState, Tx } from '../../lib/model';
import type { Summary } from '../../lib/finance';
import type { SpeechApi } from '../hooks/useSpeech';
import type { AccountApi } from '../hooks/useAccount';
import { Header } from './Header';
import { SetupCard } from './SetupCard';
import { SummaryHero } from './SummaryHero';
import { ChatPanel, type ChatMessage } from './ChatPanel';
import { Composer } from './Composer';
import { RecentList } from './RecentList';

interface Props {
  now: Date;
  state: LedgerState;
  summary: Summary;
  recent: Tx[];
  messages: ChatMessage[];
  thinking: boolean;
  input: string;
  voiceOn: boolean;
  hudOn: boolean;
  speech: SpeechApi;
  showExamples: boolean;
  /** 지금 보이는 기록이 모두 둘러보기용 샘플인지 */
  onlySamples: boolean;
  account: AccountApi;
  onInput: (value: string) => void;
  onSubmit: (value: string) => void;
  onChip: (value: string) => void;
  onVoice: (value: string) => void;
  onToggleVoice: () => void;
  onToggleHud: () => void;
  onOpenAuth: () => void;
  onOpenExport: () => void;
  onClearSample: () => void;
}

export function Dashboard({
  now,
  summary,
  recent,
  messages,
  thinking,
  input,
  voiceOn,
  hudOn,
  speech,
  showExamples,
  onlySamples,
  account,
  onInput,
  onSubmit,
  onChip,
  onVoice,
  onToggleVoice,
  onToggleHud,
  onOpenAuth,
  onOpenExport,
  onClearSample,
}: Props) {
  const lastAiText = [...messages].reverse().find((m) => m.role === 'ai');

  return (
    <div className="app">
      <div className="glow" aria-hidden="true" />

      <div className="shell">
        <Header
          now={now}
          voiceOn={voiceOn}
          hudOn={hudOn}
          userEmail={account.user?.email ?? null}
          setupRequired={account.setupRequired}
          onToggleVoice={onToggleVoice}
          onToggleHud={onToggleHud}
          onOpenAuth={onOpenAuth}
          onOpenExport={onOpenExport}
        />

        <main className="content">
          <SetupCard account={account} />

          {onlySamples && (
            <div className="sample-banner" role="status">
              <div>
                <b>지금 보이는 기록은 둘러보기용 샘플이에요</b>
                <span>내 장부를 시작하려면 샘플을 지우고 직접 입력해 보세요. 입력한 기록은 이 기기에 저장돼요.</span>
              </div>
              <button type="button" className="ghost-btn" onClick={onClearSample}>
                샘플 데이터 비우기
              </button>
            </div>
          )}

          <SummaryHero summary={summary} />
          <ChatPanel
            messages={messages}
            thinking={thinking}
            onChip={onChip}
            onSpeak={() => {
              if (lastAiText) speech.speak(`${lastAiText.text} ${lastAiText.question ?? ''}`.trim());
            }}
          />
          <RecentList items={recent} onOpen={onOpenExport} />
        </main>
      </div>

      <Composer
        value={input}
        onChange={onInput}
        onSubmit={onSubmit}
        onChip={onChip}
        onMic={() => {
          if (speech.listening) speech.stop();
          else speech.start((text) => onVoice(text));
        }}
        listening={speech.listening}
        listeningText={speech.listeningText}
        notice={speech.notice}
        showExamples={showExamples}
      />
    </div>
  );
}
