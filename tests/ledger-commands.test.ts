import { describe, expect, it } from 'vitest';
import { createEmptyState, type Tx } from '../lib/model';
import { interpretLedgerInput } from '../lib/ledger-commands';
import { mapAiResponseToInterpretResult } from '../lib/omni-client';
import { computeBalances, computeSummary } from '../lib/finance';
import { hudLine, hudMetrics } from '../lib/hud';
import { QueuedStorageAdapter, type StorageAdapter } from '../lib/storage-adapter';

const NOW = new Date(2026, 11, 5, 10, 30, 0); // 2026-12-05 (토)

let seq = 0;

function classificationOf(type: Tx['type']): Pick<
  Tx,
  'flow_type' | 'account_code' | 'kosis_code' | 'payment_method' | 'owner_type' | 'tax_tag' | 'confidence'
> {
  if (type === 'income') {
    return { flow_type: 'INCOME', account_code: 'INC_OTHER', kosis_code: 'INC_NON_CURRENT', payment_method: 'BANK_TRANSFER', owner_type: 'PERSONAL', tax_tag: null, confidence: 0.9 };
  }
  if (type === 'transfer') {
    return { flow_type: 'TRANSFER', account_code: 'TRF_INTERNAL', kosis_code: 'NON_CONSUMPTION', payment_method: 'BANK_TRANSFER', owner_type: 'PERSONAL', tax_tag: null, confidence: 0.9 };
  }
  if (type === 'invest') {
    return { flow_type: 'INVEST', account_code: 'INV_SAVING', kosis_code: 'NON_CONSUMPTION', payment_method: 'BANK_TRANSFER', owner_type: 'PERSONAL', tax_tag: null, confidence: 0.9 };
  }
  return { flow_type: 'EXPENSE', account_code: 'EXP_LIVING_SHOP', kosis_code: 'C12', payment_method: 'CREDIT_CARD', owner_type: 'PERSONAL', tax_tag: null, confidence: 0.9 };
}

function tx(partial: Partial<Tx> & Pick<Tx, 'type' | 'amount' | 'date'>): Tx {
  seq += 1;
  return {
    id: `t-${seq}`,
    merchant: '테스트',
    category: '기타',
    account: '국민카드',
    source: 'text',
    createdAt: `2026-12-05T10:00:0${seq % 10}.000Z`,
    ...classificationOf(partial.type ?? 'expense'),
    ...partial,
  };
}

function baseState() {
  const state = createEmptyState(NOW, 1000000);
  state.transactions = [
    tx({ type: 'expense', amount: 12000, merchant: '이마트', category: '생활', date: '2026-12-02', account: '신한카드', createdAt: '2026-12-02T10:00:00.000Z' }),
    tx({ type: 'expense', amount: 21700, merchant: '치과', category: '의료', date: '2026-12-05', createdAt: '2026-12-05T09:00:00.000Z' }),
    tx({ type: 'expense', amount: 5600, merchant: '스타벅스', category: '카페', date: '2026-12-05', createdAt: '2026-12-05T09:10:00.000Z' }),
    tx({ type: 'expense', amount: 2500, merchant: '메가커피', category: '카페', date: '2026-12-05', createdAt: '2026-12-05T09:20:00.000Z' }),
    tx({ type: 'expense', amount: 40000, merchant: '백반집', category: '식비', date: '2026-11-20', createdAt: '2026-11-20T12:00:00.000Z' }),
  ];
  return state;
}

const ctxOf = (state = baseState()) => ({ now: NOW, state });

