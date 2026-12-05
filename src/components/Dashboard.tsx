import type { LedgerState, Tx } from '../../lib/model';
import type { Summary } from '../../lib/finance';
import type { SpeechApi } from '../hooks/useSpeech';
import { Header } from './Header';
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
  onInput: (value: string) => void;
  onSubmit: (value: string) => void;
  onChip: (value: string) => void;
  onVoice: (value: string) => void;
  onToggleVoice: () => void;
  onToggleHud: () => void;
  onOpenExport: () => void;
  onOpenBackup: () => void;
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
  onInput,
  onSubmit,
  onChip,
  onVoice,
  onToggleVoice,
  onToggleHud,
  onOpenExport,
  onOpenBackup,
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
          onToggleVoice={onToggleVoice}
          onToggleHud={onToggleHud}
          onOpenExport={onOpenExport}
          onOpenBackup={onOpenBackup}
        />

        <main className="content">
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
