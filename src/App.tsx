import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { HudView } from './components/HudView';
import { ExportModal } from './components/ExportModal';
import type { ChatMessage } from './components/ChatPanel';
import { useSpeech } from './hooks/useSpeech';
import { useAccount } from './hooks/useAccount';
import type { CloudStatus } from './components/AuthPanel';
import { createStorage, normalizeState } from '../lib/storage-adapter';
import { pullLedger, pushLedger } from '../lib/account-api';
import { createSeedState } from '../lib/seed';
import { createEmptyState, uid, withoutSampleFixed, type FixedExpense, type LedgerState, type Tx } from '../lib/model';
import { computeSummary, sortTransactions } from '../lib/finance';
import { parsedToTx } from '../lib/ai-parser';
import { interpretLedgerInput } from '../lib/ledger-commands';
import { tryOmniAiParse } from '../lib/omni-client';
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
  const account = useAccount();

  const [state, setState] = useState<LedgerState | null>(null);
  const [stateReady, setStateReady] = useState(false);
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
  const syncedForRef = useRef<string | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const adopt = useCallback(
    (next: LedgerState) => {
      stateRef.current = next;
      setState(next);
      void storage.save(next);
      setMessages([greeting(next)]);
    },
    [storage],
  );

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void (async () => {
      const loaded = await storage.load();
      const initial = loaded ?? createSeedState(new Date());
      stateRef.current = initial;
      setState(initial);
      setStateReady(true);
      if (!loaded) void storage.save(initial);
      setMessages([greeting(initial)]);
    })();
  }, [storage]);

  useEffect(() => {
    if (state) void storage.save(state);
  }, [state, storage]);

  // 로그인하면 서버 장부와 한 번 맞춘다.
  // 서버에 장부가 없으면 45일치 샘플 대신 깨끗한 실사용 장부로 시작하고,
  // 로그인 전에 직접 입력한 기록(샘플 아님)은 그대로 살린다.
  useEffect(() => {
    const userId = account.user?.id ?? null;
    if (!userId) {
      syncedForRef.current = null;
      setCloudStatus('idle');
      setCloudMessage(null);
      return;
    }
    if (!stateReady || syncedForRef.current === userId) return;
    syncedForRef.current = userId;

    let cancelled = false;
    setCloudStatus('syncing');
    setCloudMessage(null);
    void (async () => {
      try {
        const remote = await pullLedger();
        if (cancelled) return;
        const local = stateRef.current;
        const remoteState = remote.ledger ? normalizeState(remote.ledger) : null;
        if (remoteState) {
          adopt(remoteState);
          setCloudStatus('synced');
          setCloudMessage('서버에 저장돼 있던 장부를 이 기기로 불러왔어요.');
          return;
        }
        if (!local) return;
        const own = local.transactions.filter((tx) => tx.source !== 'sample');
        const base = createEmptyState(new Date());
        const next: LedgerState = own.length
          ? { ...base, transactions: own, updatedAt: new Date().toISOString() }
          : base;
        adopt(next);
        await pushLedger(next);
        if (cancelled) return;
        setCloudStatus('synced');
        setCloudMessage(
          own.length
            ? '서버에는 장부가 없어서 이 기기의 내 기록만 올려 새 장부를 시작했어요.'
            : '빈 장부로 시작했어요. 이제 입력하는 기록이 서버에도 저장돼요.',
        );
      } catch {
        if (cancelled) return;
        setCloudStatus('error');
        setCloudMessage('서버에 연결하지 못했어요. 이 기기에는 계속 저장되고 있어요.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account.user?.id, stateReady, adopt]);

  // 기록이 바뀔 때마다 조용히 서버에 저장한다(로그인 상태에서만).
  useEffect(() => {
    if (!state || !account.user) return;
    const timer = setTimeout(() => {
      void (async () => {
        setCloudStatus('syncing');
        try {
          await pushLedger(state);
          setCloudStatus('synced');
          setCloudMessage(null);
        } catch (error) {
          setCloudStatus('error');
          setCloudMessage(error instanceof Error ? error.message : '서버 저장이 잠시 멈췄어요.');
        }
      })();
    }, 1200);
    return () => clearTimeout(timer);
  }, [state, account.user]);

  const syncNow = useCallback(async () => {
    const local = stateRef.current;
    if (!local || !account.user) return;
    setCloudStatus('syncing');
    setCloudMessage(null);
    try {
      const remote = await pullLedger();
      const remoteState = remote.ledger ? normalizeState(remote.ledger) : null;
      if (remoteState && remoteState.updatedAt > local.updatedAt) {
        adopt(remoteState);
        setCloudStatus('synced');
        setCloudMessage('서버의 최신 장부를 불러왔어요.');
        return;
      }
      await pushLedger(local);
      setCloudStatus('synced');
      setCloudMessage('지금 이 기기 장부를 서버에 저장했어요.');
    } catch (error) {
      setCloudStatus('error');
      setCloudMessage(error instanceof Error ? error.message : '서버에 연결하지 못했어요.');
    }
  }, [account.user, adopt]);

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
      let result = interpretLedgerInput(text, { now: at, state: current });
      if (
        result.action === 'ask' ||
        (result.action === 'record' && result.items.some((item) => item.confidence < 0.75 || item.category === '기타'))
      ) {
        const aiResult = await tryOmniAiParse(text, current, at);
        if (aiResult && (aiResult.action !== 'ask' || result.action === 'ask')) {
          result = aiResult;
        }
      }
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
      } else if (result.action === 'balance' && result.balances?.length) {
        // "국민은행 잔고 100만원" — 지금 잔고가 그 금액이 되도록 기간 시작 잔액을 역산하고, 새 계좌는 추가한다.
        const openings = new Map(result.balances.map((item) => [item.accountId, item.opening]));
        const created = result.balances.map((item) => item.created).filter((a): a is NonNullable<typeof a> => Boolean(a));
        next = {
          ...current,
          accounts: [
            ...current.accounts.map((item) =>
              openings.has(item.id) ? { ...item, opening: openings.get(item.id) as number } : item,
            ),
            ...created,
          ],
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

      // 고정 입력 바가 답변을 가리면, 답변이 보이도록 조금 내린다.
      setTimeout(() => {
        const chat = document.querySelector('.chat');
        if (!chat) return;
        const composer = document.querySelector('.composer');
        const limit = composer ? composer.getBoundingClientRect().top : window.innerHeight;
        const bottom = chat.getBoundingClientRect().bottom;
        if (bottom > limit) window.scrollBy({ top: bottom - limit + 16, behavior: 'smooth' });
      }, 90);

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
      adopt(next);
      setToast(mode === 'seed' ? '샘플 데이터로 되돌렸어요' : '장부를 비웠어요');
    },
    [adopt],
  );

  /** 샘플 기록만 골라 지우고, 직접 입력한 기록은 남긴다. */
  const clearSample = useCallback(() => {
    const current = stateRef.current;
    if (!current) return;
    const own = current.transactions.filter((tx) => tx.source !== 'sample');
    // 샘플 고정지출은 함께 걷어내고, 직접 추가한 고정지출은 그대로 둔다.
    const fixed = withoutSampleFixed(current.fixed);
    const next: LedgerState = { ...current, transactions: own, fixed, updatedAt: new Date().toISOString() };
    adopt(next);
    setToast(own.length ? '샘플을 지웠어요 · 내 기록은 그대로예요' : '샘플을 지우고 빈 장부로 시작해요');
    setExportOpen(false);
  }, [adopt]);

  const updateAccountOpening = useCallback((id: string, opening: number) => {
    const current = stateRef.current;
    if (!current) return;
    const next: LedgerState = {
      ...current,
      accounts: current.accounts.map((item) => (item.id === id ? { ...item, opening } : item)),
      updatedAt: new Date().toISOString(),
    };
    stateRef.current = next;
    setState(next);
    setToast('계좌 초기 잔액을 저장했어요');
  }, []);

  const addFixed = useCallback((draft: Omit<FixedExpense, 'id'>) => {
    const current = stateRef.current;
    if (!current) return;
    const next: LedgerState = {
      ...current,
      fixed: [...current.fixed, { ...draft, id: uid('fixed') }],
      updatedAt: new Date().toISOString(),
    };
    stateRef.current = next;
    setState(next);
    setToast('고정지출을 추가했어요');
  }, []);

  const removeFixed = useCallback((id: string) => {
    const current = stateRef.current;
    if (!current) return;
    const next: LedgerState = {
      ...current,
      fixed: current.fixed.filter((item) => item.id !== id),
      updatedAt: new Date().toISOString(),
    };
    stateRef.current = next;
    setState(next);
    setToast('고정지출을 지웠어요');
  }, []);

  const summary = useMemo(() => (state ? computeSummary(state, now) : null), [state, now]);
  const recent = useMemo(() => (state ? sortTransactions(state.transactions).slice(0, 3) : []), [state]);
  const showExamples = !messages.some((m) => m.role === 'user');
  const onlySamples = Boolean(state && state.transactions.length > 0 && state.transactions.every((tx) => tx.source === 'sample'));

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
        onlySamples={onlySamples}
        account={account}
        onInput={setInput}
        onSubmit={submit}
        onChip={handleChip}
        onVoice={(text) => void submit(text, 'voice')}
        onToggleVoice={toggleVoice}
        onToggleHud={toggleHud}
        onOpenAuth={() => setExportOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onClearSample={clearSample}
      />

      <ExportModal
        open={exportOpen}
        now={now}
        state={state}
        account={account}
        cloudStatus={cloudStatus}
        cloudMessage={cloudMessage}
        onSyncNow={() => void syncNow()}
        onClose={() => setExportOpen(false)}
        onReset={reset}
        onClearSample={clearSample}
        onAccountOpening={updateAccountOpening}
        onAddFixed={addFixed}
        onRemoveFixed={removeFixed}
      />

      {toastNode}
    </>
  );
}