describe('복합 문장 다중 기록', () => {
  it('한 문장에 섞인 지출·수입을 순서대로 나눈다', () => {
    const result = interpretLedgerInput('오늘 점심 9,000원, 마트 32,000원 썼고 월급 100만 원 들어왔어', ctxOf());
    expect(result.action).toBe('record');
    expect(result.items.map((item) => item.amount)).toEqual([9000, 32000, 1000000]);
    expect(result.items.map((item) => item.type)).toEqual(['expense', 'expense', 'income']);
    expect(result.items[1]).toMatchObject({ merchant: '마트', category: '식비' });
    expect(result.items[2]).toMatchObject({ merchant: '월급', category: '급여' });
    expect(result.reply).toContain('3건');
    expect(result.reply).toContain('마트 32,000원 · 식비(장보기)');
    expect(result.reply).toContain('이번 달 지출');
  });

  it('카드·은행 알림 문자 여러 줄을 한 번에 기록한다', () => {
    const sms = [
      '[국민카드] 12/05 09:12 스타벅스 5,600원 승인',
      '[국민카드] 12/05 12:40 김밥천국 8,000원 승인',
      '[카카오뱅크] 12/05 09:00 급여 3,200,000원 입금',
    ].join('\n');
    const result = interpretLedgerInput(sms, ctxOf());

    expect(result.action).toBe('record');
    expect(result.items).toHaveLength(3);
    expect(result.items.map((item) => item.amount)).toEqual([5600, 8000, 3200000]);
    expect(result.items.map((item) => item.merchant)).toEqual(['스타벅스', '김밥천국', '월급']);
    expect(result.items.map((item) => item.account)).toEqual(['국민카드', '국민카드', '카카오뱅크']);
    expect(result.items.every((item) => item.date === '2026-12-05')).toBe(true);
    expect(result.items[2].type).toBe('income');
  });

  it('알림 속 잔액은 거래로 만들지 않는다', () => {
    const result = interpretLedgerInput('[국민카드] 12/05 09:12 스타벅스 5,600원 승인 잔액 1,200,000원', ctxOf());
    expect(result.items).toHaveLength(1);
    expect(result.items[0].amount).toBe(5600);
  });
});

describe('직전 기록 수정', () => {
  it('"A가 아니라 B"로 금액을 고친다', () => {
    const result = interpretLedgerInput('방금 치과 21,700원이 아니라 27,100원이야', ctxOf());
    expect(result.action).toBe('edit');
    expect(result.edits).toHaveLength(1);
    expect(result.edits?.[0].before.amount).toBe(21700);
    expect(result.edits?.[0].after.amount).toBe(27100);
    expect(result.reply).toContain('27,100원');
  });

  it('"B원으로 바꿔"는 마지막 기록을 고친다', () => {
    const result = interpretLedgerInput('방금 거 6,500원으로 바꿔', ctxOf());
    expect(result.action).toBe('edit');
    expect(result.edits?.[0].before.merchant).toBe('메가커피');
    expect(result.edits?.[0].after.amount).toBe(6500);
  });

  it('없는 금액을 고치려 하면 대상을 지어내지 않는다', () => {
    const result = interpretLedgerInput('99,900원이 아니라 88,000원이야', ctxOf());
    expect(result.action).toBe('ask');
    expect(result.edits).toBeUndefined();
    expect(result.reply).toContain('찾지 못했어요');
  });

  it('"커피가 아니라 차 4,500원"은 수정이 아니라 새 기록이다', () => {
    const result = interpretLedgerInput('커피가 아니라 차 4,500원', ctxOf());
    expect(result.action).toBe('record');
    expect(result.items).toHaveLength(1);
  });
});

