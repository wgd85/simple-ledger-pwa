import type { LedgerState, Tx, TxType } from './model';
import { fromISODate, isSameDay, monthKey, startOfMonth, toISODate } from './date-utils';
import { pctText } from './format';

export interface AccountBalance {
  id: string;
  name: string;
  kind: 'bank' | 'cash';
  balance: number;
}

export interface RemainingFixed {
  id: string;
  name: string;
  amount: number;
  day: number;
  dueToday: boolean;
}

export interface Summary {
  monthLabel: string;
  accounts: AccountBalance[];
  totalBalance: number;
  creditDue: number;
  creditCards: { name: string; usage: number }[];
  monthExpense: number;
  monthIncome: number;
  lastMonthSamePeriodExpense: number;
  monthDelta: string | null;
  remainingFixed: RemainingFixed[];
  remainingFixedTotal: number;
  buffer: number;
  available: number;
  today: { count: number; expense: number; income: number };
}

/** 지출 합계에 넣는 거래인지 — INVEST·TRANSFER는 중복 집계를 막기 위해 뺀다. */
export function isSpending(tx: Tx): boolean {
  if (tx.flow_type) return tx.flow_type === 'EXPENSE';
  return tx.type === 'expense';
}

export function isIncome(tx: Tx): boolean {
  if (tx.flow_type) return tx.flow_type === 'INCOME';
  return tx.type === 'income';
}

/** 은행·현금 계좌 잔고 (카드 계좌는 잔고가 아니라 청구 예정액으로 다룬다) */
export function computeBalances(state: LedgerState): Record<string, number> {
  const balances: Record<string, number> = {};
  for (const a of state.accounts) {
    if (a.kind !== 'credit') balances[a.name] = a.opening;
  }
  for (const tx of state.transactions) {
    if (isIncome(tx) && tx.type !== 'transfer') {
      if (balances[tx.account] !== undefined) balances[tx.account] += tx.amount;
    } else if (tx.type === 'transfer') {
      if (balances[tx.account] !== undefined) balances[tx.account] -= tx.amount;
      if (tx.toAccount && balances[tx.toAccount] !== undefined) balances[tx.toAccount] += tx.amount;
    } else {
      // 지출·저축·투자는 모두 통장에서 나가는 돈이다.
      if (balances[tx.account] !== undefined) balances[tx.account] -= tx.amount;
    }
  }
  return balances;
}

export function sumOf(txs: Tx[], type: TxType): number {
  return txs.filter((t) => t.type === type).reduce((acc, t) => acc + t.amount, 0);
}

