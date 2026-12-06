import type { LedgerState, Tx } from './model';
import { DEFAULT_ACCOUNTS, DEFAULT_FIXED, DEFAULT_SETTINGS, STATE_VERSION } from './model';
import { addDays, startOfDay, toISODate } from './date-utils';
import { ACCOUNT_CODE_META, classifyText, type FlowType } from './taxonomy';

type SeedTx = Omit<Tx, 'id' | 'createdAt' | 'source' | 'flow_type' | 'account_code' | 'kosis_code' | 'payment_method' | 'owner_type' | 'tax_tag' | 'confidence'>;

/** 샘플 기록에도 14계정·통계청·세무 분류를 채운다. */
function classifySeed(tx: SeedTx): Pick<Tx, 'flow_type' | 'account_code' | 'kosis_code' | 'payment_method' | 'owner_type' | 'tax_tag' | 'confidence'> {
  const flow: FlowType =
    tx.type === 'income' ? 'INCOME' : tx.type === 'transfer' ? 'TRANSFER' : tx.type === 'invest' ? 'INVEST' : 'EXPENSE';
  const classified = classifyText(`${tx.merchant} ${tx.category}`, { hasDate: true, hasExplicitAmount: true, hasWon: true });
  const code = ACCOUNT_CODE_META[classified.account_code].flow === flow ? classified.account_code : null;
  const fallback = (
    flow === 'INCOME'
      ? 'INC_OTHER'
      : flow === 'TRANSFER'
        ? 'TRF_INTERNAL'
        : flow === 'INVEST'
          ? 'INV_SAVING'
          : 'EXP_LIVING_SHOP'
  ) as Tx['account_code'];
  const account_code = code ?? fallback;
  const meta = ACCOUNT_CODE_META[account_code];
  const payment_method: Tx['payment_method'] = tx.account.includes('카드')
    ? 'CREDIT_CARD'
    : tx.account === '현금'
      ? 'CASH_RECEIPT'
      : 'BANK_TRANSFER';
  return {
    flow_type: flow,
    account_code,
    kosis_code: meta.kosis,
    payment_method,
    owner_type: 'PERSONAL',
    tax_tag: code ? classified.tax_tag : meta.tax ?? null,
    confidence: code ? Math.max(0.78, classified.confidence) : 0.72,
  };
}