describe('직전 기록 삭제', () => {
  it('"방금 거 취소해줘"는 가장 최근 기록을 지운다', () => {
    const result = interpretLedgerInput('방금 거 취소해줘', ctxOf());
    expect(result.action).toBe('delete');
    expect(result.deleted).toHaveLength(1);
    expect(result.deleted?.[0].merchant).toBe('메가커피');
  });

  it('"마지막 내역 취소해 줘"도 같은 뜻으로 알아듣는다', () => {
    const result = interpretLedgerInput('마지막 내역 취소해 줘', ctxOf());
    expect(result.action).toBe('delete');
    expect(result.deleted?.[0].merchant).toBe('메가커피');
  });

  it('"마지막 두 건 지워"는 두 건을 지운다', () => {
    const result = interpretLedgerInput('마지막 두 건 지워', ctxOf());
    expect(result.action).toBe('delete');
    expect(result.deleted).toHaveLength(2);
  });

  it('알림 문구의 "승인취소"는 삭제 명령이 아니다', () => {
    const result = interpretLedgerInput('스타벅스 5,600원 승인취소', ctxOf());
    expect(result.action).toBe('record');
    expect(result.items).toHaveLength(1);
  });

  it('"취소 수수료를 냈다"는 기록이지 삭제가 아니다', () => {
    const result = interpretLedgerInput('마지막 커피 취소 수수료 5,000원 냈어', ctxOf());
    expect(result.action).toBe('record');
    expect(result.items[0].amount).toBe(5000);
  });
});

describe('자연어 지출 질의', () => {
  it('이번 달 카페 지출을 분류로 합산한다', () => {
    const result = interpretLedgerInput('이번 달 커피에 얼마 썼어?', ctxOf());
    expect(result.action).toBe('query');
    expect(result.reply).toContain('이번 달');
    expect(result.reply).toContain('카페');
    expect(result.reply).toContain('8,100원');
    expect(result.reply).toContain('2건');
  });

  it('지난달 식비를 기간으로 나눠 답한다', () => {
    const result = interpretLedgerInput('지난달 식비 얼마야?', ctxOf());
    expect(result.action).toBe('query');
    expect(result.reply).toContain('지난달');
    expect(result.reply).toContain('40,000원');
  });

  it('분류 없이 전체 지출과 가장 많이 쓴 항목을 알려준다', () => {
    const result = interpretLedgerInput('이번 달 얼마 썼어?', ctxOf());
    expect(result.action).toBe('query');
    expect(result.reply).toContain('이번 달 지출');
    expect(result.reply).toContain('가장 많이 쓴 건');
  });

  it('가맹점 이름으로도 찾는다', () => {
    const result = interpretLedgerInput('이번 달 스타벅스에 얼마 썼어?', ctxOf());
    expect(result.action).toBe('query');
    expect(result.reply).toContain('스타벅스');
    expect(result.reply).toContain('5,600원');
  });

  it('잔고 질문은 3대 지표로 답한다', () => {
    const state = baseState();
    const result = interpretLedgerInput('지금 잔고 얼마야?', { now: NOW, state });
    const summary = computeSummary(state, NOW);
    expect(result.action).toBe('query');
    expect(result.reply).toContain('총 잔고');
    expect(result.reply).toContain(summary.totalBalance.toLocaleString('ko-KR'));
  });
});

