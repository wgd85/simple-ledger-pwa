import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { HudView } from './components/HudView';
import { ExportModal } from './components/ExportModal';
import type { ChatMessage } from './components/ChatPanel';
import { useSpeech } from './hooks/useSpeech';
import { useAccount } from './hooks/useAccount';
import type { CloudStatus } from './components/AuthPanel';
import { createStorage, ledgerStorageKey, normalizeState } from '../lib/storage-adapter';
import { pullLedger, pushLedger } from '../lib/account-api';
import { reconcileLoginLedger } from '../lib/ledger-identity';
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
  const speech = useSpeech();
  // 로그아웃 직전에 마지막 기록을 서버에 밀어 넣는다(디바운스 대기 중인 저장 유실 방지).
  const flushCloudRef = useRef<(() => Promise<void>) | null>(null);
  const account = useAccount({ beforeLogout: () => flushCloudRef.current?.() ?? Promise.resolve() });

  /**
   * 지금 화면이 누구의 장부인지.
   * undefined = 아직 모름(계정 확인 전) / null = 게스트(비로그인) / string = 로그인 사용자 id
   */
  const identity = account.ready ? (account.user?.id ?? null) : undefined;

  // 저장소도 정체성별로 따로 연다 — 게스트·사용자A·사용자B가 같은 칸을 쓰지 않는다.
  const storage = useMemo(() => createStorage(undefined, ledgerStorageKey(identity ?? null)), [identity]);

  const [state, setState] = useState<LedgerState | null>(null);
  /** state 가 어느 정체성의 장부인지 — 남의 장부를 화면에 그리지 않기 위한 표식 */
  const [owner, setOwner] = useState<string | null | undefined>(undefined);
  /** 로그인 사용자의 첫 서버 장부 맞추기가 끝났는지 — 끝나기 전 빈 장부를 잠깐 보여 주지 않는다. */
  const [syncSettled, setSyncSettled] = useState(false);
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
  const ownerRef = useRef<string | null | undefined>(undefined);
  const identityRef = useRef<string | null | undefined>(identity);
  /** 이 정체성으로 서버와 한 번 맞춘 뒤에만 자동 저장을 허용한다. */
  const syncedForRef = useRef<string | null>(null);
  /** 서버 장부를 실제로 받아 본 뒤에만 자동 저장을 열어 둔다(연결 실패 상태에서 덮어쓰지 않게). */
  const pushReadyRef = useRef(false);
  /** 서버에 마지막으로 알려진 장부의 updatedAt */
  const serverVersionRef = useRef<string | null>(null);
  /** 이 정체성의 이 기기 사본(저장된 것이 없으면 null) — 빈 장부로 서버를 덮지 않기 위해 따로 든다. */
  const cacheRef = useRef<LedgerState | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    identityRef.current = identity;
  }, [identity]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const adopt = useCallback((next: LedgerState) => {
    stateRef.current = next;
    setState(next);
    setMessages([greeting(next)]);
  }, []);

  // 1) 이 정체성의 장부를 이 기기에서 연다. 다른 정체성의 칸은 읽지 않는다.
  useEffect(() => {
    if (identity === undefined) return;
    let cancelled = false;
    ownerRef.current = undefined;
    cacheRef.current = null;
    pushReadyRef.current = false;
    setOwner(undefined);
    setSyncSettled(identity === null);
    setStateReady(false);
    setMessages([]);
    setToast(null);
    setThinking(false);
    setInput('');
    void (async () => {
      const cached = await storage.load();
      if (cancelled) return;
      // 게스트는 체험용 샘플로, 로그인 사용자는 깨끗한 빈 장부로 시작한다(서버 장부는 2)에서 받는다).
      const initial = cached ?? (identity ? createEmptyState(new Date()) : createSeedState(new Date()));
      cacheRef.current = cached;
      if (!cached) void storage.save(initial);
      ownerRef.current = identity;
      stateRef.current = initial;
      setState(initial);
      setOwner(identity);
      setMessages([greeting(initial)]);
      setStateReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [identity, storage]);

  // 2) 지금 정체성의 장부만 그 정체성의 칸에 저장한다.
  useEffect(() => {
    if (!state || owner === undefined || owner !== identity) return;
    void storage.save(state);
  }, [state, storage, owner, identity]);

  // 3) 로그인하면 그 계정의 서버 장부를 기준으로 한 번 맞춘다.
  //    게스트 기록은 여기로 넘어오지 않는다 — 서버 장부가 없으면 빈 장부로 시작한다.
  useEffect(() => {
    if (identity === undefined) return;
    if (!identity) {
      syncedForRef.current = null;
      serverVersionRef.current = null;
      pushReadyRef.current = false;
      setSyncSettled(true);
      setCloudStatus('idle');
      setCloudMessage(null);
      return;
    }
    if (!stateReady || owner !== identity || !stateRef.current) return;
    if (syncedForRef.current === identity) return;
    syncedForRef.current = identity;

    let cancelled = false;
    setCloudStatus('syncing');
    setCloudMessage(null);
    // 서버가 응답하지 않아도 화면이 계속 가려지지는 않게 한다.
    const safety = setTimeout(() => setSyncSettled(true), 6000);
    void (async () => {
      try {
        const remote = await pullLedger();
        if (cancelled || identityRef.current !== identity) return;
        const remoteState = remote.ledger ? normalizeState(remote.ledger) : null;
        const decision = reconcileLoginLedger(remoteState, cacheRef.current, new Date());
        adopt(decision.state);
        if (decision.push) await pushLedger(decision.state, identity);
        if (cancelled || identityRef.current !== identity) return;
        serverVersionRef.current = decision.state.updatedAt;
        pushReadyRef.current = true;
        setCloudStatus('synced');
        setCloudMessage(
          decision.source === 'remote'
            ? '서버에 저장돼 있던 장부를 이 기기로 불러왔어요.'
            : decision.source === 'cache'
              ? '이 기기에 있던 이 계정의 기록을 서버 장부로 올렸어요.'
              : '빈 장부로 시작했어요. 이제 입력하는 기록이 서버에도 저장돼요.',
        );
      } catch {
        if (cancelled || identityRef.current !== identity) return;
        setCloudStatus('error');
        setCloudMessage('서버에 연결하지 못했어요. 기록은 이 계정의 이 기기 저장소에 남아 있어요.');
      } finally {
        if (!cancelled) {
          clearTimeout(safety);
          setSyncSettled(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(safety);
    };
  }, [identity, owner, stateReady, adopt]);

  // 4) 기록이 바뀔 때마다 조용히 서버에 저장한다(서버와 한 번 맞춘 로그인 사용자만).
  useEffect(() => {
    if (!state || !identity || owner !== identity) return;
    if (syncedForRef.current !== identity || !pushReadyRef.current) return;
    if (serverVersionRef.current === state.updatedAt) return;
    const timer = setTimeout(() => {
      if (identityRef.current !== identity || ownerRef.current !== identity) return;
      void (async () => {
        setCloudStatus('syncing');
        try {
          await pushLedger(state, identity);
          if (identityRef.current !== identity) return;
          serverVersionRef.current = state.updatedAt;
          setCloudStatus('synced');
          setCloudMessage(null);
        } catch (error) {
          if (identityRef.current !== identity) return;
          setCloudStatus('error');
          setCloudMessage(error instanceof Error ? error.message : '서버 저장이 잠시 멈췄어요.');
        }
      })();
    }, 1200);
    return () => clearTimeout(timer);
  }, [state, identity, owner]);

  // 로그아웃 직전 호출 — 대기 중인 마지막 변경을 그 계정 장부로 보낸다.
  useEffect(() => {
    flushCloudRef.current = async () => {
      const local = stateRef.current;
      const id = identityRef.current;
      if (!local || !id || ownerRef.current !== id) return;
      if (syncedForRef.current !== id || !pushReadyRef.current) return;
      if (serverVersionRef.current === local.updatedAt) return;
      try {
        await pushLedger(local, id);
        serverVersionRef.current = local.updatedAt;
      } catch {
        /* 로그아웃은 그대로 진행 — 이 계정의 기기 사본은 남아 있다 */
      }
    };
  }, []);

  const syncNow = useCallback(async () => {
    const local = stateRef.current;
    if (!local || !identity || ownerRef.current !== identity) return;
    setCloudStatus('syncing');
    setCloudMessage(null);
    try {
      const remote = await pullLedger();
      if (identityRef.current !== identity) return;
      const remoteState = remote.ledger ? normalizeState(remote.ledger) : null;
      const decision = reconcileLoginLedger(remoteState, local, new Date());
      if (decision.state !== local) adopt(decision.state);
      if (decision.push) await pushLedger(decision.state, identity);
      if (identityRef.current !== identity) return;
      serverVersionRef.current = decision.state.updatedAt;
      syncedForRef.current = identity;
      pushReadyRef.current = true;
      setSyncSettled(true);
      setCloudStatus('synced');
      setCloudMessage(
        decision.source === 'remote'
          ? '서버의 최신 장부를 불러왔어요.'
          : '지금 이 기기 장부를 서버에 저장했어요.',
      );
    } catch (error) {
      if (identityRef.current !== identity) return;
      setCloudStatus('error');
      setCloudMessage(error instanceof Error ? error.message : '서버에 연결하지 못했어요.');
    }
  }, [identity, adopt]);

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
      // 규칙 파서가 새로 만든 계좌는 AI가 답을 대신해도 남겨 둔다(거래가 없는 계좌를 가리키지 않게).
      const ruleCreated = result.createdAccounts;
      if (
        result.action === 'ask' ||
        (result.action === 'record' && result.items.some((item) => item.confidence < 0.75 || item.category === '기타'))
      ) {
        const aiResult = await tryOmniAiParse(
          text,
          ruleCreated?.length ? { ...current, accounts: [...current.accounts, ...ruleCreated] } : current,
          at,
        );
        if (aiResult && (aiResult.action !== 'ask' || result.action === 'ask')) {
          result = ruleCreated?.length ? { ...aiResult, createdAccounts: ruleCreated } : aiResult;
        }
      }
      let next = current;

      if (result.action === 'record' && result.items.length) {
        const txs = result.items.map((item) => parsedToTx(item, at, source));
        // 이체 도중 처음 나온 계좌는 함께 추가한다("농협에서 국민은행으로 이체").
        const created = (result.createdAccounts ?? []).filter(
          (account) => !current.accounts.some((item) => item.name === account.name),
        );
        next = {
          ...current,
          accounts: created.length ? [...current.accounts, ...created] : current.accounts,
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

  if (!state || !summary || owner !== identity || !syncSettled) {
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
