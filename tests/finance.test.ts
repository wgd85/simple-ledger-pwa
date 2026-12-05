import { describe, expect, it } from 'vitest';
import { computeBalances, computeSummary, filterByRange, resolveRange, summarize } from '../lib/finance';
import { createEmptyState, type Tx } from '../lib/model';

const NOW = new Date(2026, 11, 5, 10, 0, 0); // 2026-12-05

let seq = 0;
function makeTx(partial: Partial<Tx> & Pick<Tx, 'type' | 'amount' | 'date'>): Tx {
  seq += 1;
  return {
    id: `t-${seq}`,
    merchant: '테스트',
    category: '기타',
    account: '국민은행',
    source: 'manual',
    createdAt: `${partial.date}T09:00:00.000Z`,
    ...partial,
  };
}

function baseState() {
  const state = createEmptyState(NOW, 0);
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