describe('계좌 잔고 설정', () => {
  /** App이 결과를 장부에 반영하는 방식 그대로 기간 시작 잔액을 바꿔 본다. */
  function applyBalances(state: ReturnType<typeof baseState>, balances: NonNullable<ReturnType<typeof interpretLedgerInput>['balances']>) {
    const openings = new Map(balances.map((item) => [item.accountId, item.opening]));
    return {
      ...state,
      accounts: state.accounts.map((item) =>
        openings.has(item.id) ? { ...item, opening: openings.get(item.id) as number } : item,
      ),
    };
  }

  it('"국민은행 잔고 100만원"은 그 계좌 잔고를 100만원으로 맞췄다', () => {
    const state = createEmptyState(NOW);
    state.transactions = [
      tx({ type: 'expense', amount: 250000, account: '국민은행', date: '2026-12-03', createdAt: '2026-12-03T10:00:00.000Z' }),
    ];
    expect(computeBalances(state)['국민은행']).toBe(-250000);

    const result = interpretLedgerInput('국민은행 잔고 100만원', { now: NOW, state });
    expect(result.action).toBe('balance');
    expect(result.balances).toHaveLength(1);
    expect(result.balances?.[0]).toMatchObject({ account: '국민은행', balance: 1000000 });
    expect(result.items).toHaveLength(0);

    const next = applyBalances(state, result.balances ?? []);
    expect(computeBalances(next)['국민은행']).toBe(1000000);
    expect(result.reply).toContain('1,000,000원');
  });

  it('"카카오뱅크 잔액 50만원"도 금액을 놓치지 않는다', () => {
    const result = interpretLedgerInput('카카오뱅크 잔액 50만원', ctxOf());
    expect(result.action).toBe('balance');
    expect(result.reply).not.toContain('금액을 못 찾았어요');
    const next = applyBalances(baseState(), result.balances ?? []);
    expect(computeBalances(next)['카카오뱅크']).toBe(500000);
  });

  it('현금·카드 계좌도 잔고를 맞춘다 (0원 포함)', () => {
    const cash = interpretLedgerInput('현금 잔고 10만원', ctxOf());
    expect(cash.action).toBe('balance');
    expect(computeBalances(applyBalances(baseState(), cash.balances ?? []))['현금']).toBe(100000);

    const card = interpretLedgerInput('신한카드 잔액 0원', ctxOf());
    expect(card.action).toBe('balance');
    expect(card.balances?.[0]).toMatchObject({ account: '신한카드', balance: 0 });
    // 신한카드 지출 12,000원이 있었으니 시작 잔액을 12,000원으로 역산한다.
    expect(card.balances?.[0].opening).toBe(12000);
  });

  it('같은 계좌에 두 번 넣어도 잔고는 목표값 그대로다', () => {
    const state = createEmptyState(NOW);
    const first = interpretLedgerInput('국민은행 잔고 100만원', { now: NOW, state });
    const applied = applyBalances(state, first.balances ?? []);
    expect(computeBalances(applied)['국민은행']).toBe(1000000);

    const second = interpretLedgerInput('국민은행 잔고 100만원', { now: NOW, state: applied });
    expect(second.action).toBe('balance');
    expect(second.balances).toEqual([]);
    expect(second.reply).toContain('이미');
  });

  it('"100만원으로 바꿔"도 기록 수정이 아니라 잔고 설정이다', () => {
    const result = interpretLedgerInput('국민은행 잔고 100만원으로 바꿔', ctxOf());
    expect(result.action).toBe('balance');
    expect(result.edits).toBeUndefined();
  });

  it('계좌가 없으면 잔고를 아무 데나 넣지 않고 되묻는다', () => {
    const result = interpretLedgerInput('잔고 100만원', ctxOf());
    expect(result.action).toBe('ask');
    expect(result.items).toHaveLength(0);
    expect(result.reply).toContain('어느 계좌');
  });

  it('"잔고 맞추기"처럼 계좌·금액이 없으면 예시로 안내한다', () => {
    const result = interpretLedgerInput('잔고 맞추기', ctxOf());
    expect(result.action).toBe('ask');
    expect(result.reply).toContain('국민은행 잔고 100만원');
  });

  it('잔고 질문은 여전히 질의로 답한다', () => {
    expect(interpretLedgerInput('지금 잔고 얼마야?', ctxOf()).action).toBe('query');
    expect(interpretLedgerInput('국민은행 잔고 알려줘', ctxOf()).action).toBe('query');
    expect(interpretLedgerInput('국민은행 잔고는?', ctxOf()).action).toBe('query');
    expect(interpretLedgerInput('이번 달 잔고 얼마야?', ctxOf()).action).toBe('query');
  });

  it('카드·은행 알림 속 잔액은 잔고 설정이 아니라 거래로 남는다', () => {
    const sms = [
      '[국민카드] 12/05 09:12 스타벅스 5,600원 승인 잔액 1,200,000원',
      '[카카오뱅크] 12/05 09:00 급여 3,200,000원 입금 잔액 5,000,000원',
    ].join('\n');
    const result = interpretLedgerInput(sms, ctxOf());
    expect(result.action).toBe('record');
    expect(result.items.map((item) => item.amount)).toEqual([5600, 3200000]);
  });
});

