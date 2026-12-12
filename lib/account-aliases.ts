/**
 * 계좌 별칭 한 곳 — 은행·카드·현금 표기를 계좌 이름으로 옮긴다.
 *
 * 장부를 기록하는 문장("토스뱅크에서 국민은행으로 10만원 이체")과
 * 잔고를 맞추는 문장("농협 잔고 50만원")이 같은 표기를 쓰도록
 * 예전에 ledger-commands 안에만 있던 별칭 표를 ai-parser와 함께 쓰는 모듈로 옮겼다.
 */
import type { Account } from './model';

export interface AccountAliasEntry {
  /** 계좌 대표 이름 — 계좌가 없으면 이 이름으로 새로 만든다. */
  name: string;
  kind: Account['kind'];
  aliases: string[];
}

/**
 * 긴 표기가 이기도록 matching 단계에서 길이순으로 처리한다.
 * ('국민카드'가 '국민'으로, '신한은행'이 '신한'으로 잘못 잡히지 않게)
 */
export const ACCOUNT_ALIASES: AccountAliasEntry[] = [
  { name: '국민은행', kind: 'bank', aliases: ['KB국민은행', 'KB국민', 'kb국민', '국민은행통장', '국민은행', '국민 은행', '국민'] },
  { name: '카카오뱅크', kind: 'bank', aliases: ['카카오뱅크', '카카오 뱅크', '카뱅'] },
  { name: '토스뱅크', kind: 'bank', aliases: ['토스뱅크', '토스 뱅크', '토뱅'] },
  { name: '농협은행', kind: 'bank', aliases: ['NH농협은행', 'NH농협', 'nh농협', '농협은행', '농협중앙회', '농협'] },
  { name: '신한은행', kind: 'bank', aliases: ['신한은행', '신한 뱅크', '쏠뱅크'] },
  { name: '하나은행', kind: 'bank', aliases: ['KEB하나은행', 'KEB하나', '하나은행'] },
  { name: '우리은행', kind: 'bank', aliases: ['우리은행', '우리 뱅크'] },
  { name: '기업은행', kind: 'bank', aliases: ['IBK기업은행', 'IBK기업', '기업은행', 'IBK'] },
  { name: '케이뱅크', kind: 'bank', aliases: ['케이뱅크', 'K뱅크', 'k뱅크'] },
  { name: '새마을금고', kind: 'bank', aliases: ['MG새마을금고', '새마을금고', '새마을'] },
  { name: '신협', kind: 'bank', aliases: ['신협은행', '신협'] },
  { name: '우체국', kind: 'bank', aliases: ['우체국예금', '우체국은행', '우체국'] },
  { name: '수협은행', kind: 'bank', aliases: ['수협은행', '수협'] },
  { name: 'SC제일은행', kind: 'bank', aliases: ['SC제일은행', 'sc제일은행', '제일은행'] },
  { name: '씨티은행', kind: 'bank', aliases: ['한국씨티은행', '씨티은행'] },
  { name: 'iM뱅크', kind: 'bank', aliases: ['DGB대구은행', 'iM뱅크', '대구은행'] },
  { name: '부산은행', kind: 'bank', aliases: ['BNK부산은행', '부산은행'] },
  { name: '경남은행', kind: 'bank', aliases: ['BNK경남은행', '경남은행'] },
  { name: '광주은행', kind: 'bank', aliases: ['광주은행'] },
  { name: '전북은행', kind: 'bank', aliases: ['전북은행'] },
  { name: '제주은행', kind: 'bank', aliases: ['제주은행'] },
  { name: '토스', kind: 'bank', aliases: ['토스머니', '토스페이', '토스'] },
  { name: '네이버페이', kind: 'bank', aliases: ['네이버페이', '네페'] },
  // '카페'는 카페 결제와 겹쳐 거래 기록에서 계좌로 오인되므로 별칭에서 뺐다.
  { name: '카카오페이', kind: 'bank', aliases: ['카카오페이', '카카오 페이'] },
  { name: '현금', kind: 'cash', aliases: ['현금', '현찰', '지갑'] },
  { name: '국민카드', kind: 'credit', aliases: ['KB국민카드', 'kb국민카드', '국민카드', '국민 카드', 'kb카드', 'KB카드', '신용카드', '체크카드', '카드'] },
  { name: '신한카드', kind: 'credit', aliases: ['신한카드', '신한 카드', '신한'] },
  { name: '삼성카드', kind: 'credit', aliases: ['삼성카드', '삼성 카드'] },
  { name: '현대카드', kind: 'credit', aliases: ['현대카드', '현대 카드'] },
  { name: '롯데카드', kind: 'credit', aliases: ['롯데카드', '롯데 카드'] },
  { name: '하나카드', kind: 'credit', aliases: ['하나카드', '하나 카드'] },
  { name: '우리카드', kind: 'credit', aliases: ['우리카드', '우리 카드'] },
  { name: '비씨카드', kind: 'credit', aliases: ['비씨카드', 'BC카드', 'bc카드'] },
  { name: '농협카드', kind: 'credit', aliases: ['NH농협카드', '농협카드', 'NH카드', 'nh카드'] },
  { name: '토스카드', kind: 'credit', aliases: ['토스뱅크카드', '토스카드'] },
];

