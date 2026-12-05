/** 날짜 계산은 모두 '로컬 날짜' 기준이다. UTC로 변환하지 않는다. */

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  copy.setDate(copy.getDate() + n);
  return copy;
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function daysInMonth(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

/** 'YYYY-MM' 키 */
export function monthKey(d: Date | string): string {
  if (typeof d === 'string') return d.slice(0, 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function sameMonth(iso: string, d: Date): boolean {
  return monthKey(iso) === monthKey(d);
}

export function isSameDay(iso: string, d: Date): boolean {
  return iso === toISODate(d);
}

export const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function weekdayKo(d: Date): string {
  return WEEKDAYS_KO[d.getDay()];
}