describe('HUD 모드 표시값', () => {
  it('총 잔고와 오늘 쓸 수 있는 돈 두 숫자만 크게 쓴다', () => {
    const summary = computeSummary(baseState(), NOW);
    const metrics = hudMetrics(summary);
    expect(metrics.balance).toMatch(/^₩/);
    expect(metrics.available).toContain('원');
    expect(metrics.caption).toContain('12월');
    expect(metrics.tight).toBe(false);
  });

  it('브리핑은 한 줄로 줄인다', () => {
    expect(hudLine('첫 줄\n둘째 줄')).toBe('첫 줄 둘째 줄');
    expect(hudLine('가'.repeat(100), 20)).toHaveLength(20);
  });
});

describe('오프라인 저장 큐', () => {
  class FlakyAdapter implements StorageAdapter {
    readonly name = 'flaky';
    fail = true;
    saved: unknown[] = [];
    async load() {
      return null;
    }
    async save(state: unknown) {
      if (this.fail) throw new Error('offline');
      this.saved.push(state);
    }
    async clear() {}
  }

  it('저장 실패를 붙잡아 두고 연결되면 다시 저장한다', async () => {
    const inner = new FlakyAdapter();
    const storage = new QueuedStorageAdapter(inner);
    const state = baseState();

    const statuses: string[] = [];
    storage.subscribe((status) => statuses.push(status));

    await storage.save(state);
    expect(storage.queued).toBe(true);
    expect(await storage.load()).toBe(state);
    expect(statuses).toEqual(['pending']);

    inner.fail = false;
    expect(await storage.flush()).toBe(true);
    expect(storage.queued).toBe(false);
    expect(inner.saved).toHaveLength(1);
    expect(statuses).toEqual(['pending', 'idle']);
  });
});

describe('금액이 빠진 말', () => {
  it('"카드값 빠져나갔어"는 금액을 짚어 묻는다(화면과 같은 경로)', () => {
    const state = createEmptyState(new Date(2026, 11, 7, 10, 0, 0));
    const result = interpretLedgerInput('카드값 빠져나갔어', { now: new Date(2026, 11, 7, 10, 0, 0), state });
    expect(result.action).toBe('ask');
    expect(result.reply).toContain('카드값이 얼마였는지');
  });

  it('금액이 없는 다른 말은 기존 안내를 유지한다', () => {
    const state = createEmptyState(new Date(2026, 11, 7, 10, 0, 0));
    const result = interpretLedgerInput('오늘 커피 마셨어', { now: new Date(2026, 11, 7, 10, 0, 0), state });
    expect(result.reply).toContain('금액을 못 찾았어요');
  });
});

describe('새 계좌 잔고 입력과 오타 보정', () => {
  it('등록되지 않은 토스뱅크·농협 잔고 0000원 및 "윈" 오타를 새 계좌로 맞춘다', () => {
    const now = new Date(2026, 11, 8, 8, 0, 0);
    const state = createEmptyState(now);

    const r1 = interpretLedgerInput('토스뱅크 잔고 0000원', { now, state });
    expect(r1.action).toBe('balance');
    expect(r1.balances?.[0]?.account).toBe('토스뱅크');
    expect(r1.balances?.[0]?.balance).toBe(0);
    expect(r1.balances?.[0]?.created?.kind).toBe('bank');

    const r2 = interpretLedgerInput('농협 잔고 0000윈', { now, state });
    expect(r2.action).toBe('balance');
    expect(r2.balances?.[0]?.account).toBe('농협은행');
    expect(r2.balances?.[0]?.balance).toBe(0);

    const r3 = interpretLedgerInput('농협은행 잔고 50만원', { now, state });
    expect(r3.action).toBe('balance');
    expect(r3.balances?.[0]?.account).toBe('농협은행');
    expect(r3.balances?.[0]?.balance).toBe(500000);
  });

  it('OmniRoute AI 응답을 잔고/거래 결과로 매핑한다', () => {
    const now = new Date(2026, 11, 8, 8, 0, 0);
    const state = createEmptyState(now);

    const bal = mapAiResponseToInterpretResult(
      { action: 'balance', account: '토스뱅크', balance: 350000 },
      state,
      now,
    );
    expect(bal?.action).toBe('balance');
    expect(bal?.balances?.[0]?.created?.name).toBe('토스뱅크');
    expect(bal?.balances?.[0]?.balance).toBe(350000);

    const rec = mapAiResponseToInterpretResult(
      {
        action: 'record',
        transactions: [
          {
            date: '2026-12-08',
            merchant_or_desc: '스타벅스 아아',
            amount: 4500,
            flow_type: 'EXPENSE',
            account_code: 'EXP_DINING_CAFE',
            kosis_code: 'C11',
            payment_method: 'CREDIT_CARD',
            owner_type: 'PERSONAL',
            tax_tag: null,
            confidence: 0.95,
          },
        ],
      },
      state,
      now,
    );
    expect(rec?.action).toBe('record');
    expect(rec?.items[0]?.category).toBe('식비');
    expect(rec?.items[0]?.account_code).toBe('EXP_DINING_CAFE');
    expect(rec?.items[0]?.amount).toBe(4500);
  });
});