export interface AccountHit {
  name: string;
  index: number;
}

/** 계좌 이름으로 그 계좌의 별칭 목록(이름 포함)을 돌려준다. */
export function aliasesOf(name: string): string[] {
  const entry = ACCOUNT_ALIASES.find((item) => item.name === name);
  return entry ? [entry.name, ...entry.aliases] : [name];
}

/** 상점명에서 빼야 할 계좌 표기 전부. */
export function accountAliasWords(): string[] {
  return ACCOUNT_ALIASES.flatMap((entry) => [entry.name, ...entry.aliases]);
}

/** 계좌 대표 이름과 종류 — 장부에 없는 은행·카드를 새로 만들 때 쓴다. */
export function canonicalAccount(name: string): { name: string; kind: Account['kind'] } | null {
  const entry = ACCOUNT_ALIASES.find((item) => item.name === name);
  return entry ? { name: entry.name, kind: entry.kind } : null;
}

/**
 * 문장에 나온 '가진 계좌'를 찾는다.
 * 긴 표기를 먼저 차지시켜 "국민카드"를 "국민"으로 중복 인식하지 않고,
 * 한 계좌는 문장에서 가장 먼저 나온 자리 하나만 남긴다.
 */
export function findAccountMentions(text: string, accounts: Account[]): AccountHit[] {
  const known = new Set(accounts.map((a) => a.name));
  const candidates: { name: string; index: number; length: number }[] = [];

  for (const entry of ACCOUNT_ALIASES) {
    if (!known.has(entry.name)) continue;
    for (const alias of [entry.name, ...entry.aliases]) {
      let from = 0;
      while (alias) {
        const idx = text.indexOf(alias, from);
        if (idx < 0) break;
        candidates.push({ name: entry.name, index: idx, length: alias.length });
        from = idx + alias.length;
      }
    }
  }

  candidates.sort((a, b) => (b.length - a.length) || (a.index - b.index));
  const taken: { start: number; end: number }[] = [];
  const hits: AccountHit[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const end = candidate.index + candidate.length;
    if (taken.some((span) => candidate.index < span.end && end > span.start)) continue;
    taken.push({ start: candidate.index, end });
    if (seen.has(candidate.name)) continue;
    seen.add(candidate.name);
    hits.push({ name: candidate.name, index: candidate.index });
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** 계좌로 보기에는 너무 흔한 표기 — 새 계좌를 만들 때는 쓰지 않는다. */
const AMBIGUOUS_ALIASES = new Set(['카드', '신용카드', '체크카드', '신한', '국민', '카페']);

/** 문장에 나왔지만 아직 장부에 없는 은행·카드 — 가장 긴 표기 하나만 돌려준다. */
export function findUnregisteredAccount(text: string, accounts: Account[]): { name: string; kind: Account['kind']; index: number } | null {
  const known = new Set(accounts.map((a) => a.name));

  // 이미 가진 계좌의 표기가 차지한 자리 — "토스뱅크" 속 "토스"처럼 안쪽에서 새 계좌를 만들지 않는다.
  const taken: { start: number; end: number }[] = [];
  for (const entry of ACCOUNT_ALIASES) {
    if (!known.has(entry.name)) continue;
    for (const alias of [entry.name, ...entry.aliases]) {
      // '카드' 같은 흔한 표기는 "삼성카드" 같은 진짜 카드 이름을 막지 않는다.
      if (AMBIGUOUS_ALIASES.has(alias)) continue;
      let from = 0;
      while (alias) {
        const idx = text.indexOf(alias, from);
        if (idx < 0) break;
        taken.push({ start: idx, end: idx + alias.length });
        from = idx + alias.length;
      }
    }
  }

  const candidates: { name: string; kind: Account['kind']; index: number; length: number }[] = [];
  for (const entry of ACCOUNT_ALIASES) {
    if (known.has(entry.name)) continue;
    for (const alias of [entry.name, ...entry.aliases]) {
      if (AMBIGUOUS_ALIASES.has(alias)) continue;
      let from = 0;
      while (alias) {
        const idx = text.indexOf(alias, from);
        if (idx < 0) break;
        const end = idx + alias.length;
        if (!taken.some((span) => idx < span.end && end > span.start)) {
          candidates.push({ name: entry.name, kind: entry.kind, index: idx, length: alias.length });
        }
        from = idx + alias.length;
      }
    }
  }

  candidates.sort((a, b) => (b.length - a.length) || (a.index - b.index));
  const best = candidates[0];
  return best ? { name: best.name, kind: best.kind, index: best.index } : null;
}
