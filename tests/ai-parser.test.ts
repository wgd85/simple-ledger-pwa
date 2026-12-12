import { describe, expect, it } from 'vitest';
import {
  convertSinoWords,
  extractAmount,
  extractDate,
  normalizeText,
  parseLedgerText,
  parseLedgerTextMany,
  sinoToNumber,
} from '../lib/ai-parser';
import { createEmptyState, DEFAULT_FIXED } from '../lib/model';
import { interpretLedgerInput } from '../lib/ledger-commands';

const NOW = new Date(2026, 11, 5, 10, 30, 0); // 2026-12-05 (토)
const state = createEmptyState(NOW, 0);
// 고정지출 이름 연결을 보는 테스트라 기본 고정지출을 직접 넣는다.
state.fixed = DEFAULT_FIXED.map((f) => ({ ...f }));
const ctx = { now: NOW, state };

const amountOf = (text: string) => extractAmount(normalizeText(text))?.amount;
const money = (text: string) => extractAmount(convertSinoWords(normalizeText(text)))?.amount;

describe('금액 파싱', () => {
  const cases: [string, number][] = [
    ['21,700원', 21700],
    ['100만 원', 1000000],
    ['3만5천원', 35000],
    ['2.5만', 25000],
    ['1억 2천만원', 120000000],
    ['15,000', 15000],
    ['12000원', 12000],
    ['만원', 10000],
    ['지하철 1,400원', 1400],
    ['2잔 마시고 15,000원', 15000],
    ['5,000', 5000],
  ];

  for (const [text, expected] of cases) {
    it(`"${text}" → ${expected}`, () => {
      expect(amountOf(text)).toBe(expected);
    });
  }

  it('한글 수사: 삼만오천 → 35000', () => {
    expect(sinoToNumber('삼만오천')).toBe(35000);
    expect(money('삼만오천원')).toBe(35000);
  });

  it('한글 수사: 만오천 → 15000', () => {
    expect(money('만오천원')).toBe(15000);
  });

  it('숫자 뒤의 만은 한글 수사로 바꾸지 않는다 (2만원 ≠ 210000원)', () => {
    expect(convertSinoWords('2만원')).toBe('2만원');
    expect(money('2만원')).toBe(20000);
  });

  it('금액이 없으면 null', () => {
    expect(extractAmount(normalizeText('오늘 커피 마셨어'))).toBeNull();
  });
});

describe('날짜 파싱', () => {
  it('오늘', () => {
    expect(extractDate('오늘 커피 4,500원', NOW)?.iso).toBe('2026-12-05');
  });
  it('어제', () => {
    expect(extractDate('어제 커피 4,500원', NOW)?.iso).toBe('2026-12-04');
  });
  it('그저께', () => {
    expect(extractDate('그저께 커피 4,500원', NOW)?.iso).toBe('2026-12-03');
  });
  it('3일 전', () => {
    expect(extractDate('3일 전 커피 4,500원', NOW)?.iso).toBe('2026-12-02');
  });
  it('12월 3일', () => {
    expect(extractDate('12월 3일 커피 4,500원', NOW)?.iso).toBe('2026-12-03');
  });
  it('날짜가 없으면 null', () => {
    expect(extractDate('커피 4,500원', NOW)).toBeNull();
  });

  it('지난주 요일 — 지난주 같은 요일로 계산한다', () => {
    // 2026-12-05(토). 지난주는 11/23(월)~11/29(일).
    expect(extractDate('지난주 금요일 친구랑 술 5만원', NOW)?.iso).toBe('2026-11-27');
    expect(extractDate('저번 주 수요일 병원비 3만원', NOW)?.iso).toBe('2026-11-25');
  });

  it('이번 주 요일 — 이번 주 그 요일, 아직 안 온 요일이면 지난주로 본다', () => {
    // 이번 주는 11/30(월)~12/6(일).
    expect(extractDate('이번 주 수요일 커피 4,500원', NOW)?.iso).toBe('2026-12-02');
    expect(extractDate('이번 주 일요일 커피 4,500원', NOW)?.iso).toBe('2026-11-29');
  });

  it('지난 요일 — 오늘보다 앞선 가장 최근 그 요일', () => {
    expect(extractDate('지난 금요일 커피 4,500원', NOW)?.iso).toBe('2026-12-04');
  });

  it('요일 없이 지난주 — 지난주 같은 요일', () => {
    expect(extractDate('지난주에 마트 8만원', NOW)?.iso).toBe('2026-11-28');
    expect(extractDate('저번 주에 마트 8만원', NOW)?.iso).toBe('2026-11-28');
  });

  it('지난달 — 같은 날, 없는 날짜는 그 달 마지막 날', () => {
    expect(extractDate('지난달 월급 320만원 들어왔어', NOW)?.iso).toBe('2026-11-05');
    expect(extractDate('지난달에 커피 5만원', NOW)?.iso).toBe('2026-11-05');
    // 3월 31일 기준 지난달(2월)에는 31일이 없으므로 2월 28일로 맞춘다.
    expect(extractDate('지난달 3만원 썼어', new Date(2026, 2, 31, 9, 0, 0))?.iso).toBe('2026-02-28');
    expect(extractDate('지난달 말에 적금 50만원', NOW)?.iso).toBe('2026-11-30');
    expect(extractDate('지난달 초에 월세 70만원', NOW)?.iso).toBe('2026-11-01');
  });

  it('이번 달 N일 · 월초', () => {
    expect(extractDate('이번 달 1일에 넷플릭스 1만7천원', NOW)?.iso).toBe('2026-12-01');
    expect(extractDate('월초에 월세 70만원', NOW)?.iso).toBe('2026-12-01');
  });
});

