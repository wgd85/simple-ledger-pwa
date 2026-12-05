/**
 * 한국어 한 줄 입력 → { type, amount, merchant, category, account, date }
 *
 * 무료·무키 환경에서 100% 동작하는 규칙 기반 파서가 기본이고,
 * Gemini API 키를 넣으면 같은 인터페이스로 LLM이 앞단에 붙는다(실패 시 규칙 파서로 폴백).
 */
import type { Account, LedgerState, Tx, TxType } from './model';
import { monthKey, toISODate } from './date-utils';
import { computeSummary, summaryAfter } from './finance';
import { wonKo, wonShort, TYPE_LABEL } from './format';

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

/* ------------------------------------------------------------------ */
/* 날짜                                                                */
/* ------------------------------------------------------------------ */

export interface DateMatch {
  iso: string;
  start: number;
  end: number;
}

export function extractDate(text: string, now: Date): DateMatch | null {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());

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

  const lastMonth = /지난달\s*(\d{1,2})\s*일/.exec(text);
  if (lastMonth) {
    const d = new Date(base.getFullYear(), base.getMonth() - 1, Number(lastMonth[1]));
    return { iso: toISODate(d), start: lastMonth.index, end: lastMonth.index + lastMonth[0].length };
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
const EXPENSE_RE = /(썼|쓰|샀|사서|사먹|먹었|마셨|결제|지불|냈|나갔|구입|구매|출금|질렀|씀|결재)/;

export function detectType(text: string): { type: TxType; explicit: boolean } {
  if (TRANSFER_RE.test(text)) return { type: 'transfer', explicit: true };
  if (INCOME_RE.test(text)) return { type: 'income', explicit: true };
  if (EXPENSE_RE.test(text)) return { type: 'expense', explicit: true };
  return { type: 'expense', explicit: false };
}

/* ------------------------------------------------------------------ */
/* 계좌                                                                */
/* ------------------------------------------------------------------ */

const ACCOUNT_ALIASES: { name: string; aliases: string[] }[] = [
  { name: '국민카드', aliases: ['국민카드', '국민 카드', 'kb카드', 'KB카드', '신용카드', '체크카드', '카드'] },
  { name: '신한카드', aliases: ['신한카드', '신한 카드', '신한'] },
  { name: '카카오뱅크', aliases: ['카카오뱅크', '카카오 뱅크', '카뱅'] },
  { name: '국민은행', aliases: ['국민은행', '국민 은행', 'kb국민', 'KB국민', '국민'] },
  { name: '현금', aliases: ['현금', '현찰', '지갑'] },
];

export interface AccountHit {
  name: string;
  index: number;
}

export function findAccountMentions(text: string, accounts: Account[]): AccountHit[] {
  const known = new Set(accounts.map((a) => a.name));
  const hits: AccountHit[] = [];
  for (const { name, aliases } of ACCOUNT_ALIASES) {
    if (!known.has(name)) continue;
    for (const alias of aliases) {
      const idx = text.indexOf(alias);
      if (idx >= 0) {
        hits.push({ name, index: idx });
        break;
      }
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

function ensure(name: string, accounts: Account[], fallback: string): string {
  return accounts.some((a) => a.name === name) ? name : fallback;
}

export function inferAccount(
  type: TxType,
  hits: AccountHit[],
  accounts: Account[],
): { account: string; toAccount?: string } {
  const firstCredit = accounts.find((a) => a.kind === 'credit')?.name ?? '국민카드';
  const firstBank = accounts.find((a) => a.kind === 'bank')?.name ?? '국민은행';
  const firstCash = accounts.find((a) => a.kind === 'cash')?.name ?? '현금';

  if (type === 'transfer') {
    if (hits.length >= 2) return { account: hits[0].name, toAccount: hits[1].name };
    if (hits.length === 1) {
      const only = hits[0].name;
      const other = only === firstBank ? accounts.find((a) => a.kind === 'bank' && a.name !== only)?.name ?? firstCash : firstBank;
      return { account: only, toAccount: other };
    }
    return { account: firstBank, toAccount: accounts.find((a) => a.kind === 'bank' && a.name !== firstBank)?.name ?? firstCash };
  }

  if (hits.length > 0) return { account: hits[0].name };
  return { account: type === 'income' ? ensure(firstBank, accounts, firstBank) : ensure(firstCredit, accounts, firstCredit) };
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
  { re: /스타벅스|메가커피|투썸|빽다방|커피빈|커피|카페|아메리카노|라떼/, category: '카페' },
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
    .map((t) => t.replace(/[.!?~]+$/g, '').trim())
    .filter(Boolean)
    .filter((t) => !/^[0-9.,]+$/.test(t))
    .filter((t) => !STOPWORDS.has(t))
    .filter((t) => !excludedSet.has(t))
    .filter((t) => !/(썼|샀|먹|마셨|결제|냈|보냈|이체|송금|들어왔|받았|나갔|지불|구입|구매|출금|질렀|했음|해써|씀|사서|사먹)/.test(t))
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

export function buildReply(parsed: ParsedTransaction, state: LedgerState, now: Date): string {
  const temp: Tx = {
    ...parsed,
    id: 'preview',
    source: 'text',
    createdAt: now.toISOString(),
  };
  const summary = summaryAfter(state, temp, now);
  const note = upcomingFixedNote(summary, now);

  if (parsed.type === 'income') {
    const line = `${parsed.merchant} ${wonKo(parsed.amount)}이 ${parsed.account}에 들어왔어요. 이번 달 수입은 ${wonShort(summary.monthIncome)}이에요.`;
    return note ? `${line}\n${note}` : line;
  }
  if (parsed.type === 'transfer') {
    const line = `${parsed.account} → ${parsed.toAccount ?? '?'} ${wonKo(parsed.amount)} 이체로 기록했어요. 잔고는 그대로 ${wonShort(summary.totalBalance)}예요.`;
    return note ? `${line}\n${note}` : line;
  }
  const line = `${parsed.merchant} ${wonKo(parsed.amount)}을 ${parsed.category}로 기록했어요. 이번 달 지출 ${wonShort(summary.monthExpense)}, 쓸 수 있는 돈 ${wonShort(summary.available)}이에요.`;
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
    .replace(/\d{1,2}\s*시(\s*\d{1,2}\s*분)?/g, ' ');
  working = convertSinoWords(working);

  const amountMatch = extractAmount(working);
  const { type, explicit } = detectType(text);
  const hits = findAccountMentions(working, ctx.state.accounts);
  const categoryInfo = inferCategory(working);

  if (!amountMatch) {
    return {
      tx: null,
      reply: '금액을 못 찾았어요. "치과에서 21,700원 썼어"처럼 금액을 붙여 주세요.',
      detail: [{ label: '분류', value: TYPE_LABEL[type] }],
      confidence: 0.2,
      missing: ['amount'],
      engine,
    };
  }

  const { account, toAccount } = inferAccount(type, hits, ctx.state.accounts);
  const merchant = extractMerchant(
    working,
    amountMatch ? [{ start: amountMatch.start, end: amountMatch.end }] : [],
    [...hits.map((h) => h.name), ...ACCOUNT_ALIASES.flatMap((a) => a.aliases)],
    categoryInfo.category,
  );

  let category = categoryInfo.category;
  if (category === '기타') {
    category = type === 'income' ? '수입' : type === 'transfer' ? '이체' : '기타';
  }

  const resolvedMerchant = categoryInfo.merchant ?? merchant;
  const fixedMatch =
    type === 'expense' ? ctx.state.fixed.find((f) => f.name === resolvedMerchant) : undefined;

  const parsed: ParsedTransaction = {
    type,
    amount: amountMatch.amount,
    merchant: resolvedMerchant,
    category: fixedMatch ? fixedMatch.category : category,
    account: fixedMatch ? fixedMatch.account : account,
    toAccount,
    date: dateMatch?.iso ?? toISODate(now),
    fixedId: fixedMatch?.id,
  };

  const reply = buildReply(parsed, ctx.state, now);
  const detail: ParseDetail[] = [
    { label: '분류', value: `${TYPE_LABEL[type]} · ${parsed.category}` },
    { label: '수단', value: parsed.type === 'transfer' ? `${parsed.account} → ${parsed.toAccount}` : parsed.account },
    { label: '날짜', value: parsed.date.slice(5).replace('-', '/') },
  ];

  let confidence = 0.9;
  if (!amountMatch.hasWon && !amountMatch.hasUnit) confidence -= 0.1;
  if (!explicit) confidence -= 0.08;
  if (parsed.merchant === parsed.category) confidence -= 0.08;
  if (!dateMatch) confidence -= 0.02;

  return {
    tx: parsed,
    reply,
    detail,
    confidence: Math.max(0.3, Math.min(0.99, confidence)),
    missing: [],
    engine,
  };
}

export const localParser: AiParser = {
  name: 'local-ko-rules',
  parse: async (text, ctx) => parseLedgerText(text, ctx),
};

/* ------------------------------------------------------------------ */
/* Gemini 어댑터 (키가 있을 때만)                                        */
/* ------------------------------------------------------------------ */

const GEMINI_PROMPT = `너는 한국어 가계부 분류기다. 사용자의 한 줄을 아래 JSON으로만 답한다.
{"type":"expense|income|transfer","amount":number,"merchant":string,"category":string,"account":string,"toAccount":string|null,"date":"YYYY-MM-DD"}
- 금액은 원 단위 정수. '100만 원'=1000000, '3만5천원'=35000, '2.5만'=25000.
- category: 식비, 카페, 교통, 의료, 주거, 통신, 구독, 쇼핑, 문화, 생활, 교육, 보험, 경조사, 급여, 부수입, 환불, 이자, 기타 중 하나.
- 계좌/수단: 국민은행, 카카오뱅크, 현금, 국민카드, 신한카드 중 하나.
- 설명 없이 JSON만 출력한다.`;

export class GeminiParser implements AiParser {
  readonly name = 'gemini';
  constructor(private apiKey: string, private model = 'gemini-2.0-flash') {}

  async parse(text: string, ctx: ParseContext): Promise<ParseResult> {
    const fallback = parseLedgerText(text, ctx);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `${GEMINI_PROMPT}\n오늘: ${toISODate(ctx.now)}\n계좌: ${ctx.state.accounts.map((a) => a.name).join(', ')}\n입력: ${text}`,
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0.1, maxOutputTokens: 200 },
          }),
        },
      );
      if (!res.ok) return { ...fallback, engine: 'local-ko-rules(gemini-fallback)' };
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const jsonText = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      const obj = JSON.parse(jsonText) as Partial<ParsedTransaction> & { type?: string };
      if (!obj.amount || !obj.type) return { ...fallback, engine: 'local-ko-rules(gemini-fallback)' };

      const parsed: ParsedTransaction = {
        type: (['expense', 'income', 'transfer'] as const).includes(obj.type as never)
          ? (obj.type as TxType)
          : fallback.tx?.type ?? 'expense',
        amount: Math.round(Number(obj.amount)),
        merchant: String(obj.merchant || fallback.tx?.merchant || '지출'),
        category: String(obj.category || fallback.tx?.category || '기타'),
        account: String(obj.account || fallback.tx?.account || '국민카드'),
        toAccount: obj.toAccount ? String(obj.toAccount) : undefined,
        date: obj.date && /^\d{4}-\d{2}-\d{2}$/.test(obj.date) ? obj.date : fallback.tx?.date ?? toISODate(ctx.now),
      };
      return {
        tx: parsed,
        reply: buildReply(parsed, ctx.state, ctx.now),
        detail: [
          { label: '분류', value: `${TYPE_LABEL[parsed.type]} · ${parsed.category}` },
          { label: '수단', value: parsed.type === 'transfer' ? `${parsed.account} → ${parsed.toAccount}` : parsed.account },
          { label: '날짜', value: parsed.date.slice(5).replace('-', '/') },
        ],
        confidence: 0.97,
        missing: [],
        engine: 'gemini',
      };
    } catch {
      return { ...fallback, engine: 'local-ko-rules(gemini-fallback)' };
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