/** 결정적 난수 — 새로고침해도 같은 샘플이 나온다. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LUNCH: [string, string][] = [
  ['김밥천국', '식비'],
  ['백반집', '식비'],
  ['샐러디', '식비'],
  ['맥도날드', '식비'],
  ['서브웨이', '식비'],
  ['국밥집', '식비'],
  ['쌀국수', '식비'],
];
const COFFEE: [string, string][] = [
  ['스타벅스', '카페'],
  ['메가커피', '카페'],
  ['투썸플레이스', '카페'],
  ['빽다방', '카페'],
];
const STORE: [string, string][] = [
  ['GS25', '생활'],
  ['CU', '생활'],
  ['세븐일레븐', '생활'],
];
const TRANSIT: [string, string][] = [
  ['지하철', '교통'],
  ['버스', '교통'],
  ['카카오T', '교통'],
];
const WEEKEND: [string, string][] = [
  ['배달의민족', '식비'],
  ['마켓컬리', '생활'],
  ['이마트', '생활'],
  ['영화관', '문화'],
  ['파스타집', '식비'],
];

/** 최근 45일치 그럴듯한 샘플 장부. 오늘 날짜 기준으로 다시 계산된다. */
export function createSeedState(now = new Date()): LedgerState {
  const rand = mulberry32(20261205);
  const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)];
  const between = (min: number, max: number) => Math.round((min + rand() * (max - min)) / 100) * 100;

  const txs: Tx[] = [];
  let seq = 0;
  const push = (t: SeedTx & { source?: Tx['source'] }) => {
    seq += 1;
    const hh = String(7 + (seq % 13)).padStart(2, '0');
    const mm = String((seq * 7) % 60).padStart(2, '0');
    txs.push({
      id: `seed-${seq}`,
      source: 'sample',
      createdAt: new Date(`${t.date}T${hh}:${mm}:00`).toISOString(),
      ...t,
      ...classifySeed(t),
    });
  };

  const today = startOfDay(now);
  const first = addDays(today, -44);

  for (let d = new Date(first); d < today; d = addDays(d, 1)) {
    const iso = toISODate(d);
    const dom = d.getDate();
    const dow = d.getDay();

    // 월 고정 지출
    if (dom === 1) {
      push({ type: 'expense', amount: 450000, merchant: '월세', category: '주거', account: '국민은행', date: iso, fixedId: 'rent' });
    }
    if (dom === 5) {
      push({ type: 'expense', amount: 120000, merchant: '관리비', category: '주거', account: '국민은행', date: iso, fixedId: 'utility' });
    }
    if (dom === 12) {
      push({ type: 'expense', amount: 55000, merchant: '통신비', category: '통신', account: '국민카드', date: iso, fixedId: 'mobile' });
    }
    if (dom === 20) {
      push({ type: 'expense', amount: 22000, merchant: '구독료', category: '구독', account: '국민카드', date: iso, fixedId: 'subs' });
    }
    if (dom === 25) {
      push({ type: 'expense', amount: 88000, merchant: '보험료', category: '보험', account: '국민은행', date: iso, fixedId: 'insurance' });
      push({ type: 'income', amount: 3200000, merchant: '월급', category: '급여', account: '국민은행', date: iso });
    }
    if (dom === 26) {
      push({
        type: 'transfer',
        amount: 300000,
        merchant: '카카오뱅크 → 국민은행',
        category: '이체',
        account: '카카오뱅크',
        toAccount: '국민은행',
        date: iso,
        memo: '월세 자금',
      });
    }

    // 일상 지출
    if (dow >= 1 && dow <= 4) {
      if (rand() < 0.9) {
        const [merchant, category] = pick(LUNCH);
        push({ type: 'expense', amount: between(8500, 15000), merchant, category, account: '국민카드', date: iso });
      }
      if (rand() < 0.7) {
        const [merchant, category] = pick(COFFEE);
        push({ type: 'expense', amount: between(4000, 6800), merchant, category, account: '국민카드', date: iso });
      }
      if (rand() < 0.35) {
        const [merchant, category] = pick(STORE);
        push({
          type: 'expense',
          amount: between(2500, 9000),
          merchant,
          category,
          account: rand() < 0.5 ? '현금' : '국민카드',
          date: iso,
        });
      }
      if (rand() < 0.45) {
        const [merchant, category] = pick(TRANSIT);
        push({ type: 'expense', amount: between(1400, 5000), merchant, category, account: '국민카드', date: iso });
      }
    } else {
      if (rand() < 0.8) {
        const [merchant, category] = pick(WEEKEND);
        push({ type: 'expense', amount: between(15000, 38000), merchant, category, account: '국민카드', date: iso });
      }
      if (rand() < 0.5) {
        const [merchant, category] = pick(COFFEE);
        push({ type: 'expense', amount: between(4500, 7500), merchant, category, account: '국민카드', date: iso });
      }
      if (rand() < 0.3) {
        push({ type: 'expense', amount: between(12000, 42000), merchant: '이마트', category: '생활', account: '신한카드', date: iso });
      }
    }
  }

  // 성격이 다른 몇 건 — 표/내보내기에서 종류가 보이도록
  const d15 = addDays(today, -15);
  const d12 = addDays(today, -12);
  const d9 = addDays(today, -9);
  const d20 = addDays(today, -20);
  const d30 = addDays(today, -30);
  push({ type: 'expense', amount: 8400, merchant: '약국', category: '의료', account: '국민카드', date: toISODate(d15) });
  push({ type: 'expense', amount: 28000, merchant: 'CGV', category: '문화', account: '국민카드', date: toISODate(d12) });
  push({ type: 'expense', amount: 89000, merchant: '무신사', category: '쇼핑', account: '신한카드', date: toISODate(d9) });
  push({ type: 'income', amount: 45000, merchant: '중고 판매', category: '부수입', account: '카카오뱅크', date: toISODate(d20) });
  push({ type: 'income', amount: 32000, merchant: '환불', category: '환불', account: '국민카드', date: toISODate(d30) });

  // 목표 잔고에 맞춰 기간 시작 잔액을 역산한다.
  const targets: Record<string, number> = { 국민은행: 2140000, 카카오뱅크: 640000, 현금: 132000 };
  const flow: Record<string, number> = { 국민은행: 0, 카카오뱅크: 0, 현금: 0 };
  for (const t of txs) {
    if (t.type === 'income' && flow[t.account] !== undefined) flow[t.account] += t.amount;
    if (t.type === 'expense' && flow[t.account] !== undefined) flow[t.account] -= t.amount;
    if (t.type === 'transfer') {
      if (flow[t.account] !== undefined) flow[t.account] -= t.amount;
      if (t.toAccount && flow[t.toAccount] !== undefined) flow[t.toAccount] += t.amount;
    }
  }

  return {
    version: STATE_VERSION,
    accounts: DEFAULT_ACCOUNTS.map((a) => ({
      ...a,
      opening: a.kind === 'credit' ? 0 : targets[a.name] - flow[a.name],
    })),
    transactions: txs,
    fixed: DEFAULT_FIXED.map((f) => ({ ...f })),
    // 샘플 장부는 안전 여유 10만 원까지 포함해 '쓸 수 있는 돈'을 보여 준다.
    settings: { ...DEFAULT_SETTINGS, safetyBuffer: 100000 },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}