describe('한 줄 입력 분류', () => {
  it('치과 21,700원 지출', () => {
    const result = parseLedgerText('치과에서 21,700원 썼어', ctx);
    expect(result.tx).toMatchObject({
      type: 'expense',
      amount: 21700,
      merchant: '치과',
      category: '의료',
      account: '국민카드',
      date: '2026-12-05',
    });
    expect(result.reply).toContain('의료');
  });

  it('월급 100만 원 수입', () => {
    const result = parseLedgerText('오늘 월급 100만 원 들어왔어', ctx);
    expect(result.tx).toMatchObject({
      type: 'income',
      amount: 1000000,
      merchant: '월급',
      category: '급여',
      account: '국민은행',
      date: '2026-12-05',
    });
  });

  it('이체는 수입/지출에 잡히지 않는다', () => {
    const result = parseLedgerText('국민은행에서 카카오뱅크로 30만 원 이체했어', ctx);
    expect(result.tx).toMatchObject({
      type: 'transfer',
      amount: 300000,
      account: '국민은행',
      toAccount: '카카오뱅크',
    });
  });

  it('현금 결제와 상점 추론', () => {
    const result = parseLedgerText('현금으로 김밥 4,500원', ctx);
    expect(result.tx).toMatchObject({
      type: 'expense',
      amount: 4500,
      merchant: '김밥',
      category: '식비',
      account: '현금',
    });
  });

  it('3만5천원 표기와 카페 분류', () => {
    const result = parseLedgerText('어제 스타벅스에서 3만5천원 썼어', ctx);
    expect(result.tx).toMatchObject({
      type: 'expense',
      amount: 35000,
      merchant: '스타벅스',
      category: '카페',
      date: '2026-12-04',
    });
  });

  it('2.5만 표기', () => {
    const result = parseLedgerText('무신사 2.5만', ctx);
    expect(result.tx?.amount).toBe(25000);
    expect(result.tx?.category).toBe('쇼핑');
  });

  it('금액이 없으면 기록하지 않고 되묻는다', () => {
    const result = parseLedgerText('치과에서 썼어', ctx);
    expect(result.tx).toBeNull();
    expect(result.missing).toContain('amount');
    expect(result.reply).toContain('금액');
  });

  it('빈 입력은 안내 문구', () => {
    const result = parseLedgerText('   ', ctx);
    expect(result.tx).toBeNull();
    expect(result.confidence).toBe(0);
  });

  it('고정지출 이름은 계좌·카테고리까지 그대로 따라간다', () => {
    const result = parseLedgerText('관리비 12만 원 결제됐어', ctx);
    expect(result.tx).toMatchObject({
      type: 'expense',
      amount: 120000,
      merchant: '관리비',
      category: '주거',
      account: '국민은행',
      fixedId: 'utility',
    });
  });

  it('상세 칩에 분류·수단·날짜가 담긴다', () => {
    const result = parseLedgerText('치과에서 21,700원 썼어', ctx);
    expect(result.detail.map((d) => d.label)).toEqual(['분류', '통계', '세무', '수단', '날짜']);
  });
});

