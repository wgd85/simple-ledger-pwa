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
  /** 14계정·통계청·세무 분류 */
  flow_type: string;
  account_code: string;
  kosis_code: string;
  payment_method: string;
  owner_type: string;
  tax_tag: string;
}

export const CSV_HEADER = [
  '날짜',
  '구분',
  '내용',
  '카테고리',
  '계좌·수단',
  '금액(원)',
  '메모',
  '흐름(flow_type)',
  '계정코드(account_code)',
  '통계청코드(kosis_code)',
  '결제수단(payment_method)',
  '구분(owner_type)',
  '세무태그(tax_tag)',
] as const;

export function toExportRows(txs: Tx[]): ExportRow[] {
  return txs.map((t) => ({
    date: t.date,
    type: TYPE_LABEL[t.type] ?? t.type,
    merchant: t.merchant,
    category: t.category,
    account: t.type === 'transfer' && t.toAccount ? `${t.account} → ${t.toAccount}` : t.account,
    amount: t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : t.amount,
    memo: t.memo ?? '',
    flow_type: t.flow_type,
    account_code: t.account_code,
    kosis_code: t.kosis_code,
    payment_method: t.payment_method,
    owner_type: t.owner_type,
    tax_tag: t.tax_tag ?? '',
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
      [
        row.date,
        row.type,
        row.merchant,
        row.category,
        row.account,
        String(row.amount),
        row.memo,
        row.flow_type,
        row.account_code,
        row.kosis_code,
        row.payment_method,
        row.owner_type,
        row.tax_tag,
      ]
        .map((v) => escapeCell(String(v)))
        .join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
