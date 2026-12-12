/**
 * 대화형 장부 명령 — 기록 말고도 "고치기·지우기·얼마 썼는지 묻기"를 알아듣는다.
 *
 *   "방금 치과 21,700원이 아니라 27,100원이야"  → 마지막(또는 21,700원) 기록 수정
 *   "마지막 내역 취소해 줘"                     → 최근 기록 삭제
 *   "이번 달 커피에 얼마 썼어?"                 → 기간·분류 지출 질의
 *
 * 기록 자체는 ai-parser 의 규칙 파서가 맡고, 여기서는 명령 의도만 먼저 가려낸다.
 */
import type { Account, LedgerState, Tx, TxType } from './model';
import type { ParseContext, ParseDetail, ParsedTransaction } from './ai-parser';
import {
  convertSinoWords,
  extractAllAmounts,
  extractAmount,
  inferCategory,
  normalizeText,
  parseLedgerTextMany,
} from './ai-parser';
import { addDays, startOfDay, toISODate } from './date-utils';
import { ACCOUNT_ALIASES, aliasesOf } from './account-aliases';
import { josa } from './josa';
import { computeSummary, sortTransactions } from './finance';
import { wonKo, wonShort } from './format';

export type InterpretAction = 'record' | 'edit' | 'delete' | 'query' | 'ask' | 'balance';

export interface EditPair {
  id: string;
  before: Tx;
  after: Tx;
}

export interface BalanceUpdate {
  accountId: string;
  account: string;
  /** 바뀐 기간 시작 잔액 */
  opening: number;
  /** 설정 전 현재 잔고 */
  previous: number;
  /** 목표 잔고 */
  balance: number;
  /** 없는 계좌를 새로 만들었을 때 */
  created?: Account;
}

export interface InterpretResult {
  action: InterpretAction;
  items: ParsedTransaction[];
  reply: string;
  detail: ParseDetail[];
  confidence: number;
  engine: string;
  edits?: EditPair[];
  deleted?: Tx[];
  balances?: BalanceUpdate[];
  /** "농협에서 국민은행으로 이체"처럼 기록 중 처음 만들어진 계좌 */
  createdAccounts?: Account[];
  chips?: string[];
}

/* ------------------------------------------------------------------ */
/* 공통                                                                */
/* ------------------------------------------------------------------ */

const PARTICLE_RE = /(에서|에게서|한테서|에게|한테|으로|로|은|는|이|가|을|를|에|의|도|만|와|과|랑|야|요|냐|니)$/u;

function stripParticle(token: string): string {
  const stripped = token.replace(PARTICLE_RE, '');
  return stripped.length >= 2 ? stripped : token;
}

function sortRecent(txs: Tx[]): Tx[] {
  return txs
    .map((tx, index) => ({ tx, index }))
    .sort((a, b) => {
      const byCreated = b.tx.createdAt.localeCompare(a.tx.createdAt);
      return byCreated !== 0 ? byCreated : b.index - a.index;
    })
    .map((row) => row.tx);
}

function askResult(reply: string, detail: ParseDetail[] = []): InterpretResult {
  return { action: 'ask', items: [], reply, detail, confidence: 0.3, engine: 'local-ko-rules' };
}

function summaryTail(state: LedgerState, now: Date): string {
  const summary = computeSummary(state, now);
  return `이번 달 지출 ${wonShort(summary.monthExpense)}, 쓸 수 있는 돈 ${wonShort(summary.available)}이에요.`;
}

/* ------------------------------------------------------------------ */
/* 삭제                                                                */
/* ------------------------------------------------------------------ */

const DELETE_VERB = /(삭제|지워|지울|지우|취소|없애|빼\s*(?:줘|버려|버리)|무효)/;
const DELETE_IMPERATIVE = /(삭제|지워|지울|지우|없애|빼\s*줘|취소\s*(?:해|해줘|해\s*줘|해주세요|할래))/;
const LAST_REFERENCE = /(방금|마지막|직전|최근|아까|그거|그\s*거|그\s*내역|이번\s*거|조금\s*전|마지막\s*내역)/;

const KOREAN_COUNT: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5 };

function deleteCount(text: string): number {
  const numeric = /(\d+)\s*(?:건|개)/.exec(text);
  if (numeric) return Math.min(5, Math.max(1, Number(numeric[1])));
  const korean = /(한|두|세|네|다섯)\s*(?:건|개)/.exec(text);
  return korean ? KOREAN_COUNT[korean[1]] : 1;
}