describe('구어체 인식·문장 품질', () => {
  it('분류 이름 뒤 조사가 받침에 맞는다', () => {
    expect(parseLedgerText('넷플릭스 1만7천원', ctx).reply).toContain('문화·교육·여행으로 기록했어요');
    expect(parseLedgerText('적금 50만원 넣었어', ctx).reply).toContain('예·적금으로 기록했어요');
    expect(parseLedgerText('커피 4,500원', ctx).reply).toContain('외식·카페로 기록했어요');
  });

  it('"용돈 받았어"는 지출이 아니라 수입이다', () => {
    for (const text of ['용돈 5만원 받았어', '엄마한테 용돈 5만원 받았어']) {
      const result = parseLedgerText(text, ctx);
      expect(result.tx).toMatchObject({ type: 'income', flow_type: 'INCOME', amount: 50000 });
    }
    // 보내는 쪽은 그대로 가족 증여 지출
    expect(parseLedgerText('엄마한테 용돈 5만원 보냈어', ctx).tx).toMatchObject({
      type: 'expense',
      account_code: 'EXP_TAX_GIFT_INT',
    });
  });

  it('카드값 결제는 통장 → 카드 방향으로 잡히고 통장 잔고가 줄어든다', () => {
    const result = parseLedgerText('카드값 52만원', ctx);
    expect(result.tx).toMatchObject({
      type: 'transfer',
      amount: 520000,
      account: '국민은행',
      toAccount: '국민카드',
    });
    expect(result.reply).toContain('통장 잔고');
    expect(result.reply).not.toContain('잔고는 그대로');
  });

  it('금액 없이 "카드값 빠져나갔어"라고 하면 금액을 짚어 묻는다', () => {
    const result = parseLedgerText('카드값 빠져나갔어', ctx);
    expect(result.tx).toBeNull();
    expect(result.reply).toContain('카드값이 얼마였는지');
  });

  it('"아아 두 잔 6천원"은 카페 지출로 잡힌다', () => {
    const result = parseLedgerText('아아 두 잔 6천원', ctx);
    expect(result.tx).toMatchObject({ type: 'expense', amount: 6000, account_code: 'EXP_DINING_CAFE' });
    expect(result.reply).toContain('외식·카페로 기록했어요');
  });

  it('시간 표현은 상점명으로 남지 않는다', () => {
    expect(parseLedgerText('지난주에 신발 12만원 샀어', ctx).tx).toMatchObject({
      merchant: '신발',
      amount: 120000,
    });
    expect(parseLedgerText('어제 저녁 치킨 2만 3천원', ctx).tx).toMatchObject({ merchant: '치킨' });
    expect(parseLedgerText('저번 주에 마트 8만원', ctx).tx).toMatchObject({ merchant: '마트', date: '2026-11-28' });
    expect(parseLedgerText('월초에 월세 70만원', ctx).tx).toMatchObject({ merchant: '월세', date: '2026-12-01' });
  });

  it('오늘 기록이 아니면 피드백에 날짜를 말해 준다', () => {
    expect(parseLedgerText('지난달 월급 320만원 들어왔어', ctx).reply).toContain('11월 5일에');
    expect(parseLedgerText('커피 4,500원', ctx).reply).not.toContain('12월 5일에');
  });
});

