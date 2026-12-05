/**
 * 데이터 모델 — 이 앱의 저장 형식은 이 파일 하나로 정의된다.
 * LocalStorage(기본) / Supabase / Firebase 어댑터는 모두 이 형식을 그대로 주고받는다.
 */

export type TxType = 'expense' | 'income' | 'transfer';
export type AccountKind = 'bank' | 'cash' | 'credit';

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  /** 기간 시작 시점의 잔액 (잔고 계산의 기준값) */
  opening: number;
}

export interface Tx {
  id: string;
  type: TxType;
  amount: number;
  /** 상점 또는 내역 이름 */
  merchant: string;
  category: string;
  /** 결제 수단 / 출금 계좌 이름 (Account.name) */
  account: string;
  /** 이체일 때 도착 계좌 이름 */
  toAccount?: string;
  /** YYYY-MM-DD (로컬 날짜) */
  date: string;
  memo?: string;
  /** 고정지출에서 자동 연결된 경우 해당 id */
  fixedId?: string;
  source: 'sample' | 'text' | 'voice' | 'manual';
  createdAt: string;
}

export interface FixedExpense {
  id: string;
  name: string;
  amount: number;
  /** 매월 며칠 */
  dayOfMonth: number;
  account: string;
  category: string;
}

export interface Settings {
  /** 급여일 (매월 며칠) */
  payday: number;
  /** 안전 버퍼 — 이 금액은 '쓸 수 있는 돈'에서 제외한다 */
  safetyBuffer: number;
  /** 음성 브리핑 기본값 */
  voice: boolean;
  /** 스마트 글래스용 HUD 모드 */
  hudMode: boolean;
}

export interface LedgerState {
  version: number;
  accounts: Account[];
  transactions: Tx[];
  fixed: FixedExpense[];
  settings: Settings;
  createdAt: string;
  updatedAt: string;
}

export const STATE_VERSION = 1;

export const DEFAULT_ACCOUNTS: Account[] = [
  { id: 'kb-bank', name: '국민은행', kind: 'bank', opening: 0 },
  { id: 'kakao-bank', name: '카카오뱅크', kind: 'bank', opening: 0 },
  { id: 'cash', name: '현금', kind: 'cash', opening: 0 },
  { id: 'kb-card', name: '국민카드', kind: 'credit', opening: 0 },
  { id: 'shinhan-card', name: '신한카드', kind: 'credit', opening: 0 },
];

export const DEFAULT_FIXED: FixedExpense[] = [
  { id: 'rent', name: '월세', amount: 450000, dayOfMonth: 1, account: '국민은행', category: '주거' },
  { id: 'utility', name: '관리비', amount: 120000, dayOfMonth: 5, account: '국민은행', category: '주거' },
  { id: 'mobile', name: '통신비', amount: 55000, dayOfMonth: 12, account: '국민카드', category: '통신' },
  { id: 'subs', name: '구독료', amount: 22000, dayOfMonth: 20, account: '국민카드', category: '구독' },
  { id: 'insurance', name: '보험료', amount: 88000, dayOfMonth: 25, account: '국민은행', category: '보험' },
];

export const DEFAULT_SETTINGS: Settings = {
  payday: 25,
  safetyBuffer: 100000,
  voice: true,
  hudMode: false,
};

export function uid(prefix = 'tx'): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return `${prefix}-${c.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function accountByName(state: LedgerState, name: string): Account | undefined {
  return state.accounts.find((a) => a.name === name);
}

export function createEmptyState(now = new Date(), opening = 0): LedgerState {
  return {
    version: STATE_VERSION,
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a, opening: a.kind === 'credit' ? 0 : opening })),
    transactions: [],
    fixed: DEFAULT_FIXED.map((f) => ({ ...f })),
    settings: { ...DEFAULT_SETTINGS },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}
