import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { CSV_HEADER, toCsv, toExportRows } from '../lib/csv';
import { buildXlsx } from '../lib/xlsx';
import type { Tx } from '../lib/model';

const base = {
  flow_type: 'EXPENSE' as const,
  account_code: 'EXP_LIVING_SHOP' as const,
  kosis_code: 'C12' as const,
  payment_method: 'CREDIT_CARD' as const,
  owner_type: 'PERSONAL' as const,
  tax_tag: null,
  confidence: 0.9,
};

const txs: Tx[] = [
  {
    id: 't1',
    type: 'expense',
    amount: 21700,
    merchant: '치과',
    category: '의료',
    account: '국민카드',
    date: '2026-12-05',
    memo: '',
    source: 'text',
    createdAt: '2026-12-05T10:00:00.000Z',
    ...base,
    account_code: 'EXP_HEALTH_INS',
    kosis_code: 'C06',
    tax_tag: 'TAX_DEDUCT_MEDICAL',
  },
  {
    id: 't2',
    type: 'income',
    amount: 1000000,
    merchant: '월급',
    category: '급여',
    account: '국민은행',
    date: '2026-12-01',
    memo: '12월',
    source: 'text',
    createdAt: '2026-12-01T09:00:00.000Z',
    ...base,
    flow_type: 'INCOME',
    account_code: 'INC_WORK_BIZ',
    kosis_code: 'INC_CURRENT',
    payment_method: 'BANK_TRANSFER',
    tax_tag: 'TAX_INCOME_WORK',
  },
  {
    id: 't3',
    type: 'expense',
    amount: 4500,
    merchant: '김밥, 천국',
    category: '식비',
    account: '현금',
    date: '2026-12-04',
    memo: '줄서서 먹음',
    source: 'text',
    createdAt: '2026-12-04T12:00:00.000Z',
    ...base,
    account_code: 'EXP_DINING_CAFE',
    kosis_code: 'C11',
    payment_method: 'CASH_RECEIPT',
  },
];

describe('CSV 내보내기', () => {
  const rows = toExportRows(txs);

  it('지출은 음수, 수입은 양수로 내보낸다', () => {
    expect(rows[0].amount).toBe(-21700);
    expect(rows[1].amount).toBe(1000000);
  });

  it('UTF-8 BOM으로 시작한다', () => {
    const csv = toCsv(rows);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  it('헤더와 값이 들어간다', () => {
    const csv = toCsv(rows);
    expect(csv).toContain(CSV_HEADER.join(','));
    expect(csv).toContain('치과');
    expect(csv).toContain('-21700');
  });

  it('쉼표가 든 값은 따옴표로 감싼다', () => {
    const csv = toCsv(rows);
    expect(csv).toContain('"김밥, 천국"');
  });
});

describe('XLSX 내보내기', () => {
  const bytes = buildXlsx(toExportRows(txs));

  it('유효한 zip(xlsx) 구조를 만든다', () => {
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
  });

  it('시트에 헤더·금액·합계 수식이 들어간다', () => {
    const files = unzipSync(bytes);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('>날짜<');
    expect(sheet).toContain('>치과<');
    expect(sheet).toContain('<v>-21700</v>');
    expect(sheet).toContain('SUM(F2:F4)');
  });

  it('워크북 시트 이름이 한글로 유지된다', () => {
    const files = unzipSync(bytes);
    const workbook = strFromU8(files['xl/workbook.xml']);
    expect(workbook).toContain('name="거래내역"');
  });
});

describe('14계정·통계청·세무 컬럼', () => {
  const rows = toExportRows(txs);

  it('CSV 헤더에 6개 분류 컬럼이 들어간다', () => {
    expect(CSV_HEADER).toEqual(
      expect.arrayContaining([
        '흐름(flow_type)',
        '계정코드(account_code)',
        '통계청코드(kosis_code)',
        '결제수단(payment_method)',
        '구분(owner_type)',
        '세무태그(tax_tag)',
      ]),
    );
    expect(CSV_HEADER).toHaveLength(13);
  });

  it('CSV 값에 코드가 그대로 들어간다', () => {
    const csv = toCsv(rows);
    expect(csv).toContain('EXP_HEALTH_INS');
    expect(csv).toContain('TAX_DEDUCT_MEDICAL');
    expect(csv).toContain('CASH_RECEIPT');
    expect(csv).toContain('INC_WORK_BIZ');
    expect(csv).toContain('INC_CURRENT');
    expect(csv).toContain('PERSONAL');
  });

  it('XLSX 시트에도 분류 컬럼과 값이 들어간다', () => {
    const bytes = buildXlsx(rows);
    const files = unzipSync(bytes);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('흐름(flow_type)');
    expect(sheet).toContain('계정코드(account_code)');
    expect(sheet).toContain('통계청코드(kosis_code)');
    expect(sheet).toContain('세무태그(tax_tag)');
    expect(sheet).toContain('EXP_HEALTH_INS');
  });
});