describe('계좌 별칭·미등록 계좌', () => {
  const withAccount = () => {
    const s = createEmptyState(NOW, 0);
    s.accounts.push({ id: 'toss-bank', name: '토스뱅크', kind: 'bank', opening: 1200000 });
    return { now: NOW, state: s };
  };

  it('이름이 긴 표기를 먼저 고른다 — "국민카드"를 "국민"으로 보지 않는다', () => {
    expect(parseLedgerText('국민카드로 커피 5,000원', ctx).tx).toMatchObject({ account: '국민카드' });
    expect(parseLedgerText('신한카드로 택시 12,000원', ctx).tx).toMatchObject({ account: '신한카드' });
  });

  it('장부에 만든 계좌(토스뱅크)를 이체 출발 계좌로 알아본다', () => {
    const result = parseLedgerText('토스뱅크에서 국민은행으로 10만원 이체했어', withAccount());
    expect(result.tx).toMatchObject({ type: 'transfer', amount: 100000, account: '토스뱅크', toAccount: '국민은행' });
    expect(result.createdAccounts).toBeUndefined();
  });

  it('모르는 은행이 나온 이체는 그 계좌를 새로 만들어 방향을 지킨다', () => {
    const result = parseLedgerText('농협에서 국민은행으로 10만원 이체했어', ctx);
    expect(result.tx).toMatchObject({ account: '농협은행', toAccount: '국민은행' });
    expect(result.createdAccounts?.map((a) => a.name)).toEqual(['농협은행']);
    expect(result.reply).toContain('농협은행 계좌도 새로 추가했어요');
  });

  it('모르는 카드도 이름을 콕 집으면 새로 만들어 쓴다', () => {
    const result = parseLedgerText('삼성카드로 3만원 결제했어', ctx);
    expect(result.tx).toMatchObject({ type: 'expense', account: '삼성카드' });
    expect(result.createdAccounts?.map((a) => a.name)).toEqual(['삼성카드']);
  });

  it('"카드값"은 새 카드를 만들지 않고 통장 → 카드 이체로 남긴다', () => {
    const noKbCard = createEmptyState(NOW, 0);
    noKbCard.accounts = noKbCard.accounts.filter((a) => a.name !== '국민카드');
    noKbCard.accounts.push({ id: 'samsung', name: '삼성카드', kind: 'credit', opening: 0 });
    const result = parseLedgerText('카드값 52만원 빠져나갔어', { now: NOW, state: noKbCard });
    expect(result.tx).toMatchObject({ type: 'transfer', amount: 520000, account: '국민은행', toAccount: '신한카드' });
    expect(result.createdAccounts).toBeUndefined();
  });

  it('"카페"는 카카오페이 계좌가 아니라 카페 결제로 읽는다', () => {
    const cafe = createEmptyState(NOW, 0);
    cafe.accounts.push({ id: 'kakao-pay', name: '카카오페이', kind: 'bank', opening: 50000 });
    const result = parseLedgerText('카페에서 커피 4,500원', { now: NOW, state: cafe });
    expect(result.tx?.account).not.toBe('카카오페이');
    expect(result.tx).toMatchObject({ account: '국민카드', category: '카페' });
  });

  it('여러 줄에서 새로 만든 계좌를 다음 줄이 바로 쓴다', () => {
    const result = parseLedgerTextMany('농협에서 국민은행으로 5만원 이체했어\n농협 잔고?', ctx);
    expect(result.items[0]).toMatchObject({ account: '농협은행', toAccount: '국민은행' });
    expect(result.createdAccounts?.map((a) => a.name)).toEqual(['농협은행']);
  });
});

describe('새로 만든 계좌의 답변 잔고', () => {
  it('이체로 만든 계좌도 총 잔고 계산에 넣는다', () => {
    const s = createEmptyState(NOW, 0);
    const result = interpretLedgerInput('농협에서 국민은행으로 10만원 이체했어', { now: NOW, state: s });
    // 농협은행 -100,000 + 국민은행 +100,000 = 총 0원 (이체로 돈이 생기지 않는다)
    expect(result.reply).toContain('총 잔고는 0원이에요');
  });
});
