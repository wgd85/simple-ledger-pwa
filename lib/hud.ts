import type { Summary } from './finance';
import { wonFull, wonSymbol } from './format';

/** HUD(스마트 글래스) 모드에 크게 띄우는 두 숫자. */
export interface HudMetrics {
  balance: string;
  available: string;
  tight: boolean;
  caption: string;
}

export function hudMetrics(summary: Summary): HudMetrics {
  return {
    balance: wonSymbol(summary.totalBalance),
    available: wonFull(summary.available),
    tight: summary.available < 0,
    caption: `${summary.monthLabel} 지출 ${wonFull(summary.monthExpense)}`,
  };
}

/** HUD에서 브리핑을 한 줄로 줄인다. */
export function hudLine(text: string, max = 70): string {
  const oneLine = text.replace(/\s*\n+\s*/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}
