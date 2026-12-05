import { describe, expect, it } from 'vitest';
import { DONTOK_SYSTEM_PROMPT, parseLedgerText, parseLedgerTextMany, ruleParse } from '../lib/ai-parser';
import { createEmptyState } from '../lib/model';
import { ACCOUNT_CODES, TAX_TAGS, classifyText } from '../lib/taxonomy';
import { buildDonTokSystemPrompt, buildDonTokUserPrompt, CONFIRM_THRESHOLD } from '../lib/dontok-prompt';
import { normalizeState } from '../lib/storage-adapter';

const NOW = new Date(2026, 11, 5, 10, 30, 0); // 2026-12-05 (토)
const ctx = { now: NOW, state: createEmptyState(NOW, 0) };

describe('돈톡 분류 체계', () => {
  it('가계부 계정은 정확히 14종이다', () => {
    expect(ACCOUNT_CODES).toHaveLength(14);
    for (const code of [
      'INC_WORK_BIZ',
      'INC_DIVIDEND_INT',
      'INC_OTHER',
      'EXP_GROCERY',
      'EXP_DINING_CAFE',
      'EXP_HOUSING_COMM',
      'EXP_LIVING_SHOP',
      'EXP_TRANSPORT',
      'EXP_HEALTH_INS',
      'EXP_CULTURE_EDU_TRIP',
      'EXP_TAX_GIFT_INT',
      'INV_SAVING',
      'INV_STOCK_ETF',
      'TRF_INTERNAL',
    ]) {
      expect(ACCOUNT_CODES).toContain(code);
    }
    expect(TAX_TAGS).toHaveLength(14);
  });

  it('삼성시장·엄마 용돈·ETF 배당 복합 문장을 3건으로 정확히 나눈다', () => {
    const text =
      '오늘 삼성시장에서 장보고 4만2천원 체크카드로 긁었고, 엄마 계좌로 용돈 20만원 이체했어. 그리고 어제 ETF 배당 8만5천원 들어왔어.';
    const result = parseLedgerTextMany(text, ctx);
    expect(result.items).toHaveLength(3);

    expect(result.items[0]).toMatchObject({
      amount: 42000,
      merchant: '삼성시장',
      date: '2026-12-05',
      flow_type: 'EXPENSE',
      account_code: 'EXP_GROCERY',
      kosis_code: 'C01',
      payment_method: 'DEBIT_CARD',
      owner_type: 'PERSONAL',
      tax_tag: 'TAX_DEDUCT_TRADITIONAL_MARKET',
    });
    expect(result.items[1]).toMatchObject({
      amount: 200000,
      date: '2026-12-05',
      flow_type: 'EXPENSE',
      account_code: 'EXP_TAX_GIFT_INT',
      kosis_code: 'NC_TRANSFER',
      payment_method: 'BANK_TRANSFER',
      tax_tag: 'TAX_GIFT_FAMILY',
    });
    expect(result.items[2]).toMatchObject({
      amount: 85000,
      merchant: 'ETF 배당',
      date: '2026-12-04',
      flow_type: 'INCOME',
      account_code: 'INC_DIVIDEND_INT',
      kosis_code: 'INC_CURRENT',
      payment_method: 'BANK_TRANSFER',
      tax_tag: 'TAX_DIVIDEND_INTEREST',
    });
  });

  it('엄마 계좌 용돈은 내부 이체가 아니라 가족 증여 지출이다', () => {
    const result = parseLedgerText('엄마 계좌로 용돈 20만원 이체했어', ctx);
    expect(result.tx).toMatchObject({
      type: 'expense',
      flow_type: 'EXPENSE',
      account_code: 'EXP_TAX_GIFT_INT',
      kosis_code: 'NC_TRANSFER',
      tax_tag: 'TAX_GIFT_FAMILY',
      toAccount: undefined,
    });
  });

  it('월세·보험료 자동이체는 이체가 아니라 지출이다', () => {
    const rent = parseLedgerText('월세 45만원 이체했어', ctx);
    expect(rent.tx).toMatchObject({ type: 'expense', flow_type: 'EXPENSE', account_code: 'EXP_HOUSING_COMM', kosis_code: 'C04' });
    const insurance = parseLedgerText('자동차보험료 88,000원 자동이체됐어', ctx);
    expect(insurance.tx).toMatchObject({
      type: 'expense',
      account_code: 'EXP_HEALTH_INS',
      tax_tag: 'TAX_DEDUCT_INSURANCE',
    });
  });

  it('카드대금 결제는 내부 이체로 센다', () => {
    const result = parseLedgerText('카드대금 50만원 이체했어', ctx);
    expect(result.tx).toMatchObject({ type: 'transfer', account_code: 'TRF_INTERNAL', kosis_code: 'NON_CONSUMPTION' });
  });

  it('내 계좌 간 이체는 TRANSFER·NON_CONSUMPTION', () => {
    const result = parseLedgerText('국민은행에서 카카오뱅크로 30만 원 이체했어', ctx);
    expect(result.tx).toMatchObject({
      type: 'transfer',
      flow_type: 'TRANSFER',
      account_code: 'TRF_INTERNAL',
      kosis_code: 'NON_CONSUMPTION',
      tax_tag: null,
    });
  });

  it('적금·연금저축 납입은 INVEST', () => {
    const saving = parseLedgerText('연금저축 30만원 넣었어', ctx);
    expect(saving.tx).toMatchObject({
      type: 'invest',
      flow_type: 'INVEST',
      account_code: 'INV_SAVING',
      kosis_code: 'NON_CONSUMPTION',
      tax_tag: 'TAX_PENSION_ISA',
    });
    const etf = parseLedgerText('ETF 50만원 매수했어', ctx);
    expect(etf.tx).toMatchObject({ flow_type: 'INVEST', account_code: 'INV_STOCK_ETF', kosis_code: 'NON_CONSUMPTION' });
  });

  it('대중교통·의료·전통시장 세무 태그를 붙인다', () => {
    const transit = parseLedgerText('어제 지하철 1,400원 카드로 탔어', ctx);
    expect(transit.tx).toMatchObject({
      account_code: 'EXP_TRANSPORT',
      kosis_code: 'C07',
      tax_tag: 'TAX_DEDUCT_TRANSIT',
      payment_method: 'CREDIT_CARD',
    });
    const medical = parseLedgerText('약국에서 8,400원 현금으로 샀어', ctx);
    expect(medical.tx).toMatchObject({
      account_code: 'EXP_HEALTH_INS',
      kosis_code: 'C06',
      tax_tag: 'TAX_DEDUCT_MEDICAL',
      payment_method: 'CASH_RECEIPT',
    });
  });

  it('공적연금·건강보험료는 NC_PENSION_INS, 가정용품은 C05', () => {
    const pension = parseLedgerText('국민연금 25만원 자동이체됐어', ctx);
    expect(pension.tx).toMatchObject({ account_code: 'EXP_TAX_GIFT_INT', kosis_code: 'NC_PENSION_INS', type: 'expense' });
    const goods = parseLedgerText('다이소에서 5,000원 샀어', ctx);
    expect(goods.tx).toMatchObject({ account_code: 'EXP_LIVING_SHOP', kosis_code: 'C05' });
  });

  it('세금은 NC_TAX, 사업 경비는 owner_type=BUSINESS', () => {
    const tax = parseLedgerText('부가세 12만원 냈어', ctx);
    expect(tax.tx).toMatchObject({ account_code: 'EXP_TAX_GIFT_INT', kosis_code: 'NC_TAX', tax_tag: null });

    const biz = parseLedgerText('사업 접대비 5만원 카드로 결제했어', ctx);
    expect(biz.tx).toMatchObject({ owner_type: 'BUSINESS', tax_tag: 'TAX_BIZ_EXPENSE' });
  });

  it('해외주식 양도는 TAX_OVERSEAS_GAIN', () => {
    const result = parseLedgerText('해외주식 팔아서 100만원 들어왔어', ctx);
    expect(result.tx).toMatchObject({
      flow_type: 'INCOME',
      account_code: 'INC_OTHER',
      kosis_code: 'INC_NON_CURRENT',
      tax_tag: 'TAX_OVERSEAS_GAIN',
    });
  });

  it('애매한 입력은 confidence가 0.75 미만이다', () => {
    const vague = classifyText('기타 5,000원', { hasDate: false, hasExplicitAmount: true, hasWon: true });
    expect(vague.confidence).toBeLessThan(CONFIRM_THRESHOLD);
    const clear = classifyText('삼성시장에서 4만2천원 체크카드', {
      hasDate: true,
      hasExplicitAmount: true,
      hasWon: true,
    });
    expect(clear.confidence).toBeGreaterThanOrEqual(CONFIRM_THRESHOLD);
  });
});

