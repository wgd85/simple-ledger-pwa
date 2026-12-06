import { describe, expect, it } from 'vitest';
import { computeBalances, computeSummary, filterByRange, resolveRange, summarize } from '../lib/finance';
import { createEmptyState, DEFAULT_FIXED, type Tx } from '../lib/model';

const NOW = new Date(2026, 11, 5, 10, 0, 0); // 2026-12-05

let seq = 0;

function classificationOf(type: Tx['type']): Pick<
  Tx,
  'flow_type' | 'account_code' | 'kosis_code' | 'payment_method' | 'owner_type' | 'tax_tag' | 'confidence'
> {
  if (type === 'income') {
    return { flow_type: 'INCOME', account_code: 'INC_WORK_BIZ', kosis_code: 'INC_CURRENT', payment_method: 'BANK_TRANSFER', owner_type: 'PERSONAL', tax_tag: 'TAX_INCOME_WORK', confidence: 0.9 };
  }
  if (type === 'transfer') {
    return { flow_type: 'TRANSFER', account_code: 'TRF_INTERNAL', kosis_code: 'NON_CONSUMPTION', payment_method: 'BANK_TRANSFER', owner_type: 'PERSONAL', tax_tag: null, confidence: 0.9 };
  }
  if (type === 'invest') {
    return { flow_type: 'INVEST', account_code: 'INV_SAVING', kosis_code: 'NON_CONSUMPTION', payment_method: 'BANK_TRANSFER', owner_type: 'PERSONAL', tax_tag: null, confidence: 0.9 };
  }
  return { flow_type: 'EXPENSE', account_code: 'EXP_LIVING_SHOP', kosis_code: 'C12', payment_method: 'CREDIT_CARD', owner_type: 'PERSONAL', tax_tag: null, confidence: 0.9 };
}

function makeTx(partial: Partial<Tx> & Pick<Tx, 'type' | 'amount' | 'date'>): Tx {
  seq += 1;
  return {
    id: `t-${seq}`,
    merchant: '테스트',
    category: '기타',
    account: '국민은행',
    source: 'manual',
    createdAt: `${partial.date}T09:00:00.000Z`,
    ...classificationOf(partial.type ?? 'expense'),
    ...partial,
  };
}

function baseState() {
  const state = createEmptyState(NOW, 0);
  // 빈 장부는 고정지출이 없으므로, 고정지출 계산을 보는 테스트는 기본 항목을 직접 넣는다.
  state.fixed = DEFAULT_FIXED.map((f) => ({ ...f }));
  state.settings = { ...state.settings, safetyBuffer: 100000 };
  state.accounts = state.accounts.map((a) => ({ ...a, opening: a.kind === 'credit' ? 0 : 1000000 }));
  state.transactions = [
    makeTx({ type: 'income', amount: 3000000, account: '국민은행', date: '2026-12-01', category: '급여' }),
    makeTx({ type: 'expense', amount: 450000, account: '국민은행', date: '2026-12-01', fixedId: 'rent', category: '주거' }),
    makeTx({ type: 'expense', amount: 21700, account: '국민카드', date: '2026-12-05', category: '의료' }),
    makeTx({ type: 'expense', amount: 300000, account: '현금', date: '2026-11-03', category: '생활' }),
    makeTx({ type: 'transfer', amount: 200000, account: '국민은행', toAccount: '카카오뱅크', date: '2026-12-02' }),
  ];
  return state;
}

describe('잔고 계산', () => {
  it('수입·지출·이체를 계좌별로 반영한다', () => {
    const balances = computeBalances(baseState());
    expect(balances['국민은행']).toBe(3350000); // 100만 + 300만 - 45만 - 20만
    expect(balances['카카오뱅크']).toBe(1200000);
    expect(balances['현금']).toBe(700000);
    expect(balances['국민카드']).toBeUndefined(); // 카드는 잔고가 아니라 청구 예정액
  });
});

describe('3대 지표', () => {
  const summary = computeSummary(baseState(), NOW);

  it('총 잔고는 은행·현금 합계', () => {
    expect(summary.totalBalance).toBe(5250000);
    expect(summary.accounts).toHaveLength(3);
  });

  it('이번 달 카드·현금 지출', () => {
    expect(summary.monthExpense).toBe(471700);
    expect(summary.monthIncome).toBe(3000000);
    expect(summary.creditDue).toBe(21700);
  });

  it('오늘 쓸 수 있는 돈 = 잔고 - 카드 - 남은 고정지출 - 안전버퍼', () => {
    expect(summary.remainingFixedTotal).toBe(285000);
    expect(summary.available).toBe(5250000 - 21700 - 285000 - 100000);
    expect(summary.available).toBe(4843300);
  });

  it('지난달 같은 기간 대비', () => {
    expect(summary.lastMonthSamePeriodExpense).toBe(300000);
    expect(summary.monthDelta).toBe('지난달 같은 기간보다 57% 많아요');
  });

  it('오늘 기록 집계', () => {
    expect(summary.today).toEqual({ count: 1, expense: 21700, income: 0 });
  });
});

describe('기간 필터', () => {
  it('이번 달 / 지난 달 / 전체', () => {
    const state = baseState();
    const month = resolveRange('month', NOW);
    const lastMonth = resolveRange('lastMonth', NOW);
    expect(month).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(lastMonth).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });

    const monthRows = filterByRange(state.transactions, month);
    expect(monthRows).toHaveLength(4);
    expect(summarize(monthRows)).toMatchObject({ count: 4, expense: 471700, income: 3000000 });

    const lastRows = filterByRange(state.transactions, lastMonth);
    expect(lastRows).toHaveLength(1);
  });

  it('직접 지정 기간', () => {
    const custom = resolveRange('custom', NOW, { from: '2026-12-02', to: '2026-12-03' });
    expect(filterByRange(baseState().transactions, custom)).toHaveLength(1);
  });
});

describe('저축·투자·이체는 지출 합계에서 뺀다', () => {
  const state = baseState();
  state.transactions.push(
    makeTx({ type: 'invest', amount: 500000, account: '국민은행', date: '2026-12-03', category: '저축' }),
    makeTx({ type: 'transfer', amount: 200000, account: '국민은행', toAccount: '카카오뱅크', date: '2026-12-04' }),
    makeTx({ type: 'expense', amount: 200000, account: '국민은행', date: '2026-12-05', category: '경조사' }),
  );
  const summary = computeSummary(state, NOW);

  it('INVEST·TRANSFER는 이번 달 지출에 들어가지 않는다', () => {
    // 기존 지출 471,700 + 가족 용돈 성격 지출 200,000만 포함
    expect(summary.monthExpense).toBe(671700);
  });

  it('저축은 잔고에서 빠지고, 내부 이체는 총 잔고를 바꾸지 않는다', () => {
    // 기존 총 잔고 5,250,000 - 적금 500,000 - 용돈 200,000 (이체는 −/+ 상쇄)
    expect(summary.totalBalance).toBe(4550000);
  });

  it('내보내기 요약은 지출·수입·이체·저축합계를 따로 센다', () => {
    expect(summarize(state.transactions)).toMatchObject({
      expense: 971700,
      income: 3000000,
      transfer: 400000,
      invest: 500000,
    });
  });
});
