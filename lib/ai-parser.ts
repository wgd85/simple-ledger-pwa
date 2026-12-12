/**
 * 한국어 한 줄 입력 → { type, amount, merchant, category, account, date }
 *
 * 무료·무키 환경에서 100% 동작하는 규칙 기반 파서가 기본이고,
 * Gemini API 키를 넣으면 같은 인터페이스로 LLM이 앞단에 붙는다(실패 시 규칙 파서로 폴백).
 */
import type { Account, LedgerState, Tx, TxType } from './model';
import { monthKey, toISODate } from './date-utils';
import { computeSummary, summaryAfter } from './finance';
import { wonKo, wonShort } from './format';
import { josa } from './josa';
import type {
  AccountCode,
  FlowType,
  KosisCode,
  OwnerType,
  PaymentMethod,
  TaxTag,
} from './taxonomy';
import {
  ACCOUNT_CODE_META,
  FLOW_LABEL,
  KOSIS_LABEL,
  PAYMENT_LABEL,
  classifyText,
  isAccountCode,
  isKosisCode,
  isPaymentMethod,
  isTaxTag,
  refinePayment,
  refineTaxTag,
  taxTagLabel,
} from './taxonomy';
import { buildDonTokSystemPrompt, buildDonTokUserPrompt } from './dontok-prompt';
import { accountAliasWords, findAccountMentions, findUnregisteredAccount } from './account-aliases';
import type { AccountHit } from './account-aliases';

export interface ParsedTransaction {
  type: TxType;
  amount: number;
  merchant: string;
  category: string;
  account: string;
  toAccount?: string;
  date: string;
  memo?: string;
  /** 고정지출과 이름이 일치하면 연결되는 id */
  fixedId?: string;

  flow_type: FlowType;
  account_code: AccountCode;
  kosis_code: KosisCode;
  payment_method: PaymentMethod;
  owner_type: OwnerType;
  tax_tag: TaxTag | null;
  confidence: number;
}

/** flow_type을 기존 화면·잔고 계산이 쓰는 TxType으로 옮긴다. */
export function txTypeOfFlow(flow: FlowType): TxType {
  if (flow === 'INCOME') return 'income';
  if (flow === 'INVEST') return 'invest';
  if (flow === 'TRANSFER') return 'transfer';
  return 'expense';
}

export interface ParseDetail {
  label: string;
  value: string;
}

export interface ParseResult {
  tx: ParsedTransaction | null;
  reply: string;
  detail: ParseDetail[];
  confidence: number;
  missing: ('amount' | 'merchant' | 'account')[];
  engine: string;
  /** "농협에서 국민은행으로 이체"처럼 장부에 없던 계좌를 처음 쓴 경우 */
  createdAccounts?: Account[];
}

export interface ParseContext {
  now: Date;
  state: LedgerState;
}

export interface AiParser {
  readonly name: string;
  parse(text: string, ctx: ParseContext): Promise<ParseResult>;
}

/* ------------------------------------------------------------------ */
/* 텍스트 정리                                                          */
/* ------------------------------------------------------------------ */

export function normalizeText(input: string): string {
  return input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[￦₩]/g, '원')
    .replace(/([0-9만천백십억])\s*윈(?![가-힣a-zA-Z0-9])/g, '$1원')
    .replace(/[\u00a0\u200b]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SINO: Record<string, number> = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
const SINO_UNIT: Record<string, number> = { 십: 10, 백: 100, 천: 1000, 만: 10000, 억: 100000000 };

/** '삼만오천' → 35000 */
export function sinoToNumber(word: string): number {
  let total = 0;
  let section = 0;
  let current = 0;
  for (const ch of word) {
    if (ch in SINO) {
      current = SINO[ch];
    } else if (ch === '십' || ch === '백' || ch === '천') {
      section += (current || 1) * SINO_UNIT[ch];
      current = 0;
    } else if (ch === '만' || ch === '억') {
      section += current;
      total += (section || 1) * SINO_UNIT[ch];
      section = 0;
      current = 0;
    }
  }
  return total + section + current;
}

/** '삼만오천원' → '35000원' (숫자 바로 뒤의 '만'은 건드리지 않는다) */
export function convertSinoWords(text: string): string {
  return text.replace(
    /([일이삼사오육칠팔구십백천만억]{1,})(\s*원)/g,
    (match, word: string, tail: string, offset: number, full: string) => {
      const prev = offset > 0 ? full[offset - 1] : '';
      if (/[0-9]/.test(prev)) return match;
      return `${sinoToNumber(word)}${tail}`;
    },
  );
}

/* ------------------------------------------------------------------ */
/* 금액                                                                */
/* ------------------------------------------------------------------ */

type Tok =
  | { t: 'num'; v: number; s: number; e: number }
  | { t: 'unit'; v: '억' | '만' | '천' | '백'; s: number; e: number }
  | { t: 'won'; s: number; e: number }
  | { t: 'sep'; s: number; e: number }
  | { t: 'brk'; s: number; e: number };

const UNIT: Record<string, number> = { 억: 1e8, 만: 1e4, 천: 1e3, 백: 1e2 };

function tokenizeAmounts(text: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/[0-9]/.test(ch)) {
      const start = i;
      let raw = '';
      while (i < text.length && /[0-9,.]/.test(text[i])) {
        raw += text[i];
        i += 1;
      }
      let cleaned = raw.replace(/,/g, '');
      if (cleaned.endsWith('.')) {
        cleaned = cleaned.slice(0, -1);
        i -= 1;
      }
      const v = Number(cleaned);
      if (Number.isFinite(v)) toks.push({ t: 'num', v, s: start, e: i });
      continue;
    }
    if (ch === '억' || ch === '만' || ch === '천' || ch === '백') {
      toks.push({ t: 'unit', v: ch, s: i, e: i + 1 });
      i += 1;
      continue;
    }
    if (ch === '원') {
      toks.push({ t: 'won', s: i, e: i + 1 });
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === ',' || ch === '\t') {
      toks.push({ t: 'sep', s: i, e: i + 1 });
      i += 1;
      continue;
    }
    toks.push({ t: 'brk', s: i, e: i + 1 });
    i += 1;
  }
  return toks;
}

export interface AmountMatch {
  amount: number;
  start: number;
  end: number;
  hasWon: boolean;
  hasUnit: boolean;
}