function isDeleteCommand(text: string): boolean {
  if (!DELETE_VERB.test(text)) return false;
  // "방금 거 취소해줘"처럼 참조가 없어도 명령형이면 삭제. "승인취소" 같은 알림 문구는 걸러진다.
  if (DELETE_IMPERATIVE.test(text)) return true;
  // "방금 거 취소"처럼 '해'를 빼먹은 명령도, 지우라는 참조가 있을 때만 받는다.
  return LAST_REFERENCE.test(text) && /취소\s*$/.test(text);
}

function parseDeleteCommand(text: string, ctx: ParseContext): InterpretResult | null {
  if (!isDeleteCommand(text)) return null;

  const count = deleteCount(text);
  const category = inferCategory(text).category;
  const pool = sortRecent(ctx.state.transactions).filter((tx) =>
    category === '기타' ? true : tx.category === category,
  );
  const targets = pool.slice(0, count);

  if (!targets.length) {
    const what = category === '기타' ? '' : `${category} `;
    return askResult(`지울 ${what}기록이 없어요.`, [{ label: '삭제', value: '0건' }]);
  }

  const removed = new Set(targets.map((tx) => tx.id));
  const next: LedgerState = {
    ...ctx.state,
    transactions: ctx.state.transactions.filter((tx) => !removed.has(tx.id)),
  };
  const summary = computeSummary(next, ctx.now);
  const label =
    targets.length === 1
      ? `${targets[0].merchant} ${wonKo(targets[0].amount)}`
      : `${targets.length}건`;

  return {
    action: 'delete',
    items: [],
    reply: `${label}${targets.length === 1 ? ' 기록을' : '을'} 지웠어요. ${summaryTail(next, ctx.now)}`,
    detail: [
      { label: '삭제', value: `${targets.length}건` },
      { label: '이번 달 지출', value: wonKo(summary.monthExpense) },
    ],
    confidence: 0.93,
    engine: 'local-ko-rules',
    deleted: targets,
  };
}

/* ------------------------------------------------------------------ */
/* 수정                                                                */
/* ------------------------------------------------------------------ */

const EDIT_INTENT = /(아니라|아니고|아니에요|아니야|말고|바꿔|바꾸|수정|정정|고쳐|틀렸)/;
const EDIT_VERB = /(바꿔|바꾸|수정|정정|고쳐|틀렸)/;

function isEditCommand(text: string): boolean {
  if (!EDIT_INTENT.test(text)) return false;
  if (EDIT_VERB.test(text)) return true;
  // "A가 아니라 B"는 양쪽 금액이 있어야 '직전 기록을 고치는 말'로 본다.
  // "커피가 아니라 차 4,500원"처럼 새 기록 문장을 수정으로 오해하지 않는다.
  return extractAllAmounts(convertSinoWords(text)).length >= 2;
}

function parseEditCommand(text: string, ctx: ParseContext): InterpretResult | null {
  if (!isEditCommand(text)) return null;

  const amounts = extractAllAmounts(convertSinoWords(text));
  if (!amounts.length) {
    return askResult('얼마로 고칠지 알려 주세요. 예: "방금 거 27,100원으로 바꿔"', [
      { label: '수정', value: '금액 필요' },
    ]);
  }

  const oldAmount = amounts.length >= 2 ? amounts[0].amount : null;
  const newAmount = amounts.length >= 2 ? amounts[1].amount : amounts[0].amount;
  if (!newAmount || newAmount < 100) {
    return askResult('금액을 다시 한 번 확인해 주세요.');
  }

  const recent = sortRecent(ctx.state.transactions);
  const target = oldAmount != null ? recent.find((tx) => tx.amount === oldAmount) : recent[0];

  if (!target) {
    if (oldAmount != null) {
      return askResult(
        `${wonKo(oldAmount)} 기록을 찾지 못했어요. 최근 기록은 ${recent[0] ? `${recent[0].merchant} ${wonKo(recent[0].amount)}` : '없어요'}.`,
        [{ label: '수정', value: '대상 없음' }],
      );
    }
    return askResult('고칠 기록이 아직 없어요. 먼저 한 줄로 기록해 주세요.');
  }

  if (target.amount === newAmount) {
    return askResult(`${target.merchant}${josa(target.merchant, '은')} 이미 ${wonKo(newAmount)}으로 기록돼 있어요.`);
  }

  const after: Tx = { ...target, amount: newAmount };
  const next: LedgerState = {
    ...ctx.state,
    transactions: ctx.state.transactions.map((tx) => (tx.id === target.id ? after : tx)),
    updatedAt: ctx.now.toISOString(),
  };
  const summary = computeSummary(next, ctx.now);

  return {
    action: 'edit',
    items: [],
    reply: `${target.merchant} ${wonKo(target.amount)} → ${wonKo(newAmount)}으로 고쳤어요. ${summaryTail(next, ctx.now)}`,
    detail: [
      { label: '수정', value: `${wonKo(target.amount)} → ${wonKo(newAmount)}` },
      { label: '이번 달 지출', value: wonKo(summary.monthExpense) },
    ],
    confidence: 0.94,
    engine: 'local-ko-rules',
    edits: [{ id: target.id, before: target, after }],
  };
}

