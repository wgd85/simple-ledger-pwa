import { describe, expect, it } from 'vitest';
import { createSeedState } from '../lib/seed';
import { buildBriefing, pickQuestion, typicalSalary } from '../lib/insights';
import { computeSummary } from '../lib/finance';
import { normalizeState } from '../lib/storage-adapter';
import { createEmptyState, withoutSampleFixed, DEFAULT_FIXED } from '../lib/model';

const NOW = new Date(2026, 11, 5, 10, 0, 0);

describe('샘플 데이터', () => {
  const state = createSeedState(NOW);

  it('45일치 기록을 만든다', () => {
    expect(state.transactions.length).toBeGreaterThan(40);
    expect(new Set(state.transactions.map((t) => t.id)).size).toBe(state.transactions.length);
    for (const tx of state.transactions) {
      expect(tx.amount).toBeGreaterThan(0);
      expect(tx.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('잔고가 그럴듯하게 남는다', () => {
    const summary = computeSummary(state, NOW);
    expect(summary.totalBalance).toBeGreaterThan(1500000);
    expect(summary.totalBalance).toBeLessThan(6000000);
  });

  it('미래 날짜는 넣지 않는다', () => {
    const today = '2026-12-05';
    expect(state.transactions.every((t) => t.date < today)).toBe(true);
  });
});

describe('AI 브리핑', () => {
  it('빈 장부는 시작 안내', () => {
    const briefing = buildBriefing(createEmptyState(NOW), NOW);
    expect(briefing.text).toContain('안녕하세요');
    expect(briefing.chips.length).toBeGreaterThan(0);
  });

  it('샘플 장부는 2문장 요약 + 패턴 질문', () => {
    const state = createSeedState(NOW);
    const briefing = buildBriefing(state, NOW);
    expect(briefing.text).toContain('이번 달');
    expect(briefing.text).toContain('쓸 수 있는 돈');
    // 12/5 관리비는 오늘 고정지출인데 아직 기록이 없다
    expect(briefing.question).toContain('관리비');
    expect(briefing.chips[0]).toContain('결제됐어');
  });

  it('급여일에는 월급을 묻는다', () => {
    const state = createSeedState(new Date(2026, 11, 20, 10));
    const payday = new Date(2026, 11, 25, 10);
    const salaryState = { ...state, fixed: [] };
    const summary = computeSummary(salaryState, payday);
    const question = pickQuestion(salaryState, summary, payday);
    expect(question?.question).toContain('월급날');
    expect(typicalSalary(salaryState)).toBe(3200000);
  });
});

describe('전체 초기화', () => {
  it('빈 장부에는 샘플 고정지출이 남지 않고 쓸 수 있는 돈이 0원이다', () => {
    const state = createEmptyState(NOW);
    expect(state.fixed).toEqual([]);
    expect(state.settings.safetyBuffer).toBe(0);

    const summary = computeSummary(state, NOW);
    expect(summary.totalBalance).toBe(0);
    expect(summary.remainingFixedTotal).toBe(0);
    expect(summary.available).toBe(0);
  });

  it('샘플 비우기는 샘플 고정지출만 걷어내고 직접 추가한 항목은 남긴다', () => {
    const state = createSeedState(NOW);
    const custom = { id: 'custom-fixed', name: '반려동물 보험', amount: 32000, dayOfMonth: 8, account: '국민은행', category: '보험' };
    state.fixed = [...state.fixed, custom];

    const kept = withoutSampleFixed(state.fixed);
    expect(kept).toEqual([custom]);
    // 기본 항목 5개는 모두 샘플로 본다
    expect(state.fixed.filter((item) => DEFAULT_FIXED.some((base) => base.id === item.id))).toHaveLength(5);
  });

  it('샘플 장부는 안전 여유 10만 원을 유지한다', () => {
    expect(createSeedState(NOW).settings.safetyBuffer).toBe(100000);
  });
});

describe('저장 형식 검증', () => {
  it('정상 상태를 그대로 읽는다', () => {
    const state = createSeedState(NOW);
    const restored = normalizeState(JSON.parse(JSON.stringify(state)), NOW);
    expect(restored?.transactions.length).toBe(state.transactions.length);
  });

  it('깨진 데이터는 null', () => {
    expect(normalizeState(null)).toBeNull();
    expect(normalizeState({ foo: 'bar' })).toBeNull();
  });
});
