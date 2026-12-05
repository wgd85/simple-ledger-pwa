import { useEffect, useMemo, useRef, useState } from 'react';
import type { Tx } from '../../lib/model';
import { filterByRange, resolveRange, sortTransactions, summarize, type RangeKey } from '../../lib/finance';
import { isoToShort, num, TYPE_LABEL } from '../../lib/format';
import { toCsv, toExportRows } from '../../lib/csv';
import { buildXlsx } from '../../lib/xlsx';
import { toISODate } from '../../lib/date-utils';
import { CloseIcon, DownloadIcon } from './icons';

interface Props {
  open: boolean;
  now: Date;
  transactions: Tx[];
  onClose: () => void;
  onReset: (mode: 'seed' | 'empty') => void;
}

const RANGES: { key: RangeKey; label: string }[] = [
  { key: 'month', label: '이번 달' },
  { key: 'lastMonth', label: '지난 달' },
  { key: 'all', label: '전체' },
  { key: 'custom', label: '직접 지정' },
];

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function ExportModal({ open, now, transactions, onClose, onReset }: Props) {
  const [range, setRange] = useState<RangeKey>('month');
  const [from, setFrom] = useState(() => toISODate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(() => toISODate(now));
  const [confirming, setConfirming] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  const view = useMemo(() => {
    const resolved = resolveRange(range, now, { from, to });
    const rows = sortTransactions(filterByRange(transactions, resolved));
    return { resolved, rows, stats: summarize(rows) };
  }, [range, now, from, to, transactions]);

  if (!open) return null;

  const exportRows = toExportRows(view.rows);
  const baseName = `가계부_${view.resolved.from}_${view.resolved.to}`;

  const handleCsv = () => {
    download(new Blob([toCsv(exportRows)], { type: 'text/csv;charset=utf-8' }), `${baseName}.csv`);
  };

  const handleXlsx = () => {
    const bytes = buildXlsx(exportRows);
    download(
      new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `${baseName}.xlsx`,
    );
  };

  return (
    <div className="overlay" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-head">
          <div>
            <h2 id="export-title">상세 내역 · 내보내기</h2>
            <p>기간을 고르면 CSV(엑셀 호환)나 XLSX로 바로 저장돼요.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <CloseIcon width={20} height={20} />
          </button>
        </header>

        <div className="sheet-controls">
          <div className="segmented" role="group" aria-label="기간 선택">
            {RANGES.map((item) => (
              <button
                type="button"
                key={item.key}
                className={range === item.key ? 'active' : ''}
                aria-pressed={range === item.key}
                onClick={() => setRange(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="date-range">
              <label>
                시작
                <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
              </label>
              <span aria-hidden="true">–</span>
              <label>
                끝
                <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
              </label>
            </div>
          )}

          <div className="export-actions">
            <button type="button" className="primary" onClick={handleCsv}>
              <DownloadIcon width={18} height={18} />
              CSV 저장
            </button>
            <button type="button" className="primary alt" onClick={handleXlsx}>
              <DownloadIcon width={18} height={18} />
              Excel 저장
            </button>
          </div>
        </div>

        <div className="table-summary">
          <b>{view.stats.count}건</b>
          <span>지출 {num(view.stats.expense)}원</span>
          <span>수입 {num(view.stats.income)}원</span>
          {view.stats.transfer > 0 && <span>이체 {num(view.stats.transfer)}원</span>}
        </div>

        <div className="table-wrap">
          {view.rows.length === 0 ? (
            <p className="empty">선택한 기간에 기록이 없어요.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">날짜</th>
                  <th scope="col">구분</th>
                  <th scope="col">내용</th>
                  <th scope="col" className="col-category">
                    카테고리
                  </th>
                  <th scope="col" className="col-account">
                    수단
                  </th>
                  <th scope="col" className="num">
                    금액(원)
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((tx) => (
                  <tr key={tx.id}>
                    <td className="muted">{isoToShort(tx.date)}</td>
                    <td>
                      <span className={`badge ${tx.type}`}>{TYPE_LABEL[tx.type]}</span>
                    </td>
                    <td className="merchant">
                      {tx.merchant}
                      <span className="cell-sub">
                        {tx.category} · {tx.type === 'transfer' && tx.toAccount ? `${tx.account} → ${tx.toAccount}` : tx.account}
                      </span>
                    </td>
                    <td className="muted col-category">{tx.category}</td>
                    <td className="muted col-account">
                      {tx.type === 'transfer' && tx.toAccount ? `${tx.account} → ${tx.toAccount}` : tx.account}
                    </td>
                    <td className={`num ${tx.type}`}>
                      {tx.type === 'expense' ? '−' : tx.type === 'income' ? '+' : ''}
                      {num(tx.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <footer className="sheet-foot">
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              onReset('seed');
              setConfirming(false);
            }}
          >
            샘플 데이터 복원
          </button>
          {confirming ? (
            <span className="confirm">
              <button
                type="button"
                className="danger"
                onClick={() => {
                  onReset('empty');
                  setConfirming(false);
                  onClose();
                }}
              >
                정말 비울까요?
              </button>
              <button type="button" className="ghost-btn" onClick={() => setConfirming(false)}>
                취소
              </button>
            </span>
          ) : (
            <button type="button" className="ghost-btn danger-text" onClick={() => setConfirming(true)}>
              전체 초기화
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
