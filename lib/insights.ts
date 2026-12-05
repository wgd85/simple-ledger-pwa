import type { LedgerState } from './model';
import { computeSummary, type Summary } from './finance';
import { wonKo, wonShort } from './format';
import { monthKey } from './date-utils';

export interface Briefing {
  text: string;
  question?: string;
  chips: string[];
}

/** 급여 카테고리의 최근 금액 (패턴 질문 칩에 쓴다) */
export function typicalSalary(state: LedgerState): number | null {
  const salaries = state.transactions
    .filter((t) => t.type === 'income' && t.category === '급여')
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!salaries.length) return null;
  const recent = salaries.slice(0, 3);
  return Math.round(recent.reduce((acc, t) => acc + t.amount, 0) / recent.length);
}

/** 꼬치꼬치 캐묻지 않는 질문 한 개만 고른다. */
export function pickQuestion(
  state: LedgerState,
  summary: Summary,
  now: Date,
): { question: string; chips: string[] } | null {
  // 1) 오늘 고정지출인데 기록이 없다
  const dueToday = summary.remainingFixed.find((f) => f.dueToday);
  if (dueToday) {
    return {
      question: `오늘 ${dueToday.name} ${wonKo(dueToday.amount)} 나가는 날인데 아직 기록이 없어요. 결제됐나요?`,
      chips: [`${dueToday.name} ${wonKo(dueToday.amount)} 결제됐어`, '아직 안 했어'],
    };
  }

  // 2) 급여일
  if (now.getDate() === state.settings.payday && summary.today.income === 0) {
    const salary = typicalSalary(state);
    return {
      question: '오늘 월급날인데 얼마 들어왔나요?',
      chips: [salary ? `오늘 월급 ${wonShort(salary)} 들어왔어` : '오늘 월급 들어왔어'],
    };
  }

  // 3) 쓸 수 있는 돈이 마이너스
  if (summary.available < 0) {
    return {
      question: `남은 고정지출까지 계산하면 ${wonShort(Math.abs(summary.available))} 모자라요. 잔고를 한번 맞춰볼까요?`,
      chips: ['잔고 맞추기', '이번 주 지출 보여줘'],
    };
  }

  // 4) 지난달보다 빨리 쓰는 중
  if (summary.monthDelta?.includes('많아요')) {
    const top = topCategory(state, now);
    return {
      question: top
        ? `이번 달은 ${top.category}에 ${wonShort(top.amount)} 썼어요. 지난달보다 빠른데, 줄여볼까요?`
        : '이번 달은 지난달보다 빨리 쓰고 있어요. 어떤 항목이 늘었는지 볼까요?',
      chips: ['많이 쓴 항목 보여줘'],
    };
  }

  // 5) 오후인데 오늘 기록이 없다
  if (summary.today.count === 0 && now.getHours() >= 15) {
    return {
      question: '오늘 쓴 돈이 있으면 한 줄로 알려줘요.',
      chips: ['스타벅스 6,500원', '지하철 1,400원'],
    };
  }

  return null;
}

export function topCategory(state: LedgerState, now: Date): { category: string; amount: number } | null {
  const key = monthKey(now);
  const totals = new Map<string, number>();
  for (const t of state.transactions) {
    if (t.type !== 'expense' || monthKey(t.date) !== key) continue;
    totals.set(t.category, (totals.get(t.category) ?? 0) + t.amount);
  }
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  if (!sorted.length) return null;
  return { category: sorted[0][0], amount: sorted[0][1] };
}

/** 앱을 열었을 때 AI가 먼저 건네는 1~2줄 브리핑 */
export function buildBriefing(state: LedgerState, now = new Date()): Briefing {
  const summary = computeSummary(state, now);

  if (!state.transactions.length) {
    return {
      text: '안녕하세요, 마스터. 오늘 쓴 돈을 한 줄로 말해 주세요. 나머지는 제가 분류해서 정리할게요.',
      question: '지금 잔고부터 알려줘도 좋아요. 예: "국민은행 120만 원 들어왔어"',
      chips: ['치과에서 21,700원 썼어', '오늘 월급 100만 원 들어왔어', '스타벅스 6,500원'],
    };
  }

  const todayLine =
    summary.today.count > 0
      ? `오늘 ${summary.today.count}건, ${wonShort(summary.today.expense + summary.today.income)} 기록했어요.`
      : '오늘은 아직 기록이 없어요.';

  const monthLine = `이번 달 ${wonShort(summary.monthExpense)} 썼고, 쓸 수 있는 돈은 ${wonShort(summary.available)}이에요.`;
  const delta = summary.monthDelta ? ` ${summary.monthDelta}.` : '';

  const question = pickQuestion(state, summary, now);
  return {
    text: `${todayLine} ${monthLine}${delta}`,
    question: question?.question,
    chips: question?.chips ?? [],
  };
}
