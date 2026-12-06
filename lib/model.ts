/**
 * 데이터 모델 — 이 앱의 저장 형식은 이 파일 하나로 정의된다.
 * LocalStorage(기본) / Supabase / Firebase 어댑터는 모두 이 형식을 그대로 주고받는다.
 */

import type {
  AccountCode,
  FlowType,
  KosisCode,
  OwnerType,
  PaymentMethod,
  TaxTag,
} from './taxonomy';
import { ACCOUNT_CODE_META } from './taxonomy';

export type TxType = 'expense' | 'income' | 'transfer' | 'invest';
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

  /** 14개 가계부 계정·통계청·세무 분류 (2026-12-05 추가) */
  flow_type: FlowType;
  account_code: AccountCode;
  kosis_code: KosisCode;
  payment_method: PaymentMethod;
  owner_type: OwnerType;
  tax_tag: TaxTag | null;
  /** 0~1. 0.75 미만이면 화면에서 가볍게 확인 배지를 띄운다. */
  confidence: number;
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

export const STATE_VERSION = 2;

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
  /** 새 장부는 잔고가 0이므로 안전 여유도 0에서 시작한다(샘플 장부만 10만 원). */
  safetyBuffer: 0,
  voice: true,
  hudMode: false,
};

/** 기본(샘플) 고정지출 항목인지 — id와 이름이 DEFAULT_FIXED와 같은 항목만 본다. */
export function isSampleFixed(item: FixedExpense): boolean {
  return DEFAULT_FIXED.some((base) => base.id === item.id && base.name === item.name);
}

/** 샘플 고정지출만 걷어내고, 사용자가 직접 추가한 항목은 그대로 남긴다. */
export function withoutSampleFixed(fixed: FixedExpense[]): FixedExpense[] {
  return fixed.filter((item) => !isSampleFixed(item));
}

export function uid(prefix = 'tx'): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return `${prefix}-${c.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function accountByName(state: LedgerState, name: string): Account | undefined {
  return state.accounts.find((a) => a.name === name);
}

/** 기존(버전 1) 기록을 14계정 체계로 옮길 때 쓰는 기본 분류. */
export function legacyClassification(tx: Pick<Tx, 'type' | 'category' | 'merchant' | 'toAccount'>): {
  flow_type: FlowType;
  account_code: AccountCode;
  kosis_code: KosisCode;
  payment_method: PaymentMethod;
  owner_type: OwnerType;
  tax_tag: TaxTag | null;
  confidence: number;
} {
  const category = tx.category ?? '기타';
  const merchant = tx.merchant ?? '';
  const byCategory: Record<string, AccountCode> = {
    급여: 'INC_WORK_BIZ',
    부수입: 'INC_OTHER',
    환불: 'INC_OTHER',
    이자: 'INC_DIVIDEND_INT',
    식비: 'EXP_DINING_CAFE',
    카페: 'EXP_DINING_CAFE',
    교통: 'EXP_TRANSPORT',
    의료: 'EXP_HEALTH_INS',
    보험: 'EXP_HEALTH_INS',
    주거: 'EXP_HOUSING_COMM',
    통신: 'EXP_HOUSING_COMM',
    구독: 'EXP_CULTURE_EDU_TRIP',
    쇼핑: 'EXP_LIVING_SHOP',
    생활: 'EXP_LIVING_SHOP',
    문화: 'EXP_CULTURE_EDU_TRIP',
    교육: 'EXP_CULTURE_EDU_TRIP',
    경조사: 'EXP_TAX_GIFT_INT',
    이체: 'TRF_INTERNAL',
  };
  const resolve = (): AccountCode => {
    if (tx.type === 'transfer') return 'TRF_INTERNAL';
    if (tx.type === 'invest') return 'INV_SAVING';
    if (tx.type === 'income') return byCategory[category] ?? 'INC_OTHER';
    if (/마트|시장|이마트|홈플러스|마켓컬리|장보/.test(merchant)) return 'EXP_GROCERY';
    return byCategory[category] ?? 'EXP_LIVING_SHOP';
  };
  const code = resolve();
  const meta = ACCOUNT_CODE_META[code];
  return {
    flow_type: meta.flow,
    account_code: code,
    kosis_code: meta.kosis,
    payment_method: meta.flow === 'INCOME' || meta.flow === 'INVEST' || meta.flow === 'TRANSFER' ? 'BANK_TRANSFER' : 'UNKNOWN',
    owner_type: 'PERSONAL',
    tax_tag: meta.tax ?? null,
    confidence: 0.8,
  };
}

export function createEmptyState(now = new Date(), opening = 0): LedgerState {
  return {
    version: STATE_VERSION,
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a, opening: a.kind === 'credit' ? 0 : opening })),
    transactions: [],
    // 빈 장부에는 지출 예정이 없다 — 샘플 고정지출을 복사하지 않는다.
    fixed: [],
    settings: { ...DEFAULT_SETTINGS },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}