describe('DonTok 시스템 프롬프트', () => {
  const prompt = buildDonTokSystemPrompt('2026-12-05');

  it('기준일을 주입한다', () => {
    expect(prompt).toContain('기준일: 2026-12-05');
    expect(buildDonTokUserPrompt('오늘 커피 4,500원', '2026-12-05')).toContain('기준일: 2026-12-05');
    expect(buildDonTokUserPrompt('오늘 커피 4,500원', '2026-12-05')).toContain('입력: 오늘 커피 4,500원');
  });

  it('ai-parser에서도 프롬프트와 규칙 파서를 꺼낼 수 있다', () => {
    expect(DONTOK_SYSTEM_PROMPT).toContain('INC_WORK_BIZ');
    expect(ruleParse('커피 4,500원', ctx).tx?.amount).toBe(4500);
  });

  it('14개 계정·통계청 코드·세무 태그가 원문 그대로 들어 있다', () => {
    for (const code of ACCOUNT_CODES) expect(prompt).toContain(code);
    expect(prompt).toContain('NC_PENSION_INS');
    expect(prompt).toContain('TAX_DEDUCT_TRADITIONAL_MARKET');
    expect(prompt).toContain('"transactions"');
    expect(prompt).toContain('오직 유효한 JSON 객체 하나만');
  });
});

