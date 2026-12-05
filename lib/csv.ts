import type { Tx } from './model';
import { TYPE_LABEL } from './format';

export interface ExportRow {
  date: string;
  type: string;
  merchant: string;
  category: string;
  account: string;
  amount: number;
  memo: string;
}

export const CSV_HEADER = ['날짜', '구분', '내용', '카테고리', '결제수단', '금액(원)', '메모'] as const;

export function toExportRows(txs: Tx[]): ExportRow[] {
  return txs.map((t) => ({
    date: t.date,
    type: TYPE_LABEL[t.type] ?? t.type,
    merchant: t.merchant,
    category: t.category,
    account: t.type === 'transfer' && t.toAccount ? `${t.account} → ${t.toAccount}` : t.account,
    amount: t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : t.amount,
    memo: t.memo ?? '',
  }));
}

function escapeCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** Excel에서 한글이 깨지지 않도록 UTF-8 BOM을 붙인 CSV */
export function toCsv(rows: ExportRow[]): string {
  const lines: string[] = [CSV_HEADER.join(',')];
  for (const row of rows) {
    lines.push(
      [row.date, row.type, row.merchant, row.category, row.account, String(row.amount), row.memo]
        .map((v) => escapeCell(String(v)))
        .join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
