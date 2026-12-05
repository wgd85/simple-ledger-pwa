import { WEEKDAYS_KO, fromISODate } from './date-utils';

/** 1234567 -> "1,234,567" */
export function num(n: number): string {
  return Math.round(n).toLocaleString('ko-KR');
}

/** 21700 -> "21,700원" */
export function wonKo(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}${num(Math.abs(n))}원`;
}

/** 2170 -> "₩2,170" */
export function wonSymbol(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}₩${num(Math.abs(n))}`;
}

/**
 * 대화용 짧은 표기.
 * 10만 원 이상일 때만 줄여 쓴다. (21,700원은 그대로, 1,187,000원은 "118만 원")
 */
export function wonShort(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 100000000) {
    const eok = abs / 100000000;
    const text = Number.isInteger(eok) ? String(eok) : eok.toFixed(1);
    return `${sign}${text}억 원`;
  }
  if (abs >= 100000) {
    const man = Math.floor(abs / 10000);
    const rest = abs % 10000;
    return rest === 0
      ? `${sign}${num(man)}만 원`
      : `${sign}${num(man)}만 ${num(rest)}원`;
  }
  return wonKo(n);
}

/** 카드/지표용: 항상 정확한 값 */
export function wonFull(n: number): string {
  return wonKo(n);
}

export function signedWon(n: number): string {
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}${num(Math.abs(n))}원`;
}

export function isoToLabel(iso: string): string {
  const d = fromISODate(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}

export function isoToShort(iso: string): string {
  const d = fromISODate(iso);
  return `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

export function isoToKorean(iso: string): string {
  const d = fromISODate(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS_KO[d.getDay()]})`;
}

export function todayLabel(d: Date): string {
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEKDAYS_KO[d.getDay()]}요일`;
}

export function pctText(current: number, base: number): string | null {
  if (base <= 0) return null;
  const diff = Math.round(((current - base) / base) * 100);
  if (diff === 0) return '지난달과 같아요';
  return diff > 0 ? `지난달 같은 기간보다 ${diff}% 많아요` : `지난달 같은 기간보다 ${Math.abs(diff)}% 적어요`;
}

export const TYPE_LABEL: Record<string, string> = {
  expense: '지출',
  income: '수입',
  transfer: '이체',
  invest: '저축·투자',
};