export function computeSummary(state: LedgerState, now = new Date()): Summary {
  const thisMonth = monthKey(now);
  const balances = computeBalances(state);
  const accounts: AccountBalance[] = state.accounts
    .filter((a): a is typeof a & { kind: 'bank' | 'cash' } => a.kind !== 'credit')
    .map((a) => ({ id: a.id, name: a.name, kind: a.kind, balance: balances[a.name] ?? 0 }));

  const totalBalance = accounts.reduce((acc, a) => acc + a.balance, 0);

  const monthTx = state.transactions.filter((t) => monthKey(t.date) === thisMonth);
  const monthExpense = monthTx.filter(isSpending).reduce((acc, t) => acc + t.amount, 0);
  const monthIncome = monthTx.filter((t) => isIncome(t) && t.type !== 'transfer').reduce((acc, t) => acc + t.amount, 0);

  const creditCards = state.accounts
    .filter((a) => a.kind === 'credit')
    .map((a) => ({
      name: a.name,
      usage: monthTx
        .filter((t) => isSpending(t) && t.account === a.name)
        .reduce((acc, t) => acc + t.amount, 0),
    }));
  const creditDue = creditCards.reduce((acc, c) => acc + c.usage, 0);

  // 지난달 '같은 날짜까지' 지출 — 속도 비교용
  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastKey = monthKey(lastMonthDate);
  const dayLimit = now.getDate();
  const lastMonthSamePeriodExpense = state.transactions
    .filter((t) => isSpending(t) && monthKey(t.date) === lastKey && fromISODate(t.date).getDate() <= dayLimit)
    .reduce((acc, t) => acc + t.amount, 0);

  const paidFixedIds = new Set(monthTx.map((t) => t.fixedId).filter(Boolean) as string[]);
  const remainingFixed: RemainingFixed[] = state.fixed
    .filter((f) => !paidFixedIds.has(f.id) && f.dayOfMonth >= now.getDate())
    .map((f) => ({
      id: f.id,
      name: f.name,
      amount: f.amount,
      day: f.dayOfMonth,
      dueToday: f.dayOfMonth === now.getDate(),
    }));
  const remainingFixedTotal = remainingFixed.reduce((acc, f) => acc + f.amount, 0);
  const buffer = state.settings.safetyBuffer;
  const available = totalBalance - creditDue - remainingFixedTotal - buffer;

  const todayTx = state.transactions.filter((t) => isSameDay(t.date, now));

  return {
    monthLabel: `${now.getMonth() + 1}월`,
    accounts,
    totalBalance,
    creditDue,
    creditCards,
    monthExpense,
    monthIncome,
    lastMonthSamePeriodExpense,
    monthDelta: pctText(monthExpense, lastMonthSamePeriodExpense),
    remainingFixed,
    remainingFixedTotal,
    buffer,
    available,
    today: {
      count: todayTx.length,
      expense: todayTx.filter(isSpending).reduce((acc, t) => acc + t.amount, 0),
      income: todayTx.filter((t) => isIncome(t) && t.type !== 'transfer').reduce((acc, t) => acc + t.amount, 0),
    },
  };
}

/** 오늘까지의 흐름을 반영한 '기록 후' 요약 */
export function summaryAfter(state: LedgerState, tx: Tx, now: Date): Summary {
  return computeSummary(
    { ...state, transactions: [...state.transactions, tx] },
    now,
  );
}

export type RangeKey = 'month' | 'lastMonth' | 'all' | 'custom';

export interface ResolvedRange {
  from: string;
  to: string;
  label: string;
}

export function resolveRange(range: RangeKey, now: Date, custom?: { from: string; to: string }): ResolvedRange {
  const y = now.getFullYear();
  const m = now.getMonth();
  if (range === 'month') {
    const from = toISODate(new Date(y, m, 1));
    const to = toISODate(new Date(y, m + 1, 0));
    return { from, to, label: `${m + 1}월` };
  }
  if (range === 'lastMonth') {
    const from = toISODate(new Date(y, m - 1, 1));
    const to = toISODate(new Date(y, m, 0));
    return { from, to, label: `${new Date(y, m - 1, 1).getMonth() + 1}월` };
  }
  if (range === 'custom' && custom) {
    return { ...custom, label: '직접 지정' };
  }
  return { from: '0000-01-01', to: '9999-12-31', label: '전체' };
}

export function filterByRange(txs: Tx[], range: ResolvedRange): Tx[] {
  return txs.filter((t) => t.date >= range.from && t.date <= range.to);
}

export function sortTransactions(txs: Tx[]): Tx[] {
  return [...txs].sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));
}

export function summarize(txs: Tx[]): {
  count: number;
  expense: number;
  income: number;
  transfer: number;
  invest: number;
} {
  return {
    count: txs.length,
    expense: txs.filter(isSpending).reduce((acc, t) => acc + t.amount, 0),
    income: txs.filter((t) => isIncome(t) && t.type !== 'transfer').reduce((acc, t) => acc + t.amount, 0),
    transfer: sumOf(txs, 'transfer'),
    invest: sumOf(txs, 'invest'),
  };
}

export function monthStart(now: Date): Date {
  return startOfMonth(now);
}