interface Cluster extends AmountMatch {
  hasNum: boolean;
}

function buildClusters(text: string): Cluster[] {
  const toks = tokenizeAmounts(text);
  const clusters: Cluster[] = [];
  let i = 0;
  while (i < toks.length) {
    const tok = toks[i];
    const startsWithUnit = tok.t === 'unit' && toks[i + 1]?.t === 'won';
    if (tok.t !== 'num' && !startsWithUnit) {
      i += 1;
      continue;
    }
    let j = i;
    let total = 0;
    let seg: number | null = null;
    let hasNum = false;
    let hasUnit = false;
    let hasWon = false;
    let start = tok.s;
    let end = tok.e;

    const flush = () => {
      if (seg !== null) {
        total += seg;
        seg = null;
      }
    };

    while (j < toks.length) {
      const t = toks[j];
      if (t.t === 'num') {
        if (seg !== null) flush();
        seg = t.v;
        hasNum = true;
        start = Math.min(start, t.s);
        end = t.e;
        j += 1;
        continue;
      }
      if (t.t === 'unit') {
        seg = (seg ?? 1) * UNIT[t.v];
        hasUnit = true;
        end = t.e;
        j += 1;
        continue;
      }
      if (t.t === 'won') {
        hasWon = true;
        end = t.e;
        j += 1;
        break;
      }
      if (t.t === 'sep') {
        const next = toks[j + 1];
        if (next && (next.t === 'num' || next.t === 'unit' || next.t === 'won')) {
          j += 1;
          continue;
        }
        break;
      }
      break;
    }
    flush();
    if (total > 0) {
      clusters.push({ amount: total, start, end, hasWon, hasUnit, hasNum });
    }
    i = Math.max(j, i + 1);
  }
  return clusters;
}

export function extractAmount(text: string): AmountMatch | null {
  const clusters = buildClusters(text);
  const pickLargest = (list: Cluster[]) =>
    list.length ? list.reduce((a, b) => (b.amount >= a.amount ? b : a)) : null;

  const withWon = clusters.filter((c) => c.hasWon && c.amount >= 100);
  const fromWon = pickLargest(withWon);
  if (fromWon) return strip(fromWon);

  const withUnit = clusters.filter((c) => c.hasUnit && c.hasNum && c.amount >= 100);
  const fromUnit = pickLargest(withUnit);
  if (fromUnit) return strip(fromUnit);

  const plain = clusters.filter((c) => c.hasNum && c.amount >= 100);
  const fromPlain = pickLargest(plain);
  return fromPlain ? strip(fromPlain) : null;
}

function strip(c: Cluster): AmountMatch {
  return { amount: c.amount, start: c.start, end: c.end, hasWon: c.hasWon, hasUnit: c.hasUnit };
}

/** 문장에 나온 금액 후보를 모두 순서대로 돌려준다(여러 건 파싱용). */
export function extractAllAmounts(text: string): AmountMatch[] {
  return buildClusters(text)
    .filter((c) => c.hasNum && c.amount >= 100)
    .map(strip);
}

/* ------------------------------------------------------------------ */
/* 날짜                                                                */
/* ------------------------------------------------------------------ */

export interface DateMatch {
  iso: string;
  start: number;
  end: number;
}

const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];

/** 한국식 한 주의 시작(월요일) */
function mondayOf(d: Date): Date {
  const back = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
}

function addDaysLocal(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

/** 그 달에 없는 날짜(31일 등)는 그 달 마지막 날로 맞춘다. */
function dayInMonth(year: number, month: number, day: number): Date {
  const lastDay = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(Math.max(day, 1), lastDay));
}

