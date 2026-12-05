import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { HudView } from './components/HudView';
import { ExportModal } from './components/ExportModal';
import type { ChatMessage } from './components/ChatPanel';
import { useSpeech } from './hooks/useSpeech';
import { useEmailAuth } from './hooks/useEmailAuth';
import type { CloudStatus } from './components/AuthPanel';
import { createStorage } from '../lib/storage-adapter';
import { createCloudSync } from '../lib/supabase-auth';
import { createSeedState } from '../lib/seed';
import { createEmptyState, type LedgerState, type Tx } from '../lib/model';
import { computeSummary, sortTransactions } from '../lib/finance';
import { parsedToTx } from '../lib/ai-parser';
import { interpretLedgerInput } from '../lib/ledger-commands';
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
  const auth = useEmailAuth();

  const [state, setState] = useState<LedgerState | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [thinking, setThinking] = useState(false);
  const [input, setInput] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>('idle');
  const [cloudMessage, setCloudMessage] = useState<string | null>(null);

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

  // 로그인하면 클라우드와 한 번 맞춘다. 클라우드가 더 최신이면 불러오고, 아니면 이 기기를 백업한다.
  useEffect(() => {
    const cloud = createCloudSync(auth.session);
    if (!cloud) {
      setCloudStatus('idle');
      return;
    }
    let cancelled = false;
    setCloudStatus('syncing');
    setCloudMessage(null);
    void (async () => {
      const remote = await cloud.pull();
      if (cancelled) return;
      const local = stateRef.current;
      if (!local) return;
      if (remote && remote.updatedAt > local.updatedAt) {
        stateRef.current = remote;
        setState(remote);
        void storage.save(remote);
        setCloudStatus('synced');
        setCloudMessage('클라우드에 있던 최신 장부를 이 기기로 불러왔어요.');
        return;
      }
      const result = await cloud.push(local);
      if (cancelled) return;
      setCloudStatus(result.ok ? 'synced' : 'error');
      setCloudMessage(result.ok ? '이 기기 장부를 클라우드에 백업했어요.' : result.message ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.session, storage]);

  // 기록이 바뀔 때마다 조용히 백업한다(로그인 상태에서만).
  useEffect(() => {
    if (!state || !auth.session) return;
    const cloud = createCloudSync(auth.session);
    if (!cloud) return;
    const timer = setTimeout(() => {
      void (async () => {
        setCloudStatus('syncing');
        const result = await cloud.push(state);
        setCloudStatus(result.ok ? 'synced' : 'error');
        setCloudMessage(result.ok ? null : result.message ?? null);
      })();
    }, 1200);
    return () => clearTimeout(timer);
  }, [state, auth.session]);

  const syncNow = useCallback(async () => {
    const local = stateRef.current;
    const cloud = createCloudSync(auth.session);
    if (!local || !cloud) return;
    setCloudStatus('syncing');
    setCloudMessage(null);
    const remote = await cloud.pull();
    if (remote && remote.updatedAt > local.updatedAt) {
      stateRef.current = remote;
      setState(remote);
      void storage.save(remote);
      setCloudStatus('synced');
      setCloudMessage('클라우드의 최신 장부를 불러왔어요.');
      return;
    }
    const result = await cloud.push(local);
    setCloudStatus(result.ok ? 'synced' : 'error');
    setCloudMessage(result.ok ? '지금 이 기기 장부를 백업했어요.' : result.message ?? null);
  }, [auth.session, storage]);

  // 오프라인 큐: 저장에 실패해도 화면 기록은 유지하고, 연결이 돌아오면 다시 저장한다.
  useEffect(
    () =>
      storage.subscribe((status) => {
        if (status === 'pending') setToast('오프라인이에요 · 연결되면 자동 저장할게요');
      }),
    [storage],
  );

  useEffect(() => {
    const retry = () => void storage.flush();
    const timer = setInterval(retry, 15_000);
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [storage]);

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
      const result = interpretLedgerInput(text, { now: at, state: current });
      let next = current;

      if (result.action === 'record' && result.items.length) {
        const txs = result.items.map((item) => parsedToTx(item, at, source));
        next = {
          ...current,
          transactions: [...current.transactions, ...txs],
          updatedAt: at.toISOString(),
        };
      } else if (result.action === 'edit' && result.edits?.length) {
        const after = new Map(result.edits.map((edit) => [edit.id, edit.after]));
        next = {
          ...current,
          transactions: current.transactions.map((tx) => after.get(tx.id) ?? tx),
          updatedAt: at.toISOString(),
        };
      } else if (result.action === 'delete' && result.deleted?.length) {
        const removed = new Set(result.deleted.map((tx) => tx.id));
        next = {
          ...current,
          transactions: current.transactions.filter((tx) => !removed.has(tx.id)),
          updatedAt: at.toISOString(),
        };
      }

      if (next !== current) {
        stateRef.current = next;
        setState(next);
      }

      const confidence =
        result.action === 'record' && result.items.length
          ? Math.min(...result.items.map((item) => item.confidence))
          : undefined;

      setMessages((prev) => [
        ...prev.slice(-40),
        {
          id: `m-${Date.now()}-a`,
          role: 'ai',
          text: result.reply,
          detail: result.detail,
          chips: result.chips,
          confidence,
          ts: Date.now(),
        },
      ]);
      setThinking(false);

      // 모바일에서 고정 입력 바가 답변을 가리면, 답변이 보이도록 조금 내린다.
      requestAnimationFrame(() => {
        const chat = document.querySelector('.chat');
        if (!chat) return;
        const composer = document.querySelector('.composer');
        const limit = composer ? composer.getBoundingClientRect().top : window.innerHeight;
        const bottom = chat.getBoundingClientRect().bottom;
        if (bottom > limit) window.scrollBy({ top: bottom - limit + 16, behavior: 'smooth' });
      });

      if (current.settings.voice) {
        const spoken = result.reply.length > 130 ? result.reply : `${text}. ${result.reply}`;
        speech.speak(spoken);
      }
    },
    [speech],
  );

  const handleChip = useCallback(
    (chip: string) => {
      if (/(\d|취소|삭제|지워|수정|바꿔|얼마|전체)/.test(chip)) void submit(chip);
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

  const toggleHud = useCallback(() => {
    setState((prev) => {
      if (!prev) return prev;
      return { ...prev, settings: { ...prev.settings, hudMode: !prev.settings.hudMode } };
    });
  }, []);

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

  const toastNode = toast ? (
    <div className="toast" role="status">
      {toast}
    </div>
  ) : null;

  if (state.settings.hudMode) {
    return (
      <>
        <div className="app hud">
          <HudView
            now={now}
            summary={summary}
            messages={messages}
            thinking={thinking}
            input={input}
            listening={speech.listening}
            listeningText={speech.listeningText}
            notice={speech.notice}
            onInput={setInput}
            onSubmit={submit}
            onMic={() => {
              if (speech.listening) speech.stop();
              else speech.start((text) => void submit(text, 'voice'));
            }}
            onExit={toggleHud}
          />
        </div>
        {toastNode}
      </>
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
        hudOn={state.settings.hudMode}
        speech={speech}
        showExamples={showExamples}
        onInput={setInput}
        onSubmit={submit}
        onChip={handleChip}
        onVoice={(text) => void submit(text, 'voice')}
        onToggleVoice={toggleVoice}
        onToggleHud={toggleHud}
        onOpenExport={() => setExportOpen(true)}
        onOpenBackup={() => setExportOpen(true)}
      />

      <ExportModal
        open={exportOpen}
        now={now}
        transactions={state.transactions}
        auth={auth}
        cloudStatus={cloudStatus}
        cloudMessage={cloudMessage}
        onSyncNow={() => void syncNow()}
        onClose={() => setExportOpen(false)}
        onReset={reset}
      />

      {toastNode}
    </>
  );
}