/* ------------------------------------------------------------------ */
/* 계좌 잔고 설정                                                      */
/* ------------------------------------------------------------------ */

/** "[계좌명] 잔고/잔액 [금액]" — 지금 잔고를 그 금액으로 맞추는 문장이다. */
const BALANCE_WORD = /(잔고|잔액|잔여금)/;
/** 조회 질문(얼마·알려줘 등)은 잔고 설정이 아니라 질의로 보낸다. */
const BALANCE_ASK = /(얼마|몇|알려|궁금|어때|뭐야|뭔가|인가|일까|맞아|맞나)/;
/** 카드·은행 알림 문자 속 '잔액'은 거래 기록으로 넘긴다. */
const BALANCE_NOISE = /(승인|입금|출금|결제|거래|이체|송금|일시불|취소|충전|알림|사용|자동결제|잔액부족|내역)/;

/** 문장에 나온 계좌 이름 중 가장 긴 표기를 고른다("국민카드"가 "국민"보다 우선). */
function matchBalanceAccount(text: string, accounts: Account[]): Account | null {
  let best: { account: Account; length: number } | null = null;
  for (const account of accounts) {
    for (const alias of aliasesOf(account.name)) {
      if (!alias || !text.includes(alias)) continue;
      if (!best || alias.length > best.length) best = { account, length: alias.length };
    }
  }
  return best?.account ?? null;
}