describe('기존 localStorage 기록 마이그레이션', () => {
  it('버전 1 기록에 분류 필드를 채운다', () => {
    const legacy = {
      version: 1,
      accounts: createEmptyState(NOW).accounts,
      transactions: [
        {
          id: 'old-1',
          type: 'expense',
          amount: 21700,
          merchant: '치과',
          category: '의료',
          account: '국민카드',
          date: '2026-12-05',
          source: 'text',
          createdAt: '2026-12-05T10:00:00.000Z',
        },
      ],
      fixed: [],
      settings: {},
    };
    const state = normalizeState(legacy, NOW);
    expect(state?.version).toBe(2);
    expect(state?.transactions[0]).toMatchObject({
      flow_type: 'EXPENSE',
      account_code: 'EXP_HEALTH_INS',
      kosis_code: 'C06',
      owner_type: 'PERSONAL',
      tax_tag: 'TAX_DEDUCT_MEDICAL',
    });
    expect(state?.transactions[0].confidence).toBeGreaterThan(0);
  });

  it('새 기록의 분류 필드를 그대로 보존한다', () => {
    const parsed = parseLedgerText('삼성시장에서 4만2천원 체크카드로 긁었어', ctx).tx!;
    const state = normalizeState(
      {
        version: 2,
        accounts: createEmptyState(NOW).accounts,
        transactions: [parsed],
        fixed: [],
        settings: {},
      },
      NOW,
    );
    expect(state?.transactions[0]).toMatchObject({
      account_code: 'EXP_GROCERY',
      kosis_code: 'C01',
      payment_method: 'DEBIT_CARD',
      tax_tag: 'TAX_DEDUCT_TRADITIONAL_MARKET',
    });
  });
});