describe('최근 내역 조회', () => {
  it('"최근 3건 보여줘"는 최근 기록을 날짜와 함께 목록으로 답한다', () => {
    const result = interpretLedgerInput('최근 3건 보여줘', ctxOf());
    expect(result.action).toBe('query');
    expect(result.reply).toContain('최근 3건이에요');
    expect(result.reply).toContain('메가커피');
    expect(result.reply).toContain('치과');
    // 가장 오래된 기록(11월 백반집)은 3건에 들지 않는다.
    expect(result.reply).not.toContain('백반집');
    expect(result.detail).toEqual(
      expect.arrayContaining([{ label: '건수', value: '3건' }]),
    );
  });

  it('"내역 보여줘"는 기본 3건, 기록이 없으면 안내한다', () => {
    expect(interpretLedgerInput('내역 보여줘', ctxOf()).reply).toContain('최근 3건이에요');
    const empty = createEmptyState(NOW);
    expect(interpretLedgerInput('내역 보여줘', { now: NOW, state: empty }).reply).toContain('아직 기록이 없어요');
  });

  it('금액을 묻는 질문은 목록이 아니라 질의로 답한다', () => {
    const result = interpretLedgerInput('이번 달 카페 얼마 썼어', ctxOf());
    expect(result.reply).toContain('8,100원');
    expect(result.reply).not.toContain('최근');
  });
});

describe('"뭐 썼어" 기간별 내역', () => {
  it('"오늘 뭐 썼어?"는 오늘 쓴 것만 나열하고 합계를 말한다', () => {
    const result = interpretLedgerInput('오늘 뭐 썼어?', ctxOf());
    expect(result.action).toBe('query');
    expect(result.reply).toContain('오늘에 쓴 내역 3건이에요');
    expect(result.reply).toContain('치과');
    expect(result.reply).toContain('메가커피');
    // 어제(12/2) 이마트와 지난달 백반집은 오늘 내역이 아니다.
    expect(result.reply).not.toContain('이마트');
    expect(result.reply).not.toContain('백반집');
    expect(result.reply).toContain('지출 합계 29,800원이에요');
  });

  it('"이번 주 뭐 썼어?"는 월요일부터 오늘까지만 센다', () => {
    const result = interpretLedgerInput('이번 주 뭐 썼어?', ctxOf());
    expect(result.reply).toContain('이번 주에 쓴 내역 4건이에요');
    expect(result.reply).toContain('이마트');
    expect(result.reply).not.toContain('백반집');
  });

  it('"지난달 뭐 썼어?"는 지난달 기록만 보여 준다', () => {
    const result = interpretLedgerInput('지난달 뭐 썼어?', ctxOf());
    expect(result.reply).toContain('지난달에 쓴 내역 1건이에요');
    expect(result.reply).toContain('백반집');
    expect(result.reply).not.toContain('치과');
  });

  it('기록이 없는 날은 다음 입력을 안내한다', () => {
    const result = interpretLedgerInput('어제 뭐 샀어?', ctxOf());
    expect(result.reply).toContain('어제에는 아직 기록이 없어요');
  });

  it('"뭐에 제일 많이 썼어?"는 목록이 아니라 가장 큰 분류로 답한다', () => {
    const result = interpretLedgerInput('이번 달 뭐에 제일 많이 썼어?', ctxOf());
    expect(result.reply).toBe('이번 달 가장 많이 쓴 건 의료 21,700원이에요.');
  });

  it('"오늘 내역 뭐야"는 기간을 지켜 오늘 것만 보여 준다', () => {
    const result = interpretLedgerInput('오늘 내역 뭐야', ctxOf());
    expect(result.reply).toContain('오늘 3건이에요');
    expect(result.reply).not.toContain('이마트');
  });

  it('금액을 묻는 "이번 달 얼마 썼어"는 그대로 질의로 답한다', () => {
    const result = interpretLedgerInput('이번 달 얼마 썼어', ctxOf());
    expect(result.reply).toContain('41,800원');
    expect(result.reply).toContain('가장 많이 쓴 건');
  });
});