/** 기존 계좌에 없을 때 알려진 은행/카드 이름이나 "OO은행/카드 잔고"에서 새 계좌를 만든다. */
function inferNewAccountForBalance(text: string, accounts: Account[], now: Date): Account | null {
  const existing = new Set(accounts.map((a) => a.name));
  let best: { entry: (typeof ACCOUNT_ALIASES)[number]; length: number } | null = null;
  for (const entry of ACCOUNT_ALIASES) {
    if (existing.has(entry.name)) continue;
    for (const alias of [entry.name, ...entry.aliases]) {
      if (!text.includes(alias)) continue;
      if (!best || alias.length > best.length) best = { entry, length: alias.length };
    }
  }
  let name = best?.entry.name ?? '';
  let kind: Account['kind'] = best?.entry.kind ?? 'bank';
  if (!name) {
    const word = BALANCE_WORD.exec(text);
    if (word) {
      const head = text.slice(0, word.index).trim();
      const tokens = head.split(/\s+/).filter(Boolean);
      const last = tokens.length ? stripParticle(tokens[tokens.length - 1]) : '';
      if (/^[가-힣A-Za-z0-9]{2,14}(?:은행|뱅크|카드|페이|금고|저축|증권|통장|계좌)$/.test(last)) {
        name = last;
      }
    }
  }
  if (!name || existing.has(name)) return null;
  if (!best) {
    kind =
      name.endsWith('카드')
        ? 'credit'
        : name === '현금'
          ? 'cash'
          : 'bank';
  }
  return {
    id: `acc-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    kind,
    opening: 0,
  };
}

/** 잔고 단어 뒤(없으면 앞)에 붙은 금액을 읽는다. "0원"·"0000원"도 잔고로 인정한다. */
function readBalanceAmount(text: string): number | null {
  const word = BALANCE_WORD.exec(text);
  if (!word) return null;

  const tail = text
    .slice(word.index + word[0].length)
    .replace(/^[\s:：은는이가를을]+/, '')
    .replace(/^(?:으로|로)\s*/, '');
  if (/^0+(?:\s*원)?(?![\d,.])/.test(tail)) return 0;
  const fromTail = extractAmount(convertSinoWords(tail));
  if (fromTail) return fromTail.amount;

  const head = text.slice(0, word.index).replace(/[\s:：은는이가를을]+$/, '');
  const fromHead = extractAmount(convertSinoWords(head));
  return fromHead ? fromHead.amount : null;
}

/** 계좌의 현재 잔고 — 기간 시작 잔액에 그동안의 입출금을 반영한다. */
function currentBalanceOf(state: LedgerState, account: Account): number {
  let balance = account.opening;
  for (const tx of state.transactions) {
    if (tx.type === 'transfer') {
      if (tx.account === account.name) balance -= tx.amount;
      if (tx.toAccount === account.name) balance += tx.amount;
      continue;
    }
    if (tx.account !== account.name) continue;
    balance += tx.type === 'income' ? tx.amount : -tx.amount;
  }
  return balance;
}

function parseBalanceCommand(text: string, ctx: ParseContext): InterpretResult | null {
  if (!BALANCE_WORD.test(text)) return null;
  if (BALANCE_ASK.test(text)) return null;
  if (BALANCE_NOISE.test(text)) return null;
  // 카드·은행 알림처럼 금액이 여러 개인 문장은 거래 기록으로 넘긴다.
  if (extractAllAmounts(convertSinoWords(text)).length > 1) return null;

  const matched = matchBalanceAccount(text, ctx.state.accounts);
  const created = matched ? null : inferNewAccountForBalance(text, ctx.state.accounts, ctx.now);
  const account = matched ?? created;
  const target = readBalanceAmount(text);

  if (target === null) {
    if (!account) {
      // "잔고 맞추기"처럼 금액·계좌를 아직 말하지 않은 요청은 예시로 되묻는다.
      if (/(맞추|맞춰|설정|입력|기록)/.test(text)) {
        return askResult('어느 계좌 잔고를 얼마로 맞출까요? 예: "국민은행 잔고 100만원"', [
          { label: '잔고', value: '계좌·금액 필요' },
        ]);
      }
      return null;
    }
    // "국민은행 잔고는?" 같은 되묻는 질문은 잔고 설정이 아니라 질의로 보낸다.
    if (/[?？]\s*$/.test(text)) return null;
    return askResult(`잔고를 얼마로 맞출까요? 예: "${account.name} 잔고 100만원"`, [
      { label: '잔고', value: '금액 필요' },
    ]);
  }
  if (!account) {
    const names = ctx.state.accounts.map((a) => a.name).join(' · ');
    return askResult(`어느 계좌 잔고인지 알려 주세요(${names}). 예: "토스뱅크 잔고 50만원"`, [
      { label: '잔고', value: '계좌 필요' },
    ]);
  }

  const previous = created ? 0 : currentBalanceOf(ctx.state, account);
  if (!created && previous === target) {
    return {
      action: 'balance',
      items: [],
      reply: `${account.name} 잔고는 이미 ${wonKo(target)}이에요. ${summaryTail(ctx.state, ctx.now)}`,
      detail: [
        { label: '계좌', value: account.name },
        { label: '잔고', value: wonKo(target) },
      ],
      confidence: 0.9,
      engine: 'local-ko-rules',
      balances: [],
      chips: ['지금 잔고 얼마야?'],
    };
  }

  // 지금 잔고가 목표가 되도록 기간 시작 잔액을 역산한다.
  const opening = account.opening + (target - previous);
  const finalAccount: Account = created ? { ...created, opening } : { ...account, opening };
  const nextAccounts = created
    ? [...ctx.state.accounts, finalAccount]
    : ctx.state.accounts.map((item) => (item.id === account.id ? finalAccount : item));
  const next: LedgerState = {
    ...ctx.state,
    accounts: nextAccounts,
    updatedAt: ctx.now.toISOString(),
  };
  const summary = computeSummary(next, ctx.now);
  const update: BalanceUpdate = {
    accountId: finalAccount.id,
    account: finalAccount.name,
    opening,
    previous,
    balance: target,
    ...(created ? { created: finalAccount } : {}),
  };

  const reply = created
    ? `${finalAccount.name} 계좌를 추가하고 잔고를 ${wonKo(target)}으로 맞췄어요. ${summaryTail(next, ctx.now)}`
    : `${finalAccount.name} 잔고를 ${wonKo(previous)}에서 ${wonKo(target)}으로 맞췄어요. ${summaryTail(next, ctx.now)}`;

  return {
    action: 'balance',
    items: [],
    reply,
    detail: [
      { label: created ? '새 계좌' : '계좌', value: finalAccount.name },
      { label: '잔고', value: created ? wonKo(target) : `${wonKo(previous)} → ${wonKo(target)}` },
      { label: '쓸 수 있는 돈', value: wonKo(summary.available) },
    ],
    confidence: 0.93,
    engine: 'local-ko-rules',
    balances: [update],
    chips: ['지금 잔고 얼마야?'],
  };
}

/* ------------------------------------------------------------------ */
/* 질의                                                                */
/* ------------------------------------------------------------------ */

const QUERY_INTENT = /(얼마|몇\s*(?:원|건)|합계|총액|총\s*지출|지출액|수입액|잔고|남은\s*돈|쓸\s*수\s*있는)/;

const PERIOD_WORDS = new Set([
  '이번', '이번달', '이번달에', '이달', '지난', '지난달', '저번', '저번달', '다음', '다음달',
  '지난주', '저번주', '이번주', '이번주에', '올해', '작년', '오늘', '어제', '그저께', '그제',
  '현재', '지금', '그동안', '전체', '모두', '다',
]);

const QUERY_WORDS = new Set([
  '얼마', '얼마나', '얼마야', '얼마예요', '얼마인가요', '몇', '원', '건', '개', '정도', '쯤', '좀',
  '지출', '수입', '사용', '사용액', '지출액', '수입액', '합계', '총액', '총', '있어', '있나요',
  '알려줘', '보여줘', '궁금해', '썼어', '썼', '쓴', '쓰', '쓰고', '나', '내', '내가', '달', '주',
]);

const CATEGORY_NAMES = new Set([
  '식비', '카페', '교통', '의료', '주거', '통신', '구독', '쇼핑', '문화', '생활', '교육',
  '보험', '경조사', '급여', '부수입', '환불', '이자',
]);

/** 분류 이름 대신 일상어로 물었을 때 분류로 바꿔 준다. */
const GENERIC_WORDS = new Set([
  '커피', '밥', '음식', '외식', '점심', '저녁', '아침', '배달', '간식',
  '택시', '버스', '지하철', '주유', '주차',
  '옷', '신발', '화장품', '책', '영화', '약', '병원', '치과', '마트', '편의점',
  '월세', '관리비', '전기', '가스', '수도', '휴대폰', '인터넷', '구독료', '넷플릭스',
]);

function resolvePeriod(text: string, now: Date): { from: string; to: string; label: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  const endOfMonth = (year: number, month: number) => toISODate(new Date(year, month + 1, 0));

  if (/(지난달|저번달|지난 달|저번 달)/.test(text)) {
    const d = new Date(y, m - 1, 1);
    return { from: toISODate(d), to: endOfMonth(d.getFullYear(), d.getMonth()), label: '지난달' };
  }
  if (/(올해|금년)/.test(text)) {
    return { from: `${y}-01-01`, to: `${y}-12-31`, label: '올해' };
  }
  if (/(작년|지난해)/.test(text)) {
    return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: '작년' };
  }
  if (/(지난주|저번주|지난 주|저번 주)/.test(text)) {
    return { ...weekRange(now, 1), label: '지난주' };
  }
  if (/(이번주|이번 주)/.test(text)) {
    return { ...weekRange(now, 0), label: '이번 주' };
  }
  if (/(오늘|금일)/.test(text)) {
    const today = toISODate(now);
    return { from: today, to: today, label: '오늘' };
  }
  if (/(어제|어저께)/.test(text)) {
    const yesterday = toISODate(addDays(startOfDay(now), -1));
    return { from: yesterday, to: yesterday, label: '어제' };
  }
  return { from: toISODate(new Date(y, m, 1)), to: endOfMonth(y, m), label: '이번 달' };
}

function weekRange(now: Date, weeksAgo: number): { from: string; to: string } {
  const sinceMonday = (now.getDay() + 6) % 7;
  const monday = addDays(startOfDay(now), -sinceMonday - weeksAgo * 7);
  return { from: toISODate(monday), to: toISODate(addDays(monday, 6)) };
}

interface QuerySubject {
  category: string | null;
  merchant: string | null;
  type: TxType;
}

function readQuerySubject(text: string): QuerySubject {
  const tokens = text
    .replace(/[?!.,]+/g, ' ')
    .split(/\s+/)
    .map((token) => stripParticle(token.trim()))
    .filter(Boolean);

  let category: string | null = null;
  let merchant: string | null = null;

  for (const token of tokens) {
    if (CATEGORY_NAMES.has(token)) {
      category = token;
      continue;
    }
    if (PERIOD_WORDS.has(token) || QUERY_WORDS.has(token)) continue;
    if (GENERIC_WORDS.has(token)) {
      const inferred = inferCategory(token).category;
      if (inferred !== '기타' && !category) category = inferred;
      continue;
    }
    if (!merchant && token.length >= 2) merchant = token;
  }

  const type: TxType =
    /(수입|벌었|들어온|급여|월급)/.test(text) && !/(지출|썼|쓴)/.test(text) ? 'income' : 'expense';
  return { category, merchant, type };
}

function parseRecentListCommand(text: string, ctx: ParseContext): InterpretResult | null {
  // "최근 3건 보여줘", "내역 보여줘", "마지막에 뭐 썼어" — 금액을 묻는 질문이 아닐 때만 목록으로 답한다.
  const intent =
    /(?:최근|마지막|요즘|방금)\s*(?:거래|내역|기록|쓴\s*것|지출|넣은\s*것)|(?:거래|내역|기록)\s*(?:목록|보여|알려|뭐)|(?:최근|마지막)\s*\d{1,2}\s*건/.exec(text);
  if (!intent) return null;
  if (/(얼마|합계|총액|몇\s*원|잔고)/.test(text)) return null;

  const countMatch = /(\d{1,2})\s*건/.exec(text);
  const limit = Math.min(Math.max(countMatch ? Number(countMatch[1]) : 3, 1), 10);
  // "오늘 내역 뭐야"처럼 기간을 말했으면 그 기간만 보여 준다.
  const period = hasExplicitPeriod(text) ? resolvePeriod(text, ctx.now) : null;
  const pool = period
    ? ctx.state.transactions.filter((tx) => tx.date >= period.from && tx.date <= period.to)
    : ctx.state.transactions;
  const rows = sortTransactions(pool).slice(0, limit);

  if (!rows.length) {
    return {
      action: 'query',
      items: [],
      reply: period
        ? `${period.label}에는 아직 기록이 없어요. "커피 4,500원"처럼 한 줄로 말하면 제가 분류해서 넣어 둘게요.`
        : '아직 기록이 없어요. "커피 4,500원"처럼 한 줄로 말하면 제가 분류해서 넣어 둘게요.',
      detail: [{ label: '건수', value: '0건' }],
      confidence: 0.9,
      engine: 'local-ko-rules',
    };
  }

  const lines = rows.map((tx) => {
    const [, month, day] = tx.date.split('-');
    const sign = tx.type === 'income' ? '+' : '';
    return `· ${Number(month)}월 ${Number(day)}일 ${listLabelOf(tx)} ${sign}${wonKo(tx.amount)}`;
  });
  const expenseTotal = rows.filter((tx) => tx.type === 'expense').reduce((acc, tx) => acc + tx.amount, 0);

  return {
    action: 'query',
    items: [],
    reply: [
      period ? `${period.label} ${rows.length}건이에요.` : `최근 ${rows.length}건이에요.`,
      ...lines,
      expenseTotal ? `이 중 지출은 ${wonKo(expenseTotal)}이에요.` : '',
    ].filter(Boolean).join('\n'),
    detail: [
      { label: '건수', value: `${rows.length}건` },
      ...(expenseTotal ? [{ label: '지출', value: wonKo(expenseTotal) }] : []),
    ],
    confidence: 0.9,
    engine: 'local-ko-rules',
    chips: ['이번 달 전체 지출 얼마야?'],
  };
}

function parseQueryCommand(text: string, ctx: ParseContext): InterpretResult | null {
  if (!QUERY_INTENT.test(text)) return null;

  const summary = computeSummary(ctx.state, ctx.now);

  // 잔고·쓸 수 있는 돈 질문은 기간과 무관하게 바로 답한다.
  if (/(잔고|남은\s*돈|쓸\s*수\s*있는)/.test(text) && !/(지출|수입|얼마\s*썼)/.test(text)) {
    const tight = summary.available < 0 ? ' 남은 고정지출까지 계산하면 모자라요.' : '';
    return {
      action: 'query',
      items: [],
      reply: `총 잔고는 ${wonKo(summary.totalBalance)}, 오늘 쓸 수 있는 돈은 ${wonKo(summary.available)}이에요.${tight}`,
      detail: [
        { label: '총 잔고', value: wonKo(summary.totalBalance) },
        { label: '쓸 수 있는 돈', value: wonKo(summary.available) },
      ],
      confidence: 0.92,
      engine: 'local-ko-rules',
    };
  }

  const period = resolvePeriod(text, ctx.now);
  const { category, merchant, type } = readQuerySubject(text);
  const rows = ctx.state.transactions.filter(
    (tx) =>
      tx.date >= period.from &&
      tx.date <= period.to &&
      tx.type === type &&
      (!category || tx.category === category) &&
      (!merchant || tx.merchant.includes(merchant)),
  );
  const total = rows.reduce((acc, tx) => acc + tx.amount, 0);
  const count = rows.length;
  const spendWord = type === 'income' ? '수입' : '지출';
  const what = merchant ?? category;

  let reply: string;
  if (!count) {
    reply = `${period.label} ${what ? `${what} ` : ''}${spendWord}은 아직 없어요.`;
  } else if (type === 'income') {
    reply = `${period.label} ${what ? `${what} ` : ''}수입은 ${wonKo(total)}, ${count}건이에요.`;
  } else if (what) {
    reply = `${period.label} ${what}에 ${wonKo(total)}, ${count}건 썼어요.`;
  } else {
    const top = topCategoryOf(rows);
    reply = `${period.label} 지출은 ${wonKo(total)}, ${count}건이에요.`;
    if (top) reply += ` 가장 많이 쓴 건 ${top.category} ${wonKo(top.amount)}이에요.`;
  }

  const detail: ParseDetail[] = [
    { label: '기간', value: period.label },
    { label: '건수', value: `${count}건` },
  ];
  if (count) detail.push({ label: spendWord, value: wonKo(total) });

  return {
    action: 'query',
    items: [],
    reply,
    detail,
    confidence: 0.9,
    engine: 'local-ko-rules',
    chips: category || merchant ? ['이번 달 전체 지출 얼마야?'] : undefined,
  };
}

/** 기간을 콕 집은 말이 있는지("오늘", "이번 주", "지난달" …) */
function hasExplicitPeriod(text: string): boolean {
  return /(오늘|금일|어제|어저께|그저께|그제|엊그제|이번\s*주|지난\s*주|저번\s*주|이번\s*달|이달|금월|지난\s*달|저번\s*달|올해|금년|작년|지난해)/.test(text);
}

/** "오늘 뭐 썼어?"·"이번 주 뭐 샀어" — 그 기간에 쓴 내역을 바로 나열한다. */
function parseSpendListCommand(text: string, ctx: ParseContext): InterpretResult | null {
  if (/(얼마|합계|총액|몇\s*원)/.test(text)) return null;
  const wantsList =
    /(?:뭐|뭘|무엇|무슨)(?:에|로|를|은|는|가|이|한|하)?\s*(?:샀|썼|쓰|사|결제|지출|나갔|질렀)/.test(text) ||
    /(?:쓴|결제한|샀던)\s*(?:거|것|내역|기록)/.test(text) ||
    (/(제일|가장|많이)/.test(text) && /(뭐|뭘|무엇|무슨|어디)/.test(text));
  if (!wantsList) return null;

  const period = resolvePeriod(text, ctx.now);
  const rows = sortTransactions(
    ctx.state.transactions.filter((tx) => tx.date >= period.from && tx.date <= period.to),
  );
  const spent = rows.filter((tx) => tx.type === 'expense' || tx.type === 'invest');

  // "이번 달 뭐에 제일 많이 썼어?" — 목록 대신 가장 큰 분류 하나로 답한다.
  if (/(제일|가장|많이)/.test(text)) {
    const top = topCategoryOf(rows);
    if (!top) {
      return {
        action: 'query',
        items: [],
        reply: `${period.label}에는 지출 기록이 없어요.`,
        detail: [{ label: '기간', value: period.label }, { label: '지출', value: wonKo(0) }],
        confidence: 0.9,
        engine: 'local-ko-rules',
      };
    }
    return {
      action: 'query',
      items: [],
      reply: `${period.label} 가장 많이 쓴 건 ${top.category} ${wonKo(top.amount)}이에요.`,
      detail: [
        { label: '기간', value: period.label },
        { label: '가장 큰 분류', value: `${top.category} ${wonKo(top.amount)}` },
      ],
      confidence: 0.9,
      engine: 'local-ko-rules',
    };
  }

  if (!spent.length) {
    if (!rows.length) {
      return {
        action: 'query',
        items: [],
        reply: `${period.label}에는 아직 기록이 없어요. "커피 4,500원"처럼 한 줄로 말하면 바로 넣어 둘게요.`,
        detail: [{ label: '기간', value: period.label }, { label: '건수', value: '0건' }],
        confidence: 0.9,
        engine: 'local-ko-rules',
      };
    }
    const income = rows
      .filter((tx) => tx.type === 'income')
      .reduce((acc, tx) => acc + tx.amount, 0);
    return {
      action: 'query',
      items: [],
      reply: `${period.label}에는 지출 기록이 없어요.${income ? ` 수입은 ${wonKo(income)}이에요.` : ''}`,
      detail: [{ label: '기간', value: period.label }, { label: '지출', value: wonKo(0) }],
      confidence: 0.9,
      engine: 'local-ko-rules',
    };
  }

  const shown = spent.slice(0, 10);
  const lines = shown.map((tx) => {
    const [, month, day] = tx.date.split('-');
    const label = tx.type === 'invest' ? '저축·투자' : listLabelOf(tx);
    return `· ${Number(month)}월 ${Number(day)}일 ${label} ${wonKo(tx.amount)}`;
  });
  if (spent.length > shown.length) lines.push(`…외 ${spent.length - shown.length}건`);

  const expense = spent.filter((tx) => tx.type === 'expense').reduce((acc, tx) => acc + tx.amount, 0);
  const invest = spent.filter((tx) => tx.type === 'invest').reduce((acc, tx) => acc + tx.amount, 0);
  const tail = [
    expense ? `지출 합계 ${wonKo(expense)}` : '',
    invest ? `저축·투자 ${wonKo(invest)}` : '',
  ].filter(Boolean).join(', ');

  return {
    action: 'query',
    items: [],
    reply: [
      `${period.label}에 쓴 내역 ${spent.length}건이에요.`,
      ...lines,
      tail ? `${tail}이에요.` : '',
    ].filter(Boolean).join('\n'),
    detail: [
      { label: '기간', value: period.label },
      { label: '건수', value: `${spent.length}건` },
      ...(expense ? [{ label: '지출', value: wonKo(expense) }] : []),
    ],
    confidence: 0.91,
    engine: 'local-ko-rules',
    chips: ['이번 달 전체 지출 얼마야?'],
  };
}

/** 목록 한 줄의 이름 — 이체는 상점 대신 "통장 → 카드"로 보여 준다. */
function listLabelOf(tx: Tx): string {
  if (tx.type === 'transfer' && tx.toAccount) return `${tx.account} → ${tx.toAccount} 이체`;
  if (tx.type === 'income') return tx.merchant || '입금';
  return tx.merchant || tx.category;
}

function topCategoryOf(rows: Tx[]): { category: string; amount: number } | null {
  const totals = new Map<string, number>();
  for (const tx of rows) {
    if (tx.type !== 'expense') continue;
    totals.set(tx.category, (totals.get(tx.category) ?? 0) + tx.amount);
  }
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  return sorted.length ? { category: sorted[0][0], amount: sorted[0][1] } : null;
}

/* ------------------------------------------------------------------ */
/* 진입점                                                              */
/* ------------------------------------------------------------------ */

/** 한 줄 입력을 기록·수정·삭제·질의 중 하나로 해석한다. */
export function interpretLedgerInput(raw: string, ctx: ParseContext): InterpretResult {
  const text = normalizeText(raw);
  if (!text) {
    return askResult('한 줄만 말해 주세요. 예: "치과에서 21,700원 썼어"');
  }

  const deleted = parseDeleteCommand(text, ctx);
  if (deleted) return deleted;

  const balanceSet = parseBalanceCommand(text, ctx);
  if (balanceSet) return balanceSet;

  const edited = parseEditCommand(text, ctx);
  if (edited) return edited;

  const spendList = parseSpendListCommand(text, ctx);
  if (spendList) return spendList;

  const recentList = parseRecentListCommand(text, ctx);
  if (recentList) return recentList;

  const queried = parseQueryCommand(text, ctx);
  if (queried) return queried;

  const many = parseLedgerTextMany(raw, ctx);
  const createdNote = (many.createdAccounts ?? []).map((item) => `${item.name} 계좌도 새로 추가했어요.`).join(' ');
  return {
    action: many.items.length ? 'record' : 'ask',
    items: many.items,
    reply: createdNote && !many.reply.includes('새로 추가했어요') ? `${many.reply}\n${createdNote}` : many.reply,
    detail: many.detail,
    confidence: many.confidence,
    engine: many.engine,
    ...(many.createdAccounts?.length ? { createdAccounts: many.createdAccounts } : {}),
  };
}
