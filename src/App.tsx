import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { ExportModal } from './components/ExportModal';
import type { ChatMessage } from './components/ChatPanel';
import { useSpeech } from './hooks/useSpeech';
import { createStorage } from '../lib/storage-adapter';
import { createSeedState } from '../lib/seed';
import { createEmptyState, type LedgerState, type Tx } from '../lib/model';
import { computeSummary, sortTransactions } from '../lib/finance';
import { parseLedgerText, parsedToTx } from '../lib/ai-parser';
import { buildBriefing } from '../lib/insights';

function greeting(state: LedgerState): ChatMessage {
  const briefing = buildBriefing(state, new Date());
  return {
    id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'ai',
    text: briefing.text,
    question: briefing.question,
    chips: briefing.chips,
    ts: Date.now(),
  };
}

export default function App() {
  const storage = useMemo(() => createStorage(), []);
  const speech = useSpeech();

  const [state, setState] = useState<LedgerState | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [thinking, setThinking] = useState(false);
  const [input, setInput] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  const stateRef = useRef<LedgerState | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void (async () => {
      const loaded = await storage.load();
      const initial = loaded ?? createSeedState(new Date());
      stateRef.current = initial;
      setState(initial);
      if (!loaded) void storage.save(initial);
      setMessages([greeting(initial)]);
    })();
  }, [storage]);

  useEffect(() => {
    if (state) void storage.save(state);
  }, [state, storage]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  const submit = useCallback(
    async (raw: string, source: Tx['source'] = 'text') => {
      const text = raw.trim();
      const current = stateRef.current;
      if (!text || !current) return;

      speech.silence();
      setInput('');
      setMessages((prev) => [...prev.slice(-40), { id: `m-${Date.now()}-u`, role: 'user', text, ts: Date.now() }]);
      setThinking(true);

      await new Promise((resolve) => setTimeout(resolve, 320));

      const at = new Date();
      const result = parseLedgerText(text, { now: at, state: current });
      if (result.tx) {
        const tx = parsedToTx(result.tx, at, source);
        const next: LedgerState = {
          ...current,
          transactions: [...current.transactions, tx],
          updatedAt: at.toISOString(),
        };
        stateRef.current = next;
        setState(next);
      }

      setMessages((prev) => [
        ...prev.slice(-40),
        {
          id: `m-${Date.now()}-a`,
          role: 'ai',
          text: result.reply,
          detail: result.detail,
          ts: Date.now(),
        },
      ]);
      setThinking(false);

      if (current.settings.voice) speech.speak(`${text}. ${result.reply}`);
    },
    [speech],
  );

  const handleChip = useCallback(
    (chip: string) => {
      if (/\d/.test(chip)) void submit(chip);
      else setInput(chip);
    },
    [submit],
  );

  const toggleVoice = useCallback(() => {
    setState((prev) => {
      if (!prev) return prev;
      const voice = !prev.settings.voice;
      if (!voice) speech.silence();
      return { ...prev, settings: { ...prev.settings, voice } };
    });
  }, [speech]);

  const reset = useCallback(
    (mode: 'seed' | 'empty') => {
      const next = mode === 'seed' ? createSeedState(new Date()) : createEmptyState(new Date());
      stateRef.current = next;
      setState(next);
      void storage.save(next);
      setMessages([greeting(next)]);
      setToast(mode === 'seed' ? '샘플 데이터로 되돌렸어요' : '장부를 비웠어요');
    },
    [storage],
  );

  const summary = useMemo(() => (state ? computeSummary(state, now) : null), [state, now]);
  const recent = useMemo(() => (state ? sortTransactions(state.transactions).slice(0, 3) : []), [state]);
  const showExamples = !messages.some((m) => m.role === 'user');

  if (!state || !summary) {
    return (
      <div className="splash" role="status">
        <span className="splash-dot" />
        불러오는 중…
      </div>
    );
  }

  return (
    <>
      <Dashboard
        now={now}
        state={state}
        summary={summary}
        recent={recent}
        messages={messages}
        thinking={thinking}
        input={input}
        voiceOn={state.settings.voice}
        speech={speech}
        showExamples={showExamples}
        onInput={setInput}
        onSubmit={submit}
        onChip={handleChip}
        onVoice={(text) => void submit(text, 'voice')}
        onToggleVoice={toggleVoice}
        onOpenExport={() => setExportOpen(true)}
      />

      <ExportModal
        open={exportOpen}
        now={now}
        transactions={state.transactions}
        onClose={() => setExportOpen(false)}
        onReset={reset}
      />

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