export function extractDate(text: string, now: Date): DateMatch | null {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const make = (d: Date, index: number, length: number): DateMatch => ({ iso: toISODate(d), start: index, end: index + length });

  const relative: [RegExp, number][] = [
    [/오늘|금일/, 0],
    [/어제|어저께/, -1],
    [/그저께|그제|엊그제/, -2],
  ];
  for (const [re, diff] of relative) {
    const m = re.exec(text);
    if (m) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diff);
      return { iso: toISODate(d), start: m.index, end: m.index + m[0].length };
    }
  }

  const rel = /(\d{1,2})\s*일\s*(전|뒤|후)/.exec(text);
  if (rel) {
    const n = Number(rel[1]) * (rel[2] === '전' ? -1 : 1);
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
    return { iso: toISODate(d), start: rel.index, end: rel.index + rel[0].length };
  }

  // "지난달 말"·"저번 달 초" — 날짜를 말하지 않고 달의 끝·처음을 가리킬 때
  const lastMonthEdge = /(?:지난|저번)\s*달\s*(말|막바지|끝|초)/.exec(text);
  if (lastMonthEdge) {
    const prevYear = base.getMonth() === 0 ? base.getFullYear() - 1 : base.getFullYear();
    const prevMonth = (base.getMonth() + 11) % 12;
    const day = lastMonthEdge[1] === '초' ? 1 : new Date(prevYear, prevMonth + 1, 0).getDate();
    return make(new Date(prevYear, prevMonth, day), lastMonthEdge.index, lastMonthEdge[0].length);
  }

  const lastMonth = /(?:지난|저번)\s*달\s*(\d{1,2})\s*일/.exec(text);
  if (lastMonth) {
    const d = new Date(base.getFullYear(), base.getMonth() - 1, Number(lastMonth[1]));
    return make(d, lastMonth.index, lastMonth[0].length);
  }

  // "지난달 월급"처럼 날만 말하지 않으면 지난달 같은 날로 본다.
  const lastMonthBare = /(?:지난|저번)\s*달(?!\s*\d{1,2}\s*일)\s*(?:에는|에|쯤|경)?/.exec(text);
  if (lastMonthBare) {
    const y = base.getMonth() === 0 ? base.getFullYear() - 1 : base.getFullYear();
    const m = (base.getMonth() + 11) % 12;
    return make(dayInMonth(y, m, base.getDate()), lastMonthBare.index, lastMonthBare[0].length);
  }

  // "이번 달 5일에" — 이번 달 안의 날짜
  const thisMonthDay = /(?:이번|이달|금월)\s*달?\s*(\d{1,2})\s*일/.exec(text);
  if (thisMonthDay) {
    return make(dayInMonth(base.getFullYear(), base.getMonth(), Number(thisMonthDay[1])), thisMonthDay.index, thisMonthDay[0].length);
  }

  // "지난주 금요일" — 지난주(월~일)의 그 요일
  const weekWithDay = /(지난|저번|이번)\s*주\s*(일|월|화|수|목|금|토)\s*요일/.exec(text);
  if (weekWithDay) {
    const monday = mondayOf(base);
    const offset = (WEEKDAY_LABELS.indexOf(weekWithDay[2]) + 6) % 7; // 월=0 … 일=6
    let d = addDaysLocal(monday, offset + (weekWithDay[1] === '이번' ? 0 : -7));
    // "이번 주 금요일"을 이후에 말했다면 지난 그 요일로 본다(미래 기록을 만들지 않는다).
    if (weekWithDay[1] === '이번' && d > base) d = addDaysLocal(d, -7);
    return make(d, weekWithDay.index, weekWithDay[0].length);
  }

  // "지난 금요일" — 오늘보다 앞선 가장 최근의 그 요일
  const pastWeekday = /(?:지난|저번)\s*(일|월|화|수|목|금|토)\s*요일/.exec(text);
  if (pastWeekday) {
    let back = (base.getDay() - WEEKDAY_LABELS.indexOf(pastWeekday[1]) + 7) % 7;
    if (back === 0) back = 7;
    return make(addDaysLocal(base, -back), pastWeekday.index, pastWeekday[0].length);
  }

  // "지난주에"처럼 요일 없이 주만 말하면 지난주 같은 요일로 둔다.
  const pastWeek = /(?:지난|저번)\s*주(?![요일])\s*(?:에는|에|쯤|경)?/.exec(text);
  if (pastWeek) {
    return make(addDaysLocal(base, -7), pastWeek.index, pastWeek[0].length);
  }

  // "월초에" — 이번 달 1일
  const monthStart = /(?<!\d)월\s*초/.exec(text);
  if (monthStart) {
    return make(new Date(base.getFullYear(), base.getMonth(), 1), monthStart.index, monthStart[0].length);
  }

  const full = /(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(text);
  if (full) {
    const year = full[1] ? Number(full[1]) : base.getFullYear();
    const d = new Date(year, Number(full[2]) - 1, Number(full[3]));
    const fixedD = d > base ? new Date(year - 1, Number(full[2]) - 1, Number(full[3])) : d;
    return { iso: toISODate(fixedD), start: full.index, end: full.index + full[0].length };
  }

  const slash = /(?:^|\s)(\d{1,2})\/(\d{1,2})(?=\s|$)/.exec(text);
  if (slash) {
    const month = Number(slash[1]);
    const day = Number(slash[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const d = new Date(base.getFullYear(), month - 1, day);
      const fixedD = d > base ? new Date(base.getFullYear() - 1, month - 1, day) : d;
      const start = slash.index + slash[0].indexOf(String(slash[1]));
      return { iso: toISODate(fixedD), start, end: slash.index + slash[0].length };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 수입/지출/이체                                                       */
/* ------------------------------------------------------------------ */

const TRANSFER_RE = /(이체|송금|옮겼|옮김|옮겨|이동|보냈|보내)/;
const INCOME_RE =
  /(월급|급여|봉급|상여|보너스|수입|입금|들어왔|들어온|들어옴|받았|받음|벌었|벌이|환불|돌려받|이자|당첨|용돈|지원금|수당|정산받)/;
const EXPENSE_RE = /(썼|쓰|샀|사서|사먹|먹었|마셨|결제|지불|냈|나갔|구입|구매|출금|질렀|씀|결재|승인|자동결제)/;

export function detectType(text: string): { type: TxType; explicit: boolean } {
  if (TRANSFER_RE.test(text)) return { type: 'transfer', explicit: true };
  if (INCOME_RE.test(text)) return { type: 'income', explicit: true };
  if (EXPENSE_RE.test(text)) return { type: 'expense', explicit: true };
  return { type: 'expense', explicit: false };
}

/* ------------------------------------------------------------------ */
/* 계좌                                                                */
/* ------------------------------------------------------------------ */

// 계좌 별칭 표는 lib/account-aliases.ts 한 곳에서 관리한다(잔고 명령과 같은 표).
export { findAccountMentions } from './account-aliases';
export type { AccountHit } from './account-aliases';

function ensure(name: string, accounts: Account[], fallback: string): string {
  return accounts.some((a) => a.name === name) ? name : fallback;
}

export function inferAccount(
  type: TxType,
  hits: AccountHit[],
  accounts: Account[],
  paymentMethod?: PaymentMethod,
  rawText?: string,
): { account: string; toAccount?: string } {
  const firstCredit = accounts.find((a) => a.kind === 'credit')?.name ?? '국민카드';
  const firstBank = accounts.find((a) => a.kind === 'bank')?.name ?? '국민은행';
  const firstCash = accounts.find((a) => a.kind === 'cash')?.name ?? '현금';

  if (type === 'transfer') {
    // 카드값·카드대금 결제는 통장에서 카드로 돈이 나가는 이체다.
    // 카드만 언급되면 방향을 뒤집지 않고 통장 → 카드로 기록한다.
    const cardBill = /(카드값|카드대금|카드\s*청구|결제대금)/.test(rawText ?? '');
    if (hits.length >= 2) return { account: hits[0].name, toAccount: hits[1].name };
    if (hits.length === 1) {
      const only = hits[0].name;
      const onlyKind = accounts.find((a) => a.name === only)?.kind;
      if (onlyKind === 'credit') return { account: firstBank, toAccount: only };
      const other = only === firstBank ? accounts.find((a) => a.kind === 'bank' && a.name !== only)?.name ?? firstCash : firstBank;
      return { account: only, toAccount: other };
    }
    if (cardBill) return { account: firstBank, toAccount: firstCredit };
    return { account: firstBank, toAccount: accounts.find((a) => a.kind === 'bank' && a.name !== firstBank)?.name ?? firstCash };
  }

  if (hits.length > 0) return { account: hits[0].name };
  if (paymentMethod === 'CASH_RECEIPT') return { account: ensure(firstCash, accounts, firstCash) };
  if (paymentMethod === 'BANK_TRANSFER') return { account: ensure(firstBank, accounts, firstBank) };
  if (paymentMethod === 'CREDIT_CARD' || paymentMethod === 'DEBIT_CARD' || paymentMethod === 'LOCAL_PAY') {
    return { account: ensure(firstCredit, accounts, firstCredit) };
  }
  return {
    account:
      type === 'income' || type === 'invest' ? ensure(firstBank, accounts, firstBank) : ensure(firstCredit, accounts, firstCredit),
  };
}

/* ------------------------------------------------------------------ */
/* 카테고리 / 상점                                                      */
/* ------------------------------------------------------------------ */

interface CategoryRule {
  re: RegExp;
  category: string;
  merchant?: string;
}

const RULES: CategoryRule[] = [
  { re: /월급|급여|봉급|상여|보너스/, category: '급여', merchant: '월급' },
  { re: /환불|반품/, category: '환불' },
  { re: /이자|배당/, category: '이자' },
  { re: /중고|당근|플리마켓/, category: '부수입' },
  { re: /치과|병원|의원|한의원|약국|접종|검진|진료/, category: '의료' },
  { re: /스타벅스|메가커피|투썸|빽다방|커피빈|커피|카페|아메리카노|아아|아샷추|콜드브루|라떼/, category: '카페' },
  { re: /편의점|GS25|지에스25|CU|씨유|세븐일레븐|이마트24|마트|이마트|홈플러스|코스트코|마켓컬리/, category: '생활' },
  { re: /김밥|백반|국밥|분식|샐러드|샐러디|맥도날드|버거|서브웨이|쌀국수|식당|점심|저녁|배달|배민|쿠팡이츠|요기요|피자|치킨|떡볶이|파스타/, category: '식비' },
  { re: /지하철|버스|택시|카카오T|카카오t|티머니|주유|기름|주차|KTX|기차|고속버스/, category: '교통' },
  { re: /통신|SKT|skt|KT|kt|LGU|유플러스|알뜰폰|인터넷|요금제/, category: '통신' },
  { re: /넷플릭스|유튜브|스포티파이|쿠팡플레이|왓챠|멜론|지니뮤직|애플뮤직|구독|챗GPT|chatgpt|클로드|claude|노션/, category: '구독' },
  { re: /월세|관리비|전기|가스|수도|공과금|주택/, category: '주거' },
  { re: /무신사|쿠팡|11번가|네이버쇼핑|다이소|올리브영|유니클로|옷|신발|가방|화장품/, category: '쇼핑' },
  { re: /영화|CGV|cgv|메가박스|공연|전시|도서|교보문고|예스24|책/, category: '문화' },
  { re: /학원|강의|인강|수강|교재|교육/, category: '교육' },
  { re: /보험/, category: '보험' },
  { re: /축의금|조의금|경조사|선물/, category: '경조사' },
];

export function inferCategory(text: string): { category: string; merchant?: string } {
  for (const rule of RULES) {
    if (rule.re.test(text)) return { category: rule.category, merchant: rule.merchant };
  }
  return { category: '기타' };
}

const STOPWORDS = new Set([
  '오늘', '어제', '그제', '그저께', '방금', '아까', '지금', '이번', '저번', '지난', '다음',
  '오전', '오후', '저녁', '아침', '점심', '밤', '낮', '좀', '그냥', '대충', '정도', '쯤',
  '원', '어치', '개', '명', '잔', '인', '병', '봉지', '시', '분', '거', '것', '나', '내가',
  '주말', '평일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일', '일요일',
  '승인', '입금', '출금', '거래', '알림', '잔액', '잔고', '누적', '사용액', '승인금액',
  '지난주', '이번주', '저번주', '다음주', '지난달', '이번달', '저번달', '내일', '모레', '주중',
  '주', '달', '월초', '월말', '말', '초', '경', '무렵',
  '중고', '판매',
]);

const PARTICLE_RE = /(에서|에게서|한테서|에게|한테|으로|로|은|는|이|가|을|를|에|도|만|와|과|랑|께|부터|까지)$/u;

function stripParticle(token: string): string {
  const stripped = token.replace(PARTICLE_RE, '');
  return stripped.length >= 2 ? stripped : token;
}

export function extractMerchant(
  text: string,
  spans: { start: number; end: number }[],
  excluded: string[],
  fallback: string,
): string {
  let working = text;
  const sorted = [...spans].sort((a, b) => b.start - a.start);
  for (const span of sorted) {
    working = working.slice(0, span.start) + ' ' + working.slice(span.end);
  }
  const excludedSet = new Set(excluded);
  const tokens = working
    .split(/[\s,·•・/]+/)
    .map((t) => t.replace(/[.!?~]+$/g, '').replace(/^[[\](){}<>"'·•]+|[[\](){}<>"'·•]+$/g, '').trim())
    .filter(Boolean)
    .filter((t) => !/^[0-9.,:]+$/.test(t))
    .filter((t) => !STOPWORDS.has(t))
    .filter((t) => !excludedSet.has(t))
    .filter((t) => !/(썼|샀|먹|마셨|결제|냈|보냈|이체|송금|들어왔|받았|받아|나갔|지불|구입|구매|출금|질렀|했음|해써|씀|사서|사먹|팔았|팔아|벌었|드렸|줬|줘|넣었|빠져나갔)/.test(t))
    // 조사를 먼저 떼어 "주에"·"달에" 같은 시간 표현 꼬리가 상점명으로 남지 않게 한다.
    .map(stripParticle)
    .filter((t) => t.length >= 1 && !STOPWORDS.has(t) && !excludedSet.has(t));

  if (!tokens.length) return fallback;
  // 가장 긴 토큰이 상점명일 확률이 높다 ("스타벅스에서 커피" → 스타벅스)
  return tokens.reduce((a, b) => (b.length > a.length ? b : a));
}

/* ------------------------------------------------------------------ */
/* 피드백 문장                                                          */
/* ------------------------------------------------------------------ */

function upcomingFixedNote(summary: ReturnType<typeof computeSummary>, now: Date): string | null {
  const soon = summary.remainingFixed.find((f) => f.day - now.getDate() <= 3);
  if (!soon) return null;
  const when = soon.dueToday ? '오늘' : `${soon.day}일에`;
  return `${soon.name} ${wonKo(soon.amount)}이 ${when} 나가요.`;
}

/** 오늘 기록이 아니면 날짜를 말해 준다 — 잘못 잡힌 날짜를 사용자가 바로 알아채게. */
function whenPhrase(iso: string, now: Date): string {
  if (iso === toISODate(now)) return '';
  const [, month, day] = iso.split('-');
  return `${Number(month)}월 ${Number(day)}일에 `;
}

export function buildReply(parsed: ParsedTransaction, state: LedgerState, now: Date): string {
  const when = whenPhrase(parsed.date, now);
  const temp: Tx = {
    ...parsed,
    id: 'preview',
    source: 'text',
    createdAt: now.toISOString(),
  };
  const summary = summaryAfter(state, temp, now);
  const note = upcomingFixedNote(summary, now);

  if (parsed.type === 'income') {
    const line = `${when}${parsed.merchant} ${wonKo(parsed.amount)}이 ${parsed.account}에 들어왔어요. 이번 달 수입은 ${wonShort(summary.monthIncome)}이에요.`;
    return note ? `${line}\n${note}` : line;
  }
  if (parsed.type === 'transfer') {
    const toKind = state.accounts.find((a) => a.name === parsed.toAccount)?.kind;
    if (parsed.toAccount && toKind === 'credit') {
      const line = `${when}${parsed.account} → ${parsed.toAccount} ${wonKo(parsed.amount)} 카드값으로 기록했어요. 통장 잔고는 ${wonShort(summary.totalBalance)}이에요.`;
      return note ? `${line}\n${note}` : line;
    }
    const line = `${when}${parsed.account} → ${parsed.toAccount ?? '?'} ${wonKo(parsed.amount)} 이체로 기록했어요. 총 잔고는 ${wonShort(summary.totalBalance)}이에요.`;
    return note ? `${line}\n${note}` : line;
  }
  if (parsed.type === 'invest') {
    const label = ACCOUNT_CODE_META[parsed.account_code].label;
    const line = `${when}${parsed.merchant} ${wonKo(parsed.amount)}을 ${label}${josa(label, '로')} 기록했어요. 지출 합계에서는 빼 두었어요. 쓸 수 있는 돈 ${wonShort(summary.available)}이에요.`;
    return note ? `${line}\n${note}` : line;
  }
  const taxNote = parsed.tax_tag ? ` ${taxTagLabel(parsed.tax_tag)} 표시도 해 두었어요.` : '';
  const label = ACCOUNT_CODE_META[parsed.account_code].label;
  const line = `${when}${parsed.merchant} ${wonKo(parsed.amount)}을 ${label}${josa(label, '로')} 기록했어요.${taxNote} 이번 달 지출 ${wonShort(summary.monthExpense)}, 쓸 수 있는 돈 ${wonShort(summary.available)}이에요.`;
  return note ? `${line}\n${note}` : line;
}

/* ------------------------------------------------------------------ */
/* 규칙 기반 파서                                                       */
/* ------------------------------------------------------------------ */

export function parseLedgerText(raw: string, ctx: ParseContext): ParseResult {
  const now = ctx.now;
  const text = normalizeText(raw);
  const engine = 'local-ko-rules';

  if (!text) {
    return {
      tx: null,
      reply: '한 줄만 말해 주세요. 예: "치과에서 21,700원 썼어"',
      detail: [],
      confidence: 0,
      missing: ['amount'],
      engine,
    };
  }

  const dateMatch = extractDate(text, now);
  let working = text;
  if (dateMatch) {
    working = `${working.slice(0, dateMatch.start)} ${working.slice(dateMatch.end)}`;
  }
  working = working
    .replace(/(?:19|20)\d{2}\s*년/g, ' ')
    .replace(/\d{1,2}\s*시(\s*\d{1,2}\s*분)?/g, ' ')
    .replace(/\d{1,2}\s*:\s*\d{2}/g, ' ');
  working = convertSinoWords(working);

  const amountMatch = extractAmount(working);
  const classification = classifyText(text, {
    hasDate: !!dateMatch,
    hasExplicitAmount: !!amountMatch,
    hasWon: amountMatch?.hasWon,
  });
  const type = txTypeOfFlow(classification.flow_type);
  const hits = findAccountMentions(working, ctx.state.accounts);
  const categoryInfo = inferCategory(working);

  // 문장이 이름을 콕 집은 은행·카드는 장부에 없으면 그 계좌를 새로 만들어 쓴다.
  // ("농협에서 국민은행으로 이체"를 국민은행 → 카카오뱅크로, "삼성카드로 3만원"을 국민카드로 잘못 적지 않게)
  const createdAccounts: Account[] = [];
  const cardBillText = /(카드값|카드대금|결제대금)/.test(text);
  if (!cardBillText) {
    const unregistered = findUnregisteredAccount(working, ctx.state.accounts);
    if (unregistered) {
      createdAccounts.push({
        id: `acc-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: unregistered.name,
        kind: unregistered.kind,
        opening: 0,
      });
      hits.push({ name: unregistered.name, index: unregistered.index });
      hits.sort((a, b) => a.index - b.index);
    }
  }
  const accountsForParse = [...ctx.state.accounts, ...createdAccounts];

  if (!amountMatch) {
    // "카드값 빠져나갔어"처럼 금액만 빠진 말은 무엇을 물어야 하는지 짚어 준다.
    const cardBill = /(카드값|카드대금|결제대금)/.test(text);
    return {
      tx: null,
      reply: cardBill
        ? '카드값이 얼마였는지 알려 주세요. 예: "카드값 52만원"'
        : '금액을 못 찾았어요. "치과에서 21,700원 썼어"처럼 금액을 붙여 주세요.',
      detail: [{ label: '분류', value: `${FLOW_LABEL[classification.flow_type]} · ${ACCOUNT_CODE_META[classification.account_code].label}` }],
      confidence: 0.2,
      missing: ['amount'],
      engine,
    };
  }

  const { account, toAccount } = inferAccount(type, hits, accountsForParse, classification.payment_method, text);
  const merchant = extractMerchant(
    working,
    [{ start: amountMatch.start, end: amountMatch.end }],
    [...hits.map((h) => h.name), ...accountAliasWords()],
    categoryInfo.category,
  );

  const category = classification.category;
  const hinted = merchantHint(text, classification);
  const resolvedMerchant = hinted ?? categoryInfo.merchant ?? merchant;
  const fixedMatch =
    type === 'expense' ? ctx.state.fixed.find((f) => f.name === resolvedMerchant) : undefined;

  // 계좌 종류로 결제수단을 보완하고, 사업 경비면 세무 태그를 채운다.
  const accountKind = accountsForParse.find((a) => a.name === (fixedMatch ? fixedMatch.account : account))?.kind;
  const payment_method = refinePayment(classification.payment_method, accountKind, classification.flow_type);
  const tax_tag = refineTaxTag({ ...classification, payment_method });

  const parsed: ParsedTransaction = {
    type,
    amount: amountMatch.amount,
    merchant: resolvedMerchant,
    category: fixedMatch ? fixedMatch.category : category,
    account: fixedMatch ? fixedMatch.account : account,
    toAccount: type === 'transfer' ? toAccount : undefined,
    date: dateMatch?.iso ?? toISODate(now),
    fixedId: fixedMatch?.id,
    flow_type: classification.flow_type,
    account_code: classification.account_code,
    kosis_code: classification.kosis_code,
    payment_method,
    owner_type: classification.owner_type,
    tax_tag,
    confidence: classification.confidence,
  };

  // 새로 만든 계좌도 답변의 잔고 계산에 넣는다(안 넣으면 이체 금액만큼 총 잔고가 부풀어 보인다).
  const replyState: LedgerState = createdAccounts.length
    ? { ...ctx.state, accounts: accountsForParse }
    : ctx.state;
  const reply = buildReply(parsed, replyState, now);
  const createdNote = createdAccounts.map((item) => `${item.name} 계좌도 새로 추가했어요.`).join(' ');
  const detail = detailOf(parsed, parsed.date);

  return {
    tx: parsed,
    reply: createdNote ? `${reply}\n${createdNote}` : reply,
    detail,
    confidence: classification.confidence,
    missing: [],
    engine,
    ...(createdAccounts.length ? { createdAccounts } : {}),
  };
}

/** 복합 문장에서 상점명 대신 문맥이 분명한 이름을 쓴다. */
function merchantHint(text: string, c: { account_code: AccountCode; tax_tag: TaxTag | null }): string | null {
  if (c.account_code === 'EXP_TAX_GIFT_INT' && c.tax_tag === 'TAX_GIFT_FAMILY') {
    if (/(엄마|어머니)/.test(text)) return '엄마 용돈';
    if (/(아빠|아버지)/.test(text)) return '아빠 용돈';
    if (/(부모님|부모)/.test(text)) return '부모님 용돈';
    return '가족 용돈';
  }
  if (c.account_code === 'INC_DIVIDEND_INT') {
    if (/(ETF|etf|펀드)/.test(text)) return 'ETF 배당';
    if (/(배당|분배금)/.test(text)) return '배당금';
    if (/이자/.test(text)) return '이자';
  }
  if (c.account_code === 'INC_WORK_BIZ' && /(급여|월급|봉급)/.test(text)) return '월급';
  if (c.account_code === 'INV_SAVING' && /적금/.test(text)) return '적금 납입';
  if (c.account_code === 'INV_STOCK_ETF' && /(ETF|etf)/.test(text)) return 'ETF 매수';
  return null;
}

/** 분류 태그를 화면 칩으로 보여 준다. */
export function detailOf(parsed: ParsedTransaction, date: string): ParseDetail[] {
  const accountLabel = ACCOUNT_CODE_META[parsed.account_code]?.label ?? parsed.account_code;
  const detail: ParseDetail[] = [
    { label: '분류', value: `${FLOW_LABEL[parsed.flow_type]} · ${accountLabel}` },
    { label: '통계', value: `${parsed.kosis_code} ${KOSIS_LABEL[parsed.kosis_code]}` },
  ];
  if (parsed.tax_tag) detail.push({ label: '세무', value: taxTagLabel(parsed.tax_tag) });
  detail.push(
    {
      label: '수단',
      value:
        parsed.type === 'transfer' && parsed.toAccount
          ? `${parsed.account} → ${parsed.toAccount}`
          : `${parsed.account} · ${PAYMENT_LABEL[parsed.payment_method]}`,
    },
    { label: '날짜', value: date.slice(5).replace('-', '/') },
  );
  return detail;
}

export const localParser: AiParser = {
  name: 'local-ko-rules',
  parse: async (text, ctx) => parseLedgerText(text, ctx),
};

/* ------------------------------------------------------------------ */
/* 여러 건 한 번에 — 복합 문장 / 카드·은행 알림 여러 줄 붙여넣기           */
/* ------------------------------------------------------------------ */

export interface ParseManyResult {
  /** 한 줄에 여러 건이 섞여도 순서대로 담긴다. */
  items: ParsedTransaction[];
  reply: string;
  detail: ParseDetail[];
  confidence: number;
  engine: string;
  /** 이체에서 처음 언급돼 새로 만든 계좌 */
  createdAccounts?: import('./model').Account[];
}

/** 줄바꿈은 살리고 나머지 공백만 정리한다. */
function normalizeLines(raw: string): string[] {
  return raw
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[￦₩]/g, '원')
    .replace(/[\u00a0\u200b]/g, ' ')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
}

/** 날짜·시간 표기는 금액 후보에서 빼되, 글자 수는 유지해 위치를 보존한다. */
const DATE_SCAN =
  /(?:\d{4}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일|(?:지난|저번|이번)\s*달\s*\d{1,2}\s*일|\d{1,2}\s*일\s*(?:전|뒤|후)|\d{1,2}\s*\/\s*\d{1,2}|오늘|어제|어저께|그저께|그제|엊그제|(?:19|20)\d{2}\s*년/g;
const TIME_SCAN = /\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?|\d{1,2}\s*:\s*\d{2}/g;

function spanMatches(text: string, pattern: RegExp): { start: number; end: number }[] {
  const re = new RegExp(pattern.source, 'g');
  const spans: { start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    spans.push({ start: m.index, end: m.index + m[0].length });
    if (!m[0].length) re.lastIndex += 1;
  }
  return spans;
}

function blankOut(text: string, spans: { start: number; end: number }[]): string {
  const chars = text.split('');
  for (const span of spans) {
    for (let i = span.start; i < span.end && i < chars.length; i += 1) chars[i] = ' ';
  }
  return chars.join('');
}

/** 다음 금액 앞의 머리말(상점·수입 이름)이 시작하는 자리에서 문장을 끊는다. */
const CUE_TOKEN_RE = /(썼|샀|마셨|먹었|결제|지불|냈|보냈|보내|이체|송금|출금|입금|승인|들어왔|받았|질렀|구입|구매|씀|나갔|환불)/;

function betweenBoundary(text: string, from: number, to: number): number {
  const between = text.slice(from, to);
  const separators = [between.lastIndexOf(','), between.lastIndexOf(';'), between.lastIndexOf('·'), between.lastIndexOf('•')];
  const sep = Math.max(...separators);
  if (sep >= 0) return from + sep + 1;

  const andIdx = between.lastIndexOf('그리고');
  if (andIdx >= 0) return from + andIdx + '그리고'.length;

  const trimmed = between.replace(/\s+$/, '');
  const head = /([가-힣A-Za-z][가-힣A-Za-z0-9]{1,})\s*$/.exec(trimmed);
  if (head) {
    // '이체하고', '썼고'처럼 앞 건의 동작이면 끊지 않고 왼쪽 문장에 남긴다.
    if (CUE_TOKEN_RE.test(head[1])) return to;
    return from + head.index;
  }
  return to;
}

interface AmountWindow {
  text: string;
  amount: number;
}

/** 한 줄을 금액 기준으로 잘라 각 건의 문맥(상점·동작)을 만든다. */
function lineAmountWindows(line: string): AmountWindow[] {
  const source = convertSinoWords(line);
  const masked = blankOut(source, [...spanMatches(source, DATE_SCAN), ...spanMatches(source, TIME_SCAN)]);
  const balanceSpans: { start: number; end: number }[] = [];
  const all = extractAllAmounts(masked).filter((c) => {
    // '잔액 4,500,000원' 같은 알림 속 잔고는 거래가 아니다.
    const before = masked.slice(Math.max(0, c.start - 8), c.start);
    if (/(잔액|잔고|누적|한도|잔여|포인트|사용가능)/.test(before)) {
      balanceSpans.push({ start: c.start, end: c.end });
      return false;
    }
    return true;
  });
  if (!all.length) return [];

  // 걸러낸 잔액 숫자는 문장에서도 지워, 남은 한 건의 파싱이 잔액을 집지 않게 한다.
  const clean = blankOut(source, balanceSpans);

  const bounds: number[] = [0];
  for (let i = 0; i < all.length - 1; i += 1) {
    const boundary = betweenBoundary(clean, all[i].end, all[i + 1].start);
    bounds.push(Math.min(Math.max(boundary, all[i].end), all[i + 1].start));
  }
  bounds.push(clean.length);

  const windows: AmountWindow[] = [];
  for (let i = 0; i < all.length; i += 1) {
    const text = clean.slice(bounds[i], bounds[i + 1]).trim();
    if (text) windows.push({ text, amount: all[i].amount });
  }
  return windows;
}



/** 여러 건을 한 번에 기록했을 때의 요약 피드백 */
function buildManyReply(items: ParsedTransaction[], state: LedgerState, now: Date): string {
  const preview: Tx[] = items.map((item, index) => ({
    ...item,
    id: `preview-${index}`,
    source: 'text',
    createdAt: now.toISOString(),
  }));
  const summary = computeSummary({ ...state, transactions: [...state.transactions, ...preview] }, now);
  const lines = items.map((item) => {
    const label = ACCOUNT_CODE_META[item.account_code]?.label ?? item.category;
    const named = item.merchant && item.merchant !== label;
    const tax = item.tax_tag ? ` · ${taxTagLabel(item.tax_tag)}` : '';
    return `· ${named ? item.merchant : label} ${wonKo(item.amount)} · ${label}${tax}`;
  });
  return [
    `${items.length}건을 한 번에 기록했어요.`,
    ...lines,
    `이번 달 지출 ${wonShort(summary.monthExpense)}, 쓸 수 있는 돈 ${wonShort(summary.available)}이에요.`,
  ].join('\n');
}

/**
 * 복합 문장·SMS 붙여넣기를 여러 건으로 나눠 파싱한다.
 * "오늘 점심 9,000원, 마트 32,000원 썼고 월급 100만 원 들어왔어" → 3건.
 */
export function parseLedgerTextMany(raw: string, ctx: ParseContext): ParseManyResult {
  const engine = 'local-ko-rules';
  const lines = normalizeLines(raw);
  const items: ParsedTransaction[] = [];
  const createdAccounts: Account[] = [];
  let confidence = 0.95;

  for (const line of lines) {
    const lineDate = extractDate(normalizeText(line), ctx.now);
    for (const window of lineAmountWindows(line)) {
      // 앞줄에서 새로 만든 계좌를 다음 건이 바로 쓸 수 있게 넘겨 준다.
      const lineCtx: ParseContext = { now: ctx.now, state: { ...ctx.state, accounts: [...ctx.state.accounts, ...createdAccounts] } };
      const result = parseLedgerText(window.text, lineCtx);
      if (!result.tx) continue;
      if (result.createdAccounts?.length) createdAccounts.push(...result.createdAccounts);
      const ownDate = extractDate(normalizeText(window.text), ctx.now);
      if (!ownDate && lineDate) result.tx.date = lineDate.iso;
      items.push(result.tx);
      confidence = Math.min(confidence, result.confidence);
    }
  }

  if (!items.length) {
    const cardBill = /(카드값|카드대금|결제대금)/.test(raw);
    return {
      items: [],
      reply: cardBill
        ? '카드값이 얼마였는지 알려 주세요. 예: "카드값 52만원"'
        : '금액을 못 찾았어요. "커피 4,500원"처럼 금액을 붙여 주세요.',
      detail: [],
      confidence: 0.2,
      engine,
    };
  }

  // 새로 만든 계좌도 답변 잔고 계산에 넣는다(규칙 파서 단건 답변과 같은 기준).
  const replyState: LedgerState = createdAccounts.length
    ? { ...ctx.state, accounts: [...ctx.state.accounts, ...createdAccounts] }
    : ctx.state;

  if (items.length === 1) {
    return {
      items,
      reply: buildReply(items[0], replyState, ctx.now),
      detail: detailOf(items[0], items[0].date),
      confidence,
      engine,
      ...(createdAccounts.length ? { createdAccounts } : {}),
    };
  }

  const expense = items.filter((i) => i.type === 'expense').reduce((acc, i) => acc + i.amount, 0);
  const income = items.filter((i) => i.type === 'income').reduce((acc, i) => acc + i.amount, 0);
  const detail: ParseDetail[] = [{ label: '건수', value: `${items.length}건` }];
  if (expense > 0) detail.push({ label: '지출', value: wonKo(expense) });
  if (income > 0) detail.push({ label: '수입', value: wonKo(income) });

  return {
    items,
    reply: buildManyReply(items, replyState, ctx.now),
    detail,
    confidence,
    engine,
    ...(createdAccounts.length ? { createdAccounts } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Gemini 어댑터 (키가 있을 때만)                                        */
/* ------------------------------------------------------------------ */

interface LlmTransaction {
  date?: string;
  merchant_or_desc?: string;
  merchant?: string;
  amount?: number;
  flow_type?: string;
  account_code?: string;
  kosis_code?: string;
  payment_method?: string;
  owner_type?: string;
  tax_tag?: string | null;
  confidence?: number;
}

function mapLlmTransaction(obj: LlmTransaction, fallback: ParsedTransaction): ParsedTransaction {
  const account_code = isAccountCode(obj.account_code) ? obj.account_code : fallback.account_code;
  const meta = ACCOUNT_CODE_META[account_code];
  const flow_type: FlowType = ['INCOME', 'EXPENSE', 'INVEST', 'TRANSFER'].includes(obj.flow_type as string)
    ? (obj.flow_type as FlowType)
    : meta.flow;
  const date = obj.date && /^\d{4}-\d{2}-\d{2}$/.test(obj.date) ? obj.date : fallback.date;
  return {
    type: txTypeOfFlow(flow_type),
    amount: Math.round(Number(obj.amount ?? fallback.amount)),
    merchant: String(obj.merchant_or_desc || obj.merchant || fallback.merchant),
    category: meta.category,
    account: fallback.account,
    toAccount: fallback.toAccount,
    date,
    flow_type,
    account_code,
    kosis_code: isKosisCode(obj.kosis_code) ? obj.kosis_code : meta.kosis,
    payment_method: isPaymentMethod(obj.payment_method) ? obj.payment_method : fallback.payment_method,
    owner_type: obj.owner_type === 'BUSINESS' ? 'BUSINESS' : obj.owner_type === 'PERSONAL' ? 'PERSONAL' : fallback.owner_type,
    tax_tag: isTaxTag(obj.tax_tag) ? obj.tax_tag : obj.tax_tag === null ? null : meta.tax ?? null,
    confidence:
      typeof obj.confidence === 'number' && obj.confidence >= 0 && obj.confidence <= 1
        ? obj.confidence
        : fallback.confidence,
  };
}

/**
 * Gemini 어댑터 (키가 있을 때만). 마스터가 준 DonTok 시스템 프롬프트를 그대로 쓰고,
 * 실패하면 무료 규칙 파서로 조용히 폴백한다.
 */
export class GeminiParser implements AiParser {
  readonly name = 'gemini';
  constructor(private apiKey: string, private model = 'gemini-2.0-flash') {}

  private async callGemini(text: string, baseDate: string): Promise<LlmTransaction[] | null> {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: buildDonTokSystemPrompt(baseDate) }] },
          contents: [{ role: 'user', parts: [{ text: buildDonTokUserPrompt(text, baseDate) }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 800, responseMimeType: 'application/json' },
        }),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const jsonText = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
    if (!jsonText) return null;
    const obj = JSON.parse(jsonText) as { transactions?: LlmTransaction[] } & LlmTransaction;
    const list = Array.isArray(obj.transactions) ? obj.transactions : obj.amount ? [obj] : [];
    return list.filter((item) => item && typeof item.amount === 'number' && item.amount > 0);
  }

  async parse(text: string, ctx: ParseContext): Promise<ParseResult> {
    const fallback = parseLedgerText(text, ctx);
    try {
      const list = await this.callGemini(text, toISODate(ctx.now));
      if (!list || !list.length) return { ...fallback, engine: 'local-ko-rules(gemini-fallback)' };
      const base = fallback.tx ?? parseLedgerText(text, ctx).tx;
      if (!base) return { ...fallback, engine: 'local-ko-rules(gemini-fallback)' };
      const parsed = mapLlmTransaction(list[0], base);
      return {
        tx: parsed,
        reply: buildReply(parsed, ctx.state, ctx.now),
        detail: detailOf(parsed, parsed.date),
        confidence: parsed.confidence,
        missing: [],
        engine: 'gemini',
      };
    } catch {
      return { ...fallback, engine: 'local-ko-rules(gemini-fallback)' };
    }
  }

  /** 한 문장에 여러 건이 들어온 경우 — transactions 배열을 그대로 쓴다. */
  async parseMany(text: string, ctx: ParseContext): Promise<ParsedTransaction[]> {
    const fallback = parseLedgerTextMany(text, ctx).items;
    try {
      const list = await this.callGemini(text, toISODate(ctx.now));
      if (!list || !list.length) return fallback;
      return list.map((obj, index) => mapLlmTransaction(obj, fallback[index] ?? fallback[0] ?? parseLedgerText(text, ctx).tx!));
    } catch {
      return fallback;
    }
  }
}

export function parserEnv(): { geminiKey?: string; geminiModel?: string } {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return { geminiKey: env?.VITE_GEMINI_API_KEY, geminiModel: env?.VITE_GEMINI_MODEL };
  } catch {
    return {};
  }
}

/** 기본은 무료 규칙 파서. VITE_GEMINI_API_KEY가 있으면 Gemini가 앞단에 붙는다. */
export function createAiParser(env: { geminiKey?: string; geminiModel?: string } = parserEnv()): AiParser {
  if (env.geminiKey) return new GeminiParser(env.geminiKey, env.geminiModel || 'gemini-2.0-flash');
  return localParser;
}

export function parsedToTx(parsed: ParsedTransaction, now: Date, source: Tx['source'] = 'text'): Tx {
  return {
    ...parsed,
    id: `tx-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    source,
    createdAt: now.toISOString(),
  };
}

export function currentMonthKey(now: Date): string {
  return monthKey(now);
}

/* 마스터가 준 DonTok 시스템 프롬프트도 이 모듈에서 바로 꺼내 쓸 수 있게 재노출한다. */
export { DONTOK_SYSTEM_PROMPT, buildDonTokSystemPrompt, buildDonTokUserPrompt } from './dontok-prompt';

/** 무료 규칙 파서의 별칭 — 키 없는 환경의 기본 엔진. */
export const ruleParse = parseLedgerText;
