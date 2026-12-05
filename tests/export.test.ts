import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { CSV_HEADER, toCsv, toExportRows } from '../lib/csv';
import { buildXlsx } from '../lib/xlsx';
import type { Tx } from '../lib/model';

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