describe('목록에서 이체 표시', () => {
  it('이체는 상점 대신 "통장 → 카드 이체"로 보여 준다', () => {
    const state = baseState();
    state.transactions.push(
      tx({ type: 'transfer', amount: 520000, merchant: '카드값', category: '이체', account: '국민은행', toAccount: '국민카드', date: '2026-12-05', createdAt: '2026-12-05T09:30:00.000Z' }),
    );
    const result = interpretLedgerInput('오늘 내역 뭐야', { now: NOW, state });
    expect(result.reply).toContain('국민은행 → 국민카드 이체 520,000원');
    expect(result.reply).not.toContain('카드값 520,000원');
  });
});

describe('AI 응답의 계좌·이체 판단', () => {
  const now = new Date(2026, 11, 13, 9, 0, 0);
  const aiTx = (over: Record<string, unknown>) => ({
    action: 'record',
    transactions: [{ date: '2026-12-13', merchant_or_desc: '삼성카드 결제', amount: 30000, flow_type: 'EXPENSE', account_code: 'EXP_LIVING_SHOP', confidence: 0.9, ...over }],
  });

  it('문장에 쓴 카드 이름을 기본 계좌보다 먼저 쓴다', () => {
    const state = createEmptyState(now);
    state.accounts.push({ id: 'samsung', name: '삼성카드', kind: 'credit', opening: 0 });
    const r = mapAiResponseToInterpretResult(aiTx({}), state, now, '삼성카드로 3만원 결제했어');
    expect(r?.items[0]).toMatchObject({ type: 'expense', account: '삼성카드' });
  });

  it('이체라고 말하지 않았으면 AI의 TRANSFER를 지출로 바로잡는다', () => {
    const state = createEmptyState(now);
    state.accounts.push({ id: 'samsung', name: '삼성카드', kind: 'credit', opening: 0 });
    const r = mapAiResponseToInterpretResult(
      aiTx({ flow_type: 'TRANSFER', account_code: 'TRF_INTERNAL' }),
      state,
      now,
      '삼성카드로 3만원 결제했어',
    );
    expect(r?.items[0]).toMatchObject({ type: 'expense', account: '삼성카드' });
    expect(r?.items[0]?.flow_type).toBe('EXPENSE');
  });

  it('이체라고 말했으면 AI의 TRANSFER를 그대로 둔다', () => {
    const r = mapAiResponseToInterpretResult(
      aiTx({ flow_type: 'TRANSFER', account_code: 'TRF_INTERNAL', amount: 100000 }),
      createEmptyState(now),
      now,
      '국민은행에서 카카오뱅크로 10만원 이체했어',
    );
    expect(r?.items[0]?.type).toBe('transfer');
  });
});
